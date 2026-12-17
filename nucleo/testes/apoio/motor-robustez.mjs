// Apoio dos testes de robustez do motor do executor (P04b; o essencial do motor-comum.mjs, do r1-comum.mjs e dos helpers.mjs do v-01-r0 do
// Forge v1, sobre o executor-real.mjs). Repositórios com unidades que dormem N ms e registam o início e o fim em .forge/sonda/ (ignorado pelo
// git, fora do hash da árvore), os motores pelo ficheiro deles, a cadeia --continuar e a limpeza do que os testes lançaram. Corre em Windows,
// macOS e Linux.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { identidade } from '../../motor/executor.mjs';
import * as k from './executor-real.mjs';

export { k };

// o corpo de uma unidade: regista {f, ev, t, pid, ppid, h} (h = sha256 do próprio ficheiro: o conteúdo que de facto correu), dorme `ms` e
// regista o fim; com `falha`, falha a sério depois de dormir; com `solta` (um nome), em vez de dormir espera que o teste crie .forge/sonda/<solta>
// (fora do hash da árvore) e falha se não aparecer em `ms`: o teste decide quando a unidade acaba, nunca o relógio
const espera = (ms, solta) => (solta
  ? `for (const fim = Date.now() + ${ms}; !existsSync('.forge/sonda/${solta}'); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > fim) throw new Error('a unidade não foi solta em ${ms} ms (.forge/sonda/${solta})');`
  : `await new Promise((r) => setTimeout(r, ${ms}));`);
export const unidade = (rel, ms, falha = false, solta = null) => `import { test } from 'node:test';
import { appendFileSync, ${solta ? 'existsSync, ' : ''}mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const h = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex');
const marca = (ev) => { mkdirSync('.forge/sonda', { recursive: true }); appendFileSync('.forge/sonda/eventos.jsonl', JSON.stringify({ f: ${JSON.stringify(rel)}, ev, t: Date.now(), pid: process.pid, ppid: process.ppid, h }) + '\\n'); };
test('dorme', async () => { marca('inicio'); ${espera(ms, solta)} marca('fim');${falha ? " throw new Error('falha real');" : ''} });
`;

const RAIZES = new Set();
// um repositório com as suítes dadas (cada uma casa s/<nome>*.test.mjs) e as unidades {nome: ms | {ms, falha, solta}}; `extra` são os campos do manifesto
export function montar(nome, { suites, ...extra }, unidades, outros = {}) {
  const fic = { ...outros };
  for (const [n, u] of Object.entries(unidades)) {
    const { ms, falha, solta } = typeof u === 'number' ? { ms: u } : u;
    fic[`s/${n}.test.mjs`] = unidade(`s/${n}.test.mjs`, ms, falha, solta);
  }
  fic['forge/suites.json'] = k.manifesto(suites.map((s) => ({ tipo: 'node-test', ficheiros: [`s/${s.nome}*.test.mjs`], ...s })), { vagas_globais: 4, carga_sensivel: 4, ...extra });
  const d = k.repo(nome, fic);
  RAIZES.add(d);
  return registaRaiz(d);
}
// R11: a raiz `d` entra na limpeza do teste em curso (os ficheiros com repositórios próprios chamam-na no ajudante que os monta); fora de um
// teste limpo(...) é um erro: esse teste deixaria o motor vivo depois de uma falha
export function registaRaiz(d) {
  const raizes = k.ESCOPO.getStore();
  if (!raizes) throw new Error(`a raiz ${d} foi montada fora de um test('…', limpo(fn)): o motor dela ficaria vivo depois de uma falha`);
  raizes.add(d);
  return d;
}

const ler = (f) => { try { return k.lerJson(f); } catch { return null; } };
const jsons = (p) => (existsSync(p) ? readdirSync(p).filter((n) => n.endsWith('.json')).sort() : []);
export const pastaMotor = (d) => join(d, '.forge', 'motor');
export const pastaResultados = (d) => join(d, '.forge', 'resultados');
// os ficheiros .forge/motor/*.json (um por sha, árvore e passe), com o nome
export const motores = (d) => jsons(pastaMotor(d)).map((n) => ({ nome: n, ...ler(join(pastaMotor(d), n)) }));
export const resultados = (d) => jsons(pastaResultados(d)).map((n) => ({ nome: n, dados: ler(join(pastaResultados(d), n)) }));
export function umResultado(d) {
  const r = resultados(d);
  assert.equal(r.length, 1, `esperava 1 ficheiro de resultados, há ${r.length}: ${r.map((x) => x.nome).join(', ')}`);
  return r[0].dados;
}
export const porFicheiro = (res) => Object.fromEntries(res.unidades.map((u) => [u.ficheiro, u]));
export const estados = (res) => Object.fromEntries(res.unidades.map((u) => [u.ficheiro, u.estado]));
export const eventos = (d) => k.lerJsonl(join(d, '.forge', 'sonda', 'eventos.jsonl'));
export const inicios = (d, f) => eventos(d).filter((e) => e.ev === 'inicio' && (!f || e.f === f));
export const fins = (d, f) => eventos(d).filter((e) => e.ev === 'fim' && (!f || e.f === f));

