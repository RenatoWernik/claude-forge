// #21: o aterrar é idempotente. Caso de origem: reaplicação no projeto real (09/12, v2.0.1): o projeto não tinha AGENTS.md, o Forge escreveu-o
// inteiro, e a corrida seguinte planeava acrescentar-lhe o bloco <!-- forge:inicio --> (o fluxo duplicado).
// Oráculo fechado: a árvore do repositório (arvore-repo.mjs: os ficheiros byte a byte e o significado do estado do git) depois da 2.ª corrida de
// `aterrar --aplicar` é igual à de depois da 1.ª, em três classes de projeto: (i) sem AGENTS.md, (ii) com AGENTS.md próprio, (iii) com um
// pre-commit próprio junto pelo --juntar-hooks. E um AGENTS.md/CLAUDE.md que o Forge escreveu inteiro numa versão com outro modelo atualiza-se
// em vez de levar um bloco.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARCAS_MD, MARCA_INTEIRO, main } from '../../bin/forge.mjs';
import { arvore } from './apoio/arvore-repo.mjs';

const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@exemplo.invalid', '-c', 'user.name=t', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', windowsHide: true });
const gitOk = (cwd, ...a) => { const r = git(cwd, ...a); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout; };
const escreve = (raiz, f, t) => { mkdirSync(dirname(join(raiz, f)), { recursive: true }); writeFileSync(join(raiz, f), t); };
const ler = (raiz, f) => readFileSync(join(raiz, f), 'utf8');
const contar = (t, s) => t.split(s).length - 1;
const HOOK = '#!/bin/sh\n# o scan do projeto\nif git diff --cached | grep -q \'^+SEGREDO-DO-PROJETO\'; then echo "projeto: barrado" >&2; exit 1; fi\nexit 0\n';

function comRepo(t, preparar) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-idem-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const raiz = join(base, 'proj');
  mkdirSync(raiz);
  escreve(raiz, 'README.md', '# projeto\n');
  preparar?.(raiz);
  gitOk(raiz, 'init', '-q', '-b', 'main');
  gitOk(raiz, 'add', '-A');
  gitOk(raiz, 'commit', '-q', '-m', 'inicio');
  const opcoes = {
    responsavel: { env: {}, home: base }, catalogos: [FIX], detetor: () => [{ perfil: 'rascunho', pasta: '.' }], terminal: false, env: {},
    gh: () => ({ status: 1, stdout: '', stderr: 'sem gh' }), memoria: () => assert.fail('memoria chamada'), which: () => null, claudeDir: base,
  };
  const aterrar = async (...args) => {
    let out = '', err = '';
    const codigo = await main(['aterrar', raiz, ...args], { ...opcoes, escrever: (x) => (out += x), erro: (x) => (err += x) });
    return { codigo, out, err };
  };
  return { raiz, aterrar };
}

const diferencas = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();

const CLASSES = [
  ['(i) sem AGENTS.md', () => {}, []],
  ['(ii) com AGENTS.md próprio', (r) => escreve(r, 'AGENTS.md', '# As regras do projeto\n\nNunca faça X.\n'), []],
  ['(iii) com um pre-commit próprio junto pelo --juntar-hooks', (r) => escreve(r, '.githooks/pre-commit', HOOK), ['--juntar-hooks']],
];
for (const [nome, preparar, extra] of CLASSES) {
  test(`#21 ${nome}: aterrar --aplicar 2× deixa a mesma árvore (ficheiros e estado do git); o mapa da 2.ª corrida a seco não planeia juntar bloco ao que é do Forge`, async (t) => {
    const { raiz, aterrar } = comRepo(t, preparar);
    const r1 = await aterrar('--aplicar', '--sim', ...extra);
    assert.equal(r1.codigo, 0, r1.err);
    const depois1 = arvore(raiz);
    const r2 = await aterrar('--aplicar', '--sim', ...extra);
    assert.equal(r2.codigo, 0, r2.err);
    for (const f of ['AGENTS.md', 'CLAUDE.md']) assert.ok(contar(ler(raiz, f), MARCAS_MD.ini) <= 1, `${f}: um bloco no máximo`);
    assert.doesNotMatch(ler(raiz, 'docs/agents/mapa-de-verificacao.md'), /junta o fluxo do Forge/, 'o mapa não planeia juntar nada');
    assert.deepEqual(diferencas(depois1, arvore(raiz)), [], 'a 2.ª corrida mudou estes caminhos');
    // a corrida a seco depois também não muda nada
    const seco = await aterrar();
    assert.equal(seco.codigo, 0, seco.err);
    assert.deepEqual(diferencas(depois1, arvore(raiz)), [], 'a corrida a seco mudou estes caminhos');
  });
}

