#!/usr/bin/env node
// Entrada da fila de merge (pacote P11; porta do entrada-fila.mjs do projeto anterior, #549). Um merge verificado leva horas e boa parte das NOVA FALHA são de classes
// que um teste barato de ficheiro apanha (listas fechadas e registos, arquitetura e importação, o manifesto). Este filtro corre-as ANTES da corrida longa,
// na junção (a ponta atual do lote + o ticket), em minutos. Nunca substitui o merge verificado: é só um filtro à entrada; a verificação final continua a ser a dele.
//   node forge/motor/entrada-fila.mjs <ticket> <lote> [--raiz <repo>] [--json <ficheiro>]    ensaio avulso: worktree descartável na ponta do lote + merge do ticket
//   node forge/motor/entrada-fila.mjs --replay <pasta de provas> [--raiz <repo>] [--json <ficheiro>]    repete a entrada sobre as provas de merges verificados
// O merge-verificado.mjs chama `entradaFila` (seam `entrada`, mv-seams.mjs) sobre a PRÓPRIA junção de qualquer ticket → lote (`--sem-entrada` salta-a).
// As classes vêm do PERFIL de stack (forge/perfis/<perfil_stack>/perfil.json, campo `entrada_fila`, relativo à pasta do perfil, lido da junção):
//   .json  { versao: 1, orcamento_s, profundidade, max_ficheiros, raizes: [caminhos], apoio_testes: [globs], fixos: [{ classe, quando: [globs], ficheiros: [caminhos] }],
//            grafo?: "<módulo .mjs da pasta do perfil>" }      (caminhos e globs a partir da raiz do repositório)
//   .mjs   exporta `config` (o mesmo objeto) e, opcional, `grafo`.
// O gancho `grafo(raiz, config)` → Map(ficheiro → Set dos ficheiros que o importam) é da linguagem (um gancho do perfil de stack).
// O que corre: (1) as checagens FIXAS de cada classe, quando o ticket toca na zona delas; (2) os testes que o ticket altera; (3) os testes que importam, até
// `profundidade` saltos, o que o ticket altera (as `raizes` de composição não arrastam nada; um salto entre dois ficheiros de `apoio_testes` não conta).
// Acima de `max_ficheiros` ficam os mais próximos. Um teste é um ficheiro de uma unidade do manifesto (a DONA: `ficheiros` de uma `node-test`, `ci_alvos.ficheiros`
// das outras) e corre pelo comando da dona só sobre ele (o dos alvos do ci-matriz); os ids são os da corrida longa (`falhasDeSaida`).
// Veredito: um vermelho que passa a verde à repetição isolada é INTERMITENTE (listado); um que a ponta do lote também tem (lista de falhas conhecidas, ou
// reproduzido lá) é PRÉ-EXISTENTE; o resto é NOVA FALHA e o ticket não entra. «Não correu» é falha: saída que não é 0 nem 1, tempo esgotado, 0 testes passados,
// saída sem resultado legível, formato sem contagem, teste sem dona e checagem fixa em falta nunca contam como limpo.
// Saída: 0 ok; 1 reprovada (ou conflito); 2 erro de uso; 4 ambiente de testes errado (preflight do perfil). Só biblioteca padrão; processos com windowsHide.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lerConfig, lerJson } from '../config.mjs';
import { perfisDoProjeto, unicoCom } from '../perfis-stack.mjs';
import { aLancar, testesDoTap } from './executor.mjs';
import { contagensResumo, lerFormatos } from './formatos.mjs';
import { caminhoDe } from './falhas-conhecidas.mjs';
import { comandoDosAlvos, ficheirosDeGlobs } from './ci-matriz.mjs';
import { prepararDependencias } from './cache-deps.mjs';
import { envIsolado, falhasDeSaida, preflightDoPerfil, regrasDe } from './merge-verificado.mjs';
import { ehPrincipal } from '../principal.mjs';

const PADRAO = { orcamento_s: 900, profundidade: 3, max_ficheiros: 60, raizes: [], apoio_testes: [] };
const curto = (sha) => String(sha).slice(0, 7);
const casa = (f, gs) => gs.some((g) => posix.matchesGlob(f, g));
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true });
class Uso extends Error {}

