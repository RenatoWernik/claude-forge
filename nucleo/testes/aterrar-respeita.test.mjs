// v2.0.1 «o aterrar respeita o que o projeto já tem». Casos de origem: o forge aterrar num projeto real com AGENTS.md e CLAUDE.md próprios, um
// pre-commit próprio (que acaba em `exit 0`), 103 .checkpoints/*.md versionados, caminhos da máquina no settings.json anteriores ao Forge, e um clone
// novo sem a cópia em uso do portão. Oráculos fechados: os bytes fora do bloco do Forge (hash), o estado do hook por classe, `git check-ignore`, e
// os comandos que o doctor manda correr, corridos de facto no clone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARCAS_MD, MARCAS_SH, acharBloco, blocoDoPreCommit, doctor as doctorForge, estadoDoPreCommit, init, juntarAoHook, linhasDoIgnore, main } from '../../bin/forge.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const MODELO = readFileSync(join(RAIZ, 'modelos', '.githooks', 'pre-commit'), 'utf8');
const ANTIGO = readFileSync(join(RAIZ, 'nucleo', 'testes', 'fixtures', 'pre-commit', '2.0.0'), 'utf8');
const sha = (t) => createHash('sha256').update(t).digest('hex');
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@exemplo.invalid', '-c', 'user.name=t', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', windowsHide: true });
const gitOk = (cwd, ...a) => { const r = git(cwd, ...a); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout; };
const escreve = (raiz, f, t) => { mkdirSync(dirname(join(raiz, f)), { recursive: true }); writeFileSync(join(raiz, f), t); };
const ler = (raiz, f) => readFileSync(join(raiz, f), 'utf8');
const semBloco = (t, marcas) => { const b = acharBloco(t, marcas); return b ? t.slice(0, b.inicio) + t.slice(b.fim) : t; };
const contar = (t, s) => t.split(s).length - 1;

function comRepo(t, preparar) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-respeita-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const raiz = join(base, 'proj');
  mkdirSync(raiz);
  escreve(raiz, 'README.md', '# projeto\n');
  preparar?.(raiz);
  gitOk(raiz, 'init', '-q', '-b', 'main');
  gitOk(raiz, 'add', '-A');
  gitOk(raiz, 'commit', '-q', '-m', 'inicio');
  const responsavel = { env: {}, home: base };
  const opcoes = { responsavel, catalogos: [FIX], detetor: () => [{ perfil: 'rascunho', pasta: '.' }], terminal: false, env: {}, gh: () => ({ status: 1, stdout: '', stderr: 'sem gh' }), memoria: () => assert.fail('memoria chamada'), which: () => null, claudeDir: base };
  const aterrar = async (...args) => {
    let out = '', err = '';
    const codigo = await main(['aterrar', raiz, '--aplicar', '--sim', ...args], { ...opcoes, escrever: (x) => (out += x), erro: (x) => (err += x) });
    return { codigo, out, err };
  };
  const doctor = (p = raiz) => doctorForge(p, { responsavel, which: () => null, claudeDir: base, gh: opcoes.gh });
  return { base, raiz, opcoes, aterrar, doctor };
}

