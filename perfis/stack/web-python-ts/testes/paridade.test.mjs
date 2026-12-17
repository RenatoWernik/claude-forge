// Paridade (critério 3 do P19): o JUnit das três ferramentas e o código de saída contam como o executor; diferenças, suítes de um lado só e
// 0 == 0 reprovam. Os JUnit são recortes da forma que o pytest, o Playwright e o node --test escrevem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comparar, contarCodigo, contarJunit, diretos } from './paridade.mjs';

const PYTEST = '<testsuites><testsuite name="pytest" errors="1" failures="1" skipped="1" tests="5"><testcase classname="tests.test_a" name="test_ok" time="0.1" />'
  + '<testcase classname="tests.test_a" name="test_ok2" time="0.1"></testcase><testcase classname="tests.test_a" name="test_mau"><failure message="assert 1 == 2">x</failure></testcase>'
  + '<testcase classname="tests.test_a" name="test_erro"><error message="fixture">y</error></testcase><testcase classname="tests.test_a" name="test_salta"><skipped type="pytest.skip" message="m">z</skipped></testcase></testsuite></testsuites>';
const PLAYWRIGHT = '<testsuites id="" name="" tests="3" failures="1" skipped="1" errors="0"><testsuite name="itens.spec.ts"><testcase name="a" classname="itens.spec.ts" time="1">\n</testcase>'
  + '<testcase name="b" classname="itens.spec.ts"><failure message="x" type="FAILURE">\n</failure>\n</testcase><testcase name="c" classname="itens.spec.ts"><skipped/>\n</testcase></testsuite></testsuites>';
const NODE = '<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n\t<testcase name="um" time="0.001" classname="test"/>\n\t<testcase name="dois" time="0.001" classname="test">\n\t\t<skipped type="skipped" message="m"/>\n\t</testcase>\n</testsuites>';

test('o JUnit do pytest, do Playwright e do node --test: passados, falhados (failure e error) e saltados', () => {
  assert.deepEqual(contarJunit(PYTEST), { pass: 2, fail: 2, skip: 1 });
  assert.deepEqual(contarJunit(PLAYWRIGHT), { pass: 1, fail: 1, skip: 1 });
  assert.deepEqual(contarJunit(NODE), { pass: 1, fail: 0, skip: 1 });
});

test('o código de saída conta como no executor (formato codigo)', () => {
  assert.deepEqual(contarCodigo('0'), { pass: 1, fail: 0, skip: 0 });
  assert.deepEqual(contarCodigo('2'), { pass: 0, fail: 1, skip: 0 });
});

test('comparar: iguais passam; um número diferente, uma suíte só de um lado e 0 == 0 reprovam', () => {
  const d = diretos(['backend-01=junit:p', 'eslint=codigo:0'], () => PYTEST);
  const e = { suites: { 'backend-01': { estado: 'fail', pass: 2, fail: 2, skip: 1 }, eslint: { estado: 'pass', pass: 1, fail: 0, skip: 0 } } };
  assert.deepEqual(comparar(e, d), []);
  assert.deepEqual(comparar({ suites: { ...e.suites, 'backend-01': { pass: 3, fail: 1, skip: 1 } } }, d), ['backend-01: pass executor=3 direto=2', 'backend-01: fail executor=1 direto=2']);
  assert.deepEqual(comparar({ suites: { eslint: e.suites.eslint } }, d), ['backend-01: só no direto']);
  assert.deepEqual(comparar(e, { suites: { eslint: d.suites.eslint } }), ['backend-01: só no executor']);
  assert.match(comparar({ suites: { x: { pass: 0, fail: 0, skip: 0 } } }, { suites: { x: { pass: 0, fail: 0, skip: 0 } } }).join(), /0 == 0/);
  assert.deepEqual(comparar({}, {}), ['nenhuma suíte nos dois lados']);
  assert.throws(() => diretos(['sem-tipo']), /par inválido/);
});

test('a linha de comandos: --diretos escreve as contagens; a comparação sai 0 iguais, 1 diferentes, 2 uso', () => {
  const d = mkdtempSync(join(tmpdir(), 'fv2-paridade-'));
  try {
    const script = join(dirname(fileURLToPath(import.meta.url)), 'paridade.mjs');
    const corre = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', windowsHide: true });
    writeFileSync(join(d, 'p.xml'), PYTEST);
    assert.equal(corre('--diretos', join(d, 'dir.json'), `backend-01=junit:${join(d, 'p.xml')}`).status, 0);
    writeFileSync(join(d, 'ex.json'), JSON.stringify({ suites: { 'backend-01': { pass: 2, fail: 2, skip: 1 } } }));
    assert.equal(corre(join(d, 'ex.json'), join(d, 'dir.json')).status, 0);
    writeFileSync(join(d, 'ex2.json'), JSON.stringify({ suites: { 'backend-01': { pass: 5, fail: 0, skip: 0 } } }));
    assert.equal(corre(join(d, 'ex2.json'), join(d, 'dir.json')).status, 1);
    assert.equal(corre(join(d, 'ex.json')).status, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
