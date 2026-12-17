// Oráculo sintético das afetadas (P05): substitui os 3 testes do projeto anterior que liam a árvore real do projeto anterior (afetadas-dependentes,
// corpus dos tickets da #205, «diff real 91126e4..1bdf711»). Cada teste aqui diz a classe do teste real que cobre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afetadas, preparar } from '../motor/afetadas.mjs';
import { ficheirosDoBloco } from '../../perfis/stack/web-python-ts/pytest-bloco.mjs';
import { BLOCOS, MANIFESTO, SHARDS, arvoreAleatoria, criarProjeto } from './apoio/projeto-sintetico.mjs';

const tokens = (s) => (Array.isArray(s.comando) ? s.comando : String(s.comando).split(/\s+/));
const blocoDe = (rel) => BLOCOS.find((l) => new RegExp(`^tests/(sub/)?test_${l}`).test(rel));
const backend = BLOCOS.map((l) => `backend-${l}`);

// os que importam `rel`, direta ou indiretamente, pelo grafo que o GERADOR escreveu (não pelo texto)
function importadores(importa, rel) {
  const rev = new Map();
  for (const [f, alvos] of importa) for (const a of alvos) (rev.get(a) ?? rev.set(a, new Set()).get(a)).add(f);
  const vistos = new Set();
  const fila = [rel];
  while (fila.length) for (const d of rev.get(fila.pop()) ?? []) if (!vistos.has(d)) {
    vistos.add(d);
    fila.push(d);
  }
  return vistos;
}

// afetadas-dependentes, teste 1: «o oráculo tem todos os ficheiros de teste, nenhum fora dos blocos, e há dependentes entre blocos»
// afetadas-dependentes, teste 2: a PROPRIEDADE «os blocos escolhidos contêm os blocos de todos os dependentes transitivos»
const SEMENTES = Array.from({ length: 25 }, (_, i) => 1000 + i);
test('propriedade, 25 árvores aleatórias: as suítes de um teste alterado contêm o bloco dele e os de todos os dependentes transitivos (todo o backend se um conftest depende dele)', async () => {
  let comDependentesEntreBlocos = 0;
  let comConftest = 0;
  for (const semente of SEMENTES) {
    const { ficheiros, importa } = arvoreAleatoria(semente);
    const p = criarProjeto({ ficheiros });
    try {
      const ctx = await preparar(p.d);
      const testes = [...importa.keys()].filter((f) => blocoDe(f));
      // a árvore gerada: cada teste está num bloco do manifesto (a mesma expansão de globs que o pytest-bloco usa)
      const noManifesto = new Set(MANIFESTO.suites.filter((s) => s.grupo === 'backend').flatMap((s) => ficheirosDoBloco(`${p.d}/backend`, tokens(s))));
      assert.deepEqual(testes.filter((f) => !noManifesto.has(f)), [], `semente ${semente}: testes fora dos blocos`);
      for (const f of testes) {
        const deps = importadores(importa, f);
        const sel = afetadas([`backend/${f}`], ctx).suites;
        const esperados = deps.has('tests/conftest.py') ? backend : [...new Set([blocoDe(f), ...[...deps].map(blocoDe).filter(Boolean)])].map((l) => `backend-${l}`);
        const faltam = esperados.filter((b) => !sel.includes(b));
        assert.deepEqual(faltam, [], `semente ${semente}, ${f}: faltam ${faltam} (dependentes: ${[...deps].join(', ')})`);
        if ([...deps].some((d) => blocoDe(d) && blocoDe(d) !== blocoDe(f))) comDependentesEntreBlocos++;
        if (deps.has('tests/conftest.py')) comConftest++;
      }
    } finally {
      p.limpa();
    }
  }
  // a propriedade só prova alguma coisa se o gerador produzir as classes difíceis
  assert.ok(comDependentesEntreBlocos >= 50, `poucos casos com dependentes noutro bloco: ${comDependentesEntreBlocos}`);
  assert.ok(comConftest >= 5, `poucos casos com um conftest a depender: ${comConftest}`);
});

async function comFixa(fn) {
  const p = criarProjeto();
  try {
    return fn(await preparar(p.d));
  } finally {
    p.limpa();
  }
}

// afetadas-dependentes, testes 3–6 (casos com nome do projeto anterior), na árvore fixa
test('d02de77: um teste importado por um teste de outro bloco leva esse bloco', () =>
  comFixa((ctx) => assert.ok(afetadas(['backend/tests/test_a1.py'], ctx).suites.includes('backend-c'))));

test('test_auth.py: um teste importado por testes de 4 blocos leva os 4', () =>
  comFixa((ctx) => assert.deepEqual(afetadas(['backend/tests/test_b3_auth.py'], ctx).suites.filter((n) => n.startsWith('backend-')), backend)));

test('infraestrutura do E2E leva todos os shards; um teste comum não leva nenhum', () =>
  comFixa((ctx) => {
    for (const f of ['backend/tests/e2e_serve.py', 'backend/tests/oauth_falso.py']) {
      const sel = afetadas([f], ctx).suites;
      for (const n of SHARDS) assert.ok(sel.includes(n), `${f}: falta ${n}`);
    }
    assert.ok(!afetadas(['backend/tests/test_a2.py'], ctx).suites.some((n) => n.startsWith('e2e-')));
  }));

test('um conftest.py alterado dá todo o backend', () =>
  comFixa((ctx) => assert.deepEqual(afetadas(['backend/tests/conftest.py'], ctx).suites.filter((n) => n.startsWith('backend-')), backend)));

// corpus.test do projeto anterior (6 tickets do critério 2 da #205 + casos de classe): os testes alterados por um ticket ficam cobertos
test('os testes alterados num diff (código + testes, como nos tickets da #205) ficam todos cobertos pelas suítes escolhidas', () =>
  comFixa((ctx) => {
    const diff = ['backend/app/servico.py', 'backend/tests/test_c1.py', 'backend/tests/sub/test_d6.py', 'frontend/e2e/equipa.spec.ts', 'frontend/lib/equipa.test.mjs'];
    const sel = afetadas(diff, ctx).suites;
    for (const n of ['backend-c', 'backend-d', 'test-unit', ...SHARDS]) assert.ok(sel.includes(n), n);
  }));

// «diff real 91126e4..1bdf711» do docs-478: só documentação → conjunto pequeno, com o bloco do teste que lê o spec, sem frontend
test('um diff só de documentação dá um conjunto pequeno: os blocos dos testes que a leem, nenhuma suíte do frontend', () =>
  comFixa((ctx) => {
    const { suites, porque } = afetadas(['GLOSSARY.md', 'specs/026-x/spec.md', 'specs/029-a/data-model.md', 'specs/030-b/spec.md'], ctx);
    assert.ok(suites.includes('backend-a') && porque['backend-a'].some((p) => p.ficheiro === 'specs/026-x/spec.md' && /documento/.test(p.regra)));
    assert.deepEqual(suites.filter((n) => ['eslint', 'tsc', 'test-unit', ...SHARDS].includes(n)), []);
    assert.ok(suites.length <= 4, suites.join(','));
  }));