// --- (1) AGENTS.md / CLAUDE.md que já existem ---
const ORIGINAIS = {
  'com quebra final': ['# As regras do projeto\n\nNunca faça X.\n', '# Claude\n\n- usa o Y\n'],
  'CRLF': ['# As regras do projeto\r\n\r\nNunca faça X.\r\n', '# Claude\r\n- usa o Y\r\n'],
};
for (const [nome, [agents, claude]] of Object.entries(ORIGINAIS)) {
  test(`(1) ${nome}: o aterrar junta o fluxo do Forge num bloco no fim; fora do bloco os bytes são os originais; a 2.ª corrida não muda nada`, async (t) => {
    const { raiz, aterrar } = comRepo(t, (r) => { escreve(r, 'AGENTS.md', agents); escreve(r, 'CLAUDE.md', claude); });
    const r = await aterrar();
    assert.equal(r.codigo, 0, r.err);
    for (const [f, orig] of [['AGENTS.md', agents], ['CLAUDE.md', claude]]) {
      const agora = ler(raiz, f);
      assert.equal(sha(semBloco(agora, MARCAS_MD)), sha(orig), `${f}: fora do bloco`);
      assert.equal(contar(agora, MARCAS_MD.ini), 1, f);
      assert.equal(contar(agora, MARCAS_MD.fim), 1, f);
      assert.ok(agora.startsWith(orig), `${f}: o bloco vai no fim`);
    }
    assert.match(ler(raiz, 'AGENTS.md'), /<!-- forge:inicio -->\n# AGENTS\.md — proj\n/);
    assert.match(ler(raiz, 'CLAUDE.md'), /<!-- forge:inicio -->\n@AGENTS\.md\n/);
    const depois = [ler(raiz, 'AGENTS.md'), ler(raiz, 'CLAUDE.md')];
    const de_novo = await aterrar();
    assert.equal(de_novo.codigo, 0, de_novo.err);
    assert.match(de_novo.out, /^pulado modelos de texto \(já existem\)$/m);
    assert.deepEqual([ler(raiz, 'AGENTS.md'), ler(raiz, 'CLAUDE.md')], depois);
  });
}

test('(1) sem quebra de linha no fim: só se acrescenta essa quebra antes do bloco; o resto é o original', async (t) => {
  const orig = '# regras sem quebra final';
  const { raiz, aterrar } = comRepo(t, (r) => escreve(r, 'AGENTS.md', orig));
  assert.equal((await aterrar()).codigo, 0);
  assert.equal(semBloco(ler(raiz, 'AGENTS.md'), MARCAS_MD), `${orig}\n`);
});

test('(1) a corrida seguinte só substitui o bloco: o texto do projeto antes e depois das marcas fica byte a byte', async (t) => {
  const { raiz, aterrar } = comRepo(t, (r) => escreve(r, 'CLAUDE.md', '# antes\n'));
  assert.equal((await aterrar()).codigo, 0);
  const b = acharBloco(ler(raiz, 'CLAUDE.md'), MARCAS_MD);
  const bom = ler(raiz, 'CLAUDE.md').slice(b.inicio, b.fim);
  // o projeto escreve depois do bloco, e o bloco fica desatualizado (uma versão antiga do Forge)
  writeFileSync(join(raiz, 'CLAUDE.md'), `# antes\n${MARCAS_MD.ini}\nfluxo antigo\n${MARCAS_MD.fim}\n\n## depois, do projeto\n`);
  gitOk(raiz, 'add', '-A');
  gitOk(raiz, 'commit', '-q', '-m', 'o projeto mexeu');
  assert.equal((await aterrar()).codigo, 0);
  assert.equal(ler(raiz, 'CLAUDE.md'), `# antes\n${bom}\n## depois, do projeto\n`);
});

test('(1) marcas partidas recusam antes do 1.º passo, com a correção; nada se instala', async (t) => {
  const { raiz, aterrar } = comRepo(t, (r) => escreve(r, 'AGENTS.md', `# x\n${MARCAS_MD.ini}\nsó o início\n`));
  const r = await aterrar();
  assert.equal(r.codigo, 1);
  assert.match(r.err, /AGENTS\.md do projeto tem as marcas do bloco do Forge partidas/);
  assert.ok(!existsSync(join(raiz, 'forge')));
});

test('(1) o init sozinho continua a escrever os ficheiros inteiros quando faltam e a deixar os do projeto como estão; o aterrar não junta bloco ao que o init escreveu', async (t) => {
  const { raiz, opcoes, aterrar } = comRepo(t, (r) => escreve(r, 'CLAUDE.md', '# do projeto\n'));
  init(raiz, { ...opcoes, perfis: [{ perfil: 'rascunho', pasta: '.' }] });
  assert.equal(ler(raiz, 'CLAUDE.md'), '# do projeto\n');
  assert.ok(!ler(raiz, 'AGENTS.md').includes(MARCAS_MD.ini), 'o AGENTS.md que faltava foi escrito inteiro, sem marcas');
  const inteiro = ler(raiz, 'AGENTS.md');
  assert.equal((await aterrar()).codigo, 0);
  assert.equal(ler(raiz, 'AGENTS.md'), inteiro, 'igual ao modelo: é do Forge, não leva bloco');
  assert.equal(contar(ler(raiz, 'CLAUDE.md'), MARCAS_MD.ini), 1);
});

// --- (2) pre-commit combinado ---
const HOOK = '#!/bin/sh\n# o scan do projeto\nif git diff --cached | grep -q \'^+SEGREDO-DO-PROJETO\'; then echo "projeto: barrado" >&2; exit 1; fi\nexit 0\n';

test('(2) classes do pre-commit: modelo (LF e CRLF), versão anterior, bloco atual, bloco antigo, marcas partidas, alheio', () => {
  const juntado = juntarAoHook(HOOK);
  const stale = juntado.replace(/node "\$raiz[^\n]*/, 'node "$raiz/forge/hooks-git/velho.mjs"');
  const casos = [
    [MODELO, 'modelo'], [MODELO.replace(/\n/g, '\r\n'), 'modelo'], [ANTIGO, 'antigo'], [ANTIGO.replace(/\n/g, '\r\n'), 'antigo'],
    [juntado, 'bloco'], [juntado.replace(/\n/g, '\r\n'), 'bloco'], [stale, 'bloco-antigo'],
    [`${HOOK}${MARCAS_SH.ini}\n`, 'partido'], [`${HOOK}${MARCAS_SH.fim}\n${MARCAS_SH.ini}\n`, 'partido'], [HOOK, 'alheio'],
  ];
  for (const [texto, esperado] of casos) assert.equal(estadoDoPreCommit(texto), esperado, JSON.stringify(texto.slice(0, 60)));
});

test('(2) juntarAoHook: o bloco logo a seguir ao shebang; fora dele, os bytes do hook do projeto; idempotente; um bloco antigo é substituído; shebang que não é sh → null', () => {
  const j = juntarAoHook(HOOK);
  assert.ok(j.startsWith(`#!/bin/sh\n${MARCAS_SH.ini}`));
  assert.equal(semBloco(j, MARCAS_SH), HOOK);
  assert.equal(juntarAoHook(j), j);
  const stale = j.replace(/node "\$raiz[^\n]*/, 'node velho');
  assert.equal(juntarAoHook(stale), j);
  for (const s of ['#!/usr/bin/env bash\nexit 0\n', '#! /bin/bash -e\nexit 0\n', '#!/usr/bin/env sh']) assert.equal(semBloco(juntarAoHook(s), MARCAS_SH).replace(/\n$/, ''), s.replace(/\n$/, ''), s);
  for (const s of ['#!/usr/bin/env node\nprocess.exit(0)\n', 'exit 0\n', '#!/usr/bin/env python3\n']) assert.equal(juntarAoHook(s), null, s);
  assert.equal(blocoDoPreCommit().split('\n')[0].startsWith(MARCAS_SH.ini), true);
  // falha fechado: o bloco nunca acaba o hook com sucesso (nem exec, nem exit 0); uma falha dele sai ≠0
  assert.doesNotMatch(blocoDoPreCommit(), /\bexec\b|\bexit 0\b/);
  assert.match(blocoDoPreCommit(), /\) \|\| exit 1\n# forge:fim\n$/);
});

// ponta a ponta com o git: o hook do projeto acaba em `exit 0`; o bloco do Forge corre antes e barra; a parte do projeto continua a correr
const COPIAS = [['forge/hooks-git/segredos-no-commit.mjs', 'nucleo/hooks-git/segredos-no-commit.mjs'], ['forge/portao/regras/segredos-de-teste.mjs', 'nucleo/portao/regras/segredos-de-teste.mjs'],
  ['forge/portao/git.mjs', 'nucleo/portao/git.mjs'], ['forge/portao/comandos.mjs', 'nucleo/portao/comandos.mjs']];
test('(2) ponta a ponta: com o bloco junto, o commit com a senha de teste é barrado pelo Forge e o commit com o segredo do projeto pelo projeto', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'fv2-hook-junto-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  gitOk(d, 'init', '-q', '-b', 'main');
  for (const [f, fonte] of COPIAS) { mkdirSync(dirname(join(d, f)), { recursive: true }); copyFileSync(join(RAIZ, fonte), join(d, f)); }
  const senha = ['Zq', '7', 'FalsaSenhaDeTeste', '01'].join('');
  escreve(d, '.forge/ambiente-teste.json', JSON.stringify({ porta: 1, senha, master_key: ['k', 'F4ls4', 'x'.repeat(38)].join(''), contentor: 'x' }));
  escreve(d, '.gitignore', '.forge/\n');
  escreve(d, '.githooks/pre-commit', juntarAoHook(HOOK));
  chmodSync(join(d, '.githooks', 'pre-commit'), 0o755); // o git no Linux salta um hook sem +x
  gitOk(d, 'config', 'core.hooksPath', '.githooks');
  gitOk(d, 'add', '-A');
  gitOk(d, 'commit', '-q', '-m', 'base');
  escreve(d, 'a.md', `x ${senha}\n`);
  gitOk(d, 'add', 'a.md');
  let r = git(d, 'commit', '-q', '-m', 'a');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /pre-commit: segredo do ambiente de testes/);
  escreve(d, 'a.md', 'SEGREDO-DO-PROJETO\n');
  gitOk(d, 'add', 'a.md');
  r = git(d, 'commit', '-q', '-m', 'b');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /projeto: barrado/);
  escreve(d, 'a.md', 'limpo\n');
  gitOk(d, 'add', 'a.md');
  r = git(d, 'commit', '-q', '-m', 'c');
  assert.equal(r.status, 0, r.stderr);
});

