// Regra 6 do portão (P09, critério 5): o git push que leva a senha ou a MASTER_KEY sintéticas de um .forge/ambiente-teste.json é barrado, sem o valor.
// Porte do teste ponta a ponta do projeto anterior «push com a senha do .forge/ambiente-teste.json num commit por enviar é barrado; redigido passa»
// (testes/portao-original.test.mjs dos scripts do projeto anterior em versão anterior), com o lançador real do Forge sobre um projeto temporário com o portão em forge/portao/.
// Muda só o que era do projeto anterior: o projeto anterior só corria a regra 6 no repositório do projeto anterior (deteção pela pasta do backend); aqui corre em qualquer repositório.
// Oráculo «nunca imprime o valor»: cada segredo sintético procurado no stdout e no stderr do portão, 0 ocorrências.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide, segredosDeTeste } from '../portao/portao.mjs';

const PORTAO = join(dirname(fileURLToPath(import.meta.url)), '..', 'portao');
// valores falsos montados por partes, para não aparecerem inteiros no código
const SENHA = ['xk', 'Q9', 'teste', 'senha', 'efemera', '42'].join('');
const CHAVE = ['k', 'F4ls4-M4st3r_K3y', 'y'.repeat(26)].join('');

function projeto() {
  const d = mkdtempSync(join(tmpdir(), 'portao-senha-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  cpSync(PORTAO, join(d, 'forge', 'portao'), { recursive: true });
  mkdirSync(join(d, '.forge'));
  // com BOM, como o PowerShell o grava (sem tirar o BOM a checagem ficava cega: 0 segredos lidos, 30/11 no projeto anterior)
  writeFileSync(join(d, '.forge', 'ambiente-teste.json'), '﻿' + JSON.stringify({ porta: 1, master_key: CHAVE, senha: SENHA, contentor: 'x' }));
  writeFileSync(join(d, '.gitignore'), '.forge/\nforge/\n');
  mkdirSync(join(d, 'src'));
  writeFileSync(join(d, 'src', 'a.txt'), 'x = 1\n');
  g('add', '.gitignore', 'src'); g('commit', '-q', '-m', 'feat: base');
  const corre = (command, cwd = d) => spawnSync(process.execPath, [join(d, 'forge', 'portao', 'portao-forge.mjs')],
    { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8', windowsHide: true });
  return { d, g, corre, fim: () => rmSync(d, { recursive: true, force: true }) };
}
const semValor = (r) => { const t = `${r.stdout}${r.stderr}`; for (const s of [SENHA, CHAVE]) assert.equal(t.split(s).length - 1, 0, 'o portão imprimiu o valor'); };

test('ponta a ponta: push com a senha do .forge/ambiente-teste.json num commit por enviar é barrado; redigido passa', () => {
  const { d, g, corre, fim } = projeto();
  try {
    writeFileSync(join(d, 'evidencia.md'), `DATABASE_URL=postgresql://ads:${SENHA}@127.0.0.1:1/ads\n`);
    g('add', 'evidencia.md'); g('commit', '-q', '-m', 'docs: evidência');
    let r = corre('git push');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /segredo do ambiente de testes nos commits por enviar \(.*\):\n {2}[0-9a-f]{7,} docs: evidência\n/);
    semValor(r);
    writeFileSync(join(d, 'evidencia.md'), 'DATABASE_URL=postgresql://ads:<senha-de-teste>@127.0.0.1:1/ads\n');
    g('add', 'evidencia.md'); g('commit', '-q', '--amend', '-m', 'docs: evidência');
    r = corre('git push');
    assert.equal(r.status, 0, r.stderr);
  } finally { fim(); }
});

test('a MASTER_KEY, um push de uma subpasta e um `git -C <pasta> push` também barram; outros comandos não correm a regra', () => {
  const { d, g, corre, fim } = projeto();
  try {
    writeFileSync(join(d, 'src', 'env.log'), `MASTER_KEY=${CHAVE}\n`);
    g('add', 'src'); g('commit', '-q', '-m', 'chore: log');
    for (const [cmd, cwd] of [['git push', join(d, 'src')], [`git -C "${d}" push origin HEAD`, tmpdir()], ['git add a; git commit -m x; git push', d]]) {
      const r = corre(cmd, cwd);
      assert.equal(r.status, 2, `${cmd}: ${r.stderr}`);
      assert.match(r.stderr, /segredo do ambiente de testes/);
      semValor(r);
    }
    for (const cmd of ['git status', 'git log -p', 'git commit -m "push the button"']) assert.equal(corre(cmd).status, 0, cmd);
  } finally { fim(); }
});

test('o valor no assunto do commit sai redigido da mensagem', () => {
  const { d, g, corre, fim } = projeto();
  try {
    writeFileSync(join(d, 'b.md'), `${SENHA}\n`);
    g('add', 'b.md'); g('commit', '-q', '-m', `docs: senha ${SENHA}`);
    const r = corre('git push');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /docs: senha <segredo-de-teste>/);
    semValor(r);
  } finally { fim(); }
});

test('o segredo de outra worktree do repositório também conta (uma evidência copiada de lá)', () => {
  const { d, g, corre, fim } = projeto();
  const w = join(d, '..', `${d.split(/[\\/]/).pop()}-wt`);
  try {
    assert.equal(g('worktree', 'add', '-q', '-b', 'outra', w).status, 0);
    mkdirSync(join(w, '.forge'));
    const SENHA2 = ['Outra', 'Senha', 'DaWorktree', '77'].join('');
    writeFileSync(join(w, '.forge', 'ambiente-teste.json'), JSON.stringify({ senha: SENHA2 }));
    writeFileSync(join(d, 'c.md'), `${SENHA2}\n`);
    g('add', 'c.md'); g('commit', '-q', '-m', 'docs: copiada');
    const r = corre('git push');
    assert.equal(r.status, 2, r.stderr);
    assert.ok(!`${r.stdout}${r.stderr}`.includes(SENHA2), 'o portão imprimiu o valor');
  } finally { g('worktree', 'remove', '--force', w); fim(); rmSync(w, { recursive: true, force: true }); }
});

test('ligada à ranhura: fora de um repositório e sem .forge/ambiente-teste.json deixa passar; o git que falha deixa passar (ranhura sem bloqueiaEmErro)', () => {
  const push = (cwd, git) => decide({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd }, { ranhuras: { achados: {}, 'fasquias-dos-lotes': {}, 'risco-push': {}, 'floor-guard': {} }, ...(git && { git }) });
  assert.equal(push(tmpdir()), null);
  const { d, g, fim } = projeto();
  try {
    writeFileSync(join(d, 'e.md'), `${SENHA}\n`);
    g('add', 'e.md'); g('commit', '-q', '-m', 'docs: e');
    assert.match(push(d) ?? '', /segredo do ambiente de testes/);
    assert.equal(push(d, () => { throw new Error('git: sem disco'); }), null);
    rmSync(join(d, '.forge'), { recursive: true });
    assert.equal(push(d), null);
  } finally { fim(); }
});

test('o portão reexporta segredosDeTeste (exportação estável): lê o .forge/ambiente-teste.json com BOM e ignora valores curtos', () => {
  const { d, fim } = projeto();
  try {
    assert.deepEqual(segredosDeTeste(d).sort(), [CHAVE, SENHA].sort());
    writeFileSync(join(d, '.forge', 'ambiente-teste.json'), JSON.stringify({ senha: 'curta', master_key: CHAVE }));
    assert.deepEqual(segredosDeTeste(d), [CHAVE]);
  } finally { fim(); }
});

test('P14a: o estado do suite.mjs ({ projeto, sinteticas: { NOME: valor } }) também é lido: cada valor sintético conta, os curtos não', () => {
  const { d, fim } = projeto();
  try {
    writeFileSync(join(d, '.forge', 'ambiente-teste.json'), JSON.stringify({ projeto: 't-teste-x', porta: 50300, sinteticas: { MASTER_KEY: CHAVE, POSTGRES_PASSWORD: SENHA, CURTA: 'abc' } }));
    assert.deepEqual(segredosDeTeste(d).sort(), [CHAVE, SENHA].sort());
  } finally { fim(); }
});
