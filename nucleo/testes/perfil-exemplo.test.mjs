// O perfil de exemplo (o do responsável atual) e o esquema do perfil do responsável.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESQUEMA_RESPONSAVEL, lerPerfil, validarPerfil } from '../perfil.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FICHEIRO = join(RAIZ, 'perfis', 'exemplo-responsavel', 'responsavel.json');
const EXEMPLO = JSON.parse(readFileSync(FICHEIRO, 'utf8'));

test('o perfil de exemplo valida contra o esquema', () => {
  assert.doesNotThrow(() => validarPerfil(EXEMPLO, FICHEIRO));
});

test('o perfil de exemplo usa todos os campos do esquema (mostra tudo o que se pode configurar)', () => {
  assert.deepEqual(Object.keys(EXEMPLO).sort(), Object.keys(ESQUEMA_RESPONSAVEL.properties).sort());
});

test('carregado por FORGE_RESPONSAVEL, dá o perfil efetivo sem mudar os valores do ficheiro', () => {
  const { perfil, origem } = lerPerfil({ env: { FORGE_RESPONSAVEL: FICHEIRO }, home: RAIZ });
  assert.equal(origem, 'FORGE_RESPONSAVEL');
  for (const [k, v] of Object.entries(EXEMPLO)) assert.deepEqual(perfil[k], v, k);
});

test('cada campo do exemplo tem a origem no LEIAME', () => {
  const leiame = readFileSync(join(RAIZ, 'perfis', 'exemplo-responsavel', 'LEIAME.md'), 'utf8');
  for (const k of Object.keys(EXEMPLO).filter((k) => !['versao', 'nome'].includes(k))) {
    assert.match(leiame, new RegExp('`' + k + '[`.]'), `o campo ${k} não tem linha no LEIAME`);
  }
});
