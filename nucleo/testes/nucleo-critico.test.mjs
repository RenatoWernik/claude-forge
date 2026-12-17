// T5a, critério V1: o que os ataques de risco.test.mjs não fixam sobre o núcleo crítico por construção. A lista vive num só sítio (NUCLEO_CRITICO, em
// risco.mjs) e a docs/confiabilidade.md cita-a inteira; a classe das grafias (caixa, `..`, barra no fim, a própria pasta) e as fronteiras da regra
// (sem política não vale; um cenário da política com o mesmo nome não se repete).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NUCLEO_CRITICO, decidir, main } from '../motor/risco.mjs';

const VERIFICADOR = 'mudança do verificador', POLITICA = 'mudança da política';
const COM_POLITICA = { criticos: [{ cenario: 'outro', caminhos: ['nada/**'] }] };
const cenarios = (f, p = COM_POLITICA) => decidir('rapido', [f], p).cenarios;

test('a docs/confiabilidade.md cita a lista do núcleo crítico tal como está no código (nem a mais, nem a menos)', () => {
  const doc = readFileSync(new URL('../../docs/confiabilidade.md', import.meta.url), 'utf8');
  const seccao = doc.split(/^### Núcleo crítico por construção$/m)[1]?.split(/^#{2,3} /m)[0];
  assert.ok(seccao, 'falta a secção «Núcleo crítico por construção»');
  const citados = [...seccao.matchAll(/^- `([^`]+)`$/gm)].map((m) => m[1]);
  assert.deepEqual(citados, NUCLEO_CRITICO);
  assert.match(seccao, /NUCLEO_CRITICO/);
  assert.match(seccao, /só protege projetos com política/);
});

test('a classe das grafias: caixa, `..`, barras repetidas ou no fim e a própria pasta da lista contam como o mesmo caminho', () => {
  for (const f of ['Forge/Motor/risco.mjs', 'FORGE/PORTAO/PORTAO.MJS', 'forge//motor/x.mjs', 'a/../forge.config.json', 'forge/./suites.json', 'Forge.Config.Json',
    '.GitHub/Workflows/suite.yml', '.github\\workflows\\sub\\a.yml',
    // a pasta trocada por um ficheiro, um link ou um submódulo
    'forge/motor', 'forge/portao', '.github/workflows', 'forge/motor/']) {
    assert.deepEqual(cenarios(f), [VERIFICADOR], f);
  }
  for (const f of ['././forge.risco.json', 'a/../Forge.risco.json', 'forge.risco.json/']) assert.deepEqual(cenarios(f), [POLITICA], f);
  for (const f of ['forge', '.github', 'forge/motor.mjs', 'forge/portao.bak/x', 'x/.github/workflows/a.yml', 'forge.config.json/x']) assert.deepEqual(cenarios(f), [], f);
});

test('vários ficheiros do núcleo pedem o cenário uma só vez, depois dos cenários da política e antes de «mudança da política»', () => {
  const p = { criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'] }] };
  assert.deepEqual(decidir('padrao', ['forge.risco.json', 'forge/motor/a.mjs', 'app/checkout/x', 'forge/suites.json', '.github/workflows/a.yml'], p).cenarios,
    ['finalizar compra', VERIFICADOR, POLITICA]);
});

test('uma política que já tem um cenário chamado «mudança do verificador» para esses caminhos não o vê repetido', () => {
  const p = { criticos: [{ cenario: VERIFICADOR, caminhos: ['forge/**'] }, { cenario: 'outro', caminhos: ['nada/**'] }] };
  assert.deepEqual(cenarios('forge/motor/risco.mjs', p), [VERIFICADOR]);
  assert.deepEqual(cenarios('forge.config.json', p), [VERIFICADOR]); // fora dos caminhos desse cenário: entra pela lista
});

test('sem política o núcleo não sobe o fluxo; o `rota` do CLI segue a mesma fronteira com e sem forge.risco.json na pasta', (t) => {
  for (const f of NUCLEO_CRITICO.map((g) => g.replace('**', 'x.mjs'))) assert.deepEqual(decidir('rapido', [f], { criticos: [] }), decidir('rapido', [], { criticos: [] }), f);
  const raiz = mkdtempSync(join(tmpdir(), 'forge-nucleo-rota-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  assert.equal(main(['rota', 'rapido', 'forge/motor/risco.mjs'], raiz).fluxo, 'rapido');
  writeFileSync(join(raiz, 'forge.risco.json'), JSON.stringify({ chave: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }), ...COM_POLITICA }));
  assert.deepEqual(main(['rota', 'rapido', 'forge/motor/risco.mjs'], raiz).cenarios, [VERIFICADOR]);
  assert.equal(main(['rota', 'rapido', 'docs/leia.md'], raiz).fluxo, 'rapido');
});