test('(2) aterrar --juntar-hooks num hook sh do projeto: põe o bloco, o resto fica byte a byte, o doctor aceita; a 2.ª corrida não muda nada', async (t) => {
  const { raiz, aterrar, doctor } = comRepo(t, (r) => escreve(r, '.githooks/pre-commit', HOOK));
  const r = await aterrar('--juntar-hooks');
  assert.equal(r.codigo, 0, r.err);
  const h = ler(raiz, '.githooks/pre-commit');
  assert.equal(sha(semBloco(h, MARCAS_SH)), sha(HOOK));
  assert.equal(estadoDoPreCommit(h), 'bloco');
  assert.ok(!existsSync(join(raiz, '.githooks', 'pre-commit.antes-do-forge')));
  const x = doctor().find((y) => y.item.startsWith('hooks do git'));
  assert.ok(x.ok, JSON.stringify(x));
  assert.match(x.item, /bloco do Forge/);
  const de_novo = await aterrar('--juntar-hooks');
  assert.equal(de_novo.codigo, 0, de_novo.err);
  assert.match(de_novo.out, /^pulado hooks do git \(já instalados\)$/m);
  assert.equal(ler(raiz, '.githooks/pre-commit'), h);
});

// #20: caso de origem: com --juntar-hooks, a saída dizia «guardado em .githooks/pre-commit.antes-do-forge» (a mensagem do --forcar-hooks), e o
// ficheiro não existia. Oráculo: cada caminho citado nas mensagens do aterrar e do doctor existe depois da corrida (no projeto; os de modelos/ no
// Forge). Extrator: um caminho relativo com pelo menos uma «/», fora de URLs e de marcadores <…>, cujo 1.º segmento existe na raiz do projeto
// (modelos/: na do Forge). Assim «owner/repo» e os caminhos dentro de um perfil («entrega/entrega.yml») ficam de fora, e um ficheiro em falta
// numa pasta do projeto (o .githooks/pre-commit.antes-do-forge) é apanhado.
const raizDo = (raiz, p) => (p.startsWith('modelos/') ? RAIZ : raiz);
const caminhosCitados = (raiz, t) => [...new Set([...t.matchAll(/(?<![\w/:.<-])(\.?[\w-]+(?:\.[\w-]+)*(?:\/[\w.-]+)+\/?)/g)].map((m) => m[1].replace(/[.,;:]+$/, '')))]
  .filter((p) => existsSync(join(raizDo(raiz, p), p.split('/')[0])));
