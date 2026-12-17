// P13 (porta do suite-ci-626.test.mjs do projeto anterior em versão anterior, #626): a suíte completa do fecho na CI (suite-ci.mjs; o `--ci` do suite.mjs, P14a). O gh é falso
// (nunca toca o GitHub), o git é o real com uma origem local sem rede; o complemento do PC corre mesmo (um node --test de verdade, num repositório de
// teste). O motor corre no próprio processo do teste (o destacado é o do `lancaDestacado`). O teste do projeto anterior «o suite-completa.ps1 -Ci recusa -Suites»
// está em suite.test.mjs (P14a: o suite.mjs substitui o .ps1).
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { selecao, suiteCi, motor } from '../motor/suite-ci.mjs';
import { ambiente as ambienteCi, lerResultadoCi as lerCi, manifesto, passo, shaNaOrigem, ts } from './apoio/ci-repo.mjs';

const TESTE_WIN = "import { test } from 'node:test';\ntest('so no Windows', () => {});\n";
const SUITES = [
  { nome: 'a', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'x.mjs', 'tests/t.py'] },
  { nome: 'b', tipo: 'comando', grupo: 'backend', formato: 'codigo', limite_s: 60, comando: ['npm', 'run', 'lint'] },
  { nome: 'l', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 60, so_local: 'só Windows', comando: ['node', '--test'] },
  { nome: 'scripts', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 120, comando: ['node', '--test', '--test-reporter=tap', 'testes/*.test.mjs'], ci_excluir: ['win.test.mjs'] },
];
const MANIFESTO = manifesto(SUITES);
const ambiente = () => ambienteCi('suite-ci-', MANIFESTO, { 'testes/win.test.mjs': TESTE_WIN });

