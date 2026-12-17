#!/usr/bin/env node
// A suíte COMPLETA do fecho de um lote na CI (pacote P13; porta do suite-ci.mjs do projeto anterior em versão anterior, #626; o `--ci` do suite.mjs, P14a). O merge verificado
// já corre as suítes na CI (mv-ci.mjs): aqui o mesmo executor corre TODAS as unidades do manifesto no workflow da suíte e, no PC, só o complemento
// obrigatório (`<unidade>@windows` dos `ci_excluir`, `<grupo>@windows` dos ficheiros de teste que saltam no Linux) mais o que a CI não consegue correr
// (`so_local`, unidades cujo job nunca correu o comando). O resultado fica em .forge/resultados/ci-<run>.json (formato do executor).
//   node forge/motor/suite-ci.mjs [--continuar] [--orcamento <s>] [--raiz <dir>]
// (projeto anterior #632) o mesmo mecanismo (motor destacado, estado em .forge/ci-suite/, saída 3 + --continuar) serve o testes-ci (P13b), que corre só os ALVOS que o
// implementador escolheu (`--alvos-json`, `--suites`): sobre a branch dele, já empurrada, sem ramo `junta-`, e sem nunca cair para o PC (um job que não correu
// sai com 4). O estado fica numa chave própria (HEAD + alvos), por isso um pedido diferente no mesmo HEAD não se confunde com este.
// A chamada não espera mais de `orcamento` s (420 por omissão: cabe nos 10 min de uma ferramenta): a CI corre num MOTOR destacado que grava o estado em
// .forge/ci-suite/<sha12>.json; enquanto o motor corre a saída é 3 e repete-se com --continuar (sem aviso a esperar).
// Saída: 0 verde; 1 falha; 2 erro de uso (árvore suja, argumento, CI impossível aqui); 3 incompleto; 4 ambiente (dependências ou preflight do PC).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PREFIXO_ALVOS, donasDosAlvos, lerProjeto } from './ci-matriz.mjs';
import { alvosDoPerfil, prepararDependencias } from './cache-deps.mjs';
import { executa } from './executor.mjs';
import { ciViavel, complementosLocais, executaCi } from './mv-ci.mjs';
import { ehPrincipal } from '../principal.mjs';

class Uso extends Error {}
class Ambiente extends Error {}
const AQUI = dirname(fileURLToPath(import.meta.url));
const ORCAMENTO_S = 420, VIVO_MS = 180000, ARRANQUE_MS = 60000, BATIMENTO_MS = 15000;
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
const gitOk = (cwd, ...a) => { const r = git(cwd, ...a); if (r.status !== 0) throw new Uso(`git ${a.join(' ')}: ${(r.stderr || r.stdout).trim()}`); return r.stdout.trim(); };
const pidVivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const ler = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const grava = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(o, null, 1)); };

// todas as unidades do manifesto + o complemento do PC (mesma regra do merge verificado)
export function selecao(w) {
  const nomes = lerProjeto(w).manifesto.suites.map((s) => s.nome);
  return [...new Set([...nomes, ...complementosLocais(w, nomes.flatMap((n) => [n, `${n}@windows`])).map((c) => c.nome)])];
}

// `alvos` (projeto anterior #632): o estado e o log levam um hash do pedido (os alvos e as unidades), para dois pedidos diferentes no mesmo HEAD correrem em paralelo
const chaveDe = (sha, o) => `${sha.slice(0, 12)}${o.alvos ? `-${createHash('sha1').update(`${o.alvos}\0${(o.suites ?? []).join(',')}`).digest('hex').slice(0, 8)}` : ''}`;
const caminhos = (raiz, sha, o = {}) => ({ estado: join(raiz, '.forge', 'ci-suite', `${chaveDe(sha, o)}.json`), log: join(raiz, '.forge', 'ci-suite', `${chaveDe(sha, o)}.log`) });
// as unidades sintéticas que os alvos pedem (`alvos-<dona>`, o `--alvos` do ci-matriz.mjs) e o formato de cada uma (o da dona; `tap` numa `node-test`)
export function sinteticasDe(alvos, raiz) {
  const a = JSON.parse(alvos);
  if (!a.ficheiros?.length) return {}; // `{}`: o pedido só de unidades
  try {
    return Object.fromEntries(donasDosAlvos(lerProjeto(raiz).manifesto, a, raiz).map(({ dona }) => [`${PREFIXO_ALVOS}${dona.nome}`, dona.tipo === 'node-test' ? 'tap' : dona.formato]));
  } catch (e) { throw new Uso(e.message); }
}