const existeCitado = (raiz, p) => existsSync(join(raizDo(raiz, p), p));
for (const [nome, flag, aviso] of [['--juntar-hooks', '--juntar-hooks', /bloco do Forge .*entrou no \.githooks\/pre-commit do projeto/], ['--forcar-hooks', '--forcar-hooks', /guardado em \.githooks\/pre-commit\.antes-do-forge/]]) {
  test(`#20 ${nome}: a mensagem diz o que fez; cada caminho citado pelo aterrar e pelo doctor existe depois da corrida`, async (t) => {
    const { raiz, aterrar, doctor } = comRepo(t, (r) => escreve(r, '.githooks/pre-commit', HOOK));
    const r = await aterrar(flag);
    assert.equal(r.codigo, 0, r.err);
    const d = doctor().flatMap((x) => [x.item, x.problema, x.correcao, x.aviso, x.nota].filter((s) => typeof s === 'string'));
    const citados = caminhosCitados(raiz, [r.out, r.err, ...d].join('\n'));
    assert.ok(citados.includes('.githooks/pre-commit'), `o extrator achou caminhos: ${JSON.stringify(citados)}`);
    assert.deepEqual(citados.filter((p) => !existeCitado(raiz, p)), [], 'caminhos citados que não existem');
    assert.match(r.out, aviso);
  });
}

