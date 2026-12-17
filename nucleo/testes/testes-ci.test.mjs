// P13b (porta do testes-ci-632.test.mjs do projeto anterior, #632/#636): o testes-ci.mjs corre na CI os ficheiros de teste que o implementador escolhe (input `alvos` do
// workflow da suíte, jobs `alvos-<dona>`) e devolve o resultado como se fosse local. O gh é falso e o git é o real com uma origem local sem rede (nunca o
// GitHub, nunca pytest, Playwright, banco ou rede). Caso de origem (projeto anterior): um implementador parado 42 min à espera de folga no PC para um lote de afetados.
// Oráculos: cada alvo cai na sua unidade dona e corre com o ambiente dela; um texto mal formado nunca chega ao shell; a branch tem de estar empurrada.
// Noutros ficheiros: o `direto`, o trinco, o #636 (a, b) e o runDeCi (mv-ci-direto.test.mjs); o input do workflow (workflow-suite.test.mjs); a prova
// `ci_run` do registo de entrega e o exigeEntregaE2E (P15). O --project do Playwright é do perfil web-python-ts (P19: no ci_alvos).
import './ambiente-executor.mjs'; // disco livre e vagas próprios, sempre
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matriz as matrizNucleo } from '../motor/ci-matriz.mjs';
import { FORMATOS, PERFIL_TESTE } from './apoio/perfil-de-teste.mjs';
const matriz = (m, o = {}) => matrizNucleo(m, { traducoes: PERFIL_TESTE.ci_traducoes, ...o }); // P19a: do perfil de teste
import { motor } from '../motor/suite-ci.mjs';
import { classifica, nomesDosFalhados as nomesDoNucleo, resumoTestes, testesCi } from '../motor/testes-ci.mjs';
const nomesDosFalhados = (log) => nomesDoNucleo(log, FORMATOS); // P19a: os nomes pytest/Playwright pelo falha_id do perfil de teste
import { FLUXO, FLUXO_FORGE, ambiente as ambienteCi, manifesto, passo, ts } from './apoio/ci-repo.mjs';

const CI_MATRIZ = fileURLToPath(new URL('../motor/ci-matriz.mjs', import.meta.url));
const opcoesGit = { encoding: 'utf8', windowsHide: true };
const SUITES = [
  { nome: 'scripts', tipo: 'node-test', ficheiros: ['testes/*.test.mjs'], limite_s: 300, ci_excluir: ['so-windows.test.mjs'], ci_excluir_motivo: 'testes do executor do PC' },
  { nome: 'pc', tipo: 'node-test', ficheiros: ['pc/*.test.mjs'], limite_s: 60, so_local: 'precisa do PowerShell do Windows' },
  { nome: 'api', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 1500, ci_limite_s: 2400, ci_runner: 'ubicloud-standard-4', ci_preparar: ['python'], env: { PYTHONHASHSEED: '0' },
    comando: ['node', 'forge/perfis/x/pytest-bloco.mjs', 'tests/test_*.py', '-n', '2'],
    ci_alvos: { ficheiros: ['api/tests/**/*.py'], comando: ['node', 'forge/perfis/x/pytest-bloco.mjs', '{alvos}', '-n', '2'], relativo_a: 'api' } },
  { nome: 'e2e', tipo: 'comando', grupo: 'frontend', formato: 'playwright', limite_s: 900, env: { E2E_SKIP_DEV: '1' },
    comando: 'cd /d web && node_modules\\.bin\\playwright.cmd test --project=desktop',
    ci_alvos: { ficheiros: ['web/e2e/*.spec.ts'], comando: 'cd web && npx playwright test {alvos} --project=desktop', relativo_a: 'web' } },
  { nome: 'tsc', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 120, comando: ['npx', 'tsc', '--noEmit'] },
];
const MANIFESTO = manifesto(SUITES, { env: { TZ: 'UTC', HOME: '@real' }, ci_preparacoes: { python: 'python -m venv .venv' } });
const FLUXO_ALVOS = `${FLUXO_FORGE}on:\n  workflow_dispatch:\n    inputs:\n      alvos:\n        default: ''\n`;
const ARVORE = {
  'testes/um.test.mjs': '', 'testes/dois.test.mjs': '', 'testes/so-windows.test.mjs': '', 'pc/w.test.mjs': '',
  'api/tests/test_a.py': 'def test_a(): pass\n', 'api/tests/sub/test_b.py': 'def test_b(): pass\n', 'web/e2e/x.spec.ts': '// x\n', 'web/e2e/y.spec.ts': '// y\n',
};
// o projeto de teste (forge.config.json, forge/suites.json, o mapa, o workflow com o input alvos) na branch `base`, já empurrada para uma origem local
function ambiente({ yml = FLUXO_ALVOS, suites = SUITES } = {}) {
  const r = ambienteCi('testes-ci-', manifesto(suites, { env: MANIFESTO.env, ci_preparacoes: MANIFESTO.ci_preparacoes }), { ...ARVORE, [FLUXO]: yml });
  r.g(r.d, 'push', '-q', 'origin', 'base');
  return r;
}
const shaBase = (r) => spawnSync('git', ['-C', r.origem, 'rev-parse', 'refs/heads/base'], { ...opcoesGit, windowsHide: true }).stdout.trim();
const porNome = (m, nome) => m.incluir.find((u) => u.nome === nome);
// os testes da matriz só leem a árvore: partilham um projeto (cada git init + push custa segundos num PC carregado)
let FIXO;
const fixo = () => (FIXO ??= ambiente());
after(() => FIXO?.limpa());