function lerArgs(argv) {
  const o = { raiz: null, continuar: false, orcamento: ORCAMENTO_S, motor: false, suites: null, alvos: null, ramo: null };
  const valor = (i, n) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Uso(`${n} precisa de um valor`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--raiz') o.raiz = resolve(valor(i++, a));
    else if (a === '--continuar') o.continuar = true;
    else if (a === '--orcamento') { o.orcamento = +valor(i++, a); if (!(o.orcamento > 0)) throw new Uso('--orcamento: segundos > 0'); }
    else if (a === '--motor-interno') o.motor = true;
    else if (a === '--suites') o.suites = valor(i++, a).split(',').filter(Boolean);
    else if (a === '--alvos-json') o.alvos = valor(i++, a);
    else if (a === '--ramo') o.ramo = valor(i++, a);
    else throw new Uso(`argumento desconhecido: ${a}`);
  }
  o.raiz = o.raiz ?? gitOk(process.cwd(), 'rev-parse', '--show-toplevel');
  return o;
}

// um motor «vivo»: o pid existe e o batimento é recente (ou acabou de ser lançado e ainda não escreveu o pid)
function motorVivo(e, agora = Date.now()) {
  if (!e || e.estado !== 'em_curso') return false;
  if (!e.pid) return agora - Date.parse(e.lancado) < ARRANQUE_MS;
  return pidVivo(e.pid) && agora - Date.parse(e.batimento ?? e.lancado) < VIVO_MS;
}

function lancaDestacado({ raiz, suites, log, alvos = null, ramo = null }) {
  const fd = openSync(log, 'a');
  const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--motor-interno', '--raiz', raiz, '--suites', suites.join(','), ...(alvos ? ['--alvos-json', alvos, '--ramo', ramo] : [])], { cwd: AQUI, stdio: ['ignore', fd, fd], detached: true, windowsHide: true });
  p.unref(); closeSync(fd);
}

// as dependências e o preflight do PC só para o que vai correr aqui (o complemento e o que volta ao executor local); falhou → saída 4. As dependências
// só se instalam quando falta uma ligação (a cópia de trabalho do responsável pode ter as suas); o preflight é o do núcleo + o gancho do perfil de stack
// (P14a, forge/motor/preflight.mjs), e o ambiente que o gancho devolve entra no do complemento
async function preparaLocal(w, suites) {
  if (alvosDoPerfil(w).alvos.some((a) => !existsSync(a.ligacao))) {
    try { prepararDependencias(w); } catch (e) { throw new Ambiente(`cache-deps falhou: ${e.message}`); }
  }
  const { manifesto } = lerProjeto(w);
  if (!manifesto.ambiente?.length) return;
  const r = await (await import('./preflight.mjs')).preflight({ raiz: w, suites, manifesto });
  if (r.problemas.length) throw new Ambiente(`o preflight do ambiente de testes falhou:\n${r.problemas.map((p) => `preflight AMBIENTE: ${p}`).join('\n')}`);
  Object.assign(process.env, r.env);
}

