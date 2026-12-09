// ADS #476 (FALHA DO LOTE), #478 (re-corrida seletiva) e #479 (CARGA) do merge-verificado.mjs (P10a; porta de ads:…/merge-verificado-mv.test.mjs no ramo
// fix-win-seletivo): repositórios sintéticos, nunca suítes reais nem o `gh` real. Mudam com o mecanismo (motivo no PLANO, P10a «como ficou»): o corpus do
// #478 é o sintético (o do ADS são diffs do SC: oráculo do perfil, P19). As marcas de .forge/lotes-prontos.json voltaram ao ficheiro real com o P10b
// (no P10a corriam contra um falso do seam `lotes`).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { executa } from '../motor/executor.mjs';
import { PERFIL_TESTE } from './apoio/perfil-de-teste.mjs';
import { comandoIsolado, ePartilhado as ePartilhadoNucleo, isolarPadrao, origemDoPreExistente, partesDoId, passaIsolado3, selecaoIncremental, suitesDoDiff } from '../motor/merge-verificado.mjs';
import { CMD, LISTA, MANIFESTO, MAPA, comCorpo, emProcesso, emProcessoOuErro, entradaDaLista, espera, ghFalso, juncaoVermelha, lista, repo, tabelaDoFecho } from './apoio/mv-repo.mjs';
const ePartilhado = (f, doMapa = []) => ePartilhadoNucleo(f, [...doMapa, ...PERFIL_TESTE.partilhados]); // P19a: os manifestos de pacotes são partilhados do perfil de teste

const ID = 'front::versao um (b)';

// ---------- #479 CARGA ----------
test('#479 critério 2: passa 3/3 isolado e passa no destino → CARGA (sai 0, métrica e issue flaky); falha sempre, ou 1 em 3, → NOVA FALHA', async () => {
  const r = repo();
  try {
    juncaoVermelha(r);
    const flakies = [];
    let chamadas = 0;
    let o = await emProcesso(r, ['lado-b', 'lado-a'], { isolar: () => { chamadas++; return true; }, registaFlaky: (f) => { flakies.push(...f); return []; } });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /CARGA front::versao um \(b\)/);
    assert.match(o.texto, /merge-verificado: carga 1/);
    assert.equal(chamadas, 3);
    assert.deepEqual(flakies.map((f) => [f.ficheiro, f.titulo]), [['front', 'versao um (b)']]);
    o = await emProcesso(r, ['lado-b', 'lado-a'], { isolar: () => false });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /NOVA FALHA front::versao um \(b\)/);
    assert.doesNotMatch(o.texto, /CARGA/);
    let n = 0;
    o = await emProcesso(r, ['lado-b', 'lado-a'], { isolar: () => ++n !== 2 });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /NOVA FALHA/);
  } finally { r.limpa(); }
});

test('#479 critério 3: uma unidade inteira (`unidade:X`: nada lido) nunca é CARGA, mesmo com o isolado a passar', async () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
    r.ramo('lado-b', () => r.novoManifesto(['node', '-e', 'process.exit(1)']));
    let chamadas = 0;
    const o = await emProcesso(r, ['lado-b', 'lado-a'], { isolar: () => { chamadas++; return true; } });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /NOVA FALHA unidade:front/);
    assert.equal(chamadas, 0, 'uma unidade inteira nunca se re-corre como teste isolado');
  } finally { r.limpa(); }
});

test('#479 ponta a ponta (isolamento real em node --test): falha na 1.ª vez e passa isolado → CARGA; um teste que falha sempre → NOVA FALHA', () => {
  const r = repo();
  try {
    const marca = join(r.d, 'marca').replace(/\\/g, '/');
    juncaoVermelha(r, comCorpo('carga', `if (!existsSync('${marca}')) { writeFileSync('${marca}', ''); assert.fail('só na 1.ª corrida'); }`));
    let o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /CARGA front::carga/);
    r.g('checkout', '-q', 'lado-b'); r.escreve('web/lib/t2.test.mjs', comCorpo('sempre', 'assert.fail("sempre");')); r.g('add', '.'); r.g('commit', '-q', '-m', 'sempre');
    o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /NOVA FALHA front::sempre/);
  } finally { r.limpa(); }
});

