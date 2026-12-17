// #450: a hora de cada linha do checkpoint do orquestrador vem do relógio, nunca escrita à mão (4 horas erradas em 29–30/11).
// Oráculo: relógio injetado + ficheiro temporário; a ordem fica cronológica e as linhas antigas ficam byte a byte como estavam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acrescentar, arquivoPadrao, carimbo } from '../continuidade/checkpoint.mjs';

const SCRIPT = fileURLToPath(new URL('../continuidade/checkpoint.mjs', import.meta.url));
const BOM = '\ufeff';
const comFicheiro = (conteudo, fn) => {
  const d = mkdtempSync(join(tmpdir(), 'checkpoint-'));
  const f = join(d, 'orquestrador-teste.md');
  if (conteudo !== null) writeFileSync(f, conteudo);
  try { return fn(f); } finally { rmSync(d, { recursive: true, force: true }); }
};

test('o carimbo é AAAA-MM-DD HH:MM do relógio local, com zeros à esquerda', () => {
  assert.equal(carimbo(new Date(2026, 10, 30, 8, 5)), '2026-11-30 08:05');
  assert.equal(carimbo(new Date(2027, 0, 2, 23, 59)), '2027-01-02 23:59');
});

test('acrescenta no fim, em ordem cronológica, sem tocar nas linhas antigas (BOM e LF incluídos)', () => {
  const antes = `${BOM}## ESTADO 2026-11-29 15:00\n- 23:49 batimento (as horas antigas ficam como estão)\n- 23:52 outra\n`;
  comFicheiro(antes, (f) => {
    acrescentar(f, 'primeira', new Date(2026, 10, 30, 8, 17));
    acrescentar(f, 'segunda, com «acentos» e 08:20 dentro do texto', new Date(2026, 10, 30, 8, 20));
    const depois = readFileSync(f, 'utf8');
    assert.ok(depois.startsWith(antes), 'as linhas antigas mudaram');
    assert.equal(depois.slice(antes.length), '- 2026-11-30 08:17 primeira\n- 2026-11-30 08:20 segunda, com «acentos» e 08:20 dentro do texto\n');
  });
});

test('um ficheiro sem o \\n final não cola a linha nova à última', () => {
  comFicheiro('- última sem fim de linha', (f) => {
    acrescentar(f, 'x', new Date(2026, 10, 30, 9, 0));
    assert.equal(readFileSync(f, 'utf8'), '- última sem fim de linha\n- 2026-11-30 09:00 x\n');
  });
});

test('um texto que já começa com uma hora é recusado (a hora vem do relógio) e o ficheiro não muda', () => {
  comFicheiro('- a\n', (f) => {
    for (const t of ['08:20 batimento', '- 08:20 batimento', '2026-11-30 08:20 batimento', '  - 8:20 batimento']) {
      assert.throws(() => acrescentar(f, t, new Date(2026, 10, 30, 8, 17)), /relógio/, t);
    }
    assert.equal(readFileSync(f, 'utf8'), '- a\n');
    // uma hora a meio do texto é informação, não carimbo
    acrescentar(f, 'impl-400 fa8425a às 23:41', new Date(2026, 10, 30, 8, 17));
  });
});

test('texto vazio e ficheiro inexistente são recusados (e o ficheiro não é criado)', () => {
  comFicheiro('- a\n', (f) => assert.throws(() => acrescentar(f, '   ', new Date()), /vazio/));
  comFicheiro(null, (f) => {
    assert.throws(() => acrescentar(f, 'x', new Date()), /não existe/);
    assert.ok(!existsSync(f));
  });
});

test('CLI: o carimbo é o do relógio da máquina; não há opção para o impor', () => {
  comFicheiro('- a\n', (f) => {
    const minuto = () => carimbo(new Date());
    const antes = minuto();
    const r = spawnSync('node', [SCRIPT, '--arquivo', f, 'linha', 'em', 'vários', 'argumentos'], { encoding: 'utf8', windowsHide: true });
    const depois = minuto();
    assert.equal(r.status, 0, r.stderr);
    const linha = readFileSync(f, 'utf8').split('\n')[1];
    const m = linha.match(/^- (\d{4}-\d\d-\d\d \d\d:\d\d) linha em vários argumentos$/);
    assert.ok(m, linha);
    assert.ok(m[1] >= antes && m[1] <= depois, `${m[1]} fora de [${antes}, ${depois}]`);
    for (const opcao of [['--hora', '10:00'], ['--agora=2020-01-01'], ['--arquivo']]) {
      const x = spawnSync('node', [SCRIPT, '--arquivo', f, ...opcao, 'x'], { encoding: 'utf8', windowsHide: true });
      assert.notEqual(x.status, 0, opcao.join(' '));
    }
    assert.equal(readFileSync(f, 'utf8').split('\n').length, 3, 'só a primeira chamada escreveu');
  });
});

test('sem --arquivo, o destino é o checkpoint do orquestrador (forge.config.json) da cópia principal, também a partir de uma worktree', () => {
  const d = mkdtempSync(join(tmpdir(), 'checkpoint-repo-'));
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try {
    const principal = join(d, 'principal');
    mkdirSync(principal);
    git(principal, 'init', '-q', '-b', 'main');
    git(principal, 'config', 'user.email', 't@example.com');
    git(principal, 'config', 'user.name', 't');
    writeFileSync(join(principal, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'p' }, perfil_stack: 'x', orquestrador: { nome: 'orq-teste' } }));
    git(principal, 'add', '.');
    git(principal, 'commit', '-q', '-m', 'x');
    git(principal, 'worktree', 'add', '-q', join(d, 'wt'), '-b', 'ramo');
    const esperado = join(realpathSync(principal), '.checkpoints', 'orq-teste.md').replaceAll('\\', '/');
    for (const de of [principal, join(d, 'wt')]) assert.equal(realpathOuIgual(arquivoPadrao(de)).replaceAll('\\', '/'), esperado, de);
    rmSync(join(principal, 'forge.config.json'));
    git(principal, 'commit', '-q', '-am', 'sem config');
    assert.throws(() => arquivoPadrao(principal), /passe --arquivo ou corra forge init/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

function realpathOuIgual(p) {
  return join(realpathSync(dirname(dirname(p))), '.checkpoints', basename(p));
}
