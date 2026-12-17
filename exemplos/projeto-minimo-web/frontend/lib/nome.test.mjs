import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX, nomeValido } from './nome.mjs';

test('um nome com texto serve (os espaços das pontas não contam)', () => {
  assert.equal(nomeValido('  pão  '), '');
});

test('um nome vazio, só com espaços ou ausente pede um nome', () => {
  for (const n of ['', '   ', undefined, null]) assert.equal(nomeValido(n), 'Escreva um nome.');
});

test('um nome acima do máximo é recusado; no máximo serve', () => {
  assert.match(nomeValido('x'.repeat(MAX + 1)), /No máximo/);
  assert.equal(nomeValido('x'.repeat(MAX)), '');
});