test('#479 falha fechada: um padrão que não apanha o teste (o node imprime `ok - <ficheiro>`) nunca é «passou isolado»', () => {
  const r = repo();
  try {
    assert.equal(isolarPadrao(r.d, 'front', 'front::grupo > versao um'), true, 'o teste existe e passa');
    assert.equal(isolarPadrao(r.d, 'front', 'front::nome que nao existe'), false, 'nenhum teste casa: não prova nada');
  } finally { r.limpa(); }
});

test('#479 oráculo (ids reais da noite): comando isolado por formato; passaIsolado3 pára na 1.ª falha; ficheiro e título da issue flaky', async () => {
  const r = repo();
  try {
    const tap = comandoIsolado(r.d, 'front', 'front::grupo > versao um (b)');
    assert.deepEqual(tap.comando.slice(1, 4), ['--test', '--test-name-pattern', '^versao um \\(b\\)$']);
    assert.equal(tap.comando.at(-1), 'web/lib/m.test.mjs', 'os ficheiros ficam no fim');
    assert.equal(comandoIsolado(r.d, 'front', 'unidade:front'), null);
    assert.equal(comandoIsolado(r.d, 'nao-existe', 'x::y'), null);
  } finally { r.limpa(); }
  assert.deepEqual(partesDoId('[desktop] › campanhas-coisa.spec.ts › texto hostil'), { ficheiro: 'campanhas-coisa.spec.ts', titulo: 'texto hostil' });
  assert.deepEqual(partesDoId('tests/test_agendador.py::test_heartbeats'), { ficheiro: 'tests/test_agendador.py', titulo: 'test_heartbeats' });
  let n = 0;
  assert.equal(await passaIsolado3('w', 's', 'i', () => { n++; return false; }), false);
  assert.equal(n, 1);
});

test('#479 o isolado corre pela linha de comando da PRÓPRIA unidade, restrita ao id (pytest: node id sem alvos/-n/junit; Playwright: ficheiro + grep + projeto, sem shard)', () => {
  const pytest = { nome: 'back', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'forge/perfil/pytest-bloco.mjs', 'tests/test_[ab]*.py', '--lentos', '--tb=short', '--durations=15', '-p', 'no:cacheprovider', '--junitxml=.forge/junit/b.xml', '-n', '2'] };
  const e2e = { nome: 'e2e-03', tipo: 'comando', grupo: 'frontend', formato: 'playwright', limite_s: 60, comando: 'cd /d web && node_modules\\.bin\\playwright.cmd test --project=desktop --project=mobile --shard=3/14' };
  const r = repo({ manifesto: { ...MANIFESTO, suites: [pytest, e2e] } });
  try {
    assert.deepEqual(comandoIsolado(r.d, 'back', 'tests/test_agendador.py::test_heartbeats').comando,
      ['node', 'forge/perfil/pytest-bloco.mjs', '--lentos', '--tb=short', '-p', 'no:cacheprovider', 'tests/test_agendador.py::test_heartbeats']);
    assert.equal(comandoIsolado(r.d, 'e2e-03', '[mobile] › campanhas-coisa.spec.ts › texto hostil').comando,
      'cd /d web && node_modules\\.bin\\playwright.cmd test "campanhas-coisa.spec.ts" --grep "texto hostil" --project=mobile');
  } finally { r.limpa(); }
});

// Caso de origem no ADS: o id do Playwright no Windows traz `e2e\x.spec.ts`; o Playwright lê o ficheiro como regex e `\c` não bate em nada → 0 testes
test('#479 o ficheiro do isolado Playwright vai com / (um id com \\ do Windows dava 0 testes)', () => {
  const e2e = { nome: 'e2e-01', tipo: 'comando', grupo: 'frontend', formato: 'playwright', limite_s: 60, comando: 'cd /d web && npx playwright test --shard=1/14' };
  const r = repo({ manifesto: { ...MANIFESTO, suites: [e2e] } });
  try {
    for (const dir of ['e2e\\', 'e2e/', 'e2e\\sub\\']) {
      const c = comandoIsolado(r.d, 'e2e-01', `[desktop] › ${dir}conexoes-espelho.spec.ts › espelho avisa`).comando;
      assert.ok(c.includes(` "${dir.replace(/\\/g, '/')}conexoes-espelho.spec.ts" `), c);
      assert.ok(!/"[^"]*\\[^"]*\.spec\.ts"/.test(c), c);
    }
  } finally { r.limpa(); }
});

