// Os formatos `pytest` e `playwright` do perfil leem as saídas REAIS de uma corrida da CI (job perfil-web-python-ts, P19-CI; o run está em
// saidas/contagens.json): as verdes do executor e as vermelhas (um passado, um falhado, um saltado). As contagens esperadas vêm do JUnit da mesma
// corrida (paridade.mjs, contarJunit), nunca do texto que se está a ler. É o que dá `verificado: true` aos dois formatos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contagensResumo, formatosDoPerfil, idsDeFalha, resolverFormato } from '../../../../nucleo/motor/formatos.mjs';
import { contarJunit } from './paridade.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const SAIDAS = join(AQUI, 'saidas');
const perfil = JSON.parse(readFileSync(join(AQUI, '..', 'perfil.json'), 'utf8'));
const formatos = formatosDoPerfil(perfil);
const ler = (f) => readFileSync(join(SAIDAS, f), 'utf8');
const { casos } = JSON.parse(ler('contagens.json'));

for (const c of casos) {
  test(`${c.formato} lê ${c.saida} com as contagens do JUnit ${c.junit}`, () => {
    const d = resolverFormato(c.formato, formatos);
    const lido = contagensResumo(d, ler(c.saida));
    const esperado = contarJunit(ler(c.junit));
    assert.ok(esperado.pass + esperado.fail + esperado.skip > 0, 'o JUnit não tem testes');
    assert.deepEqual({ pass: lido.pass, fail: lido.fail, skip: lido.skip }, esperado);
    if (c.falha) assert.deepEqual(idsDeFalha(d, ler(c.saida)).map((x) => x.id ?? x), c.falha);
  });
}

test('os dois formatos do perfil estão verificados e cada um tem uma saída verde e uma vermelha', () => {
  for (const nome of ['pytest', 'playwright']) {
    assert.equal(perfil.formatos[nome].verificado, true, nome);
    const deste = casos.filter((c) => c.formato === nome);
    assert.ok(deste.some((c) => !c.falha) && deste.some((c) => c.falha?.length), nome);
  }
});
