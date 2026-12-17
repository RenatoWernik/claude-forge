// Corpus genérico das afetadas (P05, critério 3): cada caso, diff → suítes exatas, sobre o projeto sintético.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afetadas, preparar } from '../motor/afetadas.mjs';
import { criarProjeto } from './apoio/projeto-sintetico.mjs';

const corpus = JSON.parse(readFileSync(new URL('./afetadas-corpus.json', import.meta.url), 'utf8'));

test('o corpus tem pelo menos 30 casos, todos com origem e diff', () => {
  assert.ok(corpus.casos.length >= 30, `${corpus.casos.length} casos`);
  for (const c of corpus.casos) assert.ok(c.caso && c.origem && Array.isArray(c.diff) && Array.isArray(c.suites), JSON.stringify(c));
  assert.equal(new Set(corpus.casos.map((c) => c.caso)).size, corpus.casos.length, 'casos repetidos');
});

test('cada caso do corpus dá exatamente as suítes esperadas', async () => {
  const p = criarProjeto();
  try {
    const ctx = await preparar(p.d);
    const maus = [];
    for (const c of corpus.casos) {
      const { suites } = afetadas(c.diff, ctx);
      if (JSON.stringify(suites) !== JSON.stringify(c.suites)) maus.push(`${c.caso}: esperado ${c.suites.join(',')}; saiu ${suites.join(',')}`);
    }
    assert.deepEqual(maus, []);
  } finally {
    p.limpa();
  }
});