// ---- configuração (do perfil de stack da pasta `w`) ----
export function validaConfig(c, nome = 'entrada_fila') {
  if (c?.versao !== 1 || !Array.isArray(c.fixos) || c.fixos.some((x) => !x.classe || !Array.isArray(x.quando) || !x.quando.length || !Array.isArray(x.ficheiros) || !x.ficheiros.length)) {
    throw new Error(`${nome}: versao 1 e fixos [{ classe, quando: [glob], ficheiros: [caminho] }] esperados`);
  }
  return { ...PADRAO, ...c };
}
// → null (o projeto não tem entrada: sem forge.config.json, sem perfil ou sem `entrada_fila`) | { config, grafo, origem }; um ficheiro declarado e ilegível lança
export async function lerEntrada(w) {
  let c;
  try { c = lerConfig(w); } catch { return null; }
  const p = unicoCom(perfisDoProjeto(w, { config: c }), 'entrada_fila'); // P19c-2: a entrada é uma por projeto (dois perfis com ela → erro)
  if (!p) return null;
  const { pasta, perfil } = p;
  const f = join(pasta, perfil.entrada_fila), origem = `forge/perfis/${p.nome}/${perfil.entrada_fila}`;
  if (!existsSync(f)) throw new Error(`${origem} não existe (o perfil declara-o em entrada_fila)`);
  if (f.endsWith('.mjs')) { const m = await import(pathToFileURL(f).href); return { config: validaConfig(m.config, origem), grafo: m.grafo ?? null, origem }; }
  const config = validaConfig(lerJson(f, origem), origem);
  const grafo = config.grafo ? (await import(pathToFileURL(join(pasta, config.grafo)).href)).grafo : null;
  return { config, grafo, origem };
}

// ---- seleção ----
// a dona de cada teste: a 1.ª unidade do manifesto que o tem (node-test pelos `ficheiros`; as outras pelos `ci_alvos.ficheiros`), como os alvos do ci-matriz
export function donas(manifesto, raiz) {
  const m = new Map();
  for (const s of manifesto.suites ?? []) {
    const gs = s.tipo === 'node-test' ? s.ficheiros ?? [] : s.ci_alvos?.ficheiros ?? [];
    for (const f of ficheirosDeGlobs(raiz, gs)) if (!m.has(f)) m.set(f, s);
  }
  return m;
}
const palavras = (f) => new Set(f.replace(/\.[^./]+$/, '').split('/').slice(-2).join('/').split(/[\/_.-]/).filter((x) => x && !/^tests?$/.test(x)));
// Os testes que a entrada corre para este diff do ticket (caminhos a partir da raiz): { testes: [{ ficheiro, razao, distancia }], ausentes, truncado }.
export function selecao(ficheiros, { raiz, config, grafo = null, eTeste }) {
  const existe = (f) => existsSync(join(raiz, f)), testes = [], vistos = new Set(), ausentes = [];
  for (const fx of config.fixos) {
    if (!ficheiros.some((f) => casa(f, fx.quando))) continue;
    for (const f of fx.ficheiros) {
      if (!existe(f)) { if (!ausentes.includes(f)) ausentes.push(f); } else if (!vistos.has(f)) { vistos.add(f); testes.push({ ficheiro: f, razao: `fixo: ${fx.classe}`, distancia: 0 }); }
    }
  }
  const alterados = ficheiros.filter(existe);
  // A profundidade conta saltos de importação, mas o salto entre dois ficheiros de apoio aos testes não conta (um teste que usa o módulo através de um apoio
  // entra com a profundidade de um que o importa); a ordem do corte usa os saltos reais (`distancia`).
  const dist = new Map(), niveis = [[]], raizes = new Set(config.raizes), rev = alterados.length && grafo ? grafo(raiz, config) : new Map();
  const apoio = (f) => casa(f, config.apoio_testes);
  for (const f of alterados) { dist.set(f, { d: 0, saltos: 0, origem: f }); niveis[0].push(f); }
  for (let d = 0; d <= config.profundidade; d++) {
    for (let i = 0; i < (niveis[d]?.length ?? 0); i++) { // o nível cresce enquanto há saltos grátis
      const f = niveis[d][i], cur = dist.get(f);
      if (cur.d !== d) continue; // entrada velha: o ficheiro chegou mais perto por outro lado
      for (const imp of rev.get(f) ?? []) {
        const nd = d + (apoio(imp) && apoio(f) ? 0 : 1), ja = dist.get(imp);
        if (nd > config.profundidade || raizes.has(imp)) continue;
        if (ja && nd >= ja.d) { if (cur.saltos + 1 < ja.saltos) Object.assign(ja, { saltos: cur.saltos + 1, origem: cur.origem, via: f }); continue; }
        const relato = ja && ja.saltos <= cur.saltos + 1 ? ja : { saltos: cur.saltos + 1, origem: cur.origem, via: f };
        dist.set(imp, { d: nd, saltos: relato.saltos, origem: relato.origem, via: relato.via });
        (niveis[nd] ??= []).push(imp);
      }
    }
  }
  // Com o corte: mais perto, depois o teste com o nome de um módulo alterado (`test_fabrica_pedido` para .../fabrica/criador), depois o nome. Determinística.
  const afim = (teste, origem) => { const t = palavras(teste); return [...palavras(origem)].some((x) => t.has(x)) ? 0 : 1; };
  const candidatos = [...dist].filter(([f]) => eTeste(f) && !vistos.has(f))
    .map(([f, x]) => ({ ficheiro: f, distancia: x.saltos, afinidade: afim(f, x.origem), razao: x.saltos === 0 ? 'alterado pelo ticket' : `importa ${x.origem}${x.saltos > 1 ? ` (${x.saltos} saltos, por ${x.via})` : ''}` }))
    .sort((a, b) => a.distancia - b.distancia || a.afinidade - b.afinidade || (a.ficheiro < b.ficheiro ? -1 : 1));
  const truncado = candidatos.length > config.max_ficheiros;
  testes.push(...candidatos.slice(0, config.max_ficheiros).map(({ afinidade, ...resto }) => resto));
  return { testes, ausentes, truncado };
}