// espera até `cond()` ser verdadeira ou passar `ms`. Uma exceção da condição conta como «ainda não» (ex.: o umResultado antes de o motor
// escrever o ficheiro de resultados: o assert saía do esperaAte, 1 em 10 sob carga no A3a); no fim do prazo, se a última leitura atirou,
// relança essa exceção (diz o que se via), senão devolve false
export async function esperaAte(cond, ms, passo = 50) {
  for (const fim = Date.now() + ms; ; await k.dorme(passo)) {
    let erro = null;
    try { if (cond()) return true; } catch (e) { erro = e; }
    if (Date.now() >= fim) {
      if (erro) throw erro;
      return false;
    }
  }
}

// uma chamada do executor até ao fim: código, duração e saída
export async function correr(d, env, args = ['--todas']) {
  const t0 = Date.now(), p = k.lancaExecutor(d, env, args), rc = await p.fim;
  return { rc, ms: Date.now() - t0, saida: p.saida };
}
// encadeia --continuar até sair de 3 (no máximo n chamadas); devolve os códigos
export async function cadeia(d, env, n = 6) {
  const cod = [];
  for (let i = 0; i < n; i++) {
    const r = await correr(d, env, ['--todas', '--continuar']);
    cod.push(r.rc);
    if (r.rc !== 3) break;
  }
  return cod;
}
// encadeia --continuar até sair de 3 ou passar o prazo `ms` (um prazo generoso: só se esgota se a cadeia nunca acabar); devolve os códigos e,
// para a mensagem de falha, o código e o tempo de cada chamada ("3@4200ms")
export async function cadeiaAte(d, env, ms = 120000) {
  const cod = [], vistos = [];
  for (const fim = Date.now() + ms; Date.now() < fim;) {
    const r = await correr(d, env, ['--todas', '--continuar']);
    cod.push(r.rc);
    vistos.push(`${r.rc}@${r.ms}ms`);
    if (r.rc !== 3) break;
  }
  return { cod, vistos };
}

// os nonces dos motores que os testes já mataram: o PID gravado deles fica no ficheiro (sem `fim`) e pode ser reciclado por outro processo,
// por isso nenhum sítio volta a matar esse número
const MORTOS = new Set();
// mata o motor vivo deste repositório (a falha injetada): a árvore do PID lido de .forge/motor/*.json; devolve-o, ou null se não há motor vivo
export async function mataMotorSeVivo(d) {
  const [m] = motores(d).filter((x) => !x.fim && !MORTOS.has(x.nonce) && k.vivo(x.pid));
  if (!m) return null;
  MORTOS.add(m.nonce);
  k.mataArvore(m.pid);
  assert.ok(await esperaAte(() => !k.vivo(m.pid), 10000), `o motor ${m.pid} não morreu`);
  return m;
}
// P04c: mata SÓ o processo do motor (em POSIX process.kill(pid, 'SIGKILL'), sem o grupo); no Windows o mataArvore (taskkill /T), que já leva as unidades
// (P04d) com `soProcesso`, também no Windows só o processo do motor (process.kill, sem /T)
export async function mataSoMotor(d, { soProcesso = false } = {}) {
  const [m] = motores(d).filter((x) => !x.fim && !MORTOS.has(x.nonce) && k.vivo(x.pid));
  assert.ok(m, 'não há motor vivo para matar');
  MORTOS.add(m.nonce);
  if (process.platform === 'win32' && !soProcesso) k.mataArvore(m.pid);
  else process.kill(m.pid, 'SIGKILL');
  assert.ok(await esperaAte(() => !k.vivo(m.pid), 10000), `o motor ${m.pid} não morreu`);
  return m;
}
export async function mataMotor(d) {
  const m = await mataMotorSeVivo(d);
  assert.ok(m, 'não há motor vivo para matar');
  return m;
}

