// O flaky do E2E no modo lote nunca fica verde em silêncio (P06; os testes F4/F5 da INFRA-01 do projeto anterior em versão anterior, com o apoio do Forge).
//  - flaky.mjs aceita vários relatórios (um por shard) e sai ≠ 0 com `errors` no topo (globalTimeout, teardown de worker), com um teste interrompido,
//    com um relatório em falta ou corrompido; os restantes relatórios continuam a ser lidos (os flakies deles não se perdem);
//  - o executor, em modo lote (FORGE_MODO_LOTE=1) e com o gancho `flaky` no manifesto, dá a cada bloco Playwright o seu relatório (E2E_RELATORIO) e chama o gancho no fim dele.
// Corpus real: os dois relatórios de corridas que o Playwright 1.64.1 deu como falhadas (fixtures/playwright-erros).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as k from './apoio/flaky-k.mjs';

const SCRIPT = k.join(k.RAIZ, k.SCRIPT.flaky);
const FALSO = k.join(k.TESTES, 'apoio', 'playwright-falso.mjs');
const REAL = (nome) => k.join(k.TESTES, 'fixtures', 'playwright-erros', nome);

function escreveRel(relatorio) {
  const f = k.join(k.pasta('rel'), 'relatorio.json');
  k.writeFileSync(f, typeof relatorio === 'string' ? relatorio : JSON.stringify(relatorio));
  return f;
}
function corre(gh, ficheiros, args = null) {
  const a = args ?? ['--playwright', ...ficheiros];
  const r = k.spawnSync(process.execPath, [SCRIPT, ...a], { cwd: k.RAIZ, env: k.ambiente(gh), encoding: 'utf8', timeout: 90000, windowsHide: true });
  return { rc: r.status, saida: `${r.stdout}\n${r.stderr}` };
}
const verde = (ficheiro = 'inicio.spec.ts', titulo = 'abre o início') => k.relatorioPlaywright([{ ficheiro, titulo, tentativas: ['passed'] }]);
const flaky = (ficheiro, titulo, erro) => k.relatorioPlaywright([{ ficheiro, titulo, tentativas: ['failed', 'passed'], erro }]);

test('F4 vários relatórios: o flaky de cada shard abre a sua issue e o verde dá 0', () => {
  const gh = k.ghFalso();
  const r = corre(gh, [escreveRel(flaky('a.spec.ts', 'um', 'Error: MARCA-A')), escreveRel(verde()), escreveRel(flaky('c.spec.ts', 'três', 'Error: MARCA-C'))]);
  assert.equal(r.rc, 0, r.saida);
  const c = k.criacoes(gh);
  assert.deepEqual(c.map((x) => x.titulo).sort(), [k.TITULO_ISSUE('a.spec.ts', 'um'), k.TITULO_ISSUE('c.spec.ts', 'três')].sort());
});

test('F4 a opção repetida (--playwright a --playwright b) equivale à lista', () => {
  const gh = k.ghFalso();
  const r = corre(gh, null, ['--playwright', escreveRel(flaky('a.spec.ts', 'um', 'Error: A')), '--playwright', escreveRel(flaky('b.spec.ts', 'dois', 'Error: B'))]);
  assert.equal(r.rc, 0, r.saida);
  assert.equal(k.criacoes(gh).length, 2);
});

test('F4 uma falha real num shard dá 1 e os flakies dos outros não se perdem', () => {
  const gh = k.ghFalso();
  const real = k.relatorioPlaywright([{ ficheiro: 'x.spec.ts', titulo: 'cai sempre', tentativas: ['failed', 'failed', 'failed'] }]);
  const r = corre(gh, [escreveRel(flaky('a.spec.ts', 'um', 'Error: A')), escreveRel(real)]);
  assert.equal(r.rc, 1, r.saida);
  assert.match(r.saida, /FALHOU em todas as tentativas: x\.spec\.ts › cai sempre/);
  assert.equal(k.criacoes(gh).length, 1);
});

test('F4 `errors` no topo com todos os testes verdes: ≠ 0 (o Playwright saiu com 1)', () => {
  const gh = k.ghFalso();
  const rel = verde();
  rel.errors = [{ message: 'Error: Timed out waiting 3s for the test suite to run' }];
  const r = corre(gh, [escreveRel(rel)]);
  assert.notEqual(r.rc, 0, r.saida);
  assert.match(r.saida, /erro fora de qualquer teste/);
});

test('F4 corpus real: globalTimeout que interrompe um teste (skipped + errors) e teardown de worker que rebenta (passed + errors) dão ≠ 0', () => {
  for (const nome of ['globaltimeout-interrompe-teste.json', 'teardown-de-worker-rebenta.json']) {
    const r = corre(k.ghFalso(), [REAL(nome)]);
    assert.notEqual(r.rc, 0, `${nome}: o Playwright saiu com 1 e o flaky.mjs com 0\n${r.saida}`);
  }
});

test('F4 um teste interrompido (resultado «interrupted») dá 1 mesmo sem `errors`', () => {
  const rel = k.relatorioPlaywright([{ ficheiro: 'x.spec.ts', titulo: 'interrompido', tentativas: ['interrupted'], esperado: 'passed' }]);
  rel.suites[0].specs[0].tests[0].status = 'skipped'; // como o Playwright o marca quando o globalTimeout o corta: o estado do teste não é «unexpected»
  const r = corre(k.ghFalso(), [escreveRel(rel)]);
  assert.equal(r.rc, 1, r.saida);
});