// ---- executar ----
function correrReal({ comando, cwd, env, timeout_s }) {
  return new Promise((ok) => {
    let l;
    try { l = aLancar(comando, env, cwd); } catch (e) { ok({ codigo: null, texto: e.message }); return; }
    const p = spawn(l.exe, l.args, { cwd, env, shell: l.shell, windowsHide: true });
    let texto = '', timeout = false;
    const junta = (b) => { texto += b; if (texto.length > 8e6) texto = texto.slice(-4e6); };
    p.stdout.on('data', junta); p.stderr.on('data', junta);
    const t = setTimeout(() => { timeout = true; if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }); else p.kill('SIGKILL'); }, timeout_s * 1000);
    p.on('error', (e) => { clearTimeout(t); ok({ codigo: null, texto: `${texto}\n${e.message}` }); });
    p.on('close', (codigo) => { clearTimeout(t); ok({ codigo, timeout, texto }); });
  });
}
function worktreeReal(raiz, sha) {
  const dir = mkdtempSync(join(tmpdir(), 'entrada-'));
  rmSync(dir, { recursive: true, force: true }); // o git cria a pasta
  const r = git(raiz, 'worktree', 'add', '--detach', '-q', dir, sha);
  if (r.status !== 0) throw new Uso(`git worktree add ${curto(sha)}: ${(r.stderr || r.stdout).trim()}`);
  return { dir, limpa: () => { rmSync(dir, { recursive: true, force: true }); git(raiz, 'worktree', 'prune'); } };
}
// a worktree da ponta do lote onde um vermelho se reproduz, com as dependências do perfil (senão uma checagem que as precisa falharia lá pelo mesmo id e seria absolvida)
function worktreeDoLote(raiz, sha, saida) {
  const x = worktreeReal(raiz, sha);
  try { prepararDependencias(x.dir, { escrever: saida, erro: saida }); } catch (e) { saida(`entrada-fila: dependências da ponta do lote: ${e.message}`); }
  return x;
}

