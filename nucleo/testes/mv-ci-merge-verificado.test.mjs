// P13 (porta do merge-verificado-ci-546.test.mjs do projeto anterior em versão anterior): o merge-verificado.mjs com as suítes na CI (mv-ci.mjs, o seam `ci` do P10a já real).
// Repositórios sintéticos com uma origem local; o `gh` falso corre o comando da suíte num clone do commit empurrado, como o runner faria, por isso o
// veredito sai de testes reais. Nada toca o GitHub. No projeto anterior a marca do workflow era a Ubicloud (#545); no Forge é o runner de vars.FORGE_RUNNER (ADR-0007).
import './ambiente-executor.mjs'; // #594: disco livre, vagas e ganchos próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { espera } from './apoio/mv-repo.mjs';
import { FLUXO, FLUXO_ANTIGO, FLUXO_FORGE, ladoA, ladoB, repoComCi as repo } from './apoio/ci-repo.mjs';

const semJunta = (r) => spawnSync('git', ['-C', r.origem, 'branch', '--list', 'junta-*'], { encoding: 'utf8', windowsHide: true }).stdout.trim() === '';

test('#546 critério 1: junção verde na CI → VERDE, o destino avança ao MESMO commit verificado e o ramo junta-* some da origem', async () => {
  const r = repo();
  try {
    ladoA(r); ladoB(r, espera('versao dois (b)', 2));
    const antes = r.g('rev-parse', 'lado-a');
    const o = await r.corre(['lado-b', 'lado-a', '--aplicar']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /CI: run 100/);
    assert.match(o.texto, /VERDE .*commit verificado ([0-9a-f]{7}); lado-a avançou para ele/);
    const verificado = /commit verificado ([0-9a-f]{7})/.exec(o.texto)[1];
    assert.ok(r.g('rev-parse', 'lado-a').startsWith(verificado) && r.g('rev-parse', 'lado-a') !== antes);
    assert.equal(r.runs.length, 1, 'verde: um único despacho');
    assert.ok(semJunta(r));
  } finally { r.limpa(); }
});

test('#546 critério 1: vermelho só na junção → o destino reproduz-se num SEGUNDO run da CI → NOVA FALHA (sai 1, o destino não muda); o mesmo vermelho já no destino → PRÉ-EXISTENTE (sai 0)', async () => {
  const r = repo();
  try {
    ladoA(r); ladoB(r, espera('versao um (b)', 1)); // lado-b espera a versão antiga: vermelho só na junção
    const antes = r.g('rev-parse', 'lado-a');
    const o = await r.corre(['lado-b', 'lado-a', '--aplicar'], { isolar: () => false });
    assert.equal(o.codigo, 1, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /NOVA FALHA front::versao um \(b\)/);
    assert.equal(r.runs.length, 2, 'junção + reprodução no destino');
    assert.equal(r.g('rev-parse', 'lado-a'), antes);
  } finally { r.limpa(); }
  const p = repo();
  try {
    p.escreve('web/lib/m.test.mjs', espera('versao um', 1) + `import test2 from 'node:test';\ntest2('sempre vermelho', () => { throw new Error('já falhava'); });\n`);
    p.g('commit', '-qam', 'base vermelha');
    p.ramo('lado-a', () => p.escreve('web/lib/x.txt', 'a\n')); p.ramo('lado-b', () => p.escreve('web/lib/y.txt', 'b\n'));
    const o = await p.corre(['lado-b', 'lado-a']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /PRÉ-EXISTENTE front::sempre vermelho .*reproduzida em/);
    assert.equal(p.runs.length, 2);
  } finally { p.limpa(); }
});

test('#546 critério 3: a CI não arranca (quota) → o mesmo veredito pelo executor local, com a linha «CI indisponível»; com --ci sai 2 e nada avança', async () => {
  const r = repo();
  try {
    ladoA(r); ladoB(r, espera('versao dois (b)', 2));
    r.estado.quebrado = true;
    const antes = r.g('rev-parse', 'lado-a');
    let o = await r.corre(['lado-b', 'lado-a', '--ci']);
    assert.equal(o.erro?.constructor.name, 'Uso', o.texto);
    assert.match(o.erro.message, /--ci: .*spending limit/);
    assert.equal(r.g('rev-parse', 'lado-a'), antes);
    o = await r.corre(['lado-b', 'lado-a', '--aplicar']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /CI indisponível \(.*spending limit.*\); 1 suíte\(s\) no executor local/);
    assert.match(o.texto, /VERDE .*lado-a avançou para ele/);
    assert.notEqual(r.g('rev-parse', 'lado-a'), antes);
  } finally { r.limpa(); }
});

