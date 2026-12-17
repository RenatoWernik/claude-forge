// INFRA-01, C4 (Ronda −1, crítico): flaky automático no backend.
// Contrato (#263, revisto pelo T6): com vermelhos, o executor volta a correr o BLOCO INTEIRO até 2 vezes (NUNCA com --lf, que não existe com o
// cacheprovider desligado e se baralha com blocos em paralelo); passa quando o bloco volta a correr → `flaky` (mesma regra do C3: abre ou atualiza,
// sem duplicar, chave = ficheiro + título); falha sempre → código ≠ 0. Oráculo: corredor falso com resultados programados (corpus ≥ 5 casos) →
// classificação e código de saída esperados em 100 %.
// T6 (regra única dos intermitentes; achado A2 da revisão de 13/12): a regra antiga (resposta 6 do orquestrador do #263) repetia só as falhas, pelos
// node ids do JUnit, e um teste que só falha depois de outro do mesmo bloco passava sozinho e saía `flaky`. Os casos abaixo que fixavam essa forma de
// repetir passaram ao plano por modo ({ testes, bloco, isolado }) e afirmam que a repetição é o bloco inteiro; o resto de cada um ficou como estava.
// O corredor falso (critico-infra-01-r0-pytest-falso.mjs) fica no lugar do pytest-bloco + pytest e recebe as MESMAS opções que o backend-01 do
// suites.json real: se o manifesto continuar com `-p no:cacheprovider`, um --lf acaba como no pytest real (saída 4, «unrecognized arguments»).
// Interface assumida: critico-infra-01-r0-comum.mjs (VAR.modoLote, VAR.vagasDir, TITULO_ISSUE). O executor corre contra um repositório falso (--raiz).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as k from './apoio-k.mjs';

const REAL = k.lerJson(k.join(k.RAIZ, 'perfis', 'stack', 'web-python-ts', 'suites.json')); // o manifesto modelo do perfil (no projeto anterior: o suites.json real)
const B01 = REAL.suites.find((s) => s.nome === 'backend-01');
const OPCOES = B01.comando.slice(2); // os globs e as opções do pytest do backend-01 real (o corredor falso ignora os globs)
const GLOBS = OPCOES.filter((a) => /^tests[\\/]/.test(a) || a.startsWith('--ignore='));

const T1 = 'tests/test_ritmo.py::test_t1', T2 = 'tests/test_ritmo.py::test_t2';

async function corre(plano, { lote = true, existentes = [], falhar = null } = {}) {
  const raiz = k.repo('c4', {
    'forge/suites.json': k.manifesto([{ nome: 'backend-01', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 120,
      comando: ['node', k.FALSO('pytest-falso.mjs'), ...OPCOES] }]),
    'forge/mapa-suites.json': k.MAPA,
    'backend/tests/test_ritmo.py': 'def test_t1():\n    pass\n',
  });
  const dir = k.pasta('c4-plano'), f = k.join(dir, 'plano.json');
  k.writeFileSync(f, JSON.stringify(plano));
  const gh = k.ghFalso({ existentes, falhar });
  const tmp = k.pasta('c4-tmp');
  const env = k.ambiente(gh, { FAKE_PYTEST_PLANO: f, [k.VAR.vagasDir]: k.pasta('c4-vagas'), TEMP: tmp, TMP: tmp, ...(lote ? { [k.VAR.modoLote]: '1' } : { FORGE_REPETIR: '0' }) }); // #452: a repetição já não depende do modo lote; só se desliga com FORGE_REPETIR=0
  const { rc, saida } = await k.correExecutor(raiz, env);
  return { rc, saida, gh, chamadas: k.lerJsonl(`${f}.chamadas.jsonl`) };
}
// uma repetição do bloco inteiro (T6): os mesmos globs da 1.ª corrida, sem --lf e sem nenhum node id (que voltaria a correr só o teste)
const blocoInteiro = (c) => {
  const lf = c.args.filter((a) => a === '--lf' || a === '--last-failed' || a.startsWith('--lfnf'));
  const ids = c.args.filter((a) => a.includes('::'));
  assert.deepEqual(lf, [], `a repetição usou ${lf.join(' ')} (o contrato manda voltar a correr o bloco)`);
  assert.deepEqual(c.args.filter((a) => GLOBS.includes(a)), GLOBS, `a repetição não levou os globs do bloco: ${c.args.join(' ')}`);
  assert.deepEqual(ids, [], `a repetição correu só por node id (passar sozinho não absolve): ${ids.join(' ')}`);
};
const sobre = (c, ficheiro, titulo) => c.titulo.includes(ficheiro) && c.titulo.includes(titulo);
const falha = (falham, erro) => ({ falham, passam: 9, ...(erro ? { erro } : {}) });
// o plano por modo do corredor falso (T6): no bloco correm sempre os mesmos 10 testes; `bloco` = um passo por corrida do bloco inteiro, `isolado` = um
// passo por corrida só com node ids (o último passo de cada um repete-se)
const TESTES = [T1, T2, ...Array.from({ length: 8 }, (_, i) => `tests/test_ok.py::test_ok_${i}`)];
const VERDE = {}, falhaB = (ids, erro) => ({ falham: ids, ...(erro ? { erro } : {}) });
const plano = (bloco, isolado = [VERDE], testes = TESTES) => ({ testes, bloco, isolado });