// os formatos do perfil da worktree (P19a); um perfil ilegível conta como nenhum (sem formato legível a corrida é «não correu», nunca verde)
const formatosDe = (w) => { try { return lerFormatos(w).formatos; } catch { return {}; } };
// «não correu» (nc) ou os ids vermelhos; nunca «verde» sem pelo menos um teste passado. `formatos` = os do perfil (formatos.mjs)
export function lerResultado(dona, r, formatos = {}) {
  if (r.timeout) return { nc: 'excedeu o orçamento de tempo' };
  const formato = dona.tipo === 'node-test' ? 'tap' : dona.formato ?? 'codigo', texto = r.texto ?? '';
  const passou = formato === 'tap' ? testesDoTap(texto).filter((t) => t.estado === 'pass').length : formatos[formato] ? contagensResumo(formatos[formato], texto).pass : null;
  if (formato === 'tap' && !testesDoTap(texto).length) return { nc: `saída ${r.codigo} sem resultado TAP` };
  if (passou === null || passou === undefined) return { nc: `saída ${r.codigo} sem contagem legível (formato ${formato})` };
  if (r.codigo === 0) return passou > 0 ? { passou, vermelhos: [] } : { nc: 'saída 0, mas 0 testes passados' };
  const ids = falhasDeSaida({ formato, nome: dona.nome }, texto, formatos).filter((id) => !id.startsWith('unidade:'));
  if (r.codigo === 1) return ids.length ? { passou, vermelhos: ids } : { nc: 'saída 1 sem nenhum teste vermelho legível' };
  return { nc: `saída ${r.codigo}${texto.trim() ? `: ${(texto.trim().split(/\r?\n/).at(-1) ?? '').slice(0, 160)}` : ''}` };
}
// a repetição isolada de um vermelho: num formato com `id_alvo` (perfil, P19a) o id é um caminho (relativo à dona → a partir da raiz) e corre sozinho; nos
// outros o id não é um caminho e repetem-se os mesmos ficheiros
const alvosDaRepeticao = (dona, ids, fs, formatos = {}) => (dona.tipo !== 'node-test' && formatos[dona.formato]?.id_alvo ? ids.map((id) => (dona.ci_alvos?.relativo_a ? `${dona.ci_alvos.relativo_a.replace(/\/$/, '')}/${id}` : id)) : fs);
function conhecidasDe(raiz, A) {
  try { const r = git(raiz, 'show', `${A}:${caminhoDe(raiz)}`); return new Set(JSON.parse(r.stdout).falhas.map((f) => f.teste)); } catch { return new Set(); } // a lista estragada é recusada pelo merge verificado
}
const ficheirosDoTicket = (raiz, A, B) => {
  const mb = git(raiz, 'merge-base', A, B), d = git(raiz, 'diff', '--name-only', '--no-renames', '-z', mb.stdout.trim(), B);
  if (mb.status !== 0 || d.status !== 0) throw new Uso(`sem diff do ticket contra a ponta do lote: ${(mb.stderr || d.stderr).trim()}`);
  return d.stdout.split('\0').filter(Boolean);
};
const manifestoDe = (w) => lerJson(join(w, lerConfig(w).manifesto.suites), 'manifesto das suítes');

