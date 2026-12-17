// P13 (porta do mv-ci-failfast-548.test.mjs do projeto anterior em versão anterior), #548 (A2), CI: com um `vigia`, o run é cancelado ao 1.º vermelho que o vigia confirma como
// NOVO; o resultado fica `completo: false, parado: true` só com o que acabou, e nada do que não correu volta ao executor local (uma paragem nunca é verde).
// O gh é falso (nunca toca o GitHub); o git é o real, com uma origem local sem rede.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { executaCi } from '../motor/mv-ci.mjs';
import { ambiente as ambienteCi, lerResultadoCi as resultado, manifesto, passo, ramosJunta, shaNaOrigem, ts } from './apoio/ci-repo.mjs';

const SUITES = [
  { nome: 'a', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'x.mjs', 'tests/t.py'] },
  { nome: 'b', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['npm', 'run', 'lint'] },
];
const ambiente = () => ambienteCi('mv-ci-ff-', manifesto(SUITES));
const job = (id, nome, status, conclusion) => ({ databaseId: id, name: `unidade: ${nome}`, status, conclusion, startedAt: '2026-12-05T10:00:00Z', completedAt: status === 'completed' ? '2026-12-05T10:05:00Z' : null, steps: [passo('Set up job', 'success'), ...(status === 'completed' ? [passo(nome, conclusion)] : [])] });
const VERMELHO_A = ts(['+ node x.mjs tests/t.py', 'FAILED tests/t.py::test_x - assert 1 == 2', '1 failed, 11 passed in 3.0s']);
const VERDE_B = ts(['+ npm run lint', 'ok']);

// `views`: o que `run view` devolve em cada sondagem, por ordem (a última repete-se); o resto do gh como nos testes da #546
function ghFalso(r, views, logs) {
  const chamadas = []; let n = 0;
  const gh = (args) => {
    chamadas.push(args);
    const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
    if (args[0] === 'workflow') return ok('');
    if (args[0] === 'run' && args[1] === 'list') return ok([{ databaseId: 77, headSha: shaNaOrigem(r, args[args.indexOf('--branch') + 1]) }]);
    if (args[0] === 'run' && args[1] === 'view') { const v = views[Math.min(n++, views.length - 1)]; return ok({ url: 'https://github.com/x/y/actions/runs/77', createdAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-05T10:20:00Z', ...v }); }
    if (args[0] === 'run' && args[1] === 'cancel') return ok('');
    if (args[0] === 'api') return ok(logs[/jobs\/(\d+)\/logs/.exec(args[1])[1]] ?? '');
    return { status: 1, stdout: '', stderr: `gh falso: ${args.join(' ')}` };
  };
  return { gh, chamadas, vistas: () => n };
}
const opcoes = (extra) => ({ saida: () => {}, dorme: async () => {}, sondaMs: 0, ...extra });

test('#548 CI: o vigia confirma a unidade vermelha a meio do run → o run é cancelado, o resultado é parado (completo: false), só com o que acabou, e a b nunca vai ao executor local', async () => {
  const r = ambiente();
  try {
    const { gh, chamadas } = ghFalso(r, [
      { status: 'in_progress', conclusion: null, jobs: [job(11, 'a', 'completed', 'failure'), job(12, 'b', 'in_progress', null)] },
    ], { 11: VERMELHO_A });
    const vistos = [], locais = [];
    const codigo = await executaCi(['--suites', 'a,b', '--raiz', r.d], opcoes({ gh, executaLocal: async (a) => { locais.push(a); return 0; }, vigia: async (us) => { vistos.push(us.map((u) => [u.suite, u.estado])); return true; } }));
    assert.equal(codigo, 1, 'uma paragem nunca é 0');
    assert.deepEqual(vistos, [[['a', 'fail']]], 'o vigia vê só a unidade vermelha, com o seu log');
    assert.ok(chamadas.some((c) => c[0] === 'run' && c[1] === 'cancel' && c[2] === '77'), 'o run foi cancelado');
    assert.deepEqual(locais, [], 'o que não correu não volta ao executor local');
    const res = resultado(r.d);
    assert.equal(res.completo, false);
    assert.equal(res.parado, true);
    assert.deepEqual(res.unidades.map((u) => [u.suite, u.estado]), [['a', 'fail']]);
    assert.match(readFileSync(join(r.d, res.unidades[0].tap), 'utf8'), /^FAILED tests\/t\.py::test_x/m);
    assert.equal(ramosJunta(r), '', 'o ramo da junção apagou-se na mesma');
  } finally { r.limpa(); }
});

test('#548 CI: o vigia diz que não é NOVA → o run segue até ao fim, o vigia vê cada job vermelho uma só vez e o resultado é completo', async () => {
  const r = ambiente();
  try {
    const a = job(11, 'a', 'completed', 'failure');
    const { gh, chamadas } = ghFalso(r, [
      { status: 'in_progress', conclusion: null, jobs: [a, job(12, 'b', 'in_progress', null)] },
      { status: 'in_progress', conclusion: null, jobs: [a, job(12, 'b', 'in_progress', null)] },
      { status: 'completed', conclusion: 'failure', jobs: [a, job(12, 'b', 'completed', 'success')] },
    ], { 11: VERMELHO_A, 12: VERDE_B });
    let chamado = 0;
    const codigo = await executaCi(['--suites', 'a,b', '--raiz', r.d], opcoes({ gh, executaLocal: async () => 0, vigia: async () => { chamado++; return false; } }));
    assert.equal(codigo, 1);
    assert.equal(chamado, 1, 'o job vermelho só se confirma uma vez');
    assert.ok(!chamadas.some((c) => c[1] === 'cancel'));
    const res = resultado(r.d);
    assert.equal(res.completo, true);
    assert.equal(res.parado, undefined);
    assert.deepEqual(res.unidades.map((u) => [u.suite, u.estado]).sort(), [['a', 'fail'], ['b', 'pass']]);
  } finally { r.limpa(); }
});

test('#548 CI: sem vigia nada muda (um run em curso com um job vermelho espera pelo fim)', async () => {
  const r = ambiente();
  try {
    const a = job(11, 'a', 'completed', 'failure');
    const { gh, chamadas, vistas } = ghFalso(r, [
      { status: 'in_progress', conclusion: null, jobs: [a, job(12, 'b', 'in_progress', null)] },
      { status: 'completed', conclusion: 'failure', jobs: [a, job(12, 'b', 'completed', 'success')] },
    ], { 11: VERMELHO_A, 12: VERDE_B });
    assert.equal(await executaCi(['--suites', 'a,b', '--raiz', r.d], opcoes({ gh, executaLocal: async () => 0 })), 1);
    assert.equal(vistas(), 2);
    assert.ok(!chamadas.some((c) => c[1] === 'cancel'));
    assert.equal(resultado(r.d).completo, true);
  } finally { r.limpa(); }
});
