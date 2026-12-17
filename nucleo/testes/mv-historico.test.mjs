// P10b critério 1 (porta tal e qual do mv-historico-548.test.mjs do projeto anterior; só o caminho de importação).
// #548 (A2): a ordem das suítes de uma junção vem do histórico dos merges verificados (taxa de NOVA desc, duração asc), nunca fixa no código.
// Seam: lerHistorico(pasta) e ordemDeSuites(historico, suites, limites); o histórico é sintético (nada depende da máquina nem do origin/main reais).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { lerHistorico, ordemDeSuites } from '../motor/mv-historico.mjs';

const escreve = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(o)); };
// uma prova: suites que correram, as suítes com NOVA e as durações (s) das suítes que passaram na junção
function prova(pasta, id, quando, { suites, nova = [], naoCorridas, duracoes = {}, falha = [] }) {
  escreve(join(pasta, `${id}.json`), { suites, nao_corridas: naoCorridas, falhas: [...nova.map((s) => ({ id: `${s}::t`, suite: s, classe: 'nova' })), ...falha], codigo: nova.length ? 1 : 0, quando });
  const unidades = Object.entries(duracoes).map(([suite, duracao_s]) => ({ suite, estado: 'pass', duracao_s }));
  if (unidades.length) escreve(join(pasta, id, 'juncao', '.forge', 'resultados', 'x.json'), { unidades });
}
const comPasta = (fn) => { const d = mkdtempSync(join(tmpdir(), 'mv-hist-')); try { return fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const LIMITES = new Map([['a', 900], ['b', 900], ['c', 900], ['d', 900]]);

test('#548 critério 3: a taxa de NOVA (desc) manda; a duração (asc) desempata; o nome desempata o resto', () => comPasta((d) => {
  prova(d, 'm1', '2026-12-01T10:00:00Z', { suites: ['a', 'b', 'c', 'd'], nova: ['c'], duracoes: { a: 100, b: 50, c: 400, d: 50 } });
  prova(d, 'm2', '2026-12-02T10:00:00Z', { suites: ['a', 'b', 'c', 'd'], nova: ['c', 'd'], duracoes: { a: 100, b: 50, c: 400, d: 60 } });
  prova(d, 'm3', '2026-12-03T10:00:00Z', { suites: ['a', 'b', 'c', 'd'], duracoes: { a: 100, b: 50, c: 400, d: 60 } });
  // taxas: c 2/3, d 1/3, a e b 0; entre a e b a duração (50 < 100) decide
  assert.deepEqual(ordemDeSuites(lerHistorico(d), ['a', 'b', 'c', 'd'], LIMITES), ['c', 'd', 'b', 'a']);
}));

test('#548 critério 3: a mesma entrada dá a mesma ordem, seja qual for a ordem das provas no disco e dos argumentos', () => comPasta((d) => {
  prova(d, 'zz', '2026-12-01T10:00:00Z', { suites: ['a', 'b'], nova: ['b'], duracoes: { a: 10 } });
  prova(d, 'aa', '2026-12-02T10:00:00Z', { suites: ['a', 'b'], duracoes: { a: 10 } });
  const h = lerHistorico(d);
  assert.deepEqual(h.map((p) => p.id), ['zz', 'aa'], 'ordenado por (quando, id), nunca por mtime ou readdir');
  const x = ordemDeSuites(h, ['a', 'b'], LIMITES), y = ordemDeSuites([...h].reverse(), ['b', 'a'], LIMITES);
  assert.deepEqual(x, y);
}));

test('#548 critério 3: uma suíte sem histórico tem posição definida (taxa 0, duração = limite_s: depois das que têm duração medida)', () => comPasta((d) => {
  prova(d, 'm1', '2026-12-01T10:00:00Z', { suites: ['a'], duracoes: { a: 100 } });
  assert.deepEqual(ordemDeSuites(lerHistorico(d), ['nova', 'a'], new Map([['a', 900], ['nova', 240]])), ['a', 'nova']);
  assert.deepEqual(ordemDeSuites([], ['b', 'a'], new Map([['a', 900], ['b', 240]])), ['b', 'a'], 'sem nenhum histórico: pela duração pior-caso (limite_s), depois pelo nome');
}));

test('#548: uma corrida parada só conta as suítes que correram (senão o fail-fast enviesava o seu próprio histórico)', () => comPasta((d) => {
  prova(d, 'm1', '2026-12-01T10:00:00Z', { suites: ['a', 'b'], nova: ['a'], naoCorridas: ['b'], duracoes: {} });
  prova(d, 'm2', '2026-12-02T10:00:00Z', { suites: ['a', 'b'], nova: ['b'], duracoes: {} });
  const h = lerHistorico(d);
  // b correu só em m2 (1/1 = 1); a correu em m1 e m2 (1/2)
  assert.deepEqual(ordemDeSuites(h, ['a', 'b'], LIMITES), ['b', 'a']);
}));

test('#548: provas ilegíveis ou sem forma (conflito, JSON estragado) não deitam a ordem abaixo', () => comPasta((d) => {
  writeFileSync(join(d, 'mau.json'), '{nao é json');
  escreve(join(d, 'conflito.json'), { suites: [], falhas: [], conflitos: ['x'], codigo: 1, quando: '2026-12-01T00:00:00Z' });
  prova(d, 'm1', '2026-12-02T10:00:00Z', { suites: ['a', 'b'], nova: ['b'] });
  assert.deepEqual(ordemDeSuites(lerHistorico(d), ['a', 'b'], LIMITES), ['b', 'a']);
  assert.deepEqual(lerHistorico(join(d, 'nao-existe')), []);
}));

test('#548: só a janela das últimas provas conta (uma falha antiga deixa de pesar)', () => comPasta((d) => {
  prova(d, 'velha', '2026-01-01T00:00:00Z', { suites: ['a', 'b'], nova: ['a'] });
  for (let i = 0; i < 5; i++) prova(d, `n${i}`, `2026-12-0${i + 1}T00:00:00Z`, { suites: ['a', 'b'], nova: i === 4 ? ['b'] : [] });
  assert.deepEqual(ordemDeSuites(lerHistorico(d), ['a', 'b'], LIMITES, { janela: 5 }), ['b', 'a']);
}));