// `w`: a junção (worktree com a ponta do lote A e o ticket B já juntos). Devolve { estado: 'ok'|'FAIL', aplica, motivo, selecao, vermelhos, intermitentes, nao_correu, duracao_s }.
// `entrada` (a configuração já lida) e `tolerarAusentes` só para medir o passado (replay): a configuração de hoje sobre uma junção antiga.
export async function entradaFila({ raiz, w, A, B, ficheiros = null, saida = (l) => console.log(l), correr = correrReal, worktreeEm = (sha) => worktreeDoLote(raiz, sha, saida), conhecidas = null, entrada: dada = null, tolerarAusentes = false, env: envPreflight = {} }) {
  const t0 = Date.now(), seg = () => Math.round((Date.now() - t0) / 100) / 10;
  let e, manifesto;
  try { e = dada ?? await lerEntrada(w); } catch (x) { saida(`entrada-fila: NÃO CORREU: ${x.message}`); return { estado: 'FAIL', aplica: true, motivo: x.message, nao_correu: [x.message] }; }
  if (!e) { saida('entrada-fila: o perfil de stack desta junção não declara entrada_fila: a entrada não se aplica'); return { estado: 'ok', aplica: false }; }
  try { manifesto = manifestoDe(w); } catch (x) { saida(`entrada-fila: NÃO CORREU: ${x.message}`); return { estado: 'FAIL', aplica: true, motivo: x.message, nao_correu: [x.message] }; }
  const config = e.config, dona = donas(manifesto, w);
  ficheiros ??= ficheirosDoTicket(raiz, A, B);
  saida(`entrada-fila: ticket ${curto(B)} contra a ponta do lote ${curto(A)}; ${ficheiros.length} ficheiro(s) no diff do ticket`);
  const sel = selecao(ficheiros, { raiz: w, config, grafo: e.grafo, eTeste: (f) => dona.has(f) }), resumo = { testes: sel.testes.length, truncado: sel.truncado };
  const falha = (nc, vermelhos = [], intermitentes = []) => ({ estado: 'FAIL', aplica: true, selecao: resumo, vermelhos, intermitentes, nao_correu: nc, duracao_s: seg() });
  const semDona = sel.testes.filter((s) => !dona.has(s.ficheiro)).map((s) => s.ficheiro); // uma checagem fixa que nenhuma unidade corre
  if (sel.ausentes.length && tolerarAusentes) saida(`entrada-fila: (replay) ainda não existiam nesta junção: ${sel.ausentes.join(', ')}`);
  else if (sel.ausentes.length || semDona.length) {
    const m = sel.ausentes.length ? `a checagem fixa já não existe na junção: ${sel.ausentes.join(', ')}` : `a checagem fixa não é de nenhuma unidade do manifesto: ${semDona.join(', ')}`;
    saida(`entrada-fila: NÃO CORREU: ${m}`); saida(`entrada-fila: REPROVADA: atualize ${e.origem} (ou reponha o teste); uma checagem que não correu nunca conta como limpa`);
    return falha([m]);
  }
  const testes = sel.testes.filter((s) => dona.has(s.ficheiro));
  if (!testes.length) { saida('entrada-fila: nada a verificar (o diff do ticket não toca em nenhuma classe nem em testes)'); return { estado: 'ok', aplica: true, selecao: resumo, vermelhos: [], intermitentes: [], nao_correu: [], duracao_s: seg() }; }
  saida(`entrada-fila: ${testes.length} teste(s)${sel.truncado ? ` (CORTADO a ${config.max_ficheiros} importadores: ficaram os mais próximos)` : ''}`);
  for (const s of testes) saida(`  ${s.ficheiro}  [${s.razao}]`);

  // um grupo por dona, pela ordem do manifesto
  const grupos = (manifesto.suites ?? []).map((s) => [s, testes.filter((t) => dona.get(t.ficheiro) === s).map((t) => t.ficheiro)]).filter(([, fs]) => fs.length);
  // P19 (seguimento do P11): o `env` que o preflight do perfil devolveu para a junção (ex.: o interpretador do lock) entra em TODAS as corridas da entrada,
  // também na ponta do lote; sem ele uma dona que precise desse ambiente dava «não correu»
  const envDe = (cwd, s) => { let e; try { e = envIsolado(cwd, s); } catch { e = envIsolado(w, s); } return { ...e, ...envPreflight }; }; // a ponta do lote sem manifesto legível: o ambiente da junção
  const corrida = (s, cwd, alvos) => correr({ dona: s, alvos, comando: comandoDosAlvos(s, alvos), cwd, env: envDe(cwd, s), timeout_s: config.orcamento_s });
  const nc = [], pendentes = []; // [dona, id, ficheiros] vermelhos na junção
  for (const [s, fs] of grupos) {
    const r = lerResultado(s, await corrida(s, w, fs), formatosDe(w));
    if (r.nc) { nc.push(`${s.nome}: ${r.nc}`); saida(`entrada-fila: NÃO CORREU (${s.nome}): ${r.nc}`); } else for (const id of r.vermelhos) pendentes.push([s, id, fs]);
  }
  // repetição isolada (um vermelho que passa à segunda é intermitência, não regressão)
  const intermitentes = [], emDuvida = [];
  for (const [s, fs] of grupos) {
    const meus = pendentes.filter(([d]) => d === s);
    if (!meus.length) continue;
    const r = lerResultado(s, await corrida(s, w, alvosDaRepeticao(s, meus.map(([, id]) => id), fs, formatosDe(w))), formatosDe(w));
    const ainda = r.nc ? new Set(meus.map(([, id]) => id)) : new Set(r.vermelhos);
    for (const m of meus) { if (ainda.has(m[1])) emDuvida.push(m); else { intermitentes.push(m[1]); saida(`INTERMITENTE ${m[1]}: vermelho na junção, verde à repetição isolada; não reprova`); } }
  }
  // o que a ponta do lote também tem é pré-existente: a lista de falhas conhecidas, ou a mesma corrida lá
  const lista = conhecidas ?? conhecidasDe(raiz, A), porReproduzir = emDuvida.filter(([, id]) => !lista.has(id)), noLote = new Set();
  if (porReproduzir.length) {
    const wl = worktreeEm(A);
    try {
      for (const [s, fs] of grupos) {
        const meus = porReproduzir.filter(([d]) => d === s);
        if (!meus.length) continue;
        const r = lerResultado(s, await corrida(s, wl.dir, alvosDaRepeticao(s, meus.map(([, id]) => id), fs, formatosDe(w))), formatosDe(w));
        for (const id of r.vermelhos ?? []) noLote.add(id); // uma corrida que não correu no lote (ficheiro novo do ticket) nunca absolve
      }
    } finally { wl.limpa?.(); }
  }
  const vermelhos = [];
  for (const [, id] of emDuvida) {
    if (lista.has(id)) { vermelhos.push({ id, classe: 'pre-existente', prova: 'lista' }); saida(`PRÉ-EXISTENTE ${id} (lista de falhas conhecidas)`); }
    else if (noLote.has(id)) { vermelhos.push({ id, classe: 'pre-existente', prova: 'reproduzida na ponta do lote' }); saida(`PRÉ-EXISTENTE ${id} (reproduzida na ponta do lote ${curto(A)})`); }
    else { vermelhos.push({ id, classe: 'nova' }); saida(`NOVA FALHA ${id}: falha na junção e passa na ponta do lote ${curto(A)}`); }
  }
  const novas = vermelhos.filter((v) => v.classe === 'nova');
  if (novas.length || nc.length) {
    saida(`entrada-fila: REPROVADA em ${seg()} s: ${novas.length} NOVA(S) FALHA(S)${nc.length ? `, ${nc.length} checagem(ns) que NÃO CORRERAM` : ''}; o ticket volta ao implementador com este vermelho e a corrida longa não arranca`);
    return falha(nc, vermelhos, intermitentes);
  }
  saida(`entrada-fila: VERDE em ${seg()} s (${vermelhos.length} pré-existente(s), ${intermitentes.length} intermitente(s))`);
  return { estado: 'ok', aplica: true, selecao: resumo, vermelhos, intermitentes, nao_correu: [], duracao_s: seg() };
}

