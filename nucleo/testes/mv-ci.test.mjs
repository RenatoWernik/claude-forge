// P13 (porta do mv-ci.test.mjs do projeto anterior em versão anterior, #546): o merge verificado verifica na CI. O `gh` é falso (nunca toca o GitHub); o git é o real, com uma
// origem local sem rede. O manifesto e o workflow vêm da configuração do projeto (forge/suites.json, .github/workflows/suite.yml).
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CiIndisponivel, ciViavel, complementosLocais, executaCi, saltaNoLinux as saltaPeloPerfil } from '../motor/mv-ci.mjs';
import { PERFIL_TESTE } from './apoio/perfil-de-teste.mjs';
const saltaNoLinux = (texto) => saltaPeloPerfil(texto, PERFIL_TESTE.formatos.pytest.salto_plataforma); // P19a: o salto por plataforma vem do perfil de teste
import { FLUXO, FLUXO_ANTIGO, ambiente as ambienteCi, lerResultadoCi as lerResultado, manifesto, passo, ramosJunta, shaNaOrigem, ts } from './apoio/ci-repo.mjs';

const SUITES = [
  { nome: 'a', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'x.mjs', 'tests/t.py'] },
  { nome: 'b', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['npm', 'run', 'lint'] },
  { nome: 'l', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 60, so_local: 'só Windows', comando: ['node', '--test'] },
];
const MANIFESTO = manifesto(SUITES);
const ambiente = () => ambienteCi('mv-ci-', MANIFESTO, { 'forge/motor/ci-matriz.mjs': '// antigo\n' });