// gh falso: o run está «em curso» enquanto `estado.concluido` for falso; depois completa com os jobs dados
function ghFalso(r, { jobs, logs = {}, estado = { concluido: true } }) {
  const chamadas = [];
  const gh = (args) => {
    chamadas.push(args);
    const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
    if (args[0] === 'workflow') return { status: 0, stdout: '', stderr: '' };
    if (args[0] === 'run' && args[1] === 'list') return ok([{ databaseId: 77, headSha: shaNaOrigem(r, args[args.indexOf('--branch') + 1]), event: 'workflow_dispatch', status: 'completed' }]);
    if (args[0] === 'run' && args[1] === 'view') {
      return ok(estado.concluido
        ? { status: 'completed', conclusion: 'success', url: 'https://github.com/x/y/actions/runs/77', createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:20:00Z', jobs }
        : { status: 'in_progress', conclusion: null, url: 'u', createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:01:00Z', jobs: [] });
    }
    if (args[0] === 'api') return ok(logs[/jobs\/(\d+)\/logs/.exec(args[1])?.[1]] ?? '');
    return { status: 1, stdout: '', stderr: `gh falso: ${args.join(' ')}` };
  };
  return { gh, chamadas };
}
const job = (id, nome, conclusion) => ({ databaseId: id, name: `unidade: ${nome}`, status: 'completed', conclusion, startedAt: '2026-12-07T10:00:00Z', completedAt: '2026-12-07T10:05:00Z', steps: [passo('Set up job', 'success'), passo(nome, conclusion)] });
const dia = '2026-12-07';
const TAP_OK = ts(['+ node --test x', 'ok 1 - a', 'ok 2 - b', '1..2', '# tests 2', '# pass 2', '# fail 0'], dia);
const VERDE_A = ts(['+ node x.mjs tests/t.py', '12 passed in 3.0s'], dia);
const VERMELHO_A = ts(['+ node x.mjs tests/t.py', 'FAILED tests/t.py::test_x - assert 1 == 2', '1 failed, 11 passed in 3.0s'], dia);

// o executor local falso (só a unidade so_local `l` chega aqui): escreve o resultado no formato do executor
const executaLocalFalso = async (argv) => {
  const w = argv[argv.indexOf('--raiz') + 1], suites = argv[argv.indexOf('--suites') + 1].split(',');
  mkdirSync(join(w, '.forge', 'resultados'), { recursive: true });
  writeFileSync(join(w, '.forge', 'resultados', 'local.json'), JSON.stringify({ completo: true, unidades: suites.map((s) => ({ suite: s, estado: 'pass', pass: 3, fail: 0, skip: 0, todo: 0 })) }));
  return 0;
};
const semContexto = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e; }; // sob um `node --test` o filho recusar-se-ia a correr (o envIsolado do merge-verificado faz o mesmo)
// o motor corre no processo do teste; o ambiente do complemento é o do processo (sem importar o merge-verificado inteiro)
function lancador(r, opcoes, tarefas) {
  const inicios = [];
  return {
    inicios,
    lancaMotor: ({ raiz, suites }) => { inicios.push(suites); tarefas.push(motor({ raiz, suites }, { ambienteDe: semContexto, executaLocal: executaLocalFalso, saida: () => {}, dorme: async (ms) => { await new Promise((x) => setTimeout(x, Math.min(ms, 5))); }, sondaMs: 1, ...opcoes })); },
  };
}
const base = (extra = {}) => ({ viavel: () => null, saida: () => {}, dorme: (ms) => new Promise((x) => setTimeout(x, Math.min(ms, 5))), ...extra });

test('#626 critério 1: a seleção são TODAS as unidades do manifesto mais o complemento do PC (scripts@windows)', () => {
  const r = ambiente();
  try { assert.deepEqual(selecao(r.d), ['a', 'b', 'l', 'scripts', 'scripts@windows']); } finally { r.limpa(); }
});

test('#626 critério 1 e 2: tudo verde → exit 0; a CI recebe as unidades de CI, o complemento corre no PC e o resultado junta os dois com o run da CI', async () => {
  const r = ambiente(), tarefas = [], linhas = [];
  try {
    const { gh, chamadas } = ghFalso(r, { jobs: [job(10, 'matriz', 'success'), job(11, 'a', 'success'), job(12, 'b', 'success'), job(13, 'scripts', 'success')], logs: { 11: VERDE_A, 12: ts(['+ npm run lint', 'ok'], dia), 13: TAP_OK } });
    const l = lancador(r, { gh }, tarefas);
    const codigo = await suiteCi(['--raiz', r.d, '--orcamento', '30'], base({ lancaMotor: l.lancaMotor, saida: (x) => linhas.push(x) }));
    await Promise.all(tarefas);
    assert.equal(codigo, 0, linhas.join('\n'));
    assert.ok(chamadas.find((c) => c[0] === 'workflow').includes('unidades=a,b,scripts'), 'o despacho leva só as unidades de CI (nem o complemento nem a so_local)');
    const res = lerCi(r.d);
    assert.equal(res.completo, true);
    assert.equal(res.sha, r.g(r.d, 'rev-parse', 'HEAD'));
    assert.equal(res.ci.run, 77);
    assert.deepEqual(res.unidades.map((u) => [u.suite, u.estado]).sort(), [['a', 'pass'], ['b', 'pass'], ['l', 'pass'], ['scripts', 'pass'], ['scripts@windows', 'pass']]);
    assert.deepEqual(Object.keys(res.suites).sort(), ['a', 'b', 'l', 'scripts', 'scripts@windows']);
    assert.match(linhas.join('\n'), /5 unidades, 5 pass.*CI run 77/);
  } finally { r.limpa(); }
});

test('#626 critério 3: uma unidade vermelha na CI → exit 1 e o resumo diz qual', async () => {
  const r = ambiente(), tarefas = [], linhas = [];
  try {
    const { gh } = ghFalso(r, { jobs: [job(11, 'a', 'failure'), job(12, 'b', 'success'), job(13, 'scripts', 'success')], logs: { 11: VERMELHO_A, 12: ts(['ok'], dia), 13: TAP_OK } });
    const l = lancador(r, { gh }, tarefas);
    const codigo = await suiteCi(['--raiz', r.d, '--orcamento', '30'], base({ lancaMotor: l.lancaMotor, saida: (x) => linhas.push(x) }));
    await Promise.all(tarefas);
    assert.equal(codigo, 1);
    assert.match(linhas.join('\n'), /FAIL a: 1 falhas/);
  } finally { r.limpa(); }
});

test('#626 critério 3: ainda a correr → exit 3; o --continuar liga-se ao mesmo motor (sem lançar outro) e dá o veredito quando a CI acaba', async () => {
  const r = ambiente(), tarefas = [], estado = { concluido: false };
  try {
    const { gh } = ghFalso(r, { jobs: [job(11, 'a', 'success'), job(12, 'b', 'success'), job(13, 'scripts', 'success')], logs: { 11: VERDE_A, 12: ts(['ok'], dia), 13: TAP_OK }, estado });
    const l = lancador(r, { gh }, tarefas), linhas = [];
    assert.equal(await suiteCi(['--raiz', r.d, '--orcamento', '0.3'], base({ lancaMotor: l.lancaMotor, saida: (x) => linhas.push(x) })), 3);
    assert.match(linhas.join('\n'), /Chame de novo com --continuar/);
    assert.equal(await suiteCi(['--raiz', r.d, '--continuar', '--orcamento', '0.2'], base({ lancaMotor: l.lancaMotor })), 3);
    assert.equal(l.inicios.length, 1, 'o motor vivo não se lança duas vezes');
    estado.concluido = true;
    assert.equal(await suiteCi(['--raiz', r.d, '--continuar', '--orcamento', '30'], base({ lancaMotor: l.lancaMotor })), 0);
    await Promise.all(tarefas);
    assert.equal(l.inicios.length, 1);
    assert.equal(await suiteCi(['--raiz', r.d, '--continuar'], base({ lancaMotor: l.lancaMotor })), 0, 'um --continuar depois de acabar repete o veredito, não arranca outra corrida');
    assert.equal(l.inicios.length, 1);
  } finally { r.limpa(); }
});

test('#626: um motor morto (sem pid vivo) com --continuar arranca uma corrida nova; árvore suja e CI impossível são erro de uso', async () => {
  const r = ambiente(), tarefas = [];
  try {
    const { gh } = ghFalso(r, { jobs: [job(11, 'a', 'success'), job(12, 'b', 'success'), job(13, 'scripts', 'success')], logs: { 11: VERDE_A, 12: ts(['ok'], dia), 13: TAP_OK } });
    const sha = r.g(r.d, 'rev-parse', 'HEAD').slice(0, 12);
    mkdirSync(join(r.d, '.forge', 'ci-suite'), { recursive: true });
    writeFileSync(join(r.d, '.forge', 'ci-suite', `${sha}.json`), JSON.stringify({ estado: 'em_curso', pid: 2147483000, lancado: '2026-12-07T00:00:00Z', batimento: '2026-12-07T00:00:00Z' }));
    const l = lancador(r, { gh }, tarefas);
    assert.equal(await suiteCi(['--raiz', r.d, '--continuar', '--orcamento', '30'], base({ lancaMotor: l.lancaMotor })), 0);
    await Promise.all(tarefas);
    assert.equal(l.inicios.length, 1);
    writeFileSync(join(r.d, 'forge', 'suites.json'), JSON.stringify({ ...MANIFESTO, orcamento_s: 61 }));
    await assert.rejects(suiteCi(['--raiz', r.d], base({ lancaMotor: l.lancaMotor })), /alterações por commitar/);
    r.g(r.d, 'checkout', '--', '.');
    await assert.rejects(suiteCi(['--raiz', r.d, '--orcamento', '1'], base({ lancaMotor: l.lancaMotor, viavel: () => 'o gh não responde (sem sessão)' })), /a CI não pode correr aqui \(o gh não responde/);
  } finally { r.limpa(); }
});