// Seam do merge verificado: as unidades que a entrada pode correr nesta junção (o merge verificado prepara-lhes as dependências e o preflight no modo CI,
// porque os testes da entrada correm no PC); sem entrada no perfil, nenhuma.
export function blocosComNode(w) {
  try {
    if (!perfisDoProjeto(w, { validar: false }).some((p) => p.perfil.entrada_fila)) return [];
    return manifestoDe(w).suites.filter((s) => s.tipo === 'node-test' || s.ci_alvos).map((s) => s.nome);
  } catch { return []; }
}

// ---- ensaio avulso e replay ----
async function preparaAmbiente(w) { // as dependências do perfil e o preflight do perfil (saída 4 se o ambiente estiver errado)
  prepararDependencias(w, { escrever: () => {}, erro: (l) => process.stderr.write(`${l}\n`) });
  const f = await preflightDoPerfil(w);
  if (!f) return;
  const r = await f({ raiz: w, suites: blocosComNode(w), manifesto: manifestoDe(w) });
  if (r?.problemas?.length) throw Object.assign(new Error(`o preflight do ambiente de testes falhou:\n${r.problemas.join('\n')}`), { ambiente: true });
  Object.assign(process.env, r?.env ?? {});
}
export async function ensaio(raiz, ticket, lote, saida = (l) => console.log(l), opcoes = {}) {
  const rev = (ref) => { const r = git(raiz, 'rev-parse', '--verify', `${ref}^{commit}`); if (r.status !== 0) throw new Uso(`${ref} não existe`); return r.stdout.trim(); };
  const A = rev(lote), B = rev(ticket), j = worktreeReal(raiz, A);
  try {
    const m = git(j.dir, '-c', 'user.name=entrada-fila', '-c', 'user.email=entrada-fila@local', 'merge', '--no-edit', '-q', B);
    if (m.status !== 0) {
      const f = git(j.dir, 'diff', '--name-only', '--diff-filter=U').stdout.split(/\r?\n/).filter(Boolean);
      saida(`entrada-fila: CONFLITO ao juntar ${ticket} (${curto(B)}) na ponta do lote ${curto(A)}: ${f.join(', ') || (m.stderr || m.stdout).trim()}`);
      return { estado: 'FAIL', aplica: true, motivo: 'conflito', conflitos: f };
    }
    if (!opcoes.correr) await preparaAmbiente(j.dir);
    return await entradaFila({ raiz, w: j.dir, A, B, saida, ...opcoes });
  } finally { j.limpa(); }
}
// as provas de merges verificados (<id>.json): a entrada de HOJE sobre cada (destino, origem) e o que ela teria apanhado das NOVA FALHA da prova
export async function replay(raiz, pasta, saida = (l) => console.log(l), opcoes = {}) {
  const linhas = [], R = regrasDe(lerConfig(raiz)), entrada = opcoes.entrada ?? await lerEntrada(raiz);
  if (!entrada) throw new Uso(`o perfil de stack de ${raiz} não declara entrada_fila: nada a repetir`);
  for (const n of readdirSync(pasta).filter((x) => /^[0-9a-f]{7}-[0-9a-f]{7}\.json$/.test(x)).sort()) {
    const p = JSON.parse(readFileSync(join(pasta, n), 'utf8'));
    if (p.conflitos?.length || !p.origem?.sha || !p.destino?.sha || p.parado || R.eLote(p.origem.ref ?? '') || R.ePrincipal(p.origem.ref ?? '')) continue; // a entrada é só ticket → lote
    const novas = (p.falhas ?? []).filter((f) => f.classe === 'nova').map((f) => f.id);
    if (git(raiz, 'cat-file', '-e', `${p.origem.sha}^{commit}`).status !== 0 || git(raiz, 'cat-file', '-e', `${p.destino.sha}^{commit}`).status !== 0) { linhas.push({ id: n.slice(0, -5), real: novas, estado: 'commit em falta', apanhadas: [] }); continue; }
    const log = [], r = await ensaio(raiz, p.origem.sha, p.destino.sha, (l) => log.push(l), { tolerarAusentes: true, ...opcoes, entrada });
    const ids = new Set((r.vermelhos ?? []).filter((v) => v.classe === 'nova').map((v) => v.id));
    linhas.push({ id: n.slice(0, -5), origem: p.origem.ref, destino: p.destino.ref, real: novas, estado: r.estado, selecao: r.selecao, duracao_s: r.duracao_s, apanhadas: novas.filter((x) => ids.has(x)), entrada_nova: [...ids], nao_correu: r.nao_correu ?? [], log: log.join('\n') });
    saida(`replay ${n.slice(0, -5)}: real ${novas.length ? `${novas.length} NOVA` : 'VERDE'}; entrada ${r.estado} em ${r.duracao_s ?? '?'} s; apanhadas ${linhas.at(-1).apanhadas.length}/${novas.length}`);
  }
  return linhas;
}

