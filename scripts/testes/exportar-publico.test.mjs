// O exportador da árvore pública (scripts/exportar-publico.mjs), num repositório de origem temporário com uma tag. Oráculos: a lista de
// exclusão explícita; a árvore exportada igual à da tag menos os excluídos (blob e modo por caminho, lidos pelo git); um só commit com o autor
// dado; as recusas (ligação para um excluído, código que o nomeia, destino não vazio, ref inexistente) sem escrever nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXCLUIR, TERMOS_DE_NEGOCIO, problemasDoFicheiro } from '../exportar-publico.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'exportar-publico.mjs');
const AUTOR = 'Pessoa Teste <123+teste@users.noreply.github.com>';

function git(cwd, ...a) {
  const r = spawnSync('git', ['-c', 'user.name=Pessoa Teste', '-c', 'user.email=123+teste@users.noreply.github.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
const escreve = (raiz, f, t) => { mkdirSync(dirname(join(raiz, f)), { recursive: true }); writeFileSync(join(raiz, f), t); };
const arvore = (cwd, ref) => Object.fromEntries(git(cwd, 'ls-tree', '-r', ref).trim().split('\n').map((l) => { const [cab, c] = l.split('\t'); const [m, , s] = cab.split(' '); return [c, `${m} ${s}`]; }));
const corre = (cwd, ...a) => spawnSync(process.execPath, [SCRIPT, ...a], { cwd, encoding: 'utf8', windowsHide: true });

function origem(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'exportar-publico-'));
  const o = join(dir, 'origem');
  mkdirSync(o);
  git(o, 'init', '-q', '-b', 'main');
  const ficheiros = {
    'README.md': '# Projeto\n\nVer [o changelog](CHANGELOG.md) e [as decisões](docs/adr/0001.md).\n',
    'CHANGELOG.md': '# Changelog\n',
    'docs/adr/0001.md': '# ADR\n\n[voltar](../../README.md)\n',
    '.claude-plugin/plugin.json': '{ "name": "forge", "version": "9.9.9" }\n',
    'bin/ferramenta.sh': '#!/bin/sh\necho ok\n',
    'nucleo/a.mjs': "export const a = 1; // ver o plano, secção 6\n",
    'PLANO.md': '# Plano interno\n',
    'perguntas-ao-responsavel.md': '# Perguntas\n',
    'docs/tabela-de-ambito.md': '# Tabela\n',
    'docs/arquitetura-detalhada.md': '# Arquitetura detalhada\n\n```mermaid\nflowchart TD\n  A["nucleo/a.mjs"]\n```\n',
    ...extra,
  };
  for (const [f, t] of Object.entries(ficheiros)) escreve(o, f, t);
  git(o, 'add', '-A');
  git(o, 'update-index', '--chmod=+x', 'bin/ferramenta.sh');
  git(o, 'commit', '-q', '-m', 'versão');
  git(o, 'tag', 'v9.9.9');
  return { dir, o, destino: join(dir, 'publico') };
}

test('a lista de exclusão é explícita: docs internos e listas privadas de verificação', () => {
  assert.deepEqual(EXCLUIR, [
    'PLANO.md',
    'perguntas-ao-responsavel.md',
    'docs/tabela-de-ambito.md',
    'docs/arquitetura-detalhada.md',
    'scripts/termos-de-negocio.json',
    'scripts/verificar-especificos.mjs',
    'scripts/testes/verificar-especificos.test.mjs',
  ]);
});

test('a arquitetura detalhada (os 10 diagramas) existe no repositório privado e nenhum ficheiro que fica liga para ela', () => {
  const raiz = resolve(dirname(SCRIPT), '..');
  // só no repositório privado: a árvore pública não a tem, e aí este teste só confere que nada liga para ela (o último teste do ficheiro)
  if (existsSync(join(raiz, 'PLANO.md'))) {
    const f = join(raiz, 'docs/arquitetura-detalhada.md');
    assert.ok(existsSync(f), 'docs/arquitetura-detalhada.md em falta no repositório privado');
    assert.equal((readFileSync(f, 'utf8').match(/^```mermaid$/gm) ?? []).length, 10, 'a arquitetura detalhada tem os 10 diagramas (a visão geral e um por parte)');
  }
  assert.deepEqual(problemasDoFicheiro('README.md', 'ver [a arquitetura](docs/arquitetura-detalhada.md)'), ['README.md: ligação para docs/arquitetura-detalhada.md, que não sai na árvore pública']);
});

test('exporta a tag sem os excluídos: cada caminho com o mesmo blob e modo, um commit com o autor e a mensagem da versão', () => {
  const { dir, o, destino } = origem();
  try {
    const r = spawnSync(process.execPath, [SCRIPT, 'v9.9.9', destino, '--autor', AUTOR], { cwd: o, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const esperado = arvore(o, 'v9.9.9');
    for (const e of EXCLUIR) delete esperado[e];
    assert.deepEqual(arvore(destino, 'HEAD'), esperado);
    assert.equal(esperado['bin/ferramenta.sh'].split(' ')[0], '100755', 'o bit executável passa');
    for (const e of EXCLUIR) assert.ok(!existsSync(join(destino, e)), e);
    assert.equal(git(destino, 'rev-list', '--count', 'HEAD').trim(), '1');
    assert.equal(git(destino, 'log', '-1', '--format=%an <%ae>|%cn <%ce>|%s').trim(), `${AUTOR}|${AUTOR}|Forge 9.9.9`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recusa (saída 1, nada escrito) um Markdown que liga a um excluído, também por caminho relativo', () => {
  const { dir, o, destino } = origem({ 'docs/guia.md': 'Ver [o plano](../PLANO.md).\n' });
  try {
    const r = corre(o, 'v9.9.9', destino);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /docs\/guia\.md: ligação para PLANO\.md/);
    assert.ok(!existsSync(destino));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recusa código que nomeia um excluído (um teste que o lesse falharia em público)', () => {
  assert.deepEqual(problemasDoFicheiro('nucleo/testes/x.test.mjs', "readFileSync('docs/tabela-de-ambito.md')"), ['nucleo/testes/x.test.mjs: nomeia docs/tabela-de-ambito.md, que não sai na árvore pública']);
  assert.deepEqual(problemasDoFicheiro('scripts/verificar-especificos.mjs', "const FORA = ['PLANO.md']"), [], 'o verificador que os deixa de fora pode nomeá-los');
  assert.deepEqual(problemasDoFicheiro('README.md', '[c](CHANGELOG.md) e `PLANO.md` sem ligação'), []);
});

test('termos de negócio: cada termo da lista apanha o seu caso (montado por partes), além de ofuscações, e a lista tem ids únicos', () => {
  if (!TERMOS_DE_NEGOCIO.length) return;
  assert.ok(TERMOS_DE_NEGOCIO.length >= 10);
  assert.equal(new Set(TERMOS_DE_NEGOCIO.map((t) => t.id)).size, TERMOS_DE_NEGOCIO.length);
  for (const t of TERMOS_DE_NEGOCIO) {
    assert.ok(t.em_vez, t.id);
    const linha = t.caso.join('');
    assert.ok(problemasDoFicheiro('qualquer/ficheiro.txt', linha).some((p) => p.includes(`(${t.id})`)), `${t.id} não apanha «${linha}»`);
  }
  const obf1 = 're = /K' + '[e]yrus/';
  const obf2 = "const p = 'Kri" + "', 'ti';";
  assert.ok(problemasDoFicheiro('x.mjs', obf1).some((p) => p.includes('(cliente-ou-projeto)')));
  assert.ok(problemasDoFicheiro('x.mjs', obf2).some((p) => p.includes('(cliente-ou-projeto)')));
});

test('dados pessoais, segredos, caminho da máquina e autor não-noreply são recusados pelo exportador', () => {
  const seg = 'MY_API_' + 'KEY="' + 's'.repeat(20) + '"';
  assert.ok(problemasDoFicheiro('docs/x.md', seg).some((p) => p.includes('(segredo-atribuido)')));
  const { dir, o, destino } = origem({ 'docs/vaza.md': 'caminho: E' + ':\\Trabalho\\secreto.txt\n' });
  try {
    const r = corre(o, 'v9.9.9', destino);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /dados pessoais ou segredo \(caminho-windows\)/);
    assert.ok(!existsSync(destino));
    const { dir: d2, o: o2, destino: dst2 } = { dir, ...(() => { const r2 = origem(); return { o: r2.o, destino: r2.destino }; })() };
    try {
      const rAut = spawnSync(process.execPath, [SCRIPT, 'v9.9.9', dst2, '--autor', 'Alguem <alguem' + '@empresa.com>'], { cwd: o2, encoding: 'utf8', windowsHide: true });
      assert.equal(rAut.status, 1);
      assert.match(rAut.stderr, /noreply/);
    } finally {
      rmSync(dirname(o2), { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('termos de negócio: o que é mecanismo do Forge passa (origem neutra, teto de prova em US$, ids curtos, datas)', () => {
  for (const linha of [
    'o método vem de um projeto anterior',
    'teto de prova: US$ 1 por ticket',
    'CI 48281025295 verde, 1362/1362',
    'data 2026-12-09 e versão 2.0.1',
    'o mandato do subagente é curto',
    'o orçamento de latência dos hooks',
    'Copyright (c) 2026 RenatoWernik',
    'https://github.com/RenatoWernik/claude-forge',
  ]) assert.deepEqual(problemasDoFicheiro('README.md', linha), [], linha);
});

test('a árvore atual (menos os excluídos) passa em todas as recusas do exportador: nenhuma ligação, nome nem conteúdo de negócio', () => {
  const raiz = resolve(dirname(SCRIPT), '..');
  const ficheiros = spawnSync('git', ['ls-files', '-z'], { cwd: raiz, encoding: 'utf8', windowsHide: true }).stdout.split('\0').filter(Boolean);
  assert.ok(ficheiros.length > 100);
  const problemas = ficheiros
    .filter((f) => !EXCLUIR.some((e) => (e.endsWith('/') ? f.startsWith(e) : f === e)) && existsSync(join(raiz, f)))
    .flatMap((f) => problemasDoFicheiro(f, readFileSync(join(raiz, f), 'utf8')));
  assert.deepEqual(problemas, []);
});

test('uso errado (saída 2): destino não vazio ou ref inexistente', () => {
  const { dir, o, destino } = origem();
  try {
    mkdirSync(destino);
    writeFileSync(join(destino, 'x'), '');
    const r = spawnSync(process.execPath, [SCRIPT, 'v9.9.9', destino], { cwd: o, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /não está vazio/);
    assert.deepEqual(readdirSync(destino), ['x']);
    const r2 = spawnSync(process.execPath, [SCRIPT, 'v0.0.0', join(dir, 'outro')], { cwd: o, encoding: 'utf8', windowsHide: true });
    assert.equal(r2.status, 2);
    assert.match(r2.stderr, /ref inexistente/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
