// L1 da v2.1.0 (porta do projeto anterior #742): a fila de merges em código. Casos de origem (projeto anterior, 09/12): recusa → verde com mediana 3 h 05 para um fix de ~16 min
// (ninguém voltava a pôr o ticket na fila), 4 recusas por lote sem a principal (a junção era à mão), filas paradas à mão (R17, R23) e duas filas que nunca
// arrancaram por lerem um log em UTF-16. Oráculo: repositórios git com um origin local (bare) e um merge verificado falso que regista cada chamada e avança
// o destino como o verdadeiro (--aplicar); o push é o real, para a origem local. Nunca rede nem suítes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { corre, estado, gravaEstado, lerEstado, main, poe, tomaCorredor, umaVolta } from '../motor/fila.mjs';

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'fila-')), o = mkdtempSync(join(tmpdir(), 'fila-origin-'));
  const g = (...a) => spawnSync('git', ['-C', d, '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true });
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', o], { windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  escreve('.gitignore', '.forge/\n'); escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' })); escreve('a.txt', 'a\n');
  g('add', '.'); g('commit', '-q', '-m', 'base'); g('remote', 'add', 'origin', o); g('branch', 'lote-x');
  g('push', '-q', 'origin', 'main', 'lote-x'); g('fetch', '-q', 'origin');
  const commita = (rel, txt) => { escreve(rel, txt); g('add', '.'); g('commit', '-q', '-m', `obra ${rel}`); return g('rev-parse', 'HEAD').stdout.trim(); };
  const ticket = (n) => { g('checkout', '-q', '-b', n, 'lote-x'); commita(`${n}.txt`, n); g('push', '-q', 'origin', n); g('checkout', '-q', 'main'); };
  return { d, g, commita, ticket, sha: (r) => g('rev-parse', r).stdout.trim(), limpa: () => { rmSync(d, { recursive: true, force: true }); rmSync(o, { recursive: true, force: true }); } };
}
// o merge verificado falso: `codigos[origem]` = lista de saídas por chamada (por omissão 0); verde com --aplicar avança o destino (merge de dois pais)
function deps(r, { codigos = {}, problemas = {}, aoChamar = () => {} } = {}) {
  const chamadas = [], pre = [];
  return {
    chamadas, pre,
    merge: async (argv) => {
      chamadas.push(argv.join(' ')); aoChamar(argv);
      const [origem, destino] = argv, c = (codigos[origem] ?? []).shift() ?? 0;
      if (c === 0 && argv.includes('--aplicar')) {
        const arvore = r.g('rev-parse', `${origem}^{tree}`).stdout.trim();
        const m = r.g('commit-tree', arvore, '-p', destino, '-p', origem, '-m', `merge ${origem}`).stdout.trim();
        r.g('update-ref', `refs/heads/${destino}`, m);
      }
      return c;
    },
    preEntrega: (raiz, o) => { pre.push(o.origem); const p = problemas[o.origem]; return (Array.isArray(p?.[0]) ? p.shift() : p) ?? []; },
    empurra: (raiz, lote) => { const p = r.g('push', '-q', 'origin', `refs/heads/${lote}:refs/heads/${lote}`); return p.status === 0 ? null : p.stderr; },
  };
}
const com = async (f) => { const r = repo(); try { return await f(r); } finally { r.limpa(); } };
const itens = (r) => Object.fromEntries(lerEstado(r.d).itens.map((x) => [x.ramo, x.estado]));

test('poe: idempotente, só ramos de ticket para lotes; o estado e o log em UTF-8 (lidos de volta sem perdas)', () => com((r) => {
  r.ticket('fix-ção');
  poe(r.d, 'fix-ção', 'lote-x'); poe(r.d, 'fix-ção', 'lote-x');
  assert.equal(lerEstado(r.d).itens.length, 1);
  assert.match(estado(r.d)[0], /^espera\s+fix-ção \(\w{7}\) → lote-x$/);
  assert.match(readFileSync(join(r.d, '.forge', 'fila', 'fila.log'), 'utf8'), /POE fix-ção/);
  assert.throws(() => poe(r.d, 'fix-ção', 'main'), /não é um lote/);
  assert.throws(() => poe(r.d, 'lote-x', 'lote-x'), /ramos de tickets/);
  assert.throws(() => poe(r.d, 'nao-existe', 'lote-x'), /não existe/);
}));

test('verde: o ticket junta-se pelo merge verificado (--aplicar) e o lote é empurrado para a origem', () => com(async (r) => {
  r.ticket('fix-1'); poe(r.d, 'fix-1', 'lote-x');
  const d = deps(r);
  assert.equal(await corre(r.d, { uma: true, deps: d }), 0);
  assert.deepEqual(d.chamadas, ['origin/fix-1 lote-x --aplicar']);
  assert.equal(itens(r)['fix-1'], 'feito');
  r.g('fetch', '-q', 'origin');
  assert.equal(r.sha('origin/lote-x'), r.sha('lote-x'));
}));

