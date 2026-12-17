#!/usr/bin/env node
// A suíte completa por um caminho só (P14a; porta do suite-completa.ps1 do projeto anterior em versão anterior para Node, ADR-0003; D-0108 do projeto anterior: o ambiente e a fila
// são código, não linhas de brief). Na noite de 28 para 29/11 a suíte do projeto anterior levou ~7 h 14 para ~3 h 30 de trabalho útil: contentor criado à mão,
// segredo de teste em falta, duas suítes completas a disputar a CPU e agentes à espera de avisos que não chegaram. Este script:
//   1. (#459) recusa a suíte COMPLETA de um lote quando outro lote está pronto há < 2 h e sem suíte (forge/motor/lotes-prontos.mjs), antes de criar
//      qualquer estado ou contentor;
//   2. instala os hooks do git (#449: o pre-commit que barra os segredos de teste) ANTES de gravar o estado da worktree;
//   3. o estado da worktree em .forge/ambiente-teste.json (ignorado pelo git): { projeto, sinteticas: { NOME: valor }, porta? }. Um valor sintético
//      (base64url de 32 bytes, estável por worktree) por nome em `ambiente.variaveis_sinteticas` do perfil de stack; entram no ambiente da suíte;
//   4. o gancho `ambiente.gancho` do perfil de stack (ex.: o compose do banco de testes, P19):
//        export async function ambiente({ raiz, projeto, estado, garantePorta, env }) → { env?, problemas? }
//      `projeto` = <compose.prefixo | projeto.nome>-teste-<slug da worktree> (o mesmo do limpar-testes); `garantePorta()` devolve a porta gravada
//      se ainda se pode usar, senão escolhe e grava outra (porta-teste.mjs); chame-a só com o serviço PARADO (com ele de pé a porta dele lê-se
//      «ocupada»). Sem porta possível lança, e a suíte sai com 4;
//   5. as dependências do perfil (forge/motor/cache-deps.mjs) quando falta uma ligação (o .ps1 construía a cache do lock), e o preflight (forge/motor/preflight.mjs: núcleo + gancho `preflight` do perfil): um ambiente errado falha em segundos, com a correção escrita;
//   6. o executor (forge/motor/executor.mjs --todas, ou --suites <lista>; #462: o --continuar sem --suites repete a seleção gravada pela 1.ª chamada):
//      vagas partilhadas pela máquina e a chamada volta em <= 420 s com a saída 3 quando ainda falta. NÃO espere avisos: chame de novo com --continuar
//      enquanto a saída for 3.
//
// Uso:
//   node forge/motor/suite.mjs                          # suíte completa (repita com --continuar enquanto sair 3)
//   node forge/motor/suite.mjs --continuar              # #462: continua a seleção em curso (completa ou a do --suites que a arrancou)
//   node forge/motor/suite.mjs --suites a,b             # só estas suítes (os re-testes afetados do fix de um lote)
//   node forge/motor/suite.mjs --so-ambiente [-- <comando…>]   # só o ambiente; com um comando, corre-o nele e sai com o código dele
//   node forge/motor/suite.mjs --sozinho "<motivo>"     # #459: a suíte completa de um lote quando OUTRO lote está pronto há < 2 h e sem suíte
//   node forge/motor/suite.mjs --limpar                 # #451: apaga os contentores e as redes do projeto de testes desta worktree (NUNCA volumes)
//   node forge/motor/suite.mjs --ci [--continuar]       # #626: a suíte COMPLETA na CI (forge/motor/suite-ci.mjs) e no PC só o complemento
//   --raiz <dir>: a worktree (por omissão, a do próprio script)
// Saída: 0 verde; 1 falhou; 2 erro de uso; 3 incompleto (repetir com --continuar); 4 ambiente errado (ler as linhas «AMBIENTE»);
//        5 (#459) recusada: outro lote está pronto há < 2 h e sem suíte; corra UMA suíte no ramo de integração com os dois (integracao-<data>, pelo
//        merge verificado) ou use --sozinho "<motivo>".
// A recusa vale só para a suíte COMPLETA que arranca (nem um --continuar de uma suíte que já arrancou e foi aceite, nem --suites, nem --so-ambiente,
// nem --limpar).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ErroConfig } from '../config.mjs';
import { alvosDoPerfil, ErroDeps, prepararDependencias, semDependencias } from './cache-deps.mjs';
import { aLancar } from './executor.mjs';
import { configDe, slugDeWorktree } from './limpar-testes.mjs';
import { garantePorta as garantePortaReal } from './porta-teste.mjs';
import { perfisDeStack, preflight as preflightReal } from './preflight.mjs';
import { ganchoComposto, uniao } from '../perfis-stack.mjs';
import { ehPrincipal } from '../principal.mjs';