test('#546: --local nunca toca a CI', async () => {
  const r = repo();
  try {
    ladoA(r); ladoB(r, espera('versao dois (b)', 2));
    const o = await r.corre(['lado-b', 'lado-a', '--local']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.equal(r.runs.length, 0);
    assert.doesNotMatch(o.texto, /CI: run/);
  } finally { r.limpa(); }
});

// (projeto anterior #570) a junção/destino ainda não têm o workflow do Forge → por omissão usa-se o da origin/<principal> (se esse o tem), sem o --ci-fluxo à mão
function principalComFluxo(r, yml = FLUXO_FORGE) {
  r.g('checkout', '-q', '-b', 'main', 'base'); r.escreve(FLUXO, yml); r.g('add', '.'); r.g('commit', '-q', '-m', 'main com o fluxo'); r.g('push', '-q', 'origin', 'main');
}

test('#570: destino sem o workflow do Forge e origin/main com ele → com --ci usa o fluxo da principal por omissão (sem --ci-fluxo): corre na CI, VERDE, e a junção original não muda', async () => {
  const r = repo(FLUXO_ANTIGO);
  try {
    principalComFluxo(r);
    ladoA(r); ladoB(r, espera('versao dois (b)', 2));
    const o = await r.corre(['lado-b', 'lado-a', '--ci']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /fluxo da CI de origin\/main/);
    assert.match(o.texto, /CI: run 100/);
    assert.equal(r.runs.length, 1);
  } finally { r.limpa(); }
});

test('#570: sem o --ci, o mesmo caso também vai à CI (era «CI indisponível» e o executor local)', async () => {
  const r = repo(FLUXO_ANTIGO);
  try {
    principalComFluxo(r);
    ladoA(r); ladoB(r, espera('versao dois (b)', 2));
    const o = await r.corre(['lado-b', 'lado-a']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.doesNotMatch(o.texto, /CI indisponível/);
    assert.equal(r.runs.length, 1);
  } finally { r.limpa(); }
});

test('#570: se a origin/main também não tem o workflow do Forge, nada muda: --ci recusa e sem --ci cai no executor local', async () => {
  const r = repo(FLUXO_ANTIGO);
  try {
    principalComFluxo(r, 'jobs:\n  unidade:\n    runs-on: ubuntu-22.04\n');
    ladoA(r); ladoB(r, espera('versao dois (b)', 2));
    const o = await r.corre(['lado-b', 'lado-a', '--ci']);
    assert.match(String(o.erro?.message), /--ci: .*não é o workflow do Forge/);
    const l = await r.corre(['lado-b', 'lado-a']);
    assert.equal(l.codigo, 0, String(l.erro?.stack) + l.texto);
    assert.match(l.texto, /CI indisponível/);
    assert.equal(r.runs.length, 0);
  } finally { r.limpa(); }
});

test('#570: o --ci-fluxo explícito continua a mandar sobre a principal', async () => {
  const r = repo(FLUXO_ANTIGO);
  try {
    r.g('branch', 'outro-fluxo', 'base'); r.g('checkout', '-q', 'outro-fluxo'); r.escreve(FLUXO, FLUXO_FORGE.replace('ubuntu-latest', 'ubuntu-24.04')); r.g('commit', '-qam', 'outro fluxo');
    principalComFluxo(r);
    ladoA(r); ladoB(r, espera('versao dois (b)', 2));
    const o = await r.corre(['lado-b', 'lado-a', '--ci', '--ci-fluxo', 'outro-fluxo']);
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.doesNotMatch(o.texto, /fluxo da CI de origin\/main/);
    assert.match(o.texto, /fluxo da CI de outro-fluxo/);
    assert.equal(r.runs.length, 1);
  } finally { r.limpa(); }
});