// ---- 1. a matriz da CI com `alvos` ----
test('ci-matriz: só alvos → um job alvos-<dona> por unidade dona (pela ordem do manifesto), com o comando dela só sobre os ficheiros pedidos e o ambiente dela', () => {
  const r = fixo();
  {
    const alvos = { ficheiros: ['api/tests/test_a.py', 'web/e2e/x.spec.ts', 'testes/um.test.mjs', 'api/tests/sub/test_b.py::test_b[a-1]'] };
    const m = matriz(MANIFESTO, { alvos, raiz: r.d, sinteticas: ['SENHA_TESTE'] });
    assert.deepEqual(m.incluir.map((u) => u.nome), ['alvos-scripts', 'alvos-api', 'alvos-e2e']);
    assert.deepEqual(m.fora, []);
    const s = porNome(m, 'alvos-scripts'), py = porNome(m, 'alvos-api'), e2e = porNome(m, 'alvos-e2e');
    assert.equal(s.cmd, 'node --test --test-reporter=tap testes/um.test.mjs');
    assert.equal(s.formato, 'tap');
    assert.equal(py.cmd, "node forge/perfis/x/pytest-bloco.mjs tests/test_a.py 'tests/sub/test_b.py::test_b[a-1]' -n 2", 'relativo_a sai; o [ vai entre aspas');
    assert.equal(py.formato, 'pytest');
    assert.equal(py.runner, 'ubicloud-standard-4');
    assert.equal(py.preparar, 'python -m venv .venv');
    assert.equal(py.timeout, 50, 'o ci_limite_s da dona');
    assert.equal(py.env, 'TZ=UTC\nPYTHONHASHSEED=0', 'o env da dona, sem o HOME nem nenhum «@real»');
    assert.equal(py.sinteticas, 'SENHA_TESTE');
    assert.equal(py.alvos, 'api/tests/test_a.py api/tests/sub/test_b.py::test_b[a-1]', 'os alvos a partir da raiz (o workflow imprime-os em forge-alvos:)');
    assert.equal(e2e.cmd, 'cd web && npx playwright test e2e/x.spec.ts --project=desktop');
    assert.match(e2e.env, /E2E_SKIP_DEV=1/);
  }
});

test('ci-matriz: unidades pedidas + alvos → as duas coisas na mesma matriz; sem alvos nada muda', () => {
  const r = fixo();
  {
    assert.deepEqual(matriz(MANIFESTO, { unidades: ['tsc'], alvos: { ficheiros: ['api/tests/test_a.py'] }, raiz: r.d }).incluir.map((u) => u.nome), ['tsc', 'alvos-api']);
    assert.deepEqual(matriz(MANIFESTO, { unidades: ['tsc'], raiz: r.d }).incluir.map((u) => u.nome), ['tsc']);
    assert.ok(matriz(MANIFESTO, { raiz: r.d }).incluir.every((u) => !('alvos' in u)), 'as unidades do manifesto não têm o campo alvos');
  }
});