if (ehPrincipal(import.meta.url)) {
  const a = process.argv.slice(2), valor = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const raiz = valor('--raiz') ? resolve(valor('--raiz')) : git(process.cwd(), 'rev-parse', '--show-toplevel').stdout.trim(), json = valor('--json');
  const pos = a.filter((x, i) => !x.startsWith('--') && !['--raiz', '--json', '--replay'].includes(a[i - 1]));
  (async () => {
    if (valor('--replay')) {
      const linhas = await replay(raiz, resolve(valor('--replay')));
      if (json) writeFileSync(json, JSON.stringify(linhas, null, 1));
      return linhas.some((l) => l.estado !== 'ok' && l.real.length === 0 && l.estado !== 'commit em falta') ? 1 : 0;
    }
    if (pos.length !== 2) throw new Uso('uso: entrada-fila.mjs <ticket> <lote> [--raiz <repo>] [--json <f>] | --replay <pasta de provas>');
    const r = await ensaio(raiz, pos[0], pos[1]);
    if (json) { mkdirSync(dirname(resolve(json)), { recursive: true }); writeFileSync(json, JSON.stringify(r, null, 1)); }
    return r.estado === 'ok' ? 0 : 1;
  })().then((c) => { process.exitCode = c; }, (e) => { console.error(`entrada-fila: ${e instanceof Uso || e.ambiente ? e.message : e.stack}`); process.exitCode = e.ambiente ? 4 : 2; });
}