// O gh falso: `workflow run` regista as entradas; `run list` devolve o run do sha empurrado; `run view` devolve os jobs; `api …/jobs/<id>/logs` devolve o log do job.
function ghFalso(r, { jobs, logs = {}, despacho = { status: 0 }, run = {} }) {
  const chamadas = [], enviados = [];
  const gh = (args) => {
    chamadas.push(args);
    const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
    if (args[0] === 'workflow') { enviados.push(spawnSync('git', ['-C', r.origem, 'show', `refs/heads/${args[args.indexOf('--ref') + 1]}:forge/suites.json`], { encoding: 'utf8', windowsHide: true }).stdout); return { stdout: '', stderr: despacho.erro ?? '', ...despacho }; }
    if (args[0] === 'run' && args[1] === 'list') return ok([{ databaseId: 77, headSha: shaNaOrigem(r, args[args.indexOf('--branch') + 1]), event: 'workflow_dispatch', status: 'completed' }]);
    if (args[0] === 'run' && args[1] === 'view') return ok({ status: 'completed', conclusion: 'success', url: 'https://github.com/x/y/actions/runs/77', createdAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-05T10:20:00Z', jobs, ...run });
    if (args[0] === 'api') { const id = /jobs\/(\d+)\/logs/.exec(args[1])?.[1]; return ok(logs[id] ?? ''); }
    return { status: 1, stdout: '', stderr: `gh falso: ${args.join(' ')}` };
  };
  return { gh, chamadas, enviados };
}
const job = (id, nome, conclusion, comando = conclusion, inicio = '2026-12-05T10:00:00Z', fim = '2026-12-05T10:05:30Z') =>
  ({ databaseId: id, name: `unidade: ${nome}`, status: 'completed', conclusion, startedAt: inicio, completedAt: fim, steps: [passo('Set up job', 'success'), ...(comando ? [passo(nome, comando)] : [])] });
const VERDE_A = ts(['+ node x.mjs tests/t.py', '..', '12 passed in 3.0s']);
const VERMELHO_A = ts(['+ node x.mjs tests/t.py', 'FAILED tests/t.py::test_x - assert 1 == 2', '1 failed, 11 passed in 3.0s']);

function locais() {
  const chamadas = [];
  const executaLocal = async (argv) => {
    chamadas.push(argv);
    const w = argv[argv.indexOf('--raiz') + 1], suites = argv[argv.indexOf('--suites') + 1].split(',');
    mkdirSync(join(w, '.forge', 'resultados'), { recursive: true });
    writeFileSync(join(w, '.forge', 'resultados', 'local.json'), JSON.stringify({ completo: true, unidades: suites.map((s) => ({ suite: s, estado: 'pass', pass: 3, fail: 0, skip: 0, todo: 0 })) }));
    return 0;
  };
  return { chamadas, executaLocal };
}
const base = (r, extra = {}) => ({ saida: () => {}, dorme: async () => {}, sondaMs: 0, ...extra });

test('#546: tudo verde na CI → exit 0, o resultado no formato do executor, o ramo da junção apagado e a so_local no executor local', async () => {
  const r = ambiente();
  try {
    const { gh, chamadas } = ghFalso(r, { jobs: [job(1, 'matriz', 'success', null), job(11, 'a', 'success'), job(12, 'b', 'success')], logs: { 11: VERDE_A, 12: ts(['+ npm run lint', 'ok']) } });
    const l = locais();
    const codigo = await executaCi(['--suites', 'a,b,l', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal }));
    assert.equal(codigo, 0);
    const dispatch = chamadas.find((c) => c[0] === 'workflow');
    assert.ok(dispatch.includes('unidades=a,b'), dispatch.join(' '));
    assert.equal(dispatch[2], 'suite.yml', 'o workflow despacha-se pelo nome do ficheiro da configuração (ci.workflow)');
    assert.deepEqual(l.chamadas.map((c) => c[c.indexOf('--suites') + 1]), ['l']);
    const res = lerResultado(r.d);
    assert.equal(res.completo, true);
    assert.deepEqual(res.unidades.map((u) => [u.suite, u.estado]).sort(), [['a', 'pass'], ['b', 'pass'], ['l', 'pass']]);
    const ua = res.unidades.find((u) => u.suite === 'a');
    assert.equal(ua.pass, 12);
    assert.match(readFileSync(join(r.d, ua.tap), 'utf8'), /^\+ node x\.mjs tests\/t\.py$/m); // sem o prefixo de hora do GitHub
    assert.equal(res.ci.run, 77);
    assert.equal(res.ci.minutos_jobs, 18); // 3 jobs × 6 min (5 min 30 s arredonda para cima)
    assert.equal(ramosJunta(r), '');
  } finally { r.limpa(); }
});

test('P13: uma unidade `node-test` (sem comando no manifesto) lê-se do log TAP do job como no executor local', async () => {
  const r = ambiente();
  try {
    r.escreve('forge/suites.json', JSON.stringify(manifesto([{ nome: 'nt', tipo: 'node-test', limite_s: 60, ficheiros: ['testes/*.test.mjs'] }])));
    r.g(r.d, 'commit', '-qam', 'node-test');
    const tap = ts(['+ node --test --test-reporter=tap testes/a.test.mjs', 'TAP version 13', 'ok 1 - um', 'ok 2 - dois', '1..2', '# tests 2', '# pass 2', '# fail 0']);
    const { gh } = ghFalso(r, { jobs: [job(21, 'nt', 'success')], logs: { 21: tap } });
    assert.equal(await executaCi(['--suites', 'nt', '--raiz', r.d], base(r, { gh, executaLocal: locais().executaLocal })), 0);
    assert.deepEqual(lerResultado(r.d).unidades.map((u) => [u.suite, u.estado, u.pass, u.fail]), [['nt', 'pass', 2, 0]]);
  } finally { r.limpa(); }
});

test('#546: um pytest vermelho na CI → estado fail, com a linha FAILED no log (o merge-verificado lê os ids dela) e exit 1', async () => {
  const r = ambiente();
  try {
    const { gh } = ghFalso(r, { jobs: [job(11, 'a', 'failure', 'failure'), job(12, 'b', 'success')], logs: { 11: VERMELHO_A, 12: ts(['ok']) } });
    const codigo = await executaCi(['--suites', 'a,b', '--raiz', r.d], base(r, { gh, executaLocal: locais().executaLocal }));
    assert.equal(codigo, 1);
    const ua = lerResultado(r.d).unidades.find((u) => u.suite === 'a');
    assert.equal(ua.estado, 'fail');
    assert.equal(ua.fail, 1);
    assert.match(readFileSync(join(r.d, ua.tap), 'utf8'), /^FAILED tests\/t\.py::test_x/m);
  } finally { r.limpa(); }
});

test('#546 critério 3: a CI não arranca (o despacho falha) → tudo no executor local; com forcado não há fallback e o erro sobe', async () => {
  const r = ambiente();
  try {
    const { gh } = ghFalso(r, { jobs: [], despacho: { status: 1, erro: 'HTTP 403: spending limit' } });
    const l = locais(), linhas = [];
    const codigo = await executaCi(['--suites', 'a,b', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal, saida: (x) => linhas.push(x) }));
    assert.equal(codigo, 0);
    assert.deepEqual(l.chamadas.map((c) => c[c.indexOf('--suites') + 1]), ['a,b']);
    assert.match(linhas.join('\n'), /CI indisponível.*spending limit.*executor local/s);
    assert.equal(ramosJunta(r), '', 'o ramo da junção apaga-se também no fallback');
    await assert.rejects(executaCi(['--suites', 'a,b', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal, forcado: true })), CiIndisponivel);
  } finally { r.limpa(); }
});

