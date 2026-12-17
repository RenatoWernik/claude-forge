// O executor (P04): os formatos das ferramentas (pytest, Playwright) contados pelo texto do resumo, e os ganchos do perfil no manifesto
// (`repetidor` de um bloco pytest, `flaky` de um bloco Playwright no modo lote), desligados sem eles. Oráculo: resumos reais das ferramentas
// e scripts falsos que escrevem o que os verdadeiros escrevem.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { contagens, estadoDe } from '../motor/executor.mjs';
import * as k from './apoio/executor-real.mjs';
import { FORMATOS } from './apoio/perfil-de-teste.mjs';
import { limpo, registaRaiz } from './apoio/motor-robustez.mjs'; // R11: a limpeza do motor no fim de cada teste que lança o executor; R8 (i): o repo() regista a raiz e atira fora de um test('…', limpo(fn))

// P19a: os formatos pytest e playwright são declarações `resumo` do perfil de teste (ADR-0020)
const pytest = (out) => contagens({ tipo: 'comando', formato: 'pytest' }, out, 0, FORMATOS);
const playwright = (out) => contagens({ tipo: 'comando', formato: 'playwright' }, out, 0, FORMATOS);

test('pytest: a última linha de resumo conta (passados, falhados com erros, saltados com xfailed); sem resumo é «erro»', () => {
  const r = pytest('a\n3 failed, 329 passed, 2 skipped in 12.3s\n');
  assert.deepEqual([r.pass, r.fail, r.skip], [329, 3, 2]);
  const c = pytest('==== 1 passed, 1 xfailed, 1 error, 1 xpassed in 1.02s ====\n');
  assert.deepEqual([c.pass, c.fail, c.skip], [2, 1, 1]);
  const nada = pytest('collected 0 items\n');
  assert.equal(nada.pass, null);
  assert.equal(estadoDe(0, nada), 'erro', 'sem resumo não há prova de que correu um teste');
});

test('Playwright: uma linha por contagem (passed, flaky, failed, interrupted, skipped, did not run); sem nenhuma é «erro»', () => {
  const c = playwright('Running 21 tests\n  18 passed (2.0m)\n  1 flaky\n  2 skipped\n');
  assert.deepEqual([c.pass, c.fail, c.skip], [19, 0, 2]);
  const m = playwright('  1 failed\n  1 interrupted\n  3 did not run\n  5 passed (10s)\n');
  assert.deepEqual([m.pass, m.fail, m.skip], [5, 2, 3]);
  assert.equal(estadoDe(1, playwright('Error: no tests found\n')), 'erro');
});

// R8 (i): todo o repositório do ficheiro passa por aqui; fora de um test('…', limpo(fn)) atira (o motor dele ficaria vivo depois de uma falha)
const repo = (nome, ficheiros) => registaRaiz(k.repo(nome, ficheiros));
const resultado = (raiz) => {
  const p = join(raiz, '.forge', 'resultados');
  return readdirSync(p).filter((f) => f.endsWith('.json')).map((f) => k.lerJson(join(p, f)))[0];
};
const corre = async (raiz, extra = {}) => {
  const p = k.lancaExecutor(raiz, k.ambiente(extra));
  return { rc: await p.fim, saida: p.saida };
};

// um bloco pytest falso (node -e) e um repetidor falso que escreve o que o repetidor do perfil escreve
const BLOCO = { nome: 'bloco', tipo: 'comando', formato: 'pytest', limite_s: 60, comando: ['node', '-e', "console.log('2 passed in 0.1s')"] };
const REPETIDOR = "console.log('forge-repetir: flaky novo (#7) tentativa=2: tests/test_x.py::t'); console.log('3 passed in 0.2s');\n";

test('gancho repetidor: com ele, o bloco pytest corre pelo repetidor (e os flaky ficam no resultado); sem ele, ou com FORGE_REPETIR=0, corre direto', limpo(async () => {
  const com = repo('rep', { 'forge/suites.json': k.manifesto([BLOCO], { repetidor: 'forge/repetir.mjs' }), 'forge/repetir.mjs': REPETIDOR });
  let r = await corre(com);
  assert.equal(r.rc, 0, r.saida);
  let u = resultado(com).unidades[0];
  assert.equal(u.pass, 3, 'contou o resumo do repetidor');
  assert.deepEqual(u.flakies, [{ estado: 'novo', numero: '7', tentativa: 2, teste: 'tests/test_x.py::t' }]);
  const desligado = repo('rep0', { 'forge/suites.json': k.manifesto([BLOCO], { repetidor: 'forge/repetir.mjs' }), 'forge/repetir.mjs': REPETIDOR });
  r = await corre(desligado, { FORGE_REPETIR: '0' });
  assert.equal(resultado(desligado).unidades[0].pass, 2, 'FORGE_REPETIR=0 corre o bloco direto');
  const sem = repo('semrep', { 'forge/suites.json': k.manifesto([BLOCO]) });
  r = await corre(sem);
  u = resultado(sem).unidades[0];
  assert.equal(u.pass, 2, 'sem o gancho no manifesto o bloco corre direto');
  assert.equal(u.flakies, undefined);
}));

// um bloco Playwright falso e um gancho flaky falso que sai com 1 (uma falha real no relatório)
const E2E = { nome: 'e2e-1', tipo: 'comando', formato: 'playwright', limite_s: 60, comando: ['node', '-e', "console.log('  4 passed (1s)')"] };
const FLAKY_FALHA = "console.log('falha real em e2e/x.spec.ts'); process.exit(1);\n";

test('gancho flaky: no modo lote, um bloco Playwright verde fica «fail» se o gancho encontra uma falha real; sem o gancho, ou fora do modo lote, nada muda', limpo(async () => {
  const com = repo('fl', { 'forge/suites.json': k.manifesto([E2E], { flaky: 'forge/flaky.mjs' }), 'forge/flaky.mjs': FLAKY_FALHA });
  let r = await corre(com, { FORGE_MODO_LOTE: '1' });
  assert.equal(r.rc, 1, r.saida);
  const u = resultado(com).unidades[0];
  assert.equal(u.estado, 'fail');
  assert.match(u.motivo, /o gancho flaky saiu com 1: falha real/);
  const foraDoLote = repo('fl0', { 'forge/suites.json': k.manifesto([E2E], { flaky: 'forge/flaky.mjs' }), 'forge/flaky.mjs': FLAKY_FALHA });
  r = await corre(foraDoLote);
  assert.equal(r.rc, 0, r.saida);
  const sem = repo('semfl', { 'forge/suites.json': k.manifesto([E2E]) });
  r = await corre(sem, { FORGE_MODO_LOTE: '1' });
  assert.equal(r.rc, 0, r.saida);
}));

test('um gancho mal escrito no manifesto é erro de uso (saída 2), com o nome do campo', limpo(async () => {
  const raiz = repo('mau', { 'forge/suites.json': k.manifesto([BLOCO], { repetidor: '' }) });
  const r = await corre(raiz);
  assert.equal(r.rc, 2);
  assert.match(r.saida, /repetidor é o caminho de um script/);
}));

test('sem forge.config.json, o executor diz o que fazer (saída 2)', limpo(async () => {
  const raiz = repo('semconfig', { 'forge/suites.json': k.manifesto([BLOCO]) });
  k.git(raiz, 'rm', '-q', 'forge.config.json');
  const r = await corre(raiz);
  assert.equal(r.rc, 2);
  assert.match(r.saida, /forge\.config\.json: em falta.*forge init/);
}));