test('#479 o ambiente do executor chega ao processo isolado: o do processo + `env` do manifesto e da suíte; nunca os tokens do gh', () => {
  const saidaEnv = join(tmpdir(), `mv-env-${process.pid}.json`).split(sep).join('/');
  const nomes = ['MV_CONTENTOR', 'MV_PYTHON', 'GH_TOKEN', 'MV_REAL'], guarda = nomes.map((k) => [k, process.env[k]]);
  const r = repo({ manifesto: { ...MANIFESTO, env: { MV_DO_MANIFESTO: 'sim', MV_REAL: '@real' }, suites: [{ ...MANIFESTO.suites[0], env: { MV_DA_SUITE: 'sim' } }] } });
  try {
    Object.assign(process.env, { MV_CONTENTOR: 'contentor-x', MV_PYTHON: 'py-x', GH_TOKEN: 'FAKETOKEN_nunca', MV_REAL: 'real-x' });
    r.escreve('web/lib/m.test.mjs', comCorpo('versao um', `assert.equal(versao, 1); writeFileSync('${saidaEnv}', JSON.stringify(process.env));`));
    assert.equal(isolarPadrao(r.d, 'front', 'front::versao um'), true);
    const env = JSON.parse(readFileSync(saidaEnv, 'utf8'));
    assert.deepEqual([env.MV_CONTENTOR, env.MV_PYTHON, env.MV_DO_MANIFESTO, env.MV_DA_SUITE, env.MV_REAL], ['contentor-x', 'py-x', 'sim', 'sim', 'real-x']);
    assert.equal(env.GH_TOKEN, undefined);
  } finally {
    for (const [k, v] of guarda) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(saidaEnv, { force: true }); r.limpa();
  }
});

// ---------- #476 FALHA DO LOTE ----------
test('#476 critério 1: lote → principal com um vermelho que passa na principal reprova como FALHA DO LOTE; o mesmo id na lista da principal passa', async () => {
  const r = repo(), gh = ghFalso(mkdtempSync(join(tmpdir(), 'gh-mv-')), 470);
  const fecho = join(r.d, '.forge', 'fechos', 'fecho-lote-y');
  mkdirSync(fecho, { recursive: true }); writeFileSync(join(fecho, 'achados.md'), tabelaDoFecho(470));
  try {
    r.ramo('principal', () => { r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'); r.escreve('web/lib/m.test.mjs', espera('versao dois', 2)); });
    r.g('branch', 'main', 'principal');
    r.ramo('lote-y', () => { r.escreve('web/lib/t2.test.mjs', espera('versao um (b)', 1)); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); });
    let o = await emProcesso(r, ['lote-y', 'main'], { gh, isolar: () => false });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /FALHA DO LOTE front::versao um \(b\)/);
    r.g('checkout', '-q', 'main'); r.escreve(LISTA, lista(entradaDaLista(ID))); r.g('add', '.'); r.g('commit', '-q', '-m', 'lista');
    o = await emProcesso(r, ['lote-y', 'main'], { gh });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /PRÉ-EXISTENTE .*versao um \(b\).*falhas-conhecidas/);
    assert.doesNotMatch(o.texto, /FALHA DO LOTE/);
  } finally { r.limpa(); rmSync(dirname(gh), { recursive: true, force: true }); }
});