// R6: a limpeza no finally de cada teste. Os motores vivos do repositório `d` que os testes não mataram, só com a prova de que o PID gravado é
// desse motor: o batimento dele (PID e nonce, escrito só pelo motor) com menos de 30 s, ou a linha de comando com --motor-interno e o nonce (o
// critério do executor; o FORGE_TESTE_ATRASO_FINAL_MS cala o batimento). Sem prova não se mata (um PID reciclado ou forjado, A2b e C9-a): se o
// powershell/ps não responde, tenta-se de novo até `prazo`. Devolve os PIDs que continuam vivos depois de os matar
export async function mataMotoresDe(d, prazo = 120000) {
  const vivos = [];
  for (const m of motores(d)) {
    if (m.fim || !m.nonce || MORTOS.has(m.nonce) || k.MORTOS_PID.has(m.pid) || !k.vivo(m.pid)) continue;
    const bat = ler(join(pastaMotor(d), `${m.nome}.bat`));
    let prova = bat?.pid === m.pid && bat.nonce === m.nonce && Date.now() - bat.t < 30000;
    for (const fim = Date.now() + prazo; !prova && Date.now() < fim; await k.dorme(1000)) {
      const id = identidade(m.pid);
      if (id?.desconhecida) continue;
      prova = !!id && id.cmd.includes('--motor-interno') && id.cmd.includes(m.nonce);
      break;
    }
    if (!prova) continue;
    MORTOS.add(m.nonce);
    k.mataArvore(m.pid);
    if (!(await esperaAte(() => !k.vivo(m.pid), 10000))) vivos.push(m.pid);
  }
  return vivos;
}
// corre `corpo` e, no fim (passe ou falhe), mata os motores dos repositórios que ele montou ou onde lançou o executor (por raiz: os testes em
// paralelo, C9-a, têm cada um os seus); um motor que não morre só falha o teste se o corpo passou (senão a falha do corpo fica à vista)
export async function comLimpeza(corpo) {
  const raizes = new Set();
  let passou = false;
  try {
    const r = await k.ESCOPO.run(raizes, corpo);
    passou = true;
    return r;
  } finally {
    const vivos = [];
    for (const d of raizes) vivos.push(...(await mataMotoresDe(d)));
    if (passou && vivos.length) throw new Error(`a limpeza não matou o(s) motor(es) ${vivos}`);
  }
}
// R11 (decisão (c) do construtor): o corpo de um teste com a limpeza no finally, `test('…', limpo(async (t) => { … }))` com o `test` do
// node:test, chamado no ficheiro do teste: o `location:` do TAP aponta para o teste (com um `test` embrulhado aqui apontava para este ficheiro)
export const limpo = (corpo) => (t) => comLimpeza(() => corpo(t));

// O que os testes deixaram vivo, só o que eles lançaram (um PID gravado pode já ser de outro processo): um motor sem `fim` cujo batimento
// (escrito só por ele, com o PID e o nonce dele) tem menos de 30 s; e, em Linux, onde as unidades correm num grupo próprio e não morrem com a
// árvore do motor, cada processo registado pelas unidades cujo cwd é a raiz do teste.
export function limpaTudo() {
  for (const d of RAIZES) {
    for (const m of motores(d)) {
      const bat = ler(join(pastaMotor(d), `${m.nome}.bat`));
      if (!m.fim && !MORTOS.has(m.nonce) && !k.MORTOS_PID.has(m.pid) && bat?.pid === m.pid && bat.nonce === m.nonce && Date.now() - bat.t < 30000 && k.vivo(m.pid)) k.mataArvore(m.pid);
    }
    if (process.platform !== 'linux') continue;
    let raiz;
    try { raiz = realpathSync(d); } catch { continue; }
    for (const pid of new Set(eventos(d).flatMap((e) => [e.pid, e.ppid]))) {
      try { if (readlinkSync(`/proc/${pid}/cwd`) === raiz) process.kill(pid, 'SIGKILL'); } catch { /* já morreu ou não é nosso */ }
    }
  }
}