// ---- o motor: corre a CI + o complemento e grava o resultado final no estado ----
export async function motor(o, { ci = executaCi, executaLocal = executa, ambienteDe = null, ...opcoes } = {}) {
  const { raiz } = o, sha = gitOk(raiz, 'rev-parse', 'HEAD'), { estado: fe, log } = caminhos(raiz, sha, o);
  const suites = o.suites ?? selecao(raiz), inicio = Date.now();
  const atual = () => ler(fe) ?? {};
  const bat = () => grava(fe, { ...atual(), estado: 'em_curso', pid: process.pid, batimento: new Date().toISOString() });
  bat();
  const t = setInterval(bat, BATIMENTO_MS); t.unref();
  const escreve = (l) => { try { appendFileSync(log, `${l}\n`); } catch { /* sem log, o estado continua a valer */ } };
  let codigo;
  try {
    const env = ambienteDe ?? (await import('./merge-verificado.mjs')).envIsolado;
    // com alvos nada volta ao PC (nem dependências nem preflight): um job que não chegou a correr o comando sai com 4, com a mensagem (o executaCi sai antes de
    // preparar o PC; os falsos daqui são a 2.ª guarda)
    const dosAlvos = o.alvos ? { direto: { ramo: o.ramo, commit: sha, entradas: [`alvos=${o.alvos}`], sinteticas: sinteticasDe(o.alvos, raiz) }, forcado: true, executaLocal: async () => 4, preparaLocal: async () => {} } : { executaLocal, preparaLocal };
    codigo = await ci(['--suites', suites.join(','), '--raiz', raiz], { saida: escreve, complementoEnv: (w, su) => env(w, su), ...dosAlvos, ...opcoes });
  } catch (e) {
    escreve(`suite-ci: ${e instanceof Ambiente ? 'AMBIENTE: ' : ''}${e.message}`);
    codigo = e instanceof Ambiente ? 4 : 1;
  }
  clearInterval(t);
  let resultado = null;
  const pasta = join(raiz, '.forge', 'resultados');
  const novo = existsSync(pasta) ? readdirSync(pasta).filter((n) => /^ci-.*\.json$/.test(n)).map((n) => join(pasta, n)).filter((f) => statSync(f).mtimeMs >= inicio - 1000).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] : null;
  if (novo) {
    const r = ler(novo), porSuite = {};
    for (const u of r.unidades ?? []) porSuite[u.suite] = { estado: u.estado, pass: u.pass, fail: u.fail, skip: u.skip };
    grava(novo, { ...r, sha, arvore: 'limpa', modo: 'ci', suites: porSuite, fim: new Date().toISOString() });
    resultado = novo;
  }
  grava(fe, { ...atual(), estado: 'acabou', codigo, resultado, fim: new Date().toISOString() });
  return codigo;
}

function resumo(e, saida) {
  const r = e.resultado ? ler(e.resultado) : null;
  if (!r) { saida(`suite-ci: saída ${e.codigo} sem resultado (${e.codigo === 4 ? 'ambiente' : 'ver o log'})`); return; }
  const us = r.unidades ?? [], mau = us.filter((u) => u.estado !== 'pass');
  for (const u of mau) saida(`  ${u.estado.toUpperCase()} ${u.suite}: ${u.fail ?? '?'} falhas${u.tap ? ` (${u.tap})` : ''}`);
  for (const u of us) for (const f of u.flakies ?? []) saida(`FLAKY ${f.estado} (#${f.numero}) ${u.suite}: ${f.teste}`);
  const ci = r.ci;
  saida(`suite-ci: ${us.length} unidades, ${us.length - mau.length} pass, ${mau.length} com falha, limite ou erro${ci ? `; CI run ${ci.run} (${Math.round(ci.parede_s / 60)} min de parede, ${ci.minutos_jobs} min de jobs) ${ci.url}` : '; sem CI (tudo no executor local)'} → ${e.resultado}`);
}