test('#546 critério 3: a quota acaba a meio (um job falha sem correr o passo do comando) → só essa unidade volta ao executor local, as outras ficam com a CI', async () => {
  const r = ambiente();
  try {
    const { gh } = ghFalso(r, { jobs: [job(11, 'a', 'success'), job(12, 'b', 'failure', null)], logs: { 11: VERDE_A } });
    const l = locais();
    const codigo = await executaCi(['--suites', 'a,b', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal }));
    assert.equal(codigo, 0);
    assert.deepEqual(l.chamadas.map((c) => c[c.indexOf('--suites') + 1]), ['b']);
    assert.deepEqual(lerResultado(r.d).unidades.map((u) => [u.suite, u.estado]).sort(), [['a', 'pass'], ['b', 'pass']]);
  } finally { r.limpa(); }
});

// projeto anterior #545 → Forge (ADR-0007): o workflow tem de ser o do Forge (o runner de vars.FORGE_RUNNER); no projeto anterior a marca era a Ubicloud
test('#545/#570: um workflow que não é o do Forge não corre: erro, ou a sobreposição do --ci-fluxo por cima da junção (workflow e campos de CI do manifesto)', async () => {
  const r = ambiente();
  try {
    r.escreve(FLUXO, FLUXO_ANTIGO);
    r.g(r.d, 'commit', '-qam', 'fluxo antigo');
    const { gh, enviados } = ghFalso(r, { jobs: [job(11, 'a', 'success')], logs: { 11: VERDE_A } });
    const l = locais();
    await assert.rejects(executaCi(['--suites', 'a', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal, forcado: true })), /não é o workflow do Forge/);
    // o ref do fluxo bom traz também os campos de CI do manifesto (ci_runner da unidade a e ci_preparacoes); a junção não os tem
    r.g(r.d, 'checkout', '-q', '-b', 'bom', 'HEAD~1');
    r.escreve('forge/suites.json', JSON.stringify(manifesto(SUITES.map((x) => (x.nome === 'a' ? { ...x, ci_runner: 'ubicloud-standard-4', ci_preparar: ['py'] } : x)), { ci_preparacoes: { py: 'echo py' } })));
    r.g(r.d, 'commit', '-qam', 'manifesto com ci_runner'); r.g(r.d, 'checkout', '-q', 'base');
    const antes = r.g(r.d, 'rev-parse', 'HEAD');
    const codigo = await executaCi(['--suites', 'a', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal, forcado: true, fluxo: 'bom' }));
    assert.equal(codigo, 0);
    const enviado = JSON.parse(enviados.at(-1));
    assert.equal(enviado.suites.find((x) => x.nome === 'a').ci_runner, 'ubicloud-standard-4');
    assert.deepEqual(enviado.ci_preparacoes, { py: 'echo py' });
    assert.equal(r.g(r.d, 'rev-parse', 'HEAD'), antes, 'a junção (HEAD de w) nunca muda: o commit sobreposto só existe no ramo descartável');
    // uma junção antiga sem o workflow (nem o ficheiro existe) também aceita o fluxo de outro ref
    r.g(r.d, 'rm', '-q', FLUXO); r.g(r.d, 'commit', '-qm', 'sem fluxo');
    await assert.rejects(executaCi(['--suites', 'a', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal, forcado: true })), /não é o workflow do Forge/);
    assert.equal(await executaCi(['--suites', 'a', '--raiz', r.d], base(r, { gh, executaLocal: l.executaLocal, forcado: true, fluxo: 'bom' })), 0);
  } finally { r.limpa(); }
});

