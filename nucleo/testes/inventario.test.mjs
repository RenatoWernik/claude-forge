// P09, critério 2: o inventário passa as regras do portão por cada linha dos ficheiros versionados de texto e lista o que o portão barraria.
// Oráculo: um repositório temporário com a lista exata do que conta (linhas de .md e de scripts, com os marcadores de lista e as crases tirados) e do
// que não conta (ficheiro não versionado, binário, node_modules, os testes do portão, o próprio inventário, linha longa, linha curta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const INVENTARIO = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'portao', 'inventario-exemplos.mjs');
const SENHA = ['Senha', 'Sintetica', 'DoInventario03'].join('');

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'inventario-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  g('init', '-q');
  const f = (c, t) => { mkdirSync(dirname(join(d, c)), { recursive: true }); writeFileSync(join(d, c), t); };
  f('docs/guia.md', ['# Guia', '', '- `docker volume rm dados`', 'texto normal sobre volumes', '1. git commit --no-verify -m x', 'ls', ''].join('\n'));
  f('scripts/limpa.sh', ['#!/bin/sh', 'taskkill /IM node.exe', `psql postgresql://u:${SENHA}@h/db && docker volume rm x`, 'git status', ''].join('\r\n'));
  f('nucleo/testes/portao-x.test.mjs', "'docker volume rm y'\ndocker volume rm y\n");
  f('node_modules/a/README.md', 'docker volume rm nm\n');
  f('notas/inventario.md', 'docker volume rm inv\n');
  f('imagem.png', 'docker volume rm png\n');
  f('longa.md', `docker volume rm ${'x'.repeat(420)}\n`);
  g('add', '-f', '.');
  f('solto.md', 'docker volume rm solto\n'); // não versionado
  return { d, fim: () => rmSync(d, { recursive: true, force: true }) };
}
const corre = (args) => spawnSync(process.execPath, [INVENTARIO, ...args], { encoding: 'utf8', windowsHide: true });

const ESPERADO = [
  { f: 'docs/guia.md', linha: 3, regra: 'apagar-dados', texto: 'docker volume rm dados' },
  { f: 'docs/guia.md', linha: 5, regra: 'git-sem-hooks', texto: 'git commit --no-verify -m x' },
  { f: 'scripts/limpa.sh', linha: 2, regra: 'matar-pelo-nome', texto: 'taskkill /IM node.exe' },
  { f: 'scripts/limpa.sh', linha: 3, regra: 'apagar-dados', texto: 'psql postgresql://u:***@h/db && docker volume rm x' },
];

test('com o portão do Forge: lista exatamente as linhas versionadas que barraria, com ficheiro:linha e regra, e sem o segredo', () => {
  const { d, fim } = repo();
  try {
    const saida = join(d, '..', `${d.split(/[\\/]/).pop()}.json`);
    const r = corre([d, '--json', saida]);
    assert.equal(r.status, 0, r.stderr);
    const json = readFileSync(saida, 'utf8');
    rmSync(saida);
    assert.deepEqual(JSON.parse(json), ESPERADO);
    const linhas = r.stdout.trimEnd().split('\n');
    assert.deepEqual(linhas.slice(-4), ESPERADO.map((a) => `${a.f}:${a.linha} [${a.regra}] ${a.texto}`));
    const resumo = JSON.parse(linhas.slice(0, -4).join('\n'));
    assert.equal(resumo.ficheiros_lidos, 7); // os 7 versionados; o solto.md não
    assert.equal(resumo.achados, 4);
    assert.deepEqual(resumo.porRegra, { 'apagar-dados': 2, 'git-sem-hooks': 1, 'matar-pelo-nome': 1 });
    assert.deepEqual(resumo.porTipo, { 'texto (.md)': 2, 'código/script': 2 });
    assert.ok(!(r.stdout + r.stderr + json).includes(SENHA), 'o inventário imprimiu o segredo sintético');
  } finally { fim(); }
});

test('--portao: outro portão que exporte regraPartida (o uso de origem, com o portão do kit)', () => {
  const { d, fim } = repo();
  try {
    const hook = join(d, '..', `${d.split(/[\\/]/).pop()}-portao.mjs`);
    writeFileSync(hook, "export const regraPartida = (l) => (/^git status$/.test(l) ? { id: 'estado' } : null);\n");
    const r = corre([d, '--portao', hook]);
    rmSync(hook);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trimEnd().split('\n').at(-1), 'scripts/limpa.sh:4 [estado] git status');
  } finally { fim(); }
});

test('uso errado: sem repositório ou numa pasta fora do git, sai com 2', () => {
  assert.equal(corre([]).status, 2);
  const d = mkdtempSync(join(tmpdir(), 'inventario-sem-git-'));
  try {
    const r = corre([d]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /o git não listou/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