test('ci-matriz: um alvo com metacaracteres do shell, fora de qualquer dona, só local, no ci_excluir ou com ::id numa node-test é recusado com a causa (o texto do input é dado, nunca comando)', () => {
  const r = fixo();
  {
    const falha = (ficheiros, re) => assert.throws(() => matriz(MANIFESTO, { alvos: { ficheiros }, raiz: r.d }), re, ficheiros.join(' '));
    for (const mau of ['api/tests/test_a.py; rm -rf /', 'api/tests/../../x.py', '$(id)', '-x', 'api/tests/-n.py', '"api/tests/test_a.py"']) falha([mau], /alvo inválido/);
    falha(['forge/suites.json'], /sem unidade dona/);
    falha(['pc/w.test.mjs'], /só corre no PC \(precisa do PowerShell/);
    falha(['testes/so-windows.test.mjs'], /ci_excluir de scripts: só corre no PC \(testes do executor do PC\)/);
    falha(['testes/um.test.mjs::x'], /::<id> não se aplica a uma unidade node-test/);
    falha([], /nenhum alvo/);
    assert.throws(() => matriz(MANIFESTO, { alvos: {}, raiz: r.d }), /nenhum alvo/);
    const semMarca = { ...MANIFESTO, suites: MANIFESTO.suites.map((s) => (s.nome === 'api' ? { ...s, ci_alvos: { ...s.ci_alvos, comando: ['pytest'] } } : s)) };
    assert.throws(() => matriz(semMarca, { alvos: { ficheiros: ['api/tests/test_a.py'] }, raiz: r.d }), /ci_alvos\.comando tem de ter um elemento "\{alvos\}"/);
    const colide = { ...MANIFESTO, suites: [...MANIFESTO.suites, { nome: 'alvos-api', tipo: 'comando', formato: 'codigo', comando: ['true'] }] };
    assert.throws(() => matriz(colide, { alvos: { ficheiros: ['api/tests/test_a.py'] }, raiz: r.d }), /tem o nome de uma unidade do manifesto/);
  }
});

test('ci-matriz (linha de comandos): `--alvos {}` (pedido só de unidades) corre só as unidades; `{"ficheiros":[]}` é recusado com saída 2', () => {
  const r = fixo(), saida = join(r.d, 'saida-da-matriz.txt');
  {
    const corre = (alvos) => spawnSync(process.execPath, [CI_MATRIZ, '--raiz', r.d, '--unidades', 'tsc', '--alvos', alvos], { ...opcoesGit, env: { ...process.env, GITHUB_OUTPUT: saida }, windowsHide: true });
    const x = corre('{}');
    assert.equal(x.status, 0, x.stderr);
    assert.deepEqual(JSON.parse(/^matriz=(.*)$/m.exec(readFileSync(saida, 'utf8'))[1]).map((u) => u.nome), ['tsc']);
    const y = corre('{"ficheiros":[]}');
    assert.equal(y.status, 2);
    assert.match(y.stderr, /nenhum alvo/);
  }
});

// ---- 2. o testes-ci.mjs (o gh falso; o direto, o trinco, o #636 (a, b) e o runDeCi estão no mv-ci-direto.test.mjs) ----
const job = (id, nome, conclusion, inicio = '2026-12-07T10:00:00Z', fim = '2026-12-07T10:04:00Z') =>
  ({ databaseId: id, name: `unidade: ${nome}`, status: 'completed', conclusion, startedAt: inicio, completedAt: fim, steps: [passo('Set up job', 'success'), passo(nome, conclusion)] });
function ghFalso(r, { jobs, logs, conclusao = 'success', antes = [] }) {
  const chamadas = [];
  const gh = (args) => {
    chamadas.push(args);
    const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
    if (args[0] === 'workflow') return ok('');
    if (args[0] === 'run' && args[1] === 'list') {
      const novo = chamadas.some((c) => c[0] === 'workflow');
      return ok([...antes.map((id) => ({ databaseId: id, headSha: shaBase(r) })), ...(novo ? [{ databaseId: 88, headSha: shaBase(r) }] : [])]);
    }
    if (args[0] === 'run' && args[1] === 'view') return ok({ status: 'completed', conclusion: conclusao, url: 'https://github.com/x/y/actions/runs/88', createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:05:00Z', jobs });
    if (args[0] === 'api') return ok(logs[/jobs\/(\d+)\/logs/.exec(args[1])?.[1]] ?? '');
    return { status: 1, stdout: '', stderr: `gh falso: ${args.join(' ')}` };
  };
  return { gh, chamadas };
}
const VERDE_PY = ts(['+ node forge/perfis/x/pytest-bloco.mjs tests/test_a.py -n 2', 'forge-alvos: api/tests/test_a.py', '12 passed in 3.0s']);
const VERDE_E2E = ts(['+ cd web && npx playwright test e2e/x.spec.ts --project=desktop', 'forge-alvos: web/e2e/x.spec.ts', '  3 passed (20.0s)']);

test('classifica: ficheiros, nós e unidades; os maus alvos são recusados com a causa (o que não está no HEAD também: o runner testa o commit)', () => {
  const r = ambiente();
  try {
    const c = classifica(['api/tests/test_a.py', 'api\\tests\\sub\\test_b.py::test_b', './web/e2e/x.spec.ts', 'tsc', '--continuar'], r.d);
    assert.deepEqual(c.alvos, { ficheiros: ['api/tests/test_a.py', 'api/tests/sub/test_b.py::test_b', 'web/e2e/x.spec.ts'] });
    assert.deepEqual(c.unidades, ['tsc']);
    assert.equal(c.continuar, true);
    const falha = (argv, re) => assert.throws(() => classifica(argv, r.d), re, argv.join(' '));
    falha(['api/tests/nao-existe.py'], /alvo desconhecido: .*nem uma unidade do manifesto, nem um ficheiro do HEAD/);
    r.escreve('api/tests/test_novo.py', 'def test_n(): pass\n');
    falha(['api/tests/test_novo.py'], /um ficheiro novo tem de estar no commit/);
    falha(['scripts@windows'], /complemento do PC/);
    falha(['--wat', 'api/tests/test_a.py'], /opção desconhecida/);
    falha([], /nenhum alvo/);
    falha(['pc'], /a unidade pc só corre no PC/);
    falha(['testes/so-windows.test.mjs'], /ci_excluir de scripts/);
    falha(['forge/suites.json'], /sem unidade dona/);
  } finally { r.limpa(); }
});

test('nomesDosFalhados: o pytest (FAILED/ERROR), o Playwright (lista numerada) e o TAP (not ok) dão os nomes; o resto do log não', () => {
  const log = ['..F', 'FAILED tests/t.py::test_x - assert 1 == 2', 'ERROR tests/u.py::test_y - boom', 'FAILED tests/t.py::test_x - assert 1 == 2',
    '  1) [desktop] › e2e/x.spec.ts:3:1 › abre o ecrã ──────────', '  ✘  2 [mobile] › e2e/x.spec.ts:3:1 › abre o ecrã (1.2s)', 'not ok 2 - soma dá 4', '    not ok 1 - sub # TODO', 'ok 3 - passa', '  3 passed (4.0s)'].join('\n');
  assert.deepEqual(nomesDosFalhados(log), ['tests/t.py::test_x - assert 1 == 2', 'tests/u.py::test_y - boom', '[desktop] › e2e/x.spec.ts:3:1 › abre o ecrã', 'soma dá 4', 'sub']);
  assert.deepEqual(nomesDosFalhados('12 passed in 3.0s\nok 1 - a'), []);
});

// o testes-ci no processo do teste: o motor (que o lancaDestacado poria noutro processo) corre aqui com o gh falso
async function corre(r, argv, ghOpc) {
  const { gh, chamadas } = ghFalso(r, ghOpc), tarefas = [], linhas = [];
  const lancaMotor = ({ raiz, suites, alvos, ramo }) => { tarefas.push(motor({ raiz, suites, alvos, ramo }, { gh, dorme: async () => {}, sondaMs: 0 })); };
  const codigo = await testesCi(['--raiz', r.d, ...argv], { lancaMotor, viavel: () => null, saida: (l) => linhas.push(l), dorme: async () => {} });
  await Promise.all(tarefas);
  return { codigo, linhas: linhas.join('\n'), chamadas };
}

test('testes-ci ponta a ponta (gh falso): 1 pytest + 1 spec → uma corrida, saída 0, resumo com contagens, run e link', async () => {
  const r = ambiente();
  try {
    const { codigo, linhas } = await corre(r, ['api/tests/test_a.py', 'web/e2e/x.spec.ts'], { jobs: [job(11, 'alvos-api', 'success'), job(12, 'alvos-e2e', 'success')], logs: { 11: VERDE_PY, 12: VERDE_E2E } });
    assert.equal(codigo, 0, linhas);
    assert.match(linhas, /PASS alvos-api \(12 pass/);
    assert.match(linhas, /testes-ci: 15 passaram, 0 falharam, 0 saltaram em 2 unidade\(s\); CI run 88 .* https:\/\/github\.com\/x\/y\/actions\/runs\/88/);
  } finally { r.limpa(); }
});

test('testes-ci: um vermelho dá saída 1 e o resumo nomeia os testes que falharam e o log do job', async () => {
  const r = ambiente();
  try {
    const FALHA = ts(['+ node x', 'FAILED tests/test_a.py::test_x - assert 1 == 2', '1 failed, 11 passed in 3.0s']);
    const { codigo, linhas } = await corre(r, ['api/tests/test_a.py'], { jobs: [job(11, 'alvos-api', 'failure')], logs: { 11: FALHA } });
    assert.equal(codigo, 1);
    assert.match(linhas, /FAIL alvos-api \(11 pass, 1 fail\) → \.forge[\\/]ci[\\/]88[\\/]alvos-api\.log\n {2}tests\/test_a\.py::test_x - assert 1 == 2/);
    assert.match(linhas, /11 passaram, 1 falharam/);
  } finally { r.limpa(); }
});

// a dona node-test (a única que um projeto instalado tem até ao perfil P19): o job conta-se pelo TAP do node --test (o tipo da dona vem no direto.unidades)
const tap = (linhas) => ts(['+ node --test --test-reporter=tap testes/um.test.mjs', 'forge-alvos: testes/um.test.mjs', 'TAP version 13', ...linhas, '# skipped 0', '# todo 0']);
test('testes-ci com um ficheiro de uma unidade node-test: verde conta pelo TAP; vermelho nomeia o teste que falhou', async () => {
  const r = ambiente();
  try {
    const verde = await corre(r, ['testes/um.test.mjs'], { jobs: [job(11, 'alvos-scripts', 'success')], logs: { 11: tap(['ok 1 - soma', 'ok 2 - subtrai', '1..2', '# tests 2', '# pass 2', '# fail 0']) } });
    assert.equal(verde.codigo, 0, verde.linhas);
    assert.match(verde.linhas, /PASS alvos-scripts \(2 pass, 0 skip\)/);
    assert.match(verde.chamadas.find((c) => c[0] === 'workflow').find((a) => a.startsWith('alvos=')), /^alvos=\{"ficheiros":\["testes\/um\.test\.mjs"\]\}$/);
  } finally { r.limpa(); }
  const r2 = ambiente();
  try {
    const vermelho = await corre(r2, ['testes/um.test.mjs'], { jobs: [job(11, 'alvos-scripts', 'failure')], logs: { 11: tap(['ok 1 - soma', 'not ok 2 - soma dá 4', '1..2', '# tests 2', '# pass 1', '# fail 1']) } });
    assert.equal(vermelho.codigo, 1, vermelho.linhas);
    assert.match(vermelho.linhas, /FAIL alvos-scripts \(1 pass, 1 fail\) → \S+alvos-scripts\.log\n {2}soma dá 4/);
  } finally { r2.limpa(); }
});

test('testes-ci: a branch por empurrar (HEAD à frente do origin) é recusada com o comando certo, sem despachar nada; a árvore suja também', async () => {
  const r = ambiente();
  try {
    r.escreve('api/tests/test_u.py', 'def test_b(): pass\n');
    r.g(r.d, 'add', '.'); r.g(r.d, 'commit', '-q', '-m', 'local');
    const nada = { lancaMotor: () => assert.fail('não despacha'), viavel: () => null };
    await assert.rejects(testesCi(['--raiz', r.d, 'api/tests/test_u.py'], nada), /não está empurrada[\s\S]*git push origin base/);
    r.g(r.d, 'push', '-q', 'origin', 'base');
    r.escreve('api/tests/test_u.py', 'def test_b(): assert 1\n');
    await assert.rejects(testesCi(['--raiz', r.d, 'api/tests/test_u.py'], nada), /alterações por commitar/);
  } finally { r.limpa(); }
});

test('testes-ci: com a CI ainda a correr a saída é 3 (chame de novo com --continuar), e o --continuar liga-se ao motor do mesmo HEAD e alvos; alvos diferentes no mesmo HEAD são outra corrida', async () => {
  const r = ambiente();
  try {
    const linhas = [], motores = [];
    const base = { lancaMotor: (x) => { motores.push(x); }, viavel: () => null, saida: (l) => linhas.push(l), dorme: async () => {} }; // o motor «nunca acaba»: o estado fica em_curso
    assert.equal(await testesCi(['--raiz', r.d, 'api/tests/test_a.py', '--orcamento', '0.05'], base), 3);
    assert.match(linhas.join('\n'), /testes-ci: incompleto \(a CI continua a correr\)\. Chame de novo com --continuar; não espere aviso/);
    assert.equal(motores.length, 1);
    assert.equal(await testesCi(['--raiz', r.d, 'api/tests/test_a.py', '--continuar', '--orcamento', '0.05'], base), 3);
    assert.equal(motores.length, 1, 'o --continuar não lança um segundo motor');
    assert.equal(await testesCi(['--raiz', r.d, 'web/e2e/x.spec.ts', '--orcamento', '0.05'], base), 3);
    assert.equal(motores.length, 2, 'outros alvos no mesmo HEAD: outra corrida');
    assert.deepEqual(motores.map((m) => m.suites), [['alvos-api'], ['alvos-e2e']]);
    assert.deepEqual(motores.map((m) => m.ramo), ['base', 'base']);
  } finally { r.limpa(); }
});

test('resumoTestes sem resultado: nomeia a saída e mostra a cauda do log do motor', () => {
  const d = mkdtempSync(join(tmpdir(), 'testes-ci-resumo-'));
  try {
    const log = join(d, 'motor.log'); writeFileSync(log, 'linha 1\nsuite-ci: a falha\n');
    const l = []; resumoTestes({ estado: 'acabou', codigo: 4, resultado: null }, (x) => l.push(x), { raiz: d, log });
    assert.match(l.join('\n'), /saída 4 sem resultado \(a CI não correu o comando[\s\S]*nada foi corrido no PC[\s\S]*suite-ci: a falha/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('testes-ci --continuar SEM alvos retoma o pedido deste HEAD; ambíguo, imprime os comandos; sem pedido, di-lo', async () => {
  const r = ambiente();
  try {
    const motores = [];
    const base = { lancaMotor: (x) => { motores.push(x); }, viavel: () => null, saida: () => {}, dorme: async () => {} };
    await assert.rejects(testesCi(['--raiz', r.d, '--continuar'], base), /não há nenhum pedido de testes-ci para este HEAD/);
    assert.equal(await testesCi(['--raiz', r.d, 'api/tests/test_a.py', 'tsc', '--orcamento', '0.05'], base), 3);
    assert.equal(await testesCi(['--raiz', r.d, '--continuar', '--orcamento', '0.05'], base), 3);
    assert.equal(motores.length, 1, 'retomou o mesmo motor, sem lançar outro');
    assert.equal(await testesCi(['--raiz', r.d, 'web/e2e/x.spec.ts', '--orcamento', '0.05'], base), 3);
    await assert.rejects(testesCi(['--raiz', r.d, '--continuar'], base), (e) => /há 2 pedidos neste HEAD/.test(e.message)
      && /node forge\/motor\/testes-ci\.mjs api\/tests\/test_a\.py tsc --continuar/.test(e.message) && /node forge\/motor\/testes-ci\.mjs web\/e2e\/x\.spec\.ts --continuar/.test(e.message));
    await assert.rejects(testesCi(['--raiz', r.d], base), /nenhum alvo/);
  } finally { r.limpa(); }
});

test('#636 (c): um pedido só de unidades do manifesto também leva o input `alvos` ({}: grupo de concorrência único por run, nenhum job de alvos)', async () => {
  const r = ambiente();
  try {
    const { codigo, chamadas } = await corre(r, ['tsc'], { jobs: [job(11, 'tsc', 'success')], logs: { 11: ts(['+ npx tsc --noEmit']) } });
    assert.equal(codigo, 0);
    const despacho = chamadas.find((c) => c[0] === 'workflow');
    assert.ok(despacho.includes('unidades=tsc'), despacho.join(' '));
    const alvos = despacho.find((a) => a.startsWith('alvos='));
    assert.ok(alvos, `o despacho só de unidades leva alvos=: ${despacho.join(' ')}`);
    assert.deepEqual(JSON.parse(alvos.slice(6)), {}, 'e sem alvos reais: nenhum job sintético');
  } finally { r.limpa(); }
});