const NUCLEO = fileURLToPath(new URL('..', import.meta.url)); // nucleo/ no repositório do Forge; forge/ num projeto instalado
export const ORCAMENTO_S = 420; // a chamada inteira cabe nos 10 min de uma ferramenta de um agente, com o arranque do ambiente e o preflight
export const SAIDAS = Object.freeze({ verde: 0, falhou: 1, uso: 2, incompleto: 3, ambiente: 4, recusada: 5 });

class Uso extends Error {}
class Ambiente extends Error {}

export function lerArgs(argv) {
  const o = { soAmbiente: false, continuar: false, limpar: false, ci: false, suites: '', sozinho: null, raiz: null, comando: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const valor = () => { if (i + 1 >= argv.length) throw new Uso(`${a} precisa de um valor`); return argv[++i]; };
    if (a === '--') { o.comando = argv.slice(i + 1); break; }
    if (a === '--so-ambiente') o.soAmbiente = true;
    else if (a === '--continuar') o.continuar = true;
    else if (a === '--limpar') o.limpar = true;
    else if (a === '--ci') o.ci = true;
    else if (a === '--suites') o.suites = valor().trim();
    else if (a === '--sozinho') o.sozinho = valor(); // pode vir vazio: a recusa diz que precisa de um motivo
    else if (a === '--raiz') o.raiz = resolve(valor());
    else throw new Uso(`argumento desconhecido: ${a}`);
  }
  if (o.comando && !o.soAmbiente) throw new Uso('`-- <comando>` só com --so-ambiente');
  if (o.comando && !o.comando.length) throw new Uso('`--` sem comando');
  return o;
}

// um valor sintético (formato de uma chave Fernet: base64 url-safe de 32 bytes, com o `=`), o mesmo do .ps1; nunca um valor real
export const valorSintetico = () => randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

// O estado da worktree: lê-o (sem BOM), acrescenta as sintéticas que faltam e grava-o se mudou. Um estado de outra forma (o do .ps1, sem `sinteticas`)
// é ambiente errado, com a correção.
export function estadoDaWorktree(raiz, projeto, nomes) {
  const f = join(raiz, '.forge', 'ambiente-teste.json');
  let e = null;
  if (existsSync(f)) {
    try { e = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { e = undefined; }
    if (!e || typeof e.sinteticas !== 'object' || !e.sinteticas) throw new Ambiente(`${f} é de outra versão ou está ilegível; apague-o e o projeto de testes ${projeto} (node forge/motor/suite.mjs --limpar) e volte a correr`);
  }
  let mudou = !e;
  e ??= { projeto, sinteticas: {} };
  if (e.projeto !== projeto) { e.projeto = projeto; mudou = true; }
  for (const n of nomes) if (!e.sinteticas[n]) { e.sinteticas[n] = valorSintetico(); mudou = true; }
  const grava = () => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, `${JSON.stringify(e, null, 2)}\n`); };
  if (mudou) grava();
  return { estado: e, grava };
}

