// O guarda «0 testes saltados»: oráculo = projetos temporários com um teste que passa, um saltado, um todo e um que falha.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../testes-sem-saltados.mjs';

function corre(corpo, { serial, args = [] } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'fv2-saltados-'));
  try {
    writeFileSync(join(d, 'x.test.mjs'), `import { test } from 'node:test';\n${corpo}\n`);
    if (serial) writeFileSync(join(d, 'y.serial.mjs'), `import { test } from 'node:test';\n${serial}\n`);
    let out = '';
    const codigo = main(['--raiz', d, ...args], { escrever: (t) => (out += t), erro: (t) => (out += t) });
    return { codigo, out };
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

test('tudo verde e nada saltado: 0', () => {
  const r = corre("test('a', () => {}); test('b', () => {});");
  assert.equal(r.codigo, 0, r.out);
  assert.match(r.out, /testes: 2; passaram: 2; falharam: 0; saltados: 0; todo: 0/);
});

test('um teste saltado faz falhar, com o nome e o motivo', () => {
  const r = corre("test('a', () => {}); test('b', { skip: 'sem a pasta X' }, () => {});");
  assert.equal(r.codigo, 1);
  assert.match(r.out, /SALTADO b \(sem a pasta X\)/);
});

test('um teste por fazer (todo) faz falhar', () => {
  const r = corre("test('a', { todo: true }, () => {});");
  assert.equal(r.codigo, 1);
  assert.match(r.out, /TODO a/);
});

test('uma falha faz falhar', () => {
  const r = corre("test('a', () => { throw new Error('x'); });");
  assert.equal(r.codigo, 1);
  assert.match(r.out, /not ok \d+ - a/);
});

// #7: uma falha intermitente na CI só se lê se o runner escrever o diagnóstico (o erro, o esperado e o obtido), não só o nome
test('uma falha sai com o bloco de diagnóstico do node --test (erro, esperado e obtido)', () => {
  const r = corre("import assert from 'node:assert/strict';\ntest('b', () => { assert.equal('obtido-7', 'esperado-7', 'a mensagem do teste'); });\ntest('c', () => {});");
  assert.equal(r.codigo, 1);
  assert.match(r.out, /^not ok \d+ - b\n(?: {2}.*\n)*? {2}expected: 'esperado-7'\n {2}actual: 'obtido-7'\n {2}error: \|-\n {4}a mensagem do teste$/m, r.out);
  assert.doesNotMatch(r.out, /ok \d+ - c/, 'só as falhas');
});

// R5 (decisão b do construtor): cada `not ok` traz o bloco de diagnóstico do TAP (location, expected, actual, error), cortado
// a ~40 linhas por teste. Caso de origem: o floor-guard «saída > 2000» na CI 47997041684 só mostrava a linha `not ok`.
const linhasNotOk = (out) => out.split(/\r?\n/).filter((l) => /^not ok /.test(l));

test('um not ok traz o error, o expected, o actual e o location, sem o stack', () => {
  const r = corre("import assert from 'node:assert/strict';\ntest('a', () => { assert.deepEqual({ lista: [1, 2, 3] }, { lista: [1, 2, 4] }); });");
  assert.equal(r.codigo, 1);
  assert.match(r.out, /^not ok 1 - a\n {2}location: '.*x\.test\.mjs:3:1'$/m, r.out);
  assert.match(r.out, /^ {2}expected:\n {4}lista:\n {6}0: 1\n {6}1: 2\n {6}2: 4$/m, r.out);
  assert.match(r.out, /^ {2}actual:\n {4}lista:\n {6}0: 1\n {6}1: 2\n {6}2: 3$/m, r.out);
  assert.match(r.out, /^ {2}error: \|-\n {4}Expected values to be strictly deep-equal:/m, r.out);
  assert.doesNotMatch(r.out, /stack:|duration_ms|TestContext/, r.out);
});

test('uma mensagem com «not ok» e «---» fica dentro do bloco do teste, não conta como outro teste', () => {
  const r = corre("import assert from 'node:assert/strict';\ntest('a', () => { assert.equal(1, 2, 'linha 1\\nnot ok 99 - falso\\n---\\nlinha 4'); });");
  assert.equal(r.codigo, 1);
  assert.deepEqual(linhasNotOk(r.out), ['not ok 1 - a'], r.out);
  assert.match(r.out, /^ {4}not ok 99 - falso$/m, r.out);
  assert.match(r.out, /^ {2}expected: 2\n {2}actual: 1\n/m, r.out);
});

test('uma mensagem longa corta-se a 40 linhas por teste, com o expected e o actual antes do corte', () => {
  const r = corre("import assert from 'node:assert/strict';\ntest('a', () => { assert.equal('x', 'y', Array.from({ length: 80 }, (_, i) => `l${i}`).join('\\n')); });");
  assert.equal(r.codigo, 1);
  const bloco = r.out.slice(r.out.indexOf('not ok 1 - a')).split('\n').slice(1);
  const fim = bloco.findIndex((l) => !l.startsWith('  '));
  assert.equal(fim, 41, r.out); // 40 linhas do bloco + o aviso do corte
  assert.match(bloco[40], /^ {2}… \(mais \d+ linhas cortadas\)$/);
  assert.match(r.out, /^ {2}expected: 'y'\n {2}actual: 'x'\n/m, r.out);
  assert.match(r.out, /^ {4}l30$/m);
  assert.doesNotMatch(r.out, /^ {4}l79$/m);
});

test('duas falhas (uma num subteste) trazem cada uma o seu bloco; um teste que passa não traz nenhum', () => {
  const r = corre("test('passa', () => {});\ntest('pai', async (t) => { await t.test('filho', () => { throw new Error('rebentou-filho'); }); });\ntest('outro', () => { throw new Error('rebentou-outro'); });");
  assert.equal(r.codigo, 1);
  assert.deepEqual(linhasNotOk(r.out), ['not ok 1 - filho', 'not ok 2 - pai', 'not ok 3 - outro'], r.out);
  assert.match(r.out, /^not ok 1 - filho\n {2}location: '.*x\.test\.mjs:3:\d+'\n {2}error: 'rebentou-filho'$/m, r.out);
  assert.match(r.out, /^not ok 2 - pai\n {2}location: '.*'\n {2}error: '1 subtest failed'$/m, r.out);
  assert.match(r.out, /^not ok 3 - outro\n {2}location: '.*x\.test\.mjs:4:1'\n {2}error: 'rebentou-outro'$/m, r.out);
  assert.doesNotMatch(r.out, / - passa$/m, r.out);
});

// A1 (P08-ajustes): os testes de desempenho (*.serial.mjs) ficam fora da suíte paralela e correm a seguir, sozinhos
const MARCA = "import { writeFileSync, existsSync } from 'node:fs';";
test('um *.serial.mjs não entra na suíte e corre depois dela, à parte', () => {
  const r = corre(`${MARCA} test('a', () => { writeFileSync('suite-acabou', '1'); });`, {
    serial: `${MARCA} test('d', () => { if (!existsSync('suite-acabou')) throw new Error('correu antes da suíte'); });`,
  });
  assert.equal(r.codigo, 0, r.out);
  assert.match(r.out, /suíte: testes: 1; passaram: 1/);
  assert.match(r.out, /desempenho \(serial, depois da suíte\): testes: 1; passaram: 1; falharam: 0; saltados: 0/);
});

test('um teste de desempenho que falha faz falhar, mesmo com a suíte verde', () => {
  const r = corre("test('a', () => {});", { serial: "test('d', () => { throw new Error('lento'); });" });
  assert.equal(r.codigo, 1);
  assert.match(r.out, /not ok \d+ - d/);
});

test('--fase suite não corre o serial; --fase desempenho só o serial', () => {
  const lento = "test('d', () => { throw new Error('lento'); });";
  assert.equal(corre("test('a', () => {});", { serial: lento, args: ['--fase', 'suite'] }).codigo, 0);
  const r = corre("test('a', () => { throw new Error('x'); });", { serial: "test('d', () => {});", args: ['--fase', 'desempenho'] });
  assert.equal(r.codigo, 0, r.out);
  assert.doesNotMatch(r.out, /suíte:/);
});

test('--fase desempenho sem nenhum *.serial.mjs falha (não correu nunca conta como limpo)', () => {
  const r = corre("test('a', () => {});", { args: ['--fase', 'desempenho'] });
  assert.equal(r.codigo, 1);
  assert.match(r.out, /sem nenhum \*\.serial\.mjs/);
});
