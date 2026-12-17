// P13 (porta do merge-verificado-ci-failfast-548.test.mjs do projeto anterior em versão anterior), #548 (A2), caminho CI do merge-verificado.mjs (a base é a do #546:
// repositórios sintéticos, origem local, gh falso que corre o comando num clone). Aqui a 1.ª sondagem de cada run diz «em curso» (com os jobs já
// acabados), para o vigia ver o vermelho a meio; um `run cancel` fica registado. Nada toca o GitHub.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { espera } from './apoio/mv-repo.mjs';
import { FLUXO_FORGE, ladoA, ladoB, repoComCi } from './apoio/ci-repo.mjs';

const repo = () => repoComCi(FLUXO_FORGE, { emCurso: true });
const prova = (r) => { const p = join(r.d, '.forge', 'merge-verificado'); return readdirSync(p).filter((n) => /^[0-9a-f]+-[0-9a-f]+\.json$/.test(n)).sort().map((n) => JSON.parse(readFileSync(join(p, n), 'utf8'))).at(-1); };

test('#548 CI: um vermelho da junção que se confirma NOVA (reprodução no destino noutro run + isolado 3×) cancela o run da junção: REPROVADO, FAIL-FAST, nunca verde, e a prova diz o que parou', async () => {
  const r = repo();
  try {
    ladoA(r); ladoB(r, espera('versao um (b)', 1)); // vermelho só na junção
    const antes = r.g('rev-parse', 'lado-a');
    const o = await r.corre(['lado-b', 'lado-a', '--aplicar'], { isolar: () => false });
    assert.equal(o.codigo, 1, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /FAIL-FAST/);
    assert.match(o.texto, /NOVA FALHA front::versao um \(b\)/);
    assert.doesNotMatch(o.texto, /VERDE/);
    assert.deepEqual(r.cancelados, ['100'], 'o run da junção foi cancelado');
    assert.equal(r.runs.length, 2, 'junção + reprodução no destino, sem terceira corrida a seguir');
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'o destino não mudou');
    const p = prova(r);
    assert.equal(p.codigo, 1);
    assert.equal(p.parado.suite, 'front');
    assert.equal(spawnSync('git', ['-C', r.origem, 'branch', '--list', 'junta-*'], { encoding: 'utf8', windowsHide: true }).stdout.trim(), '', 'os ramos junta-* apagaram-se');
  } finally { r.limpa(); }
});

test('#548 CI: um vermelho pré-existente (já no destino) NÃO cancela o run: segue, e o veredito é o de sempre (VERDE com o pré-existente)', async () => {
  const p = repo();
  try {
    p.escreve('web/lib/m.test.mjs', espera('versao um', 1) + `import test2 from 'node:test';\ntest2('sempre vermelho', () => { throw new Error('já falhava'); });\n`);
    p.g('commit', '-qam', 'base vermelha');
    p.ramo('lado-a', () => p.escreve('web/lib/x.txt', 'a\n')); p.ramo('lado-b', () => p.escreve('web/lib/y.txt', 'b\n'));
    const o = await p.corre(['lado-b', 'lado-a']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /PRÉ-EXISTENTE front::sempre vermelho/);
    assert.doesNotMatch(o.texto, /FAIL-FAST/);
    assert.deepEqual(p.cancelados, []);
    assert.equal(p.runs.length, 2, 'a reprodução feita a meio não se repete no fim');
  } finally { p.limpa(); }
});

test('#548 CI: --sem-fail-fast nunca cancela o run', async () => {
  const r = repo();
  try {
    ladoA(r); ladoB(r, espera('versao um (b)', 1));
    const o = await r.corre(['lado-b', 'lado-a', '--sem-fail-fast'], { isolar: () => false });
    assert.equal(o.codigo, 1, String(o.erro?.stack) + o.texto);
    assert.doesNotMatch(o.texto, /FAIL-FAST/);
    assert.deepEqual(r.cancelados, []);
  } finally { r.limpa(); }
});

// #613: o resultado da CI não tem o mapa `suites` (mv-ci.mjs grava só `unidades`); com 2+ suítes, uma acabada antes da NOVA, só a que ficou por acabar é «não corrida»
test('#613: suitesNaoCorridas lê o resultado da CI (sem o mapa suites) pelas unidades: só as suítes sem unidade ou em curso ficam por correr', async () => {
  const { suitesNaoCorridas } = await import('../motor/merge-verificado.mjs');
  const ci = { versao: 1, completo: false, parado: true, unidades: [{ suite: 'back', estado: 'pass' }, { suite: 'front', estado: 'fail' }] };
  assert.deepEqual(suitesNaoCorridas(['back', 'front', 'api', 'docs'], ci, true), ['api', 'docs'], 'a verde e a vermelha acabaram; as outras duas ficaram por correr');
  assert.deepEqual(suitesNaoCorridas(['back', 'front'], ci, false), [], 'sem paragem, nada fica por correr');
  assert.deepEqual(suitesNaoCorridas(['back', 'front'], { unidades: [{ suite: 'back', estado: 'em_curso' }] }, true), ['back', 'front'], 'uma unidade em curso também');
  const local = { completo: false, suites: { back: { estado: 'pass' }, front: { estado: 'em_curso' } }, unidades: [] }; // o executor local: o mapa manda, como antes
  assert.deepEqual(suitesNaoCorridas(['back', 'front', 'api'], local, true), ['front', 'api']);
});