test('(2) aterrar --juntar-hooks num hook que não é sh: conflito antes do 1.º passo, nada muda', async (t) => {
  const node = '#!/usr/bin/env node\nprocess.exit(0)\n';
  const { raiz, aterrar } = comRepo(t, (r) => escreve(r, '.githooks/pre-commit', node));
  const r = await aterrar('--juntar-hooks');
  assert.equal(r.codigo, 1);
  assert.match(r.err, /não é um script sh/);
  assert.equal(ler(raiz, '.githooks/pre-commit'), node);
});

test('(2) sem --juntar-hooks, o conflito do aterrar oferece o --juntar-hooks', async (t) => {
  const { aterrar } = comRepo(t, (r) => escreve(r, '.githooks/pre-commit', HOOK));
  const r = await aterrar();
  assert.equal(r.codigo, 1);
  assert.match(r.err, /Correção: corra com --juntar-hooks/);
});

// oráculo do «nunca sugere apagar o hook»: a correção do doctor, em cada classe de hook que não está instalado, nunca manda substituir nem apagar
const DESTRUTIVO = /--forcar|\brm\b|Remove-Item|\bapague|\bdel\b|reset --hard|checkout -- /i;
test('(2) o doctor: em cada classe de hook por instalar, a correção nunca sugere um comando que tire o hook do projeto', async (t) => {
  const { raiz, aterrar, doctor } = comRepo(t);
  assert.equal((await aterrar()).codigo, 0);
  const f = join(raiz, '.githooks', 'pre-commit');
  const classes = [
    ['alheio', () => writeFileSync(f, HOOK), /--juntar-hooks/],
    ['partido', () => writeFileSync(f, `${HOOK}${MARCAS_SH.ini}\n`), /marcas/],
    ['bloco antigo', () => writeFileSync(f, juntarAoHook(HOOK).replace(/node "\$raiz[^\n]*/, 'node velho')), /substitui só o bloco/],
    ['core.hooksPath de outra ferramenta', () => { writeFileSync(f, MODELO); gitOk(raiz, 'config', 'core.hooksPath', '.husky'); }, /mova os seus hooks para \.githooks/],
    ['core.hooksPath em falta (clone novo)', () => gitOk(raiz, 'config', '--unset', 'core.hooksPath'), /node forge\/hooks-git\/instalar-hooks\.mjs/],
    ['hooks ativos no .git', () => escreve(raiz, '.git/hooks/pre-push', HOOK), /mova os seus hooks/],
  ];
  for (const [nome, estragar, correcao] of classes) {
    estragar();
    const x = doctor().find((y) => y.item === 'hooks do git');
    assert.ok(x && !x.ok, `${nome}: ${JSON.stringify(x)}`);
    assert.match(x.correcao, correcao, nome);
    assert.doesNotMatch(x.correcao, DESTRUTIVO, nome);
  }
});

test('(2) o pre-commit inteiro de uma versão anterior do Forge é do Forge: o doctor só avisa e o init põe-no na versão atual, sem conflito', async (t) => {
  const { raiz, opcoes, aterrar, doctor } = comRepo(t);
  assert.equal((await aterrar()).codigo, 0);
  writeFileSync(join(raiz, '.githooks', 'pre-commit'), ANTIGO);
  const x = doctor().find((y) => y.item === 'hooks do git');
  assert.ok(x.ok && /versão anterior do Forge/.test(x.aviso), JSON.stringify(x));
  init(raiz, { ...opcoes });
  assert.equal(ler(raiz, '.githooks/pre-commit'), MODELO);
  assert.ok(!existsSync(join(raiz, '.githooks', 'pre-commit.antes-do-forge')));
});

// --- (4) .gitignore ---
test('(4) uma linha que ignoraria ficheiros versionados não entra; fica no mapa, no aviso do init e na nota do doctor; os novos continuam a entrar', async (t) => {
  const { raiz, aterrar, doctor } = comRepo(t, (r) => { escreve(r, '.checkpoints/a.md', 'a\n'); escreve(r, '.checkpoints/b.md', 'b\n'); });
  const r = await aterrar();
  assert.equal(r.codigo, 0, r.err);
  const gi = ler(raiz, '.gitignore').split('\n');
  assert.ok(!gi.includes('.checkpoints/*.md'));
  assert.ok(gi.includes('.forge/') && gi.includes('.env'), 'as outras linhas entram');
  assert.match(r.out, /^aviso \.gitignore: não acrescentei «\.checkpoints\/\*\.md» \(o projeto versiona 2 ficheiro\(s\) que ela ignoraria\)$/m);
  assert.match(ler(raiz, 'docs/agents/mapa-de-verificacao.md'), /\.gitignore: .*não acrescenta «\.checkpoints\/\*\.md» \(o projeto versiona 2 ficheiro\(s\)/);
  escreve(raiz, '.checkpoints/novo.md', 'n\n');
  assert.notEqual(git(raiz, 'check-ignore', '-q', '.checkpoints/novo.md').status, 0, 'o checkpoint novo não fica ignorado');
  const x = doctor().find((y) => y.item === '.gitignore');
  assert.ok(x.ok && /\.checkpoints\/\*\.md/.test(x.nota), JSON.stringify(x));
});

test('(4) um ficheiro versionado que uma negação do modelo tira (o .checkpoints/README.md) não salta a linha', (t) => {
  const { raiz } = comRepo(t, (r) => escreve(r, '.checkpoints/README.md', 'r\n'));
  assert.deepEqual(linhasDoIgnore(raiz).saltadas, []);
});

// --- (5) settings.json versionado ---
test('(5) caminhos da máquina anteriores ao Forge são AVISO (antes e depois do commit do Forge); um caminho novo depois do Forge continua FAIL', async (t) => {
  const velho = ['', 'opt', 'ferramenta', 'hook-do-projeto.mjs'].join('/');
  const novo = ['', 'opt', 'outra', 'hook-novo.mjs'].join('/');
  const settings = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: [velho] }] }] } };
  const { raiz, aterrar, doctor } = comRepo(t, (r) => escreve(r, '.claude/settings.json', JSON.stringify(settings, null, 2)));
  assert.equal((await aterrar()).codigo, 0);
  const so = () => doctor().filter((y) => y.item === '.claude/settings.json versionado');
  for (const fase of ['por commitar', 'commitado']) {
    const r = so();
    assert.equal(r.length, 1, `${fase}: ${JSON.stringify(r)}`);
    assert.ok(r[0].ok && r[0].aviso.includes(velho) && /anteriores ao Forge/.test(r[0].aviso), `${fase}: ${JSON.stringify(r)}`);
    if (fase === 'por commitar') {
      gitOk(raiz, 'add', '-A');
      gitOk(raiz, 'commit', '-q', '-m', 'forge');
    }
  }
  const s = JSON.parse(ler(raiz, '.claude/settings.json'));
  s.hooks.Stop = [{ hooks: [{ type: 'command', command: 'node', args: [novo] }] }];
  writeFileSync(join(raiz, '.claude', 'settings.json'), JSON.stringify(s));
  const r = so();
  assert.deepEqual(r.map((y) => [y.ok, y.ok ? y.aviso.includes(velho) : y.problema.includes(novo) && !y.problema.includes(velho)]), [[false, true], [true, true]]);
});