// um script do núcleo num processo à parte (o .ps1 fazia `& node …`); com `captura` devolve também o stdout
function correReal(script, args, { env, captura = false, cwd } = {}) {
  const r = spawnSync(process.execPath, [join(NUCLEO, script), ...args], { env, cwd, stdio: captura ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8', windowsHide: true });
  return { status: r.status ?? 1, stdout: r.stdout ?? '' };
}

function comandoReal(comando, { env, cwd }) {
  const { exe, args, shell } = aLancar(comando, env, cwd);
  const r = spawnSync(exe, args, { env, cwd, stdio: 'inherit', shell, windowsHide: true });
  return r.status ?? 1;
}

function raizDoScript() {
  const r = spawnSync('git', ['-C', dirname(fileURLToPath(import.meta.url)), 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? resolve(r.stdout.trim()) : null;
}

// o gancho `ambiente.gancho` dos perfis (P19c-2: composto pela ordem da configuração quando há vários)
const ganchoDoPerfil = (perfis) => ganchoComposto(perfis, (p) => p.ambiente?.gancho, 'ambiente');

function dependenciasReal({ raiz, env, saida }) {
  if (alvosDoPerfil(raiz).alvos.some((a) => !existsSync(a.ligacao))) prepararDependencias(raiz, { env, escrever: saida, erro: saida });
}

// Tudo o que toca no mundo é injetável (os testes): `corre(script, args, opções)`, `comando`, `dependencias`, `preflight`, `garantePorta`, `gancho` (undefined = o do perfil).
export async function suite(argv, { saida = (l) => console.log(l), env = process.env, corre = correReal, comando = comandoReal, dependencias = dependenciasReal, preflight = preflightReal, garantePorta = garantePortaReal, gancho } = {}) {
  let o;
  try { o = lerArgs(argv); } catch (e) { saida(`suite: ${e.message}`); return SAIDAS.uso; }
  const raiz = o.raiz ?? raizDoScript();
  if (!raiz) { saida('suite: não estou num repositório git (use --raiz <worktree>)'); return SAIDAS.uso; }
  let cfg;
  try { cfg = configDe(raiz); } catch (e) { saida(`suite: ${e.message}`); return SAIDAS.uso; }
  if (!cfg) { saida(`suite: forge.config.json em falta em ${raiz}`); return SAIDAS.uso; }
  const slug = slugDeWorktree(raiz), projeto = `${cfg.prefixo}${slug}`;
  // #451: antes de criar qualquer estado ou contentor
  if (o.limpar) return corre('motor/limpar-testes.mjs', ['--slug', slug], { env }).status;
  if (o.ci && o.suites) { saida('suite: --ci corre sempre a suíte completa; use --suites sem --ci para uma seleção no PC'); return SAIDAS.uso; }
  // #462: o --continuar sem --suites continua a seleção gravada pela 1.ª chamada deste HEAD (o executor guarda-a no ficheiro do motor); antes passava --todas e,
  // com um motor parcial, o executor esperava por ele e depois arrancava a suíte COMPLETA (caso do lote 4, 30/11). Lida antes da checagem da suíte completa:
  // uma seleção parcial não passa por ela
  if (o.continuar && !o.suites && !o.soAmbiente && !o.ci) {
    const g = corre('motor/executor.mjs', ['--selecao-gravada', '--raiz', raiz], { env, captura: true });
    const gravada = g.stdout.split(/\r?\n/)[0]?.trim();
    if (g.status !== 0 || !gravada) saida('suite: aviso: sem seleção gravada para este HEAD e esta árvore (a corrida ainda não arrancou, ou o HEAD ou a árvore mudaram): o --continuar arranca a suíte COMPLETA; para uma seleção parcial use --suites <lista>');
    else if (gravada !== '*') { o.suites = gravada; saida(`suite: --continuar continua a seleção gravada (--suites ${gravada})`); }
  }
  // #459: duas suítes completas seguidas sobre lotes que acabam juntos no principal custam horas e a falha de junção só aparece na 2.ª: a checagem é
  // código, antes de criar qualquer estado ou contentor
  const completa = !(o.soAmbiente || o.suites);
  if (completa) {
    const vargs = ['verificar', '--raiz', raiz];
    if (o.continuar) vargs.push('--continuacao');
    if (o.sozinho !== null) {
      if (!o.sozinho.trim()) { saida('suite: --sozinho precisa de um motivo (ex.: --sozinho "o outro lote só mexe em docs")'); return SAIDAS.recusada; }
      vargs.push('--sozinho', o.sozinho);
    }
    const v = corre('motor/lotes-prontos.mjs', vargs, { env }).status;
    if (v === 1) return SAIDAS.recusada;
    if (v !== 0) return SAIDAS.uso;
  }
  mkdirSync(join(raiz, '.forge'), { recursive: true });
  // #449: o pre-commit que barra os valores sintéticos do estado (core.hooksPath=.githooks, na configuração do repositório; idempotente), ANTES de os gravar
  corre('hooks-git/instalar-hooks.mjs', ['--raiz', raiz], { env });
  let p, ambiente = { ...env };
  try {
    p = perfisDeStack(raiz);
    const { estado, grava } = estadoDaWorktree(raiz, projeto, uniao(p, (x) => x.ambiente?.variaveis_sinteticas));
    Object.assign(ambiente, estado.sinteticas);
    const g = gancho === undefined ? await ganchoDoPerfil(p) : gancho;
    if (g) {
      // depois de um reinício o Windows reserva intervalos novos e a porta gravada pode cair num deles (projeto anterior 50262 em 03/12): com o serviço parado, a porta
      // tem de se poder abrir; senão escolhe-se outra e grava-se. Oráculo: nucleo/testes/porta-teste.test.mjs
      const porta = async () => {
        const n = await garantePorta(estado.porta, { gravar: (x) => { estado.porta = x; grava(); }, aviso: (t) => saida(`suite: ${t}`) });
        if (n === null) throw new Ambiente('nenhuma porta livre fora dos intervalos reservados do Windows (netsh int ipv4 show excludedportrange protocol=tcp) e das portas proibidas do perfil do responsável');
        return n;
      };
      const r = await g({ raiz, projeto, estado, garantePorta: porta, env: ambiente });
      if (r?.problemas?.length) throw new Ambiente(r.problemas.join('\n'));
      Object.assign(ambiente, r?.env ?? {});
    }
  } catch (e) {
    if (e instanceof Ambiente) { for (const l of e.message.split('\n')) saida(`suite: AMBIENTE: ${l}`); return SAIDAS.ambiente; }
    if (e instanceof ErroConfig) { saida(`suite: ${e.message}`); return SAIDAS.uso; }
    throw e;
  }
  // --ci: as dependências e o preflight do PC correm dentro do suite-ci.mjs, só para o que corre aqui
  if (!o.ci || o.soAmbiente) {
    // as dependências do perfil (o .ps1 construía a cache do lock quando faltava): só quando falta uma ligação, como no suite-ci (a cópia de
    // trabalho do responsável pode ter as suas); uma instalação que falha é ambiente (4)
    try { dependencias({ raiz, env: ambiente, saida }); }
    catch (e) {
      if (e instanceof ErroDeps) { saida(`suite: AMBIENTE: as dependências do perfil não se instalaram (${e.message}); corra node forge/motor/cache-deps.mjs --raiz ${raiz}`); return SAIDAS.ambiente; }
      if (e instanceof ErroConfig) { saida(`suite: ${e.message}`); return SAIDAS.uso; }
      throw e;
    }
    let r;
    try { r = await preflight({ raiz, suites: o.suites ? o.suites.split(',').map((x) => x.trim()).filter(Boolean) : undefined, env: ambiente }); }
    catch (e) { if (e instanceof ErroConfig) { saida(`suite: ${e.message}`); return SAIDAS.uso; } throw e; }
    if (r.problemas.length) { for (const x of r.problemas) saida(`preflight AMBIENTE: ${x}`); return SAIDAS.ambiente; }
    Object.assign(ambiente, r.env);
  }
  if (o.soAmbiente) {
    if (o.comando) return comando(o.comando, { env: ambiente, cwd: raiz });
    const nomes = Object.keys(ambiente).filter((k) => ambiente[k] !== env[k]).sort();
    saida(`suite: ambiente pronto (${projeto}${p?.length ? '' : '; sem perfil de stack'}); variáveis: ${nomes.length ? nomes.join(', ') : 'nenhuma'} (os valores não se mostram; use --so-ambiente -- <comando>)`);
    return SAIDAS.verde;
  }
  // #459: a suíte arrancou; os lotes que este HEAD contém deixam de bloquear os outros
  if (completa && !o.continuar) corre('motor/lotes-prontos.mjs', ['suite', '--raiz', raiz], { env });
  if (o.ci) return corre('motor/suite-ci.mjs', ['--raiz', raiz, '--orcamento', String(ORCAMENTO_S), ...(o.continuar ? ['--continuar'] : [])], { env: ambiente, cwd: raiz }).status;
  // P19c-2 (critério 5): sem `dependencias` em nenhum perfil, o executor corre o `prepara` do manifesto antes das suítes
  const args = [o.suites ? '--suites' : '--todas', ...(o.suites ? [o.suites] : []), ...(o.continuar ? ['--continuar'] : []), ...(semDependencias(raiz) ? ['--preparar'] : []), '--orcamento', String(ORCAMENTO_S), '--raiz', raiz];
  const codigo = corre('motor/executor.mjs', args, { env: ambiente, cwd: raiz }).status;
  if (codigo === SAIDAS.incompleto) saida('suite: incompleto (o motor continua a correr). Chame de novo com --continuar; não espere aviso.');
  return codigo;
}

if (ehPrincipal(import.meta.url)) {
  suite(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`suite: ${e.stack ?? e}`); process.exit(1); });
}