test('F4 relatório em falta, vazio de testes ou corrompido: ≠ 0; os outros relatórios continuam a ser lidos', () => {
  for (const mau of [k.join(k.pasta('falta'), 'nao-existe.json'), escreveRel('{ nao e json'), escreveRel({ suites: [], errors: [] })]) {
    const gh = k.ghFalso();
    const r = corre(gh, [escreveRel(flaky('a.spec.ts', 'um', 'Error: A')), mau]);
    assert.notEqual(r.rc, 0, `com ${mau}: ${r.saida}`);
    assert.equal(k.criacoes(gh).length, 1, 'o flaky do relatório bom perdeu-se');
  }
});

test('F4 sem relatórios na linha de comando: ≠ 0', () => {
  assert.notEqual(corre(k.ghFalso(), [], ['--playwright']).rc, 0);
  assert.notEqual(corre(k.ghFalso(), [], []).rc, 0);
});

// --- o executor em modo lote: um relatório por bloco e o flaky.mjs no fim de cada um --------------------------------------------------
const bloco = (nome, pronto) => ({ nome, tipo: 'comando', grupo: 'frontend', formato: 'playwright', limite_s: 120, comando: ['node', FALSO, pronto] });
async function executor(blocos, { lote = true, antes = null } = {}) {
  const raiz = k.repo('f5', {
    'forge.config.json': '{"versao":1,"projeto":{"nome":"t"},"perfil_stack":"t"}',
    'forge/suites.json': k.manifesto(blocos.map((b) => bloco(b.nome, b.pronto)), { flaky: SCRIPT }), // o gancho do P04
    '.gitignore': '.forge/\ntest-results/\n',
  });
  if (antes) antes(raiz);
  const gh = k.ghFalso();
  const tmp = k.pasta('f5-tmp');
  const env = k.ambiente(gh, { [k.VAR.vagasDir]: k.pasta('f5-vagas'), TEMP: tmp, TMP: tmp, ...(lote ? { [k.VAR.modoLote]: '1' } : {}) });
  const { rc, saida } = await k.correExecutor(raiz, env);
  // o estado e o motivo de cada bloco, do ficheiro de resultados do executor (a saída só diz «N com falha»)
  const pasta = k.join(raiz, '.forge', 'resultados');
  const ficheiro = k.existsSync(pasta) ? k.readdirSync(pasta).find((f) => f.endsWith('-p1.json')) : null;
  const unidades = ficheiro ? k.lerJson(k.join(pasta, ficheiro)).unidades : [];
  return { rc, saida, gh, raiz, unidades, estado: (n) => unidades.find((u) => u.suite === n) };
}

test('F5 lote: cada bloco Playwright tem o seu relatório e o flaky de cada um é registado (nenhum relatório sobrescreve outro)', async () => {
  const p1 = escreveRel(flaky('a.spec.ts', 'um', 'Error: MARCA-SHARD-1'));
  const p2 = escreveRel(flaky('b.spec.ts', 'dois', 'Error: MARCA-SHARD-2'));
  const r = await executor([{ nome: 'e2e-1', pronto: p1 }, { nome: 'e2e-2', pronto: p2 }]);
  assert.equal(r.rc, 0, r.saida);
  assert.deepEqual(k.criacoes(r.gh).map((x) => x.titulo).sort(), [k.TITULO_ISSUE('a.spec.ts', 'um'), k.TITULO_ISSUE('b.spec.ts', 'dois')].sort(), 'um flaky ficou verde em silêncio');
  for (const n of ['e2e-1', 'e2e-2']) assert.ok(k.existsSync(k.join(r.raiz, '.forge', 'e2e', `relatorio-${n}.json`)), `falta o relatório de ${n}`);
});

test('F5 lote: `errors` no topo do relatório de um bloco que passou vermelha o bloco, e o outro continua verde', async () => {
  const mau = verde();
  mau.errors = [{ message: 'teardown do worker rebentou' }];
  const r = await executor([{ nome: 'e2e-1', pronto: escreveRel(verde()) }, { nome: 'e2e-2', pronto: escreveRel(mau) }]);
  assert.notEqual(r.rc, 0, r.saida);
  assert.equal(r.estado('e2e-1').estado, 'pass');
  assert.equal(r.estado('e2e-2').estado, 'erro');
  assert.match(r.estado('e2e-2').motivo, /o gancho flaky saiu com 2.*erro fora de qualquer teste/);
});

test('F5 lote: um bloco que não escreveu o relatório nunca fica verde (e um relatório velho de outra corrida não conta)', async () => {
  const velho = escreveRel(verde());
  const r = await executor([{ nome: 'e2e-1', pronto: '-' }], {
    antes: (raiz) => { k.mkdirSync(k.join(raiz, '.forge', 'e2e'), { recursive: true }); k.cpSync(velho, k.join(raiz, '.forge', 'e2e', 'relatorio-e2e-1.json')); },
  });
  assert.notEqual(r.rc, 0, r.saida);
  assert.equal(r.estado('e2e-1').estado, 'erro');
  assert.match(r.estado('e2e-1').motivo, /o gancho flaky saiu com 2.*ausente ou ilegível/);
});

test('F5 GUARDA fora do modo lote: nenhum relatório, nenhuma chamada ao flaky.mjs e o bloco passa como sempre', async () => {
  const r = await executor([{ nome: 'e2e-1', pronto: escreveRel(flaky('a.spec.ts', 'um', 'Error: A')) }], { lote: false });
  assert.equal(r.rc, 0, r.saida);
  assert.deepEqual(r.gh.chamadas(), []);
  assert.ok(!k.existsSync(k.join(r.raiz, '.forge', 'e2e')), 'criou a pasta de relatórios fora do modo lote');
});
