// Formatos de resultado (P19a, ADR-0020 decisão 3): o núcleo conhece `codigo`, `tap` e `resumo`; um `resumo` declara-se no campo `formatos` do perfil
// (expressões com grupos nomeados, modos ultima/soma/ocorrencias, falha_id, isolar, repetivel, relatorio). Oráculos: resumos reais das ferramentas no
// perfil de teste (as mesmas contagens que o executor dava com os formatos pytest/playwright no núcleo) e declarações sintéticas para cada modo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErroFormato, NATIVOS, compilarFormato, contagensResumo, formatosDoPerfil, idsDeFalha, lerFormatos, nomesDeFalha, resolverFormato } from '../motor/formatos.mjs';
import { FORMATOS, PERFIL_TESTE, instalaPerfilNoRepo } from './apoio/perfil-de-teste.mjs';

const conta = (d, out) => { const c = contagensResumo(d, out); return [c.pass, c.fail, c.skip]; };

test('o núcleo só conhece codigo e tap; um nome do perfil resolve para a declaração dele; um desconhecido é erro com a correção', () => {
  assert.deepEqual(NATIVOS, ['codigo', 'tap']);
  assert.equal(resolverFormato('codigo', {}).tipo, 'codigo');
  assert.equal(resolverFormato('tap', {}).tipo, 'tap');
  assert.equal(resolverFormato('pytest', FORMATOS).tipo, 'resumo');
  assert.throws(() => resolverFormato('pytest', {}), (e) => e instanceof ErroFormato && /formato pytest/.test(e.message) && /formatos/.test(e.message) && /Correção/.test(e.message));
  assert.throws(() => resolverFormato('junit', FORMATOS), /pytest, playwright/, 'a mensagem lista os formatos que o perfil declara');
});

test('perfil de teste: o formato pytest dá as contagens de hoje (última linha de resumo; falhados com erros; saltados com xfailed)', () => {
  assert.deepEqual(conta(FORMATOS.pytest, 'a\n3 failed, 329 passed, 2 skipped in 12.3s\n'), [329, 3, 2]);
  assert.deepEqual(conta(FORMATOS.pytest, '==== 1 passed, 1 xfailed, 1 error, 1 xpassed in 1.02s ====\n'), [2, 1, 1]);
  assert.deepEqual(conta(FORMATOS.pytest, '5 passed in 1s\nlog: 9 failed\n2 passed, 1 failed in 0.5s\n'), [2, 1, 0], 'a última linha com « in <n>s» manda');
  assert.deepEqual(conta(FORMATOS.pytest, 'collected 0 items\n'), [null, null, null]);
});

test('perfil de teste: o formato playwright soma uma linha por contagem (passed+flaky, failed+interrupted, skipped+did not run)', () => {
  assert.deepEqual(conta(FORMATOS.playwright, 'Running 21 tests\n  18 passed (2.0m)\n  1 flaky\n  2 skipped\n'), [19, 0, 2]);
  assert.deepEqual(conta(FORMATOS.playwright, '  1 failed\n  1 interrupted\n  3 did not run\n  5 passed (10s)\n'), [5, 2, 3]);
  assert.deepEqual(conta(FORMATOS.playwright, 'Error: no tests found\n'), [null, null, null]);
});

test('modos: ultima sem `linha` (a última linha que bate), soma (todas) e ocorrencias (linhas contadas por classe); total → passados', () => {
  const exp = ['(?<passados>\\d+) bons', '(?<falhados>\\d+) maus', '(?<saltados>\\d+) saltos'];
  const ultima = compilarFormato('u', { tipo: 'resumo', modo: 'ultima', expressoes: exp });
  const soma = compilarFormato('s', { tipo: 'resumo', modo: 'soma', expressoes: exp });
  const texto = '2 bons\nruído\n3 bons, 1 maus\n1 saltos\nfim\n';
  assert.deepEqual(conta(ultima, texto), [0, 0, 1], 'a última linha que bate é «1 saltos»');
  assert.deepEqual(conta(soma, texto), [5, 1, 1]);
  const oc = compilarFormato('o', { tipo: 'resumo', modo: 'ocorrencias', expressoes: ['^--- (?<passados>PASS)', '^--- (?<falhados>FAIL)', '^--- (?<saltados>SKIP)'] });
  assert.deepEqual(conta(oc, '=== RUN a\n--- PASS: a (0.00s)\n--- PASS: b\n--- FAIL: c\n--- SKIP: d\nok x\n'), [2, 1, 1]);
  const total = compilarFormato('t', { tipo: 'resumo', modo: 'ultima', expressoes: ['(?<total>\\d+) testes, (?<falhados>\\d+) maus, (?<erros>\\d+) erros, (?<saltados>\\d+) saltos'] });
  assert.deepEqual(conta(total, '10 testes, 2 maus, 1 erros, 3 saltos\n'), [4, 3, 3], 'passados = total − falhados − erros − saltados; erros contam como falhados');
});

test('regra contra o verde falso: uma saída que nenhuma expressão lê dá «contagens: não lidas», nunca «0 saltados»', () => {
  const c = contagensResumo(FORMATOS.pytest, 'nada legível\n');
  assert.equal(c.pass, null);
  assert.equal(c.fail, null);
  assert.equal(c.skip, null);
  assert.equal(c.motivo, 'contagens: não lidas');
  assert.equal(contagensResumo(FORMATOS.pytest, '1 passed in 0.1s').motivo, undefined);
});