test('recusado (saída 1) volta sozinho quando o implementador empurra um commit novo, e junta-se', () => com(async (r) => {
  r.ticket('fix-1'); poe(r.d, 'fix-1', 'lote-x');
  const d = deps(r, { codigos: { 'origin/fix-1': [1] } });
  await corre(r.d, { uma: true, deps: d });
  assert.equal(itens(r)['fix-1'], 'recusado');
  await corre(r.d, { uma: true, deps: d });
  assert.equal(d.chamadas.length, 1, 'sem commit novo, não corre de novo');
  r.g('checkout', '-q', 'fix-1'); r.commita('fix-1.txt', 'corrigido'); r.g('push', '-q', 'origin', 'fix-1'); r.g('checkout', '-q', 'main');
  await corre(r.d, { uma: true, deps: d });
  assert.equal(itens(r)['fix-1'], 'feito');
  assert.equal(d.chamadas.length, 2);
  assert.match(readFileSync(join(r.d, '.forge', 'fila', 'fila.log'), 'utf8'), /VOLTA fix-1 \(\w{7}\) → lote-x: commit novo depois da recusa/);
}));

test('as checagens baratas recusam à entrada sem correr o merge, e a fila passa ao ticket seguinte', () => com(async (r) => {
  r.ticket('fix-1'); r.ticket('fix-2'); poe(r.d, 'fix-1', 'lote-x'); poe(r.d, 'fix-2', 'lote-x');
  const d = deps(r, { problemas: { 'origin/fix-1': ['falta o registo de entrega entregas/<ticket>.json'] } });
  await corre(r.d, { uma: true, deps: d });
  assert.deepEqual(itens(r), { 'fix-1': 'recusado', 'fix-2': 'feito' });
  assert.deepEqual(d.chamadas, ['origin/fix-2 lote-x --aplicar']);
  assert.match(estado(r.d).join('\n'), /recusado\s+fix-1 .*falta o registo de entrega/);
}));

test('a principal avançou: o corredor junta-a em cada lote aberto (merge verificado) e empurra-o, antes dos tickets; um lote fechado (já na principal) fica', () => com(async (r) => {
  r.g('branch', 'lote-velho'); r.g('checkout', '-q', '-b', 'lote-y'); r.commita('y.txt', 'obra do lote y'); r.g('checkout', '-q', 'main');
  r.commita('m.txt', 'main avança'); r.g('push', '-q', 'origin', 'main', 'lote-y');
  r.ticket('fix-1'); poe(r.d, 'fix-1', 'lote-x');
  const d = deps(r);
  await corre(r.d, { uma: true, deps: d });
  assert.deepEqual(d.chamadas.slice(0, 2).sort(), ['origin/main lote-x --aplicar', 'origin/main lote-y --aplicar']);
  assert.equal(d.chamadas[2], 'origin/fix-1 lote-x --aplicar');
  r.g('fetch', '-q', 'origin');
  for (const l of ['lote-x', 'lote-y']) assert.equal(r.g('merge-base', '--is-ancestor', 'origin/main', `origin/${l}`).status, 0, l);
  await corre(r.d, { uma: true, deps: d });
  assert.equal(d.chamadas.length, 3, 'os lotes já têm a principal: nada a juntar');
}));

test('saídas 3 (incompleto) e 5 (ocupado) deixam o ticket na fila; 4 (ambiente) pára o corredor com 4', () => com(async (r) => {
  r.ticket('fix-1'); poe(r.d, 'fix-1', 'lote-x');
  const d = deps(r, { codigos: { 'origin/fix-1': [3, 5, 4, 0] } });
  assert.equal(await corre(r.d, { uma: true, deps: d }), 0); assert.equal(itens(r)['fix-1'], 'espera');
  assert.equal(await corre(r.d, { uma: true, deps: d }), 0); assert.equal(itens(r)['fix-1'], 'espera');
  assert.equal(await corre(r.d, { deps: d, dorme: async () => {} }), 4, 'o corredor contínuo pára no ambiente');
  assert.equal(itens(r)['fix-1'], 'espera');
  assert.equal(await corre(r.d, { uma: true, deps: d }), 0); assert.equal(itens(r)['fix-1'], 'feito');
}));

test('robusto a um reinício: um item «a correr» de um corredor morto volta à espera e corre; um 2.º corredor vivo recusa (5)', () => com(async (r) => {
  r.ticket('fix-1'); poe(r.d, 'fix-1', 'lote-x');
  const e = lerEstado(r.d); e.itens[0].estado = 'a_correr'; e.itens[0].pid = 999999999; gravaEstado(r.d, e);
  const solta = tomaCorredor(r.d);
  assert.ok(solta);
  assert.equal(await corre(r.d, { uma: true, deps: deps(r) }), 5);
  solta();
  const d = deps(r);
  await umaVolta(r.d, d);
  assert.equal(itens(r)['fix-1'], 'feito');
  assert.match(readFileSync(join(r.d, '.forge', 'fila', 'fila.log'), 'utf8'), /RETOMA fix-1 → lote-x/);
}));