test('#546: ciViavel só aceita um origin do GitHub e um gh que responde', () => {
  const r = ambiente();
  try {
    assert.match(ciViavel(r.d, { gh: () => ({ status: 0 }) }), /origin/); // origin local: nada de CI
    r.g(r.d, 'remote', 'set-url', 'origin', 'https://github.com/x/y.git');
    assert.equal(ciViavel(r.d, { gh: () => ({ status: 0 }) }), null);
    assert.match(ciViavel(r.d, { gh: () => ({ status: 1, stderr: 'sem login' }) }), /gh/);
  } finally { r.limpa(); }
});

// ---- complemento local obrigatório: o que a CI salta corre no PC ----
test('#546 complemento: ci_excluir (comando e node-test) e os pytest que saltam no Linux viram unidades `@windows` com o comando certo; só as pedidas', () => {
  const r = ambiente();
  try {
    const man = manifesto([
      { nome: 'scr', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 60, ci_excluir: ['w1.test.mjs'], comando: ['node', '--test', '--test-reporter=tap', 'testes/*.test.mjs'] },
      { nome: 'nt', tipo: 'node-test', grupo: 'scripts', limite_s: 60, ci_excluir: ['w1.test.mjs'], ficheiros: ['testes/*.test.mjs'] },
      { nome: 'bk', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'x.mjs', 'tests/a.py', '--tb=short', '--junitxml=.forge/junit/bk.xml', '-n', '2'] },
    ]);
    r.escreve('forge/suites.json', JSON.stringify(man));
    for (const f of ['testes/w1.test.mjs', 'testes/u.test.mjs']) r.escreve(f, '');
    r.escreve('api/tests/critico/test_win.py', 'import sys, pytest\npytestmark = pytest.mark.skipif(sys.platform != "win32", reason="x")\n');
    r.escreve('api/tests/test_normal.py', 'def test_a(): pass\n');
    const todos = complementosLocais(r.d, ['scr', 'nt', 'bk', 'scr@windows', 'nt@windows', 'backend@windows']);
    assert.deepEqual(todos.map((c) => c.nome).sort(), ['backend@windows', 'nt@windows', 'scr@windows']);
    assert.deepEqual(todos.find((c) => c.nome === 'scr@windows').comando, ['node', '--test', '--test-reporter=tap', 'testes/w1.test.mjs']);
    assert.deepEqual(todos.find((c) => c.nome === 'nt@windows').comando, ['node', '--test', '--test-reporter=tap', 'testes/w1.test.mjs']);
    const bw = todos.find((c) => c.nome === 'backend@windows');
    assert.deepEqual(bw.comando, ['node', 'x.mjs', 'tests/critico/test_win.py', '--tb=short', '-n', '2']);
    assert.deepEqual([bw.relativos, bw.lancador], [{ 'tests/': 'api/' }, 'x.mjs'], 'os tests/… vêm da raiz do grupo e o x.mjs é o lançador (mv-windows.mjs)');
    assert.deepEqual(complementosLocais(r.d, ['scr', 'bk']), [], 'sem o nome `@windows` pedido não há complemento');
    assert.deepEqual(complementosLocais(r.d, ['backend@windows']).map((c) => c.nome), ['backend@windows'], 'a reprodução no destino pede só o `@windows`');
    assert.deepEqual(complementosLocais(r.d, ['bk', 'bk@windows']).map((c) => c.nome), ['backend@windows'], 'o `@windows` de um bloco pytest pede o do seu grupo');
  } finally { r.limpa(); }
});