// --- (6) clone novo ---
test('(6) num clone novo: o portão já barra (lançador cai para forge/portao/); o doctor nomeia comandos do próprio projeto, e corridos deixam tudo ok', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'fv2-clone-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origem = join(base, 'origem');
  const responsavel = { env: {}, home: base };
  init(origem, { responsavel, perfis: [{ perfil: 'rascunho', pasta: '.' }], catalogos: [FIX], terminal: false, env: {}, which: () => null, claudeDir: base });
  gitOk(origem, 'add', '-A');
  gitOk(origem, 'commit', '-q', '-m', 'forge');
  const clone = join(base, 'clone');
  gitOk(base, 'clone', '-q', origem, clone);
  const portao = spawnSync(process.execPath, [join(clone, 'forge', 'portao', 'portao-forge.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit --no-verify -m x' }, cwd: clone }), encoding: 'utf8', windowsHide: true });
  assert.equal(portao.status, 2, portao.stderr);
  const doctor = () => doctorForge(clone, { responsavel, which: () => null, claudeDir: base });
  const falhas = doctor().filter((x) => !x.ok);
  // o que um clone não traz (fora do git): a configuração local do git, a cópia em uso do portão e o checkpoint do orquestrador. Cada correção é um
  // comando do próprio projeto (sem o CLI do Forge), e corrê-los deixa o doctor sem FAIL
  assert.deepEqual(falhas.map((x) => x.item).sort(), ['checkpoint do orquestrador', 'hooks do Claude Code', 'hooks do git']);
  const comandos = falhas.flatMap((x) => [...x.correcao.matchAll(/corra (node forge\/[\w./-]+\.mjs)/g)].map((m) => m[1]));
  assert.deepEqual(comandos.sort(), ['node forge/hooks-claude.mjs', 'node forge/hooks-git/instalar-hooks.mjs']);
  for (const c of comandos) {
    const r = spawnSync(process.execPath, [c.split(' ')[1]], { cwd: clone, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `${c}: ${r.stderr}`);
  }
  const cp = falhas.find((x) => x.item === 'checkpoint do orquestrador').correcao.match(/copie (forge\/\S+) para (\.checkpoints\/\S+\.md)/);
  assert.ok(cp, 'a correção do checkpoint diz o que copiar');
  copyFileSync(join(clone, cp[1]), join(clone, cp[2]));
  assert.deepEqual(doctor().filter((x) => !x.ok).map((x) => `${x.item}: ${x.problema}`), []);
});