// o esquema de um ficheiro de resultados (o validaResultado do v1, §4.2 da spec do V-01): a lista de erros, vazia se válido; com `raiz`, o tap de
// cada unidade pass ou fail existe e as contagens batem com as linhas # pass|fail|skipped|todo dele
const ESTADOS = ['pass', 'fail', 'limite', 'erro', 'em_curso', 'invalidado'];
export const FINAIS = ['pass', 'fail', 'limite', 'erro'];
export function validaResultado(r, { raiz } = {}) {
  const e = [], exige = (c, msg) => { if (!c) e.push(msg); };
  const inteiro = (x, min = 0) => Number.isInteger(x) && x >= min, data = (x) => typeof x === 'string' && Number.isFinite(Date.parse(x));
  exige(r?.versao === 1, `versao ${r?.versao}`);
  if (!r) return e;
  exige(/^[0-9a-f]{40}$/.test(r.sha), `sha ${r.sha}`);
  exige(r.arvore === 'limpa' || /^suja:[0-9a-f]{64}$/.test(r.arvore), `arvore ${r.arvore}`);
  exige(/^v\d+\.\d+\.\d+/.test(r.node), `node ${r.node}`);
  exige(typeof r.comando === 'string' && r.comando.length > 0, 'comando');
  exige(data(r.inicio) && data(r.fim) && Date.parse(r.fim) >= Date.parse(r.inicio), `inicio/fim ${r.inicio} ${r.fim}`);
  exige(typeof r.completo === 'boolean', 'completo');
  exige(Number.isInteger(r.processos), 'processos');
  exige(Array.isArray(r.unidades) && r.unidades.length > 0 && r.suites && typeof r.suites === 'object', 'unidades ou suites em falta');
  if (!Array.isArray(r.unidades) || !r.suites) return e;
  for (const u of r.unidades) {
    const q = `unidade ${u.ficheiro}`;
    exige(u.suite in r.suites, `${q}: suite ${u.suite}`);
    exige(typeof u.ficheiro === 'string' && !u.ficheiro.includes('\\') && !/^([a-z]:|\/)/i.test(u.ficheiro), `${q}: ficheiro relativo e com /`);
    exige(u.bloco === null || typeof u.bloco === 'string', `${q}: bloco`);
    exige(ESTADOS.includes(u.estado), `${q}: estado ${u.estado}`);
    for (const c of ['pass', 'fail', 'skip', 'todo']) exige(inteiro(u[c]), `${q}: ${c}`);
    exige(Array.isArray(u.skips) && u.skips.every((s) => typeof s.teste === 'string' && typeof s.motivo === 'string'), `${q}: skips`);
    exige(u.duracoes && Object.values(u.duracoes).every((v) => typeof v === 'number' && v >= 0), `${q}: duracoes`);
    exige(typeof u.duracao_s === 'number' && u.duracao_s >= 0, `${q}: duracao_s`);
    exige(inteiro(u.concorrentes_max, 1), `${q}: concorrentes_max ${u.concorrentes_max}`);
    exige(inteiro(u.pid, 1), `${q}: pid ${u.pid}`);
    exige(data(u.inicio), `${q}: inicio`);
    exige(typeof u.tap === 'string' && u.tap.startsWith('.forge/resultados/logs/'), `${q}: tap ${u.tap}`);
    if (u.estado === 'pass') exige(u.fail === 0, `${q}: pass com fail ${u.fail}`);
    if (raiz && (u.estado === 'pass' || u.estado === 'fail')) {
      const f = join(raiz, u.tap);
      if (!existsSync(f)) { e.push(`${q}: o tap ${u.tap} não existe`); continue; }
      const t = readFileSync(f, 'utf8'), ult = (c) => +([...t.matchAll(new RegExp(`^# ${c} (\\d+)\\s*$`, 'gm'))].at(-1)?.[1] ?? NaN);
      for (const [c, l] of [['pass', 'pass'], ['fail', 'fail'], ['skip', 'skipped'], ['todo', 'todo']]) exige(ult(l) === u[c], `${q}: ${c} ${u[c]}, o TAP diz ${ult(l)}`);
    }
  }
  for (const [nome, s] of Object.entries(r.suites)) {
    const us = r.unidades.filter((u) => u.suite === nome);
    for (const c of ['pass', 'fail', 'skip']) exige(s[c] === us.reduce((a, u) => a + u[c], 0), `suites.${nome}.${c} ${s[c]} não é a soma das unidades`);
    if (r.completo) exige((s.estado === 'pass') === us.every((u) => u.estado === 'pass'), `suites.${nome}.estado ${s.estado}`);
  }
  if (r.completo) exige(r.unidades.every((u) => FINAIS.includes(u.estado)), 'completo com unidades sem estado final');
  return e;
}

// os intervalos [ini, fim] que as unidades registaram (o processo do ficheiro de teste) e o máximo aberto ao mesmo tempo dentro de [de, ate]
export function intervalos(evs, tag = '') {
  const ab = new Map(), out = [];
  for (const e of evs) {
    const c = `${e.f}|${e.pid}`;
    if (e.ev === 'inicio') ab.set(c, e.t);
    else if (ab.has(c)) { out.push({ f: e.f, tag, ini: ab.get(c), fim: e.t }); ab.delete(c); }
  }
  return out;
}
export function sobreposicaoMax(ints, de = -Infinity, ate = Infinity) {
  const ev = [];
  for (const i of ints) { const a = Math.max(i.ini, de), b = Math.min(i.fim, ate); if (a < b) ev.push([a, 1], [b, -1]); }
  ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let n = 0, max = 0;
  for (const [, v] of ev) { n += v; max = Math.max(max, n); }
  return max;
}
