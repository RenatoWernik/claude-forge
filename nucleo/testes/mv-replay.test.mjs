// P11 critério 2 (porta do mv-replay-548 do projeto anterior): o replay sobre provas sintéticas. A ordem de cada prova só usa o histórico ANTERIOR a ela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { formata, replay } from '../motor/mv-replay.mjs';

const escreve = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(o)); };
function prova(pasta, id, quando, { duracoes, destino = {}, nova = [], codigo = 0 }) {
  escreve(join(pasta, `${id}.json`), { suites: Object.keys(duracoes), falhas: nova.map(([suite, idt]) => ({ id: idt, suite, classe: 'nova' })), conflitos: [], codigo, quando });
  const res = (d, estado) => Object.entries(d).map(([suite, duracao_s]) => ({ suite, estado: nova.some(([s]) => s === suite) && estado ? 'fail' : 'pass', duracao_s }));
  escreve(join(pasta, id, 'juncao', '.forge', 'resultados', 'x.json'), { unidades: res(duracoes, true) });
  if (Object.keys(destino).length) escreve(join(pasta, id, 'destino', '.forge', 'resultados', 'x.json'), { unidades: res(destino, false) });
}
const comPasta = (fn) => { const d = mkdtempSync(join(tmpdir(), 'mv-replay-')); try { return fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const D = { a: 600, b: 300, c: 1200 };

test('#548 replay: a 1.ª falha não tem histórico (tempo igual); a 2.ª, já com a suíte vermelha no histórico, pára muito antes; o veredito e os ids NOVA mantêm-se (subconjunto)', () => comPasta((d) => {
  prova(d, 'm1', '2026-12-01T00:00:00Z', { duracoes: D, destino: { c: 1200 }, nova: [['c', 'c::t1']], codigo: 1 });
  prova(d, 'm2', '2026-12-02T00:00:00Z', { duracoes: D, destino: { c: 1200 }, nova: [['c', 'c::t1']], codigo: 1 });
  prova(d, 'm3', '2026-12-03T00:00:00Z', { duracoes: D, destino: { c: 1200 }, nova: [['c', 'c::t1'], ['a', 'a::t2']], codigo: 1 });
  const [l1, l2, l3] = replay(d);
  assert.equal(l1.ok, true);
  assert.equal(l1.minDepois, l1.minAntes, 'sem histórico nenhum a ordem é a dos limites (iguais) e dos nomes: a c é a última, nada se poupa');
  assert.equal(l2.antes, 'REPROVADO'); assert.equal(l2.depois, 'REPROVADO');
  assert.equal(l2.parouEm, 'c', 'o histórico põe a c (taxa 1) primeiro');
  assert.equal(l2.minDepois, 40, 'c (1200 s) + a reprodução no destino (1200 s) = 40 min; antes: 600+300+1200+1200 s = 55 min');
  assert.equal(l2.minAntes, 55);
  assert.equal(l2.idsDepois, 1); assert.equal(l2.ok, true);
  assert.deepEqual([l3.idsAntes, l3.idsDepois, l3.ok], [2, 1, true], 'parou na c: vê os ids da c, um subconjunto dos 2 da corrida completa');
  assert.match(formata([l1, l2, l3]), /merges falhados: 3/);
}));

test('#548 replay: uma prova verde nunca muda de veredito nem de tempo; uma falha só de unidade inteira (unidade:) nunca pára', () => comPasta((d) => {
  prova(d, 'v1', '2026-12-01T00:00:00Z', { duracoes: D });
  prova(d, 'u1', '2026-12-02T00:00:00Z', { duracoes: D, nova: [['a', 'unidade:a']], codigo: 1 });
  const [v, u] = replay(d);
  assert.deepEqual([v.antes, v.depois, v.minAntes === v.minDepois, v.ok], ['VERDE', 'VERDE', true, true]);
  assert.deepEqual([u.parouEm, u.minAntes === u.minDepois, u.idsDepois], [null, true, 1]);
}));

test('P11 critério 2 (propriedade, gerador com semente fixa): em 40 históricos de 6 provas, o veredito de cada prova nunca muda e os ids NOVA do replay são um subconjunto não vazio', () => {
  let s = 548; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let h = 0; h < 40; h++) comPasta((d) => {
    for (let i = 0; i < 6; i++) {
      const duracoes = { a: 1 + Math.floor(rnd() * 900), b: 1 + Math.floor(rnd() * 900), c: 1 + Math.floor(rnd() * 900) };
      const nova = Object.keys(duracoes).filter(() => rnd() < 0.3).map((x) => [x, rnd() < 0.2 ? `unidade:${x}` : `${x}::t${Math.floor(rnd() * 3)}`]);
      prova(d, `p${i}`, `2026-12-0${i + 1}T00:00:00Z`, { duracoes, destino: duracoes, nova, codigo: nova.length ? 1 : 0 });
    }
    for (const l of replay(d)) {
      assert.equal(l.antes, l.depois, `${l.id}: o veredito mudou`);
      assert.equal(l.ok, true, `${l.id}: oráculo`);
      assert.ok(l.minDepois <= l.minAntes, `${l.id}: o fail-fast nunca demora mais`);
    }
  });
});