// ---- a chamada ----
export async function suiteCi(argv, { saida = (l) => console.log(l), lancaMotor = lancaDestacado, viavel = ciViavel, dorme = (ms) => new Promise((r) => setTimeout(r, ms)), resumo: resume = resumo } = {}) {
  const o = lerArgs(argv), { raiz } = o;
  const sha = gitOk(raiz, 'rev-parse', 'HEAD');
  if (o.alvos) { // (projeto anterior #632) a CI despacha a branch do implementador, por isso o HEAD tem de estar lá
    o.suites = [...new Set([...(o.suites ?? []), ...Object.keys(sinteticasDe(o.alvos, raiz))])]; // unidades do manifesto pedidas + as dos alvos; a mesma lista entra na chave e no motor
    o.ramo = gitOk(raiz, 'rev-parse', '--abbrev-ref', 'HEAD');
    if (o.ramo === 'HEAD') throw new Uso('HEAD solto (sem branch): a CI despacha a branch; faça checkout da branch do ticket');
    const remoto = git(raiz, 'ls-remote', 'origin', `refs/heads/${o.ramo}`).stdout.split(/\s/)[0];
    if (remoto !== sha) throw new Uso(`a branch ${o.ramo} não está empurrada neste HEAD (${sha.slice(0, 7)}; no origin: ${remoto ? remoto.slice(0, 7) : 'não existe'}): faça \`git push origin ${o.ramo}\` e repita (a CI testa o commit empurrado, não a árvore)`);
  }
  const sujo = git(raiz, 'status', '--porcelain', '--untracked-files=no').stdout.trim();
  if (sujo) throw new Uso(`a árvore tem alterações por commitar (a CI testa o commit empurrado, não a árvore):\n${sujo.split('\n').slice(0, 5).join('\n')}`);
  const c = caminhos(raiz, sha, o);
  mkdirSync(dirname(c.estado), { recursive: true });
  let e = ler(c.estado);
  const vivo = motorVivo(e);
  if (!vivo && !(e?.estado === 'acabou' && o.continuar)) { // o --continuar de uma corrida acabada só mostra o resultado; sem corrida viva, lança-se uma nova
    const semCi = viavel(raiz); // o origin tem de ser o GitHub e o gh tem de estar autenticado; senão a suíte da CI não tem onde correr (e nunca cai em silêncio para horas no PC)
    if (semCi) throw new Uso(`--ci: a CI não pode correr aqui (${semCi})`);
    if (o.continuar) saida('suite-ci: aviso: sem corrida em curso para este HEAD; a arrancar uma nova (a CI volta a ser despachada)');
    if (e) { try { renameSync(c.estado, `${c.estado}.ant`); } catch { /* já não existe */ } }
    grava(c.estado, { estado: 'em_curso', lancado: new Date().toISOString(), sha, pid: null, ...(o.alvos ? { alvos: o.alvos, suites: o.suites } : {}) }); // com alvos, o estado guarda o pedido (o --continuar do testes-ci retoma-o)
    await lancaMotor({ raiz, suites: o.alvos ? o.suites : selecao(raiz), log: c.log, alvos: o.alvos, ramo: o.ramo });
    saida(`suite-ci: motor lançado (${sha.slice(0, 7)}); estado ${c.estado}`);
  } else if (vivo) saida(`suite-ci: o motor deste HEAD já corre (pid ${e.pid ?? '?'}); a ligar-me a ele`);
  const ate = Date.now() + o.orcamento * 1000;
  for (;;) {
    e = ler(c.estado);
    if (e?.estado === 'acabou') { resume(e, saida, { raiz, alvos: o.alvos, log: c.log }); return e.codigo; }
    if (e && !motorVivo(e)) break;
    if (Date.now() >= ate) break;
    await dorme(Math.min(1000, Math.max(5, o.orcamento * 100)));
  }
  const cauda = existsSync(c.log) ? readFileSync(c.log, 'utf8').split(/\r?\n/).filter(Boolean).slice(-3) : [];
  for (const l of cauda) saida(`  ${l}`);
  e = ler(c.estado);
  const quem = o.alvos ? 'testes-ci' : 'suite-ci';
  saida(e && motorVivo(e) ? `${quem}: incompleto (a CI${o.alvos ? '' : ' e o complemento'} continua${o.alvos ? '' : 'm'} a correr). Chame de novo com --continuar; não espere aviso.`
    : `${quem}: o motor morreu antes de acabar. Chame de novo com --continuar para arrancar uma corrida nova.`);
  return 3;
}

if (ehPrincipal(import.meta.url)) {
  const argv = process.argv.slice(2);
  (async () => {
    if (argv.includes('--motor-interno')) return motor(lerArgs(argv));
    return suiteCi(argv);
  })().then((c) => process.exit(c), (e) => { console.error(`suite-ci: ${e instanceof Uso ? e.message : e.stack}`); process.exit(e instanceof Uso ? 2 : 1); });
}
