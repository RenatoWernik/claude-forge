// #2: o forge init (e o instalar-hooks sozinho) nunca substitui em silêncio um .githooks/pre-commit, um core.hooksPath ou hooks ativos em .git/hooks/
// de um projeto existente: recusa com o que fazer e sem mudar nada; --forcar-hooks guarda o pre-commit do projeto ao lado e instala; o doctor reporta.
// Oráculo: o conteúdo original e a configuração antes e depois, byte a byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroInit, doctor, init as initForge } from '../../bin/forge.mjs';

const MODELO = readFileSync(fileURLToPath(new URL('../../modelos/.githooks/pre-commit', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const PROPRIO = '#!/bin/sh\necho o hook do projeto\n';
const git = (d, ...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
const caminhoDosHooks = (d) => git(d, 'config', '--local', '--get', 'core.hooksPath').stdout.trim();

function projeto(t, preparar) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-init-hooks-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const d = join(base, 'p');
  mkdirSync(d);
  git(d, 'init', '-q', '-b', 'main');
  preparar(d);
  return d;
}
// P21: o init corre pela função, com o perfil neutro (nunca o de quem corre o teste) e o perfil de stack de fixture do catálogo
const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const init = (d, ...extra) => {
  let out = '', err = '', codigo = 0;
  try {
    initForge(d, { escrever: (x) => (out += x), responsavel: { env: {}, home: dirname(d) }, perfis: [{ perfil: 'rascunho', pasta: '.' }], catalogos: [FIX], forcarHooks: extra.includes('--forcar-hooks') });
  } catch (e) {
    if (!(e instanceof ErroInit)) throw e;
    codigo = 1;
    err = `forge init: ${e.message}\n`;
  }
  return { codigo, out, err };
};
const escreve = (f, t) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };

const CASOS = [
  ['um .githooks/pre-commit próprio', (d) => escreve(join(d, '.githooks', 'pre-commit'), PROPRIO), /o \.githooks\/pre-commit do projeto é diferente do do Forge/],
  ['um core.hooksPath diferente', (d) => git(d, 'config', '--local', 'core.hooksPath', '.husky'), /o core\.hooksPath do repositório é «\.husky»/],
  ['um hook ativo em .git/hooks/', (d) => escreve(join(d, '.git', 'hooks', 'pre-commit'), PROPRIO), /há hooks ativos em \.git\/hooks\/ \(pre-commit\)/],
];

for (const [nome, preparar, motivo] of CASOS) {
  test(`init num projeto com ${nome}: recusa com a correção e não muda nada; --forcar-hooks instala e guarda; a 2.ª corrida não muda nada`, (t) => {
    const d = projeto(t, preparar);
    const antes = { hook: existsSync(join(d, '.githooks', 'pre-commit')) ? readFileSync(join(d, '.githooks', 'pre-commit'), 'utf8') : null, caminho: caminhoDosHooks(d) };
    const r = init(d);
    assert.equal(r.codigo, 1, r.out + r.err);
    assert.match(r.err, motivo);
    assert.match(r.err, /os hooks ficaram como estavam .*Correção: .*--forcar-hooks/);
    assert.equal(existsSync(join(d, '.githooks', 'pre-commit')) ? readFileSync(join(d, '.githooks', 'pre-commit'), 'utf8') : null, antes.hook, 'o hook do projeto mudou');
    assert.equal(caminhoDosHooks(d), antes.caminho, 'o core.hooksPath mudou');
    assert.ok(doctor(d).some((x) => x.item === 'hooks do git' && !x.ok && motivo.test(x.problema)), 'o doctor reporta a divergência');
    const f = init(d, '--forcar-hooks');
    assert.equal(f.codigo, 0, f.out + f.err);
    assert.match(f.out, /aviso hooks do git \(--forcar-hooks\): /);
    assert.equal(readFileSync(join(d, '.githooks', 'pre-commit'), 'utf8'), MODELO);
    assert.equal(caminhoDosHooks(d), '.githooks');
    if (antes.hook) assert.equal(readFileSync(join(d, '.githooks', 'pre-commit.antes-do-forge'), 'utf8'), antes.hook, 'o hook do projeto ficou guardado');
    assert.ok(doctor(d).find((x) => x.item === 'hooks do git').ok);
    const de_novo = init(d, '--forcar-hooks');
    assert.match(de_novo.out, /^pulado hooks do git \(já instalados\)$/m);
    if (antes.hook) assert.equal(readFileSync(join(d, '.githooks', 'pre-commit.antes-do-forge'), 'utf8'), antes.hook, 'a cópia não é reescrita');
    if (antes.hook) { // um 2.º hook alheio com a cópia do 1.º já lá: recusa também com --forcar-hooks, nada se perde
      const segundo = '#!/bin/sh\necho outro hook\n';
      writeFileSync(join(d, '.githooks', 'pre-commit'), segundo);
      const outra = init(d, '--forcar-hooks');
      assert.equal(outra.codigo, 1, outra.out);
      assert.match(outra.err, /já existe outra cópia em \.githooks\/pre-commit\.antes-do-forge/);
      assert.equal(readFileSync(join(d, '.githooks', 'pre-commit'), 'utf8'), segundo);
      assert.equal(readFileSync(join(d, '.githooks', 'pre-commit.antes-do-forge'), 'utf8'), antes.hook);
    }
  });
}

test('o pre-commit do Forge com CRLF (checkout do Windows) não é alheio: o init pula, sem recusar', (t) => {
  const d = projeto(t, () => {});
  assert.equal(init(d).codigo, 0);
  writeFileSync(join(d, '.githooks', 'pre-commit'), MODELO.replace(/\n/g, '\r\n'));
  const r = init(d);
  assert.equal(r.codigo, 0, r.err);
  assert.match(r.out, /^pulado hooks do git \(já instalados\)$/m);
});

test('o instalar-hooks sozinho recusa trocar um core.hooksPath diferente ou desligar hooks de .git/hooks/ (saída 1); com --forcar troca', (t) => {
  const corre = (d, ...a) => spawnSync(process.execPath, [fileURLToPath(new URL('../hooks-git/instalar-hooks.mjs', import.meta.url)), '--raiz', d, ...a], { encoding: 'utf8', windowsHide: true });
  const d = projeto(t, (x) => git(x, 'config', '--local', 'core.hooksPath', '.husky'));
  let r = corre(d);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /core\.hooksPath do repositório é «\.husky»; nada mudou/);
  assert.equal(caminhoDosHooks(d), '.husky');
  r = corre(d, '--forcar');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(caminhoDosHooks(d), '.githooks');
  const e = projeto(t, (x) => escreve(join(x, '.git', 'hooks', 'pre-push'), PROPRIO));
  r = corre(e);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hooks ativos em \.git\/hooks\/ \(pre-push\)/);
  assert.equal(caminhoDosHooks(e), '');
});