// #564 (A1 do fecho do lote-checagens): o complemento deriva-se de TODOS os saltos por plataforma, não só do `pytestmark` de módulo.
test('#564 saltaNoLinux: pytestmark de módulo, skipif por teste (sys.platform e os.name) e pytest.skip «só Windows» contam; um teste normal ou um skip por outro motivo não', () => {
  assert.ok(saltaNoLinux('pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="x")\n'));
  assert.ok(saltaNoLinux('@pytest.mark.skipif(sys.platform != "win32", reason="leitor do Windows")\ndef test_a(): pass\n'));
  assert.ok(saltaNoLinux('@pytest.mark.skipif(os.name != "nt", reason="NTFS")\n'));
  assert.ok(saltaNoLinux('def test_a():\n    if not shutil.which("powershell"):\n        pytest.skip("precisa do Windows PowerShell e do run.ps1 (só Windows)")\n'));
  assert.ok(!saltaNoLinux('def test_a(): pass\n'));
  assert.ok(!saltaNoLinux('def test_a():\n    pytest.skip("sem compra de teste por Payment Link")\n'));
  assert.ok(!saltaNoLinux('def test_a():\n    if sys.platform == "win32":\n        x = 1\n'));
});

test('#564 complemento (corpus sintético com a forma da árvore do projeto anterior): os ficheiros com skipif por teste, e não só pytestmark, entram no <grupo>@windows', () => {
  const r = ambiente();
  try {
    r.escreve('forge/suites.json', JSON.stringify(manifesto([{ nome: 'bk', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'x.mjs', 'tests/a.py'] }])));
    const saltam = { 'tests/critico/test_fix_r0.py': 'pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="x")\n', 'tests/test_caos.py': '@pytest.mark.skipif(sys.platform != "win32", reason="y")\ndef test_a(): pass\n',
      'tests/test_ntfs.py': '@pytest.mark.skipif(os.name != "nt", reason="NTFS")\n', 'tests/test_run.py': 'def test_a():\n    pytest.skip("precisa do Windows PowerShell")\n' };
    for (const [f, t] of Object.entries(saltam)) r.escreve(`api/${f}`, t);
    r.escreve('api/tests/test_live.py', 'def test_a():\n    pytest.skip("sem chave de teste")\n');
    const [c] = complementosLocais(r.d, ['backend@windows']);
    for (const f of Object.keys(saltam)) assert.ok(c.comando.includes(f), `${f} devia estar no complemento backend@windows`);
    assert.ok(!c.comando.includes('tests/test_live.py'), 'um skip que não é de plataforma não entra');
  } finally { r.limpa(); }
});

test('#546 complemento: um complemento vermelho no PC reprova a corrida da CI (exit 1) e fica no resultado como unidade `@windows`', async () => {
  const r = ambiente();
  try {
    const man = manifesto([
      { nome: 'b', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['npm', 'run', 'lint'] },
      { nome: 'scr', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 60, ci_excluir: ['w1.test.mjs'], comando: ['node', '--test', '--test-reporter=tap', 'testes/*.test.mjs'] },
    ]);
    r.escreve('forge/suites.json', JSON.stringify(man));
    r.escreve('testes/w1.test.mjs', "import t from 'node:test'; t('so no windows', () => { throw new Error('vermelho local'); });\n");
    r.g(r.d, 'add', '.'); r.g(r.d, 'commit', '-qm', 'complemento');
    const { gh } = ghFalso(r, { jobs: [job(12, 'b', 'success'), job(13, 'scr', 'success')], logs: { 12: ts(['+ npm run lint', 'ok']), 13: ts(['+ node --test', '# tests 1', '# pass 1', '# fail 0', '1..1', 'ok 1 - a']) } });
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const codigo = await executaCi(['--suites', 'b,scr,scr@windows', '--raiz', r.d], base(r, { gh, executaLocal: locais().executaLocal, complementoEnv: () => env }));
    assert.equal(codigo, 1);
    const us = lerResultado(r.d).unidades;
    assert.equal(us.find((u) => u.suite === 'scr@windows').estado, 'fail');
    assert.equal(us.find((u) => u.suite === 'b').estado, 'pass');
    assert.equal(us.find((u) => u.suite === 'scr@windows').formato, 'tap', 'o formato segue o complemento, para o merge-verificado ler os ids dos testes vermelhos');
    assert.match(readFileSync(join(r.d, us.find((u) => u.suite === 'scr@windows').tap), 'utf8'), /vermelho local/);
  } finally { r.limpa(); }
});