test('uma junção da principal recusada não se repete em ciclo (só quando o lote ou a principal mudam) e o ticket do lote espera, sem ser recusado', () => com(async (r) => {
  r.commita('m.txt', 'main avança'); r.g('push', '-q', 'origin', 'main');
  r.ticket('fix-1'); poe(r.d, 'fix-1', 'lote-x');
  const d = deps(r, { codigos: { 'origin/main': [1, 0] } });
  assert.equal(await corre(r.d, { deps: d, dorme: async () => {}, voltasMax: 4 }), 0);
  assert.deepEqual(d.chamadas, ['origin/main lote-x --aplicar'], 'uma só tentativa em 4 voltas');
  assert.equal(itens(r)['fix-1'], 'espera');
  r.commita('m2.txt', 'a principal muda de novo'); r.g('push', '-q', 'origin', 'main');
  await corre(r.d, { uma: true, deps: d });
  assert.deepEqual(d.chamadas, ['origin/main lote-x --aplicar', 'origin/main lote-x --aplicar', 'origin/fix-1 lote-x --aplicar']);
  assert.equal(itens(r)['fix-1'], 'feito');
}));

test('uma recusa à entrada volta também quando o lote muda (a causa podia estar fora do ramo do ticket)', () => com(async (r) => {
  r.ticket('fix-1'); poe(r.d, 'fix-1', 'lote-x');
  const d = deps(r, { problemas: { 'origin/fix-1': [['numeração 0102 repetida: já em lote-y'], []] } });
  await corre(r.d, { uma: true, deps: d });
  assert.equal(itens(r)['fix-1'], 'recusado');
  await corre(r.d, { uma: true, deps: d });
  assert.equal(itens(r)['fix-1'], 'recusado', 'nada mudou: fica');
  r.g('checkout', '-q', 'lote-x'); r.commita('l.txt', 'o lote avança'); r.g('checkout', '-q', 'main');
  await corre(r.d, { uma: true, deps: d });
  assert.equal(itens(r)['fix-1'], 'feito');
}));

test('um ticket posto na fila durante uma junção da principal não se perde; o ocupado (5) espera o intervalo', () => com(async (r) => {
  r.commita('m.txt', 'main avança'); r.g('push', '-q', 'origin', 'main'); r.ticket('fix-1'); r.ticket('fix-2'); poe(r.d, 'fix-1', 'lote-x');
  const d = deps(r, { codigos: { 'origin/fix-1': [5] }, aoChamar: (a) => { if (a[0] === 'origin/main') poe(r.d, 'fix-2', 'lote-x'); } });
  const dormidas = [];
  await corre(r.d, { deps: d, dorme: async (ms) => { dormidas.push(ms); }, voltasMax: 1, intervaloS: 7 });
  assert.deepEqual(Object.keys(itens(r)).sort(), ['fix-1', 'fix-2']);
  assert.deepEqual(dormidas, [7000], 'saída 5: dorme antes da volta seguinte');
}));

test('as dependências reais: o merge verificado corre na raiz da fila (não no cwd) e um erro de uso vira a saída 2', async () => com(async (r) => {
  const { dependenciasReais } = await import('../motor/fila.mjs');
  const linhas = [], d = await dependenciasReais({ saida: (l) => linhas.push(l), raiz: r.d });
  assert.equal(await d.merge(['nao-existe', 'lote-x', '--aplicar']), 2);
  assert.match(linhas.join('\n'), /nao-existe/);
  const { main: forge } = await import('../../bin/forge.mjs'), err = [];
  assert.equal(await forge(['pre-entrega', 'so-um'], { escrever: () => {}, erro: (t) => err.push(t) }), 2);
  assert.match(err.join(''), /uso: forge pre-entrega/);
}));

test('CLI: poe, estado e corre --uma; uso errado sai 2', () => com(async (r) => {
  r.ticket('fix-1');
  const out = [], err = [], io = { escrever: (t) => out.push(t), erro: (t) => err.push(t) };
  assert.equal(await main(['poe', 'fix-1', 'lote-x', '--raiz', r.d], io), 0);
  assert.equal(await main(['estado', '--raiz', r.d], io), 0);
  assert.match(out.join(''), /espera\s+fix-1/);
  assert.equal(await main(['corre', '--uma', '--raiz', r.d], { ...io, deps: deps(r) }), 0);
  for (const mau of [[], ['poe', 'fix-1'], ['corre', '--intervalo', '0'], ['estado', 'x'], ['voa']]) assert.equal(await main([...mau, '--raiz', r.d], io), 2, mau.join(' '));
  assert.match(err.join(''), /uso: forge fila poe <ramo> <lote>/);
}));
