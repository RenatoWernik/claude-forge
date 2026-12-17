// P13 (porta das partes do testes-ci-632.test.mjs do projeto anterior, main-vel, que testam o mv-ci e o suite-ci diretamente: #632 `direto`, o trinco do despacho, #636 e
// o runDeCi). O CLI testes-ci, o `--alvos` do ci-matriz e o resto desse ficheiro vão para o P13b. O gh é falso; o git é o real, com uma origem local.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CiIndisponivel, executaCi, runDeCi, tomaTrinco } from '../motor/mv-ci.mjs';
import { suiteCi } from '../motor/suite-ci.mjs';
import { FLUXO, FLUXO_FORGE, ambiente as ambienteCi, manifesto, passo, shaNaOrigem, ts } from './apoio/ci-repo.mjs';

const SUITES = [
  { nome: 'a', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'x.mjs', 'tests/t.py'], ci_alvos: { ficheiros: ['api/tests/*.py'], comando: ['node', 'x.mjs', '{alvos}'], relativo_a: 'api' } },
  { nome: 'e2e', tipo: 'comando', grupo: 'frontend', formato: 'playwright', limite_s: 60, comando: 'cd web && npx playwright test', ci_alvos: { ficheiros: ['web/e2e/*.spec.ts'], comando: 'cd web && npx playwright test {alvos}', relativo_a: 'web' } },
];
const COM_ALVOS = `${FLUXO_FORGE}on:\n  workflow_dispatch:\n    inputs:\n      alvos:\n        default: ''\n`;
function ambiente({ yml = COM_ALVOS } = {}) {
  const r = ambienteCi('mv-ci-direto-', manifesto(SUITES), { [FLUXO]: yml, 'api/tests/t.py': '', 'web/e2e/x.spec.ts': '' });
  r.g(r.d, 'branch', '-m', 'fix-9'); r.g(r.d, 'push', '-q', 'origin', 'fix-9');
  return r;
}
const job = (id, nome, conclusion) => ({ databaseId: id, name: `unidade: ${nome}`, status: 'completed', conclusion, startedAt: '2026-12-07T10:00:00Z', completedAt: '2026-12-07T10:04:00Z', steps: [passo('Set up job', 'success'), passo(nome, conclusion)] });
const dia = '2026-12-07';
function ghFalso(r, { jobs, logs, conclusao = 'success', despacho = { status: 0 }, antes = [] }) {
  const chamadas = [];
  const gh = (args) => {
    chamadas.push(args);
    const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
    if (args[0] === 'workflow') return { stdout: '', stderr: '', ...despacho };
    if (args[0] === 'run' && args[1] === 'list') {
      const sha = shaNaOrigem(r, 'fix-9'), novo = chamadas.some((c) => c[0] === 'workflow');
      return ok([...antes.map((id) => ({ databaseId: id, headSha: sha })), ...(novo ? [{ databaseId: 88, headSha: sha }] : [])]);
    }
    if (args[0] === 'run' && args[1] === 'view') return ok({ status: 'completed', conclusion: conclusao, url: 'https://github.com/x/y/actions/runs/88', createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:05:00Z', jobs });
    if (args[0] === 'api') return ok(logs[/jobs\/(\d+)\/logs/.exec(args[1])?.[1]] ?? '');
    return { status: 1, stdout: '', stderr: `gh falso: ${args.join(' ')}` };
  };
  return { gh, chamadas };
}
const ramos = (r) => r.g(r.origem, 'branch', '--list');
const ALVOS_JSON = JSON.stringify({ ficheiros: ['api/tests/t.py', 'web/e2e/x.spec.ts'] });
const direto = (r, extra = {}) => ({ ramo: 'fix-9', commit: r.g(r.d, 'rev-parse', 'HEAD'), entradas: [`alvos=${ALVOS_JSON}`], sinteticas: { 'alvos-a': 'pytest', 'alvos-e2e': 'playwright' }, ...extra });
const opcoes = (extra = {}) => ({ saida: () => {}, dorme: async () => {}, sondaMs: 0, forcado: true, executaLocal: async () => 4, ...extra });
const VERDE_PY = ts(['+ node forge/perfis/p/pytest-bloco.mjs tests/t.py', '12 passed in 3.0s'], dia);
const VERDE_E2E = ts(['+ cd web && npx playwright test e2e/x.spec.ts', '  3 passed (20.0s)'], dia);
const resultados = (r) => readdirSync(join(r.d, '.forge/resultados')).filter((n) => n.startsWith('ci-')).map((n) => JSON.parse(readFileSync(join(r.d, '.forge/resultados', n), 'utf8')));

test('#632: executaCi com `direto` despacha sobre a branch já empurrada com o input alvos, não cria nem apaga ramos junta-, e devolve as unidades sintéticas no formato do executor', async () => {
  const r = ambiente();
  try {
    const { gh, chamadas } = ghFalso(r, { jobs: [job(11, 'alvos-a', 'success'), job(12, 'alvos-e2e', 'success')], logs: { 11: VERDE_PY, 12: VERDE_E2E } });
    const antes = ramos(r);
    assert.equal(await executaCi(['--suites', 'alvos-a,alvos-e2e', '--raiz', r.d], opcoes({ gh, direto: direto(r) })), 0);
    const d = chamadas.find((c) => c[0] === 'workflow');
    assert.equal(d[d.indexOf('--ref') + 1], 'fix-9');
    assert.ok(d.includes(`alvos=${ALVOS_JSON}`));
    assert.ok(!d.some((x) => x.startsWith('unidades=')), `sem unidades do manifesto: ${d.join(' ')}`);
    assert.equal(ramos(r), antes, 'nenhum ramo criado ou apagado na origem');
    const [res] = resultados(r);
    assert.deepEqual(res.unidades.map((u) => [u.suite, u.estado, u.pass, u.fail]).sort(), [['alvos-a', 'pass', 12, 0], ['alvos-e2e', 'pass', 3, 0]]);
    assert.equal(res.ci.run, 88);
  } finally { r.limpa(); }
});

test('#632: o run é o novo (um run antigo do mesmo HEAD, de outro pedido, não conta); um vermelho dá exit 1 com o log do job guardado', async () => {
  const r = ambiente();
  try {
    const FALHA = ts(['+ node x', 'FAILED tests/t.py::test_x - assert 1 == 2', '1 failed, 11 passed in 3.0s'], dia);
    const { gh } = ghFalso(r, { antes: [55], jobs: [job(11, 'alvos-a', 'failure')], logs: { 11: FALHA } });
    assert.equal(await executaCi(['--suites', 'alvos-a', '--raiz', r.d], opcoes({ gh, direto: direto(r) })), 1);
    const [res] = resultados(r);
    assert.equal(res.ci.run, 88);
    assert.match(readFileSync(join(r.d, res.unidades[0].tap), 'utf8'), /^FAILED tests\/t\.py::test_x/m);
  } finally { r.limpa(); }
});

test('#632: uma branch cujo workflow ainda não tem o input alvos é recusada com a correção, em vez de um erro críptico do gh', async () => {
  const r = ambiente({ yml: FLUXO_FORGE });
  try {
    const { gh } = ghFalso(r, { jobs: [], logs: {} });
    await assert.rejects(executaCi(['--suites', 'alvos-a', '--raiz', r.d], opcoes({ gh, direto: direto(r) })), (e) => e instanceof CiIndisponivel && /input .alvos.[\s\S]*junte/i.test(e.message));
  } finally { r.limpa(); }
});

test('#632: um job que não chegou a correr o comando (quota, runner) sai com 4 e o motivo já, sem preparar dependências nem correr o preflight ou o executor no PC', async () => {
  const r = ambiente();
  try {
    const { gh } = ghFalso(r, { jobs: [job(11, 'alvos-a', 'success'), { ...job(12, 'alvos-e2e', 'failure'), steps: [passo('Set up job', 'failure')] }], logs: { 11: VERDE_PY } });
    const linhas = [], noPc = [];
    const espia = (o) => ({ ...o, preparaLocal: async (_, s) => { noPc.push(['preparaLocal', s]); }, executaLocal: async () => { noPc.push(['executaLocal']); return 4; } });
    assert.equal(await executaCi(['--suites', 'alvos-a,alvos-e2e', '--raiz', r.d], espia(opcoes({ gh, direto: direto(r), saida: (x) => linhas.push(x) }))), 4);
    assert.deepEqual(noPc, [], 'nada corre no PC: nem dependências, nem preflight, nem o executor local');
    assert.match(linhas.join('\n'), /alvos-e2e não chegou\(aram\) a correr o comando \(quota, runner ou preparação\); com alvos não volta\(m\) ao PC/);
    assert.match(linhas.join('\n'), /alvos-e2e não correu\(eram\) o comando no run 88 .*com alvos nada corre no PC: saída 4/);
  } finally { r.limpa(); }
});

test('runDeCi: o commit, a conclusão e, por job de alvos (alvos-<dona>), a conclusão e os ficheiros da linha forge-alvos:; run em falta dá null; log por ler dá alvos null', () => {
  const log = ts(['+ cd web && npx playwright test e2e/x.spec.ts e2e/y.spec.ts', 'forge-alvos: web/e2e/x.spec.ts web/e2e/y.spec.ts', '  3 passed (4.0s)'], dia);
  const gh = (args) => {
    if (args[0] === 'run' && args[1] === 'view') return args[2] === '88'
      ? { status: 0, stdout: JSON.stringify({ headSha: 'b'.repeat(40), conclusion: 'failure', jobs: [{ databaseId: 4, name: 'matriz', conclusion: 'success' }, { databaseId: 5, name: 'unidade: a', conclusion: 'success' }, { databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }, { databaseId: 7, name: 'unidade: alvos-a', conclusion: 'failure' }] }) }
      : { status: 1, stdout: '', stderr: 'HTTP 404' };
    if (args[0] === 'api') return /jobs\/6\//.test(args[1]) ? { status: 0, stdout: log } : { status: 1, stdout: '', stderr: 'HTTP 500' };
    return { status: 1, stdout: '', stderr: '' };
  };
  assert.deepEqual(runDeCi('.', 88, { gh }), { sha: 'b'.repeat(40), conclusao: 'failure', jobs: [{ nome: 'alvos-e2e', conclusao: 'success', alvos: ['web/e2e/x.spec.ts', 'web/e2e/y.spec.ts'] }, { nome: 'alvos-a', conclusao: 'failure', alvos: null }] });
  assert.equal(runDeCi('.', 99, { gh }), null);
  const semJob = (args) => (args[0] === 'run' ? { status: 0, stdout: JSON.stringify({ headSha: 'c'.repeat(40), conclusion: 'success', jobs: [{ databaseId: 5, name: 'unidade: a', conclusion: 'success' }] }) } : { status: 1, stdout: '' });
  assert.deepEqual(runDeCi('.', 88, { gh: semJob }), { sha: 'c'.repeat(40), conclusao: 'success', jobs: [] });
});

test('#632: dois pedidos simultâneos na mesma branch e worktree despacham um de cada vez e cada um fica com o SEU run (o trinco do despacho)', async () => {
  const r = ambiente();
  try {
    const runs = [];
    const gh = (args) => {
      const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
      const sha = shaNaOrigem(r, 'fix-9');
      if (args[0] === 'workflow') { runs.push({ id: 100 + runs.length, marca: args.find((a) => a.startsWith('alvos=')), listas: 0 }); return ok(''); }
      if (args[0] === 'run' && args[1] === 'list') { for (const x of runs) x.listas++; return ok(runs.filter((x) => x.listas > 2).map((x) => ({ databaseId: x.id, headSha: sha })).reverse()); } // o run aparece à 3.ª listagem; o mais novo primeiro
      if (args[0] === 'run' && args[1] === 'view') { const id = +args[2]; return ok({ status: 'completed', conclusion: 'success', url: `u${id}`, createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:01:00Z', jobs: [job(id * 10, 'alvos-a', 'success')] }); }
      if (args[0] === 'api') { const id = +/jobs\/(\d+)\/logs/.exec(args[1])[1] / 10; return ok(ts([`+ node pytest-bloco ${runs.find((x) => x.id === id).marca}`, '3 passed in 1.0s'], dia)); }
      return { status: 1, stdout: '', stderr: 'gh falso' };
    };
    const dorme = (ms) => new Promise((x) => setTimeout(x, Math.min(ms, 3)));
    const pede = (marca) => executaCi(['--suites', 'alvos-a', '--raiz', r.d], opcoes({ gh, dorme, direto: { ...direto(r), entradas: [`alvos=${marca}`], sinteticas: { 'alvos-a': 'pytest' } } }));
    assert.deepEqual(await Promise.all([pede('{"id":"A"}'), pede('{"id":"B"}')]), [0, 0]);
    const rs = resultados(r);
    assert.equal(rs.length, 2, 'dois runs distintos');
    for (const res of rs) assert.match(readFileSync(join(r.d, res.unidades[0].tap), 'utf8'), new RegExp(runs.find((x) => x.id === res.ci.run).marca.replace(/[{}"]/g, '.')), 'o log do run é o do pedido');
  } finally { r.limpa(); }
});

test('tomaTrinco: um trinco fresco espera, um velho (processo morto) é retomado, e o limite de espera dá CiIndisponivel', async () => {
  const d = mkdtempSync(join(tmpdir(), 'trinco-')), f = join(d, 'x', 'despacho.trinco');
  try {
    const solta = await tomaTrinco(f, async () => {});
    await assert.rejects(tomaTrinco(f, async () => {}, { esperaMs: 20 }), CiIndisponivel);
    solta();
    (await tomaTrinco(f, async () => {}))();
    await tomaTrinco(f, async () => {}); // fica no disco
    (await tomaTrinco(f, async () => {}, { velhoMs: -1 }))();
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('#636 (a): soltar o trinco é idempotente e só apaga o trinco de quem o tomou (A solta, B toma, A solta de novo → o de B continua e C espera)', async () => {
  const d = mkdtempSync(join(tmpdir(), 'trinco-')), f = join(d, 'x', 'despacho.trinco');
  try {
    const soltaA = await tomaTrinco(f, async () => {});
    soltaA();
    const soltaB = await tomaTrinco(f, async () => {});
    soltaA(); // o `finally` de A, minutos depois
    await assert.rejects(tomaTrinco(f, async () => {}, { esperaMs: 20 }), CiIndisponivel, 'C não entra: o trinco de B ficou');
    soltaB(); soltaB();
    (await tomaTrinco(f, async () => {}))();
    const dono = await tomaTrinco(f, async () => {});
    const retomado = await tomaTrinco(f, async () => {}, { velhoMs: -1 });
    dono(); // o solta do dono antigo também não apaga o novo
    await assert.rejects(tomaTrinco(f, async () => {}, { esperaMs: 20 }), CiIndisponivel);
    retomado();
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('#636 (b): a fotografia dos runs que falha (gh sem rede) é CiIndisponivel e nada é despachado; nunca se adota um run ANTIGO do mesmo HEAD', async () => {
  const r = ambiente();
  try {
    const sha = r.g(r.d, 'rev-parse', 'HEAD'), chamadas = [];
    let listas = 0;
    const gh = (args) => {
      chamadas.push(args);
      const ok = (o) => ({ status: 0, stdout: JSON.stringify(o), stderr: '' });
      if (args[0] === 'run' && args[1] === 'list') return ++listas === 1 ? { status: 1, stdout: '', stderr: 'timeout' } : ok([{ databaseId: 55, headSha: sha }]); // o 55 é de um pedido antigo
      if (args[0] === 'workflow') return ok('');
      return { status: 1, stdout: '', stderr: 'gh falso' };
    };
    await assert.rejects(executaCi(['--suites', 'alvos-a', '--raiz', r.d], opcoes({ gh, maxMs: 100, direto: direto(r, { sinteticas: { 'alvos-a': 'pytest' } }) })), CiIndisponivel);
    assert.ok(!chamadas.some((c) => c[0] === 'workflow'), 'sem fotografia não se despacha');
    assert.ok(!chamadas.some((c) => c[0] === 'run' && c[1] === 'view' && c[2] === '55'), 'o run 55 nunca foi adotado');
  } finally { r.limpa(); }
});

test('suite-ci com alvos: só sobre uma branch empurrada neste HEAD; o motor recebe as unidades dos alvos e a branch, num estado próprio do pedido', async () => {
  const r = ambiente();
  try {
    const motores = [], base = { lancaMotor: (x) => { motores.push(x); }, viavel: () => null, saida: () => {}, dorme: async () => {} };
    assert.equal(await suiteCi(['--raiz', r.d, '--alvos-json', ALVOS_JSON, '--suites', 'a', '--orcamento', '0.05'], base), 3);
    assert.deepEqual(motores.map((m) => [m.suites, m.alvos, m.ramo]), [[['a', 'alvos-a', 'alvos-e2e'], ALVOS_JSON, 'fix-9']]);
    const estados = readdirSync(join(r.d, '.forge', 'ci-suite')).filter((n) => n.endsWith('.json'));
    assert.match(estados[0], /^[0-9a-f]{12}-[0-9a-f]{8}\.json$/, 'a chave leva o hash do pedido');
    r.escreve('x.txt', 'x'); r.g(r.d, 'add', 'x.txt'); r.g(r.d, 'commit', '-qm', 'por empurrar');
    await assert.rejects(suiteCi(['--raiz', r.d, '--alvos-json', ALVOS_JSON], base), /não está empurrada neste HEAD[\s\S]*git push origin fix-9/);
    r.g(r.d, 'checkout', '-q', '--detach');
    await assert.rejects(suiteCi(['--raiz', r.d, '--alvos-json', ALVOS_JSON], base), /HEAD solto/);
  } finally { r.limpa(); }
});