test('C4 GUARDA verde: uma só corrida, saída 0, nenhuma issue', async () => {
  const r = await corre([{ passam: 10 }]);
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.equal(r.chamadas.length, 1, 'repetiu um bloco verde');
  assert.deepEqual(k.criacoes(r.gh), []);
});

test('C4 flaky (falha, passa quando o bloco inteiro volta a correr): saída 0, repetição do bloco inteiro e uma issue flaky', async () => {
  const r = await corre(plano([falhaB([T1], 'AssertionError: MARCA-C4-FLAKY'), VERDE]));
  assert.equal(r.rc, 0, `um flaky do backend não bloqueia: ${r.saida.slice(-1500)}`);
  assert.equal(r.chamadas.length, 2, `chamadas ao pytest: ${r.chamadas.length}`);
  blocoInteiro(r.chamadas[1]);
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(sobre(c[0], 'tests/test_ritmo.py', 'test_t1'), c[0].titulo);
  assert.ok(c[0].labels.includes('flaky'));
  assert.match(c[0].corpo, /MARCA-C4-FLAKY/, 'a issue não leva o log');
});

test('C4 falha sempre: 1 + 2 repetições, saída ≠ 0 e nenhuma issue flaky', async () => {
  const r = await corre(plano([falhaB([T1])], [falhaB([T1])]));
  assert.notEqual(r.rc, 0, 'uma falha real passou como verde');
  assert.equal(r.chamadas.length, 3, `esperadas 3 corridas (1 + 2 repetições), houve ${r.chamadas.length}`);
  blocoInteiro(r.chamadas[1]);
  blocoInteiro(r.chamadas[2]);
  assert.deepEqual(k.criacoes(r.gh), []);
});