test('#476 critério 2: com destino lote a saída separa «pré-existente na principal» de «só no lote» (a lista da principal decide)', () => {
  const eLote = (x) => /^lote-/.test(x);
  assert.equal(origemDoPreExistente('lote-x', 'a::b', new Map(), eLote), 'so-no-lote');
  assert.equal(origemDoPreExistente('lote-x', 'a::b', new Map([['a::b', {}]]), eLote), 'main');
  assert.equal(origemDoPreExistente('main', 'a::b', new Map(), eLote), 'main');
  const r = repo();
  try {
    r.comOrigin();
    r.ramo('lote-d', () => { r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'); r.escreve('web/lib/t2.test.mjs', espera('versao um (b)', 1)); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); });
    r.ramo('ticket', () => r.escreve('web/lib/o.txt', 'x\n'), 'lote-d'); // o vermelho já está no lote
    const o = r.corre(['ticket', 'lote-d']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /PRÉ-EXISTENTE SÓ NO LOTE front::versao um \(b\)/);
    assert.match(o.stdout, /pré-existentes na principal 0; pré-existentes só no lote [12]/);
  } finally { r.limpa(); }
});

// ---------- #478 re-corrida seletiva ----------
const back = { nome: 'back', tipo: 'comando', grupo: 'backend', formato: 'tap', limite_s: 60, comando: ['node', '--test', '--test-reporter=tap', 'api/b.test.mjs'] };
const DOIS = { ...MANIFESTO, suites: [back, MANIFESTO.suites[0]] };
const seletiva = (texto) => /RE-CORRIDA SELETIVA/.test(texto);
const B_VERDE = "import test from 'node:test';\ntest('b', () => {});\n";

test('#478 critérios 1 e 3: o 1.º merge corre tudo; a 2.ª corrida (origem só com commits novos) corre só o subconjunto; --completo ou outra origem voltam a tudo', () => {
  const r = repo({ manifesto: DOIS });
  try {
    r.escreve('api/b.test.mjs', B_VERDE); r.g('add', '.'); r.g('commit', '-q', '-m', 'b');
    r.ramo('lado-a', () => r.escreve('web/app/y.txt', 'a\n'), 'base');
    r.ramo('fix', () => r.escreve('api/app/x.txt', '1\n'), 'base');
    let o = r.corre(['fix', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.ok(!seletiva(o.stdout), 'o 1.º merge nunca é seletivo');
    assert.match(o.stdout, /2 suítes afetadas: back, front/);
    r.g('checkout', '-q', 'fix'); r.escreve('api/app/z.txt', '2\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'fix2');
    o = r.corre(['fix', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.ok(seletiva(o.stdout), o.stdout);
    assert.match(o.stdout, /corre 1 de 2 suítes .*: back/);
    assert.doesNotMatch(o.stdout, /\[junção\].*front/);
    o = r.corre(['fix', 'lado-a', '--completo']);
    assert.ok(!seletiva(o.stdout), '--completo força a corrida completa');
    r.g('branch', 'fix-b', 'fix');
    o = r.corre(['fix-b', 'lado-a']);
    assert.ok(!seletiva(o.stdout), 'outra origem para o mesmo destino é um 1.º merge');
    r.g('checkout', '-q', 'fix'); r.escreve('web/package-lock.json', '{}'); r.g('add', '.'); r.g('commit', '-q', '-m', 'lock');
    o = r.corre(['fix', 'lado-a']);
    assert.ok(!seletiva(o.stdout), o.stdout);
  } finally { r.limpa(); }
});

// o registo da última corrida completa de dest--orig, à mão
const regista = (r, destino, extra) => {
  mkdirSync(join(r.d, '.forge/merge-verificado/ultima'), { recursive: true });
  writeFileSync(join(r.d, `.forge/merge-verificado/ultima/${destino}--orig.json`), JSON.stringify({ completa: true, destino, origem: 'orig', V: 'v', completaV: 'cv', vermelhas: [], ...extra }));
};
function tresOrigens(r) {
  r.escreve('api/b.test.mjs', 'x'); r.g('add', '.'); r.g('commit', '-q', '-m', 'b');
  const A = r.g('rev-parse', 'HEAD');
  r.ramo('o1', () => r.escreve('api/app/x.txt', '1\n'), 'base'); const B1 = r.g('rev-parse', 'HEAD');
  r.ramo('o2', () => r.escreve('web/app/y.txt', '1\n'), 'o1'); const B2 = r.g('rev-parse', 'HEAD');
  r.ramo('o3', () => r.escreve('web/app/w.txt', '1\n'), 'base'); const B3 = r.g('rev-parse', 'HEAD'); // não descende de o1
  return { A, B1, B2, B3 };
}

test('#478 critério 1: as unidades vermelhas da corrida anterior entram sempre; sem registo, ou com a origem a não descender, a seleção é nula', async () => {
  const r = repo({ manifesto: DOIS });
  try {
    const { A, B1, B2 } = tresOrigens(r);
    const o = { destino: 'dest', origem: 'orig', completo: false, so: null };
    assert.equal(await selecaoIncremental(r.d, o, A, B2, r.d), null, 'sem registo: corrida completa');
    regista(r, 'dest', { A, B: B1, vermelhas: ['back'] });
    assert.deepEqual([...(await selecaoIncremental(r.d, o, A, B2, r.d)).nomes].sort(), ['back', 'front'], 'o diff novo toca o frontend; `back` entra porque estava vermelha');
    assert.equal(await selecaoIncremental(r.d, { ...o, completo: true }, A, B2, r.d), null);
    assert.equal(await selecaoIncremental(r.d, o, A, B1, r.d), null, 'mesma origem que a corrida anterior: nada novo');
    regista(r, 'dest', { A, B: B2 });
    assert.equal(await selecaoIncremental(r.d, o, A, B1, r.d), null, 'a origem já não descende da corrida anterior');
    regista(r, 'dest', { A: 'outro', B: B1 });
    assert.equal(await selecaoIncremental(r.d, o, A, B2, r.d), null, 'o destino mudou por fora');
  } finally { r.limpa(); }
});

test('#478 critério 3 (rev. 3): num lote só se é seletivo sobre uma corrida COMPLETA da mesma base que a origem descende', async () => {
  const r = repo({ manifesto: DOIS });
  try {
    const { A, B1, B2, B3 } = tresOrigens(r);
    const base = { origem: 'orig', completo: false, so: null, aplicar: true, lotePronto: true };
    assert.equal(await selecaoIncremental(r.d, { ...base, destino: 'lote-sem' }, A, B2, r.d), null, '(a) 1.º merge do lote: completa');
    regista(r, 'lote-q', { A, B: B1 });
    assert.ok(await selecaoIncremental(r.d, { ...base, destino: 'lote-q' }, A, B2, r.d), '(b) completa verde + fix pequeno: seletiva');
    assert.equal(await selecaoIncremental(r.d, { ...base, destino: 'lote-q' }, A, B3, r.d), null, '(c) a origem não descende da completa: completa');
    regista(r, 'lote-q', { A, B: B1, vermelhas: ['back'] });
    assert.deepEqual([...(await selecaoIncremental(r.d, { ...base, destino: 'lote-q' }, A, B2, r.d)).nomes].sort(), ['back', 'front'], '(d) a completa teve vermelhas: seletiva com elas + afetadas');
    assert.ok(await selecaoIncremental(r.d, { ...base, destino: 'lote-q', aplicar: false, lotePronto: false }, A, B2, r.d), 'um ensaio continua seletivo');
  } finally { r.limpa(); }
});

// o oráculo fechado do #478 critério 2 sobre o projeto sintético (o corpus do ADS são diffs do SC: P19)
const CORPUS = JSON.parse(readFileSync(new URL('./merge-verificado-incremental-corpus.json', import.meta.url), 'utf8'));
test('#478 critério 2 (corpus sintético): cada diff incremental escolhe as suítes do corpus; um partilhado (núcleo ou mapa) volta à corrida completa', async () => {
  const solta = { nome: 'scripts', tipo: 'comando', formato: 'tap', limite_s: 60, comando: ['node', '--test'] };
  const manifesto = { ...MANIFESTO, suites: [...DOIS.suites, solta] };
  const r = repo({ manifesto, mapa: { ...MAPA, partilhados: CORPUS.partilhados_do_mapa } });
  try {
    const por = (g) => manifesto.suites.filter((s) => s.grupo === g).map((s) => s.nome);
    for (const c of CORPUS.casos) {
      const suites = await suitesDoDiff(c.ficheiros, r.d);
      if (c.esperado === 'todas') { assert.equal(suites, null, c.nome); continue; }
      if (c.esperado === 'sem_grupo') { assert.deepEqual(suites, ['scripts'], c.nome); continue; }
      const tem = new Set(suites);
      for (const g of c.inclui) for (const n of por(g)) assert.ok(tem.has(n), `${c.nome}: ${n} (${g}) é afetada e ficou de fora`);
      for (const g of c.exclui) for (const n of por(g)) assert.ok(!tem.has(n), `${c.nome}: ${n} (${g}) não é afetada`);
      assert.ok(tem.has('scripts'), `${c.nome}: a suíte sem grupo entra sempre`);
    }
  } finally { r.limpa(); }
});

test('#478: o que é partilhado (núcleo e `partilhados` do mapa) e o que é partilhado só por zona', () => {
  for (const f of ['web/package-lock.json', 'forge/suites.json', 'forge.config.json', 'api/requirements.lock', 'api/requirements-dev.txt', '.github/workflows/x.yml', 'docker-compose.teste.yml', 'api/Dockerfile']) assert.ok(ePartilhado(f), f);
  assert.ok(ePartilhado('api/migrations/0001_a.sql', ['api/migrations/**']), 'pelo mapa');
  assert.ok(!ePartilhado('api/migrations/0001_a.sql'), 'sem o mapa, uma migração não é do núcleo');
  for (const f of ['api/app/pesquisador/trabalho.py', 'web/e2e/faixa.spec.ts', 'web/lib/x.test.mjs', 'api/tests/conftest.py', 'web/e2e-support/x.ts']) assert.ok(!ePartilhado(f), f);
});

// ---------- #482: o executor sai 4 («ambiente») ----------
test('#482: a saída 4 do executor, na junção ou na reprodução no destino, é a saída 4 «ambiente» do merge-verificado: sem NOVA FALHA e o destino não muda', async () => {
  const r = repo();
  try {
    juncaoVermelha(r);
    const antes = r.g('rev-parse', 'lado-a');
    let o = await emProcessoOuErro(r, ['lado-b', 'lado-a', '--aplicar'], { executar: async () => 4 }); // na junção
    assert.equal(o.erro?.constructor.name, 'Ambiente', String(o.erro));
    assert.match(o.erro.message, /saída 4/);
    let n = 0;
    o = await emProcessoOuErro(r, ['lado-b', 'lado-a', '--aplicar'], { executar: (argv, x) => (n++ ? 4 : executa(argv, x)) }); // no destino
    assert.equal(o.erro?.constructor.name, 'Ambiente', String(o.erro));
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'o destino não mudou');
    assert.equal(r.g('worktree', 'list').split('\n').length, 1, 'as worktrees descartáveis saíram');
  } finally { r.limpa(); }
});

// --lote-pronto com o lotes-prontos real (P10b): a marca do lote-q em .forge/lotes-prontos.json (sem a hora), ou undefined
const marca = (r) => { try { const l = JSON.parse(readFileSync(join(r.d, '.forge', 'lotes-prontos.json'), 'utf8')).lotes.find((x) => x.lote === 'lote-q'); if (!l) return undefined; const { pronto_em, ...resto } = l; assert.ok(Number.isFinite(Date.parse(pronto_em))); return resto; } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; } };
test('#478 critério 3 (b) ponta a ponta: `fix → lote --aplicar --lote-pronto` completa e depois seletiva; a marca de lotes-prontos.json regista completa e seletiva', async () => {
  const r = repo({ manifesto: DOIS });
  try {
    r.escreve('api/b.test.mjs', B_VERDE); r.g('add', '.'); r.g('commit', '-q', '-m', 'b');
    r.comOrigin();
    r.ramo('lote-q', () => r.escreve('web/app/y.txt', 'a\n'));
    r.ramo('fix', () => r.escreve('api/app/x.txt', '1\n'), 'lote-q');
    const args = ['fix', 'lote-q', '--aplicar', '--lote-pronto'];
    let o = await emProcesso(r, args);
    assert.equal(o.codigo, 0, o.texto);
    assert.ok(!seletiva(o.texto), o.texto);
    const completa = r.g('rev-parse', 'lote-q');
    assert.deepEqual(marca(r), { lote: 'lote-q', commit: completa, completa });
    r.g('checkout', '-q', 'fix'); r.escreve('api/app/z.txt', '2\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'fix2');
    o = await emProcesso(r, args);
    assert.equal(o.codigo, 0, o.texto);
    assert.ok(seletiva(o.texto), o.texto);
    const sel = r.g('rev-parse', 'lote-q');
    assert.notEqual(sel, completa);
    assert.deepEqual(marca(r), { lote: 'lote-q', commit: sel, completa, seletiva: sel });
    assert.match(o.texto, /completa em .*seletiva em /);
  } finally { r.limpa(); }
});

test('#478 (decisão de 01/12) ponta a ponta: depois de uma completa com NOVA FALHA a correção seguinte é SELETIVA; uma seletiva ainda vermelha não marca pronto', async () => {
  const r = repo({ manifesto: DOIS });
  try {
    const bTeste = "import test from 'node:test';\nimport { existsSync } from 'node:fs';\ntest('b', () => { if (!existsSync('api/app/ok.txt')) throw new Error('falta o ok.txt'); });\n";
    r.escreve('api/b.test.mjs', bTeste); r.escreve('api/app/ok.txt', 'ok\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'b');
    r.comOrigin();
    r.ramo('lote-q', () => r.escreve('web/app/y.txt', 'a\n'));
    r.ramo('fix', () => { rmSync(join(r.d, 'api/app/ok.txt')); r.escreve('web/app/f.txt', 'f\n'); }, 'lote-q'); // o fix parte o teste do backend
    const args = ['fix', 'lote-q', '--aplicar', '--lote-pronto'], opc = { isolar: () => false };
    let o = await emProcesso(r, args, opc); // 1.º merge: completa, NOVA FALHA
    assert.equal(o.codigo, 1, o.texto);
    assert.ok(!seletiva(o.texto) && /2 suítes afetadas/.test(o.texto), o.texto);
    r.g('checkout', '-q', 'fix'); r.escreve('api/app/z.txt', '2\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'fix2');
    o = await emProcesso(r, args, opc); // seletiva: vermelhas da anterior + afetadas; ainda vermelha → não marca nem avança
    assert.equal(o.codigo, 1, o.texto);
    assert.ok(seletiva(o.texto), o.texto);
    assert.match(o.texto, /corre 1 de 2 suítes .*: back/);
    assert.equal(marca(r), undefined, 'uma seletiva que ainda falha não marca pronto');
    const antes = r.g('rev-parse', 'lote-q');
    r.escreve('api/app/ok.txt', 'ok\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'fix3');
    o = await emProcesso(r, args, opc); // seletiva verde: marca com completa + seletiva
    assert.equal(o.codigo, 0, o.texto);
    assert.ok(seletiva(o.texto), o.texto);
    const depois = r.g('rev-parse', 'lote-q');
    assert.notEqual(depois, antes);
    assert.equal(marca(r).commit, depois); assert.equal(marca(r).seletiva, depois);
    assert.match(marca(r).completa, /^[0-9a-f]{40}$/); assert.notEqual(marca(r).completa, depois);
    r.g('checkout', '-q', 'fix'); r.escreve('web/package-lock.json', '{}'); r.g('add', '.'); r.g('commit', '-q', '-m', 'lock');
    o = await emProcesso(r, args, opc);
    assert.ok(!seletiva(o.texto), 'ficheiro partilhado: completa');
  } finally { r.limpa(); }
});

// P19a (ADR-0020): o núcleo só tem os partilhados sem nome de ferramenta; os manifestos e lockfiles de cada ecossistema vêm do `partilhados` do perfil
test('P19a: sem o perfil, um manifesto de pacotes não é partilhado do núcleo; com o perfil de teste é; os do núcleo não dependem do perfil', () => {
  assert.ok(!ePartilhadoNucleo('web/package.json'));
  assert.ok(ePartilhadoNucleo('web/package.json', PERFIL_TESTE.partilhados));
  for (const f of ['api/x.lock', 'Dockerfile', '.env.teste', 'docker-compose.yml', '.github/workflows/x.yml', 'forge/a.mjs', 'forge.config.json']) assert.ok(ePartilhadoNucleo(f), f);
});