test('falha_id: os ids dos vermelhos (depois do `limpar`) e os nomes como a ferramenta os escreve', () => {
  const py = 'FAILED tests/test_a.py::test_x - assert 1 == 2\nERROR tests/test_b.py::test_y - boom\nFAILED tests/t.py::test_z[a b]\n2 failed in 1s\n';
  assert.deepEqual(idsDeFalha(FORMATOS.pytest, py), ['tests/test_a.py::test_x', 'tests/test_b.py::test_y', 'tests/t.py::test_z[a b]']);
  assert.equal(nomesDeFalha(FORMATOS.pytest, 'FAILED tests/t.py::test_x - assert 1 == 2'), 'tests/t.py::test_x - assert 1 == 2');
  const pw = '  1) [chromium] › e2e/equipa.spec.ts:10:5 › lista a equipa ────────\n\n  2) [chromium] › e2e/x.spec.ts:3:1 › y ──\n';
  assert.deepEqual(idsDeFalha(FORMATOS.playwright, pw), ['[chromium] › e2e/equipa.spec.ts › lista a equipa', '[chromium] › e2e/x.spec.ts › y']);
  assert.equal(nomesDeFalha(FORMATOS.playwright, '  1) [desktop] › e2e/x.spec.ts:3:1 › abre o ecrã ──────────'), '[desktop] › e2e/x.spec.ts:3:1 › abre o ecrã');
  assert.equal(nomesDeFalha(FORMATOS.playwright, '  ✘  2 [mobile] › e2e/x.spec.ts:3:1 › abre'), null);
  assert.deepEqual(idsDeFalha(compilarFormato('x', { tipo: 'resumo', modo: 'soma', expressoes: ['(?<passados>\\d+) ok'] }), py), [], 'sem falha_id não há ids');
});

test('uma declaração mal escrita é erro com o campo e a correção (nunca um formato que lê 0 e dá verde)', () => {
  const mau = (d, re) => assert.throws(() => compilarFormato('f', d), (e) => e instanceof ErroFormato && re.test(e.message) && /Correção/.test(e.message), JSON.stringify(d));
  mau({ tipo: 'tap', modo: 'soma', expressoes: ['(?<passados>\\d+)'] }, /tipo/);
  mau({ tipo: 'resumo', modo: 'media', expressoes: ['(?<passados>\\d+)'] }, /modo/);
  mau({ tipo: 'resumo', modo: 'soma', expressoes: [] }, /expressoes/);
  mau({ tipo: 'resumo', modo: 'soma', expressoes: ['(\\d+) ok'] }, /grupo/);
  mau({ tipo: 'resumo', modo: 'soma', expressoes: ['(?<bons>\\d+) ok'] }, /bons/);
  mau({ tipo: 'resumo', modo: 'soma', expressoes: ['(?<passados>\\d+'] }, /expressoes\[0\]/);
  mau({ tipo: 'resumo', modo: 'soma', expressoes: ['(?<passados>\\d+)'], linha: '(' }, /linha/);
  mau({ tipo: 'resumo', modo: 'soma', expressoes: ['(?<passados>\\d+)'], falha_id: { expressao: '^FALHOU (.+)$' } }, /falha_id/);
  mau({ tipo: 'resumo', modo: 'soma', expressoes: ['(?<passados>\\d+)'], isolar: '../fora.mjs' }, /isolar/);
  const base = { tipo: 'resumo', modo: 'soma', expressoes: ['(?<passados>\\d+)'] };
  mau({ ...base, salto_plataforma: { expressao: 'skip', alvos: 'tests/' } }, /salto_plataforma/);
  mau({ ...base, salto_plataforma: { ficheiros: 'tests/**', expressao: 'skip', alvos: '' } }, /salto_plataforma/);
  mau({ ...base, salto_plataforma: { ficheiros: 'tests/**', expressao: '(', alvos: 'tests/' } }, /salto_plataforma\.expressao/);
  mau({ ...base, salto_plataforma: { ficheiros: 'tests/**', expressao: 'skip', alvos: 'tests/', tirar: [1] } }, /salto_plataforma/);
  assert.throws(() => formatosDoPerfil({ formatos: { codigo: { tipo: 'resumo', modo: 'soma', expressoes: ['(?<passados>\\d+)'] } } }), /codigo/, 'um perfil não redefine um formato do núcleo');
});

test('os formatos do perfil de teste validam e trazem os atributos que ligam os ganchos (repetivel, relatorio), não o nome', () => {
  assert.deepEqual(Object.keys(formatosDoPerfil(PERFIL_TESTE)), ['pytest', 'playwright']);
  assert.equal(FORMATOS.pytest.repetivel, true);
  assert.equal(FORMATOS.pytest.relatorio, false);
  assert.equal(FORMATOS.playwright.relatorio, true);
  assert.equal(FORMATOS.playwright.repetivel, false);
});

test('lerFormatos: os do perfil instalado em forge/perfis/<perfil_stack>/; sem perfil instalado, nenhum', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'formatos-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
  assert.deepEqual(lerFormatos(d).formatos, {});
  instalaPerfilNoRepo(d);
  assert.deepEqual(Object.keys(lerFormatos(d).formatos), ['pytest', 'playwright']);
  mkdirSync(join(d, 'forge', 'perfis', 't'), { recursive: true });
  writeFileSync(join(d, 'forge', 'perfis', 't', 'perfil.json'), JSON.stringify({ versao: 1, nome: 't', suites: 's.json', mapa: 'm.json', formatos: { x: { tipo: 'resumo', modo: 'nenhum', expressoes: ['(?<passados>\\d+)'] } } }));
  assert.throws(() => lerFormatos(d), /modo/);
});