test('C4 passa só à 2.ª repetição: flaky, saída 0', async () => {
  const r = await corre(plano([falhaB([T1]), falhaB([T1]), VERDE], [falhaB([T1]), VERDE]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.equal(r.chamadas.length, 3);
  blocoInteiro(r.chamadas[1]);
  blocoInteiro(r.chamadas[2]);
  assert.equal(k.criacoes(r.gh).length, 1);
});

test('C4 misto (t1 flaky, t2 falha sempre): ≠ 0 e só a issue de t1', async () => {
  const r = await corre(plano([falhaB([T1, T2]), falhaB([T2])], [falhaB([T2])]));
  assert.notEqual(r.rc, 0, 'a falha real de t2 passou como verde');
  assert.equal(r.chamadas.length, 3, `${r.chamadas.length} corridas`);
  blocoInteiro(r.chamadas[1]);
  blocoInteiro(r.chamadas[2]); // T6: o t1, que já tinha passado, volta a correr com o bloco (a regra antiga proibia-o)
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(sobre(c[0], 'tests/test_ritmo.py', 'test_t1') && !c[0].titulo.includes('test_t2'), c[0].titulo);
});

test('C4 repetição que não corre nenhum teste (saída 5) não é prova: ≠ 0 e nenhuma issue', async () => {
  const r = await corre([falha([T1]), { texto: 'no tests ran in 0.01s\n', rc: 5 }]);
  assert.notEqual(r.rc, 0, '«no tests ran» na repetição passou como verde');
  assert.ok(r.chamadas.length >= 2, `não repetiu (${r.chamadas.length} corrida): o caso não chega à classificação`);
  assert.deepEqual(k.criacoes(r.gh), []);
});

test('C4 GUARDA erro de coleta (saída 2) nunca vira flaky', async () => {
  const r = await corre([{ texto: '==== ERRORS ====\nERROR collecting tests/test_ritmo.py\nInterrupted: 1 error during collection\n1 error in 0.30s\n', rc: 2 }, { passam: 10 }]);
  assert.notEqual(r.rc, 0, 'um erro de coleta passou como verde');
  assert.deepEqual(k.criacoes(r.gh), []);
  assert.ok(r.saida.length > 0);
});

test('C4 flaky já com issue aberta: atualiza e não duplica', async () => {
  const r = await corre(plano([falhaB([T1], 'AssertionError: MARCA-C4-JA-TEM'), VERDE]), {
    existentes: [{ number: 90, title: k.TITULO_ISSUE('tests/test_ritmo.py', 'test_t1'), body: 'antes' }] });
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.deepEqual(k.criacoes(r.gh), [], 'duplicou a issue');
  assert.ok(k.atualizacoes(r.gh).some((x) => x.numero === '90' && /MARCA-C4-JA-TEM/.test(x.corpo)), JSON.stringify(k.atualizacoes(r.gh)));
});

test('C4 segredos no log do pytest nunca vão para a issue', async () => {
  const erro = `AssertionError: recusado ${k.SEGREDOS.join(' ')}`;
  const r = await corre(plano([falhaB([T1], erro), VERDE]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1);
  for (const s of k.SEGREDOS) assert.ok(!c[0].corpo.includes(s) && !c[0].titulo.includes(s), `o segredo ${s.slice(0, 8)}… foi para a issue`);
});

test('C4 gh a falhar nunca esconde uma falha real', async () => {
  const r = await corre(plano([falhaB([T1, T2]), falhaB([T2])], [falhaB([T2])]), { falhar: '*' });
  assert.notEqual(r.rc, 0, 'com o gh em baixo a falha real passou como verde');
  assert.ok(r.chamadas.length >= 2, `sem repetição (${r.chamadas.length}): o modo lote não existe`);
});

test('C4 node id parametrizado (com [ ] e -): lido tal como está no JUnit do bloco repetido e a issue leva-o', async () => {
  const T3 = 'tests/test_ritmo.py::test_t3[pt-PT-1]';
  const r = await corre(plano([falhaB([T3]), VERDE], [VERDE], [T3, ...TESTES]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.equal(r.chamadas.length, 2, `${r.chamadas.length} corridas`);
  blocoInteiro(r.chamadas[1]);
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].titulo.includes('tests/test_ritmo.py') && c[0].titulo.includes('test_t3[pt-PT-1]'), c[0].titulo);
});

// T6: sem o JUnit não se sabe que testes falharam, por isso um bloco que voltasse a passar não absolvia ninguém: não há repetição e a falha fica falha
test('C4 GUARDA sem JUnit (o pytest morreu antes de o escrever): não repete e nunca lhe chama flaky', async () => {
  const r = await corre([{ texto: `FAILED ${T1} - AssertionError\n1 failed, 9 passed in 0.40s\n`, rc: 1 }, { passam: 10 }]);
  assert.notEqual(r.rc, 0, 'uma falha sem JUnit passou como verde');
  assert.equal(r.chamadas.length, 1, `repetiu sem saber quem falhou: ${r.chamadas.length} corridas`);
  assert.deepEqual(k.criacoes(r.gh), []);
});

test('C4 GUARDA: com FORGE_REPETIR=0 não há repetição e a falha fica falha', async () => {
  const r = await corre([falha([T1]), { passam: 1 }], { lote: false });
  assert.notEqual(r.rc, 0);
  assert.equal(r.chamadas.length, 1);
  assert.deepEqual(k.criacoes(r.gh), []);
});