test('#21 o mapa a seco só planeia juntar o bloco ao AGENTS.md/CLAUDE.md do projeto, nunca ao que o Forge escreveu inteiro', async (t) => {
  const { raiz, aterrar } = comRepo(t, (r) => escreve(r, 'CLAUDE.md', '# do projeto\n'));
  assert.equal((await aterrar()).codigo, 0);
  assert.match(ler(raiz, 'docs/agents/mapa-de-verificacao.md'), /modelos de texto: .*junta o fluxo do Forge no fim de CLAUDE\.md,/, 'antes: o CLAUDE.md do projeto leva o bloco');
  assert.equal((await aterrar('--aplicar', '--sim')).codigo, 0);
  assert.equal((await aterrar()).codigo, 0);
  assert.doesNotMatch(ler(raiz, 'docs/agents/mapa-de-verificacao.md'), /junta o fluxo do Forge/, 'depois: nada por juntar (o AGENTS.md é do Forge, o CLAUDE.md já tem o bloco)');
});

test('#21 um AGENTS.md/CLAUDE.md que o Forge escreveu inteiro e o projeto editou fica byte a byte: nunca leva um bloco nem perde a edição', async (t) => {
  const { raiz, aterrar } = comRepo(t);
  assert.equal((await aterrar('--aplicar', '--sim')).codigo, 0);
  const agents = ler(raiz, 'AGENTS.md').replace(/\n## /, '\n## Regra que o projeto acrescentou\n\nNunca faça Y.\n\n## ');
  const claude = `${ler(raiz, 'CLAUDE.md')}- linha do projeto\n`;
  writeFileSync(join(raiz, 'AGENTS.md'), agents);
  writeFileSync(join(raiz, 'CLAUDE.md'), claude);
  gitOk(raiz, 'add', '-A');
  gitOk(raiz, 'commit', '-q', '-m', 'o projeto editou');
  const r = await aterrar('--aplicar', '--sim');
  assert.equal(r.codigo, 0, r.err);
  assert.equal(ler(raiz, 'AGENTS.md'), agents);
  assert.equal(ler(raiz, 'CLAUDE.md'), claude);
});

test('#21 a marca do Forge com as marcas do bloco partidas: o conflito das marcas sai no mapa e no erro (nunca uma exceção sem mapa)', async (t) => {
  const { raiz, aterrar } = comRepo(t, (r) => escreve(r, 'AGENTS.md', `# x\n${MARCAS_MD.ini}\nsó o início\n${MARCA_INTEIRO}\n`));
  const r = await aterrar('--aplicar', '--sim');
  assert.equal(r.codigo, 1, r.err);
  assert.match(r.err, /AGENTS\.md do projeto tem as marcas do bloco do Forge partidas/);
  assert.match(ler(raiz, 'docs/agents/mapa-de-verificacao.md'), /AGENTS\.md do projeto tem as marcas do bloco do Forge partidas/);
});

test('#21 um AGENTS.md/CLAUDE.md escrito inteiro por 2.0.0–2.0.2 (sem a marca do Forge) e igual ao modelo renderizado continua a não levar bloco', async (t) => {
  const { raiz, aterrar } = comRepo(t);
  assert.equal((await aterrar('--aplicar', '--sim')).codigo, 0);
  const sem = {};
  for (const f of ['AGENTS.md', 'CLAUDE.md']) {
    sem[f] = ler(raiz, f).split('\n').filter((l) => l !== MARCA_INTEIRO).join('\n');
    assert.notEqual(sem[f], ler(raiz, f), `${f}: o Forge escreveu-o com a marca`);
    writeFileSync(join(raiz, f), sem[f]);
  }
  const r = await aterrar('--aplicar', '--sim');
  assert.equal(r.codigo, 0, r.err);
  for (const f of ['AGENTS.md', 'CLAUDE.md']) assert.equal(ler(raiz, f), sem[f], f);
});
