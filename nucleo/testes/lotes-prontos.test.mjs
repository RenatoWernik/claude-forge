// Oráculo do lotes-prontos.mjs (P10b critério 3; porta do lotes-prontos.test.mjs do projeto anterior, #459 critério 5; método da Lauren Tan: a regra «uma suíte conjunta
// quando dois lotes ficam prontos perto» passa de frase a checagem). O relógio é injetado (--agora). Repositórios sintéticos; nenhuma suíte real corre aqui.
// Do projeto anterior mudou: as mensagens dizem `--sozinho` (a opção da suite.mjs do P14a, em vez do -Sozinho do .ps1); os 2 testes do --lote-pronto correm o merge
// verificado do Forge sobre o layout instalado (apoio/mv-repo.mjs); o teste do suite-completa.ps1 (saída 5 antes do Docker) está em suite.test.mjs (P14a: a suíte é dele, sem `skip`).
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repo as repoMv } from './apoio/mv-repo.mjs';

const SCRIPTS = fileURLToPath(new URL('../motor/', import.meta.url));
const SCRIPT = join(SCRIPTS, 'lotes-prontos.mjs');
const T0 = '2026-11-30T10:00:00.000Z';
const emHoras = (h) => new Date(Date.parse(T0) + h * 3600e3).toISOString();

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'lp-teste-'));
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  g('init', '-q', '-b', 'principal');
  escreve('base.txt', 'base\n'); g('add', '.'); g('commit', '-q', '-m', 'base');
  const lote = (nome) => { g('checkout', '-q', '-b', nome, 'principal'); escreve(`${nome}.txt`, nome); g('add', '.'); g('commit', '-q', '-m', nome); };
  const lp = (args, { cwd = d } = {}) => spawnSync(process.execPath, [SCRIPT, '--raiz', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  const estado = () => JSON.parse(readFileSync(join(d, '.forge', 'lotes-prontos.json'), 'utf8'));
  const pronto = (nome, agora) => { const o = lp(['pronto', nome, '--agora', agora]); assert.equal(o.status, 0, o.stdout + o.stderr); };
  const limpa = () => { spawnSync('git', ['-C', d, 'worktree', 'prune'], { windowsHide: true }); rmSync(d, { recursive: true, force: true }); rmSync(`${d}-wt`, { recursive: true, force: true }); rmSync(`${d}-origin`, { recursive: true, force: true }); };
  return { d, g, escreve, lote, lp, estado, pronto, limpa };
}
// dois lotes prontos (A às T0, B às T0+1h) e o ramo de integração com os dois
function doisLotes(r) {
  r.lote('lote-a'); r.lote('lote-b');
  r.g('checkout', '-q', '-b', 'integracao-2026-11-30', 'lote-a'); r.g('merge', '-q', '--no-edit', 'lote-b');
  r.pronto('lote-a', T0); r.pronto('lote-b', emHoras(1));
}

test('critério 5: «pronto» escreve .forge/lotes-prontos.json (versao, lote, commit, hora) no repositório principal, mesmo a partir de outra worktree', () => {
  const r = repo();
  try {
    r.lote('lote-a'); r.g('checkout', '-q', 'principal');
    r.g('worktree', 'add', '-q', `${r.d}-wt`, 'lote-a');
    const o = r.lp(['pronto', 'lote-a', '--agora', T0], { cwd: `${r.d}-wt` });
    assert.equal(o.status, 0, o.stdout + o.stderr);
    const e = r.estado();
    assert.equal(e.versao, 1);
    assert.deepEqual(e.lotes.map((l) => [l.lote, l.commit, l.pronto_em]), [['lote-a', r.g('rev-parse', 'lote-a'), T0]]);
    assert.ok(!existsSync(join(`${r.d}-wt`, '.forge', 'lotes-prontos.json')), 'o estado é um só, partilhado pelas worktrees');
  } finally { r.limpa(); }
});

test('critério 5: dois lotes prontos, a suíte de um deles SEM --sozinho é recusada e diz para usar o ramo de integração ou --sozinho', () => {
  const r = repo();
  try {
    doisLotes(r); r.g('checkout', '-q', 'lote-a');
    const o = r.lp(['verificar', '--agora', emHoras(1.5)]);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout + o.stderr, /lote-b/);
    assert.match(o.stdout + o.stderr, /integracao-<data>|ramo de integração/);
    assert.match(o.stdout + o.stderr, /--sozinho "<motivo>"/);
    assert.equal(r.estado().sozinho?.length ?? 0, 0, 'uma recusa não escreve nada no relatório');
  } finally { r.limpa(); }
});

test('critério 5: no ramo de integração (com os dois lotes) a suíte é aceite', () => {
  const r = repo();
  try {
    doisLotes(r); r.g('checkout', '-q', 'integracao-2026-11-30');
    const o = r.lp(['verificar', '--agora', emHoras(1.5)]);
    assert.equal(o.status, 0, o.stdout + o.stderr);
  } finally { r.limpa(); }
});

test('critério 5: um lote sozinho é aceite', () => {
  const r = repo();
  try {
    r.lote('lote-a'); r.pronto('lote-a', T0);
    const o = r.lp(['verificar', '--agora', emHoras(1)]);
    assert.equal(o.status, 0, o.stdout + o.stderr);
  } finally { r.limpa(); }
});

test('critério 5: --sozinho "<motivo>" aceita e o motivo fica escrito (com os lotes que ficaram de fora); um motivo vazio não vale', () => {
  const r = repo();
  try {
    doisLotes(r); r.g('checkout', '-q', 'lote-a');
    for (const vazio of ['', '   ']) {
      const o = r.lp(['verificar', '--sozinho', vazio, '--agora', emHoras(1.5)]);
      assert.equal(o.status, 1, o.stdout + o.stderr);
    }
    const o = r.lp(['verificar', '--sozinho', 'lote-b só mexe em docs', '--agora', emHoras(1.5)]);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    const s = r.estado().sozinho;
    assert.equal(s.length, 1);
    assert.equal(s[0].motivo, 'lote-b só mexe em docs');
    assert.deepEqual(s[0].cobertos, ['lote-a']);
    assert.deepEqual(s[0].outros, ['lote-b']);
    assert.equal(s[0].quando, emHoras(1.5));
  } finally { r.limpa(); }
});

test('critério 5: o outro lote só conta se estiver pronto há MENOS de 2 h e ainda sem suíte', () => {
  const r = repo();
  try {
    doisLotes(r); r.g('checkout', '-q', 'lote-a');
    assert.equal(r.lp(['verificar', '--agora', emHoras(1 + 1.99)]).status, 1, 'B pronto há 1,99 h: recusa');
    assert.equal(r.lp(['verificar', '--agora', emHoras(1 + 2)]).status, 0, 'B pronto há 2 h: já não conta');
    // B com suíte (a do ramo de integração, marcada ao arrancar) deixa de contar
    r.g('checkout', '-q', 'integracao-2026-11-30');
    assert.equal(r.lp(['suite', '--agora', emHoras(1.2)]).status, 0);
    r.g('checkout', '-q', 'lote-a');
    assert.equal(r.lp(['verificar', '--agora', emHoras(1.5)]).status, 0, 'B já tem suíte');
  } finally { r.limpa(); }
});

test('critério 5: «suite» marca todos os lotes que o HEAD contém (integração marca os dois; um lote marca só o seu)', () => {
  const r = repo();
  try {
    doisLotes(r);
    r.g('checkout', '-q', 'lote-b');
    assert.equal(r.lp(['suite', '--agora', emHoras(1.1)]).status, 0);
    assert.deepEqual(r.estado().lotes.map((l) => [l.lote, l.suite_em ?? null]), [['lote-a', null], ['lote-b', emHoras(1.1)]]);
    r.g('checkout', '-q', 'integracao-2026-11-30');
    assert.equal(r.lp(['suite', '--agora', emHoras(1.2)]).status, 0);
    assert.deepEqual(r.estado().lotes.map((l) => l.suite_em), [emHoras(1.2), emHoras(1.2)]);
  } finally { r.limpa(); }
});

test('critério 5 (revisão): um -Continuar só passa se a suíte deste HEAD já arrancou e foi aceite; um -Continuar «de arranque» é uma suíte nova e é verificado', () => {
  const r = repo();
  try {
    doisLotes(r); r.g('checkout', '-q', 'lote-a');
    let o = r.lp(['verificar', '--continuacao', '--agora', emHoras(1.5)]);
    assert.equal(o.status, 1, 'lote-a sem suíte arrancada: o -Continuar não contorna a recusa: ' + o.stdout + o.stderr);
    assert.equal(r.lp(['verificar', '--sozinho', 'só docs', '--agora', emHoras(1.5)]).status, 0);
    assert.equal(r.lp(['suite', '--agora', emHoras(1.5)]).status, 0);
    o = r.lp(['verificar', '--continuacao', '--agora', emHoras(1.6)]);
    assert.equal(o.status, 0, 'a suíte aceite continua sem repetir o --sozinho: ' + o.stdout + o.stderr);
  } finally { r.limpa(); }
});

test('critério 5: um HEAD que não contém nenhum lote pronto (a main, um ticket) não é uma suíte de lote: aceita', () => {
  const r = repo();
  try {
    doisLotes(r); r.g('checkout', '-q', 'principal');
    assert.equal(r.lp(['verificar', '--agora', emHoras(1.5)]).status, 0);
  } finally { r.limpa(); }
});

test('critério 5: um lote que recebe mais commits depois de pronto continua coberto; marcar de novo com outro commit repõe a espera pela suíte', () => {
  const r = repo();
  try {
    r.lote('lote-a'); r.pronto('lote-a', T0);
    r.escreve('extra.txt', 'x'); r.g('add', '.'); r.g('commit', '-q', '-m', 'fix da revisão');
    assert.equal(r.lp(['suite', '--agora', emHoras(0.5)]).status, 0);
    assert.equal(r.estado().lotes[0].suite_em, emHoras(0.5), 'o commit novo descende do commit pronto: coberto');
    r.pronto('lote-a', emHoras(1));
    const l = r.estado().lotes;
    assert.equal(l.length, 1);
    assert.equal(l[0].pronto_em, emHoras(1));
    assert.equal(l[0].suite_em ?? null, null, 'um commit novo pronto precisa de suíte nova');
  } finally { r.limpa(); }
});

test('critério 5 (falha fechada): um estado ilegível ou de outra versão recusa com saída 2, nunca aceita em silêncio', () => {
  const r = repo();
  try {
    r.lote('lote-a');
    mkdirSync(join(r.d, '.forge'), { recursive: true });
    for (const conteudo of ['{ não é json', JSON.stringify({ versao: 2, lotes: [] }), JSON.stringify({ versao: 1, lotes: [{ lote: 'x' }] })]) {
      writeFileSync(join(r.d, '.forge', 'lotes-prontos.json'), conteudo);
      for (const sub of [['verificar'], ['suite'], ['pronto', 'lote-a']]) assert.equal(r.lp(sub).status, 2, `${sub[0]} com ${conteudo.slice(0, 20)}`);
    }
  } finally { r.limpa(); }
});

test('uso: sem subcomando, subcomando desconhecido, lote que não existe', () => {
  const r = repo();
  try {
    r.lote('lote-a');
    assert.equal(r.lp([]).status, 2);
    assert.equal(r.lp(['xpto']).status, 2);
    assert.equal(r.lp(['pronto', 'lote-nao-existe']).status, 2);
  } finally { r.limpa(); }
});

// ── o merge verificado escreve o estado quando o último ticket de um lote entra (--lote-pronto) ─────────────────────────────────────────────────────────────────
// o layout instalado (forge.config.json, forge/suites.json, web/lib/m.test.mjs) com a origin/main, um lote-x e um ticket nele
function repoMerge() {
  const r = repoMv();
  r.comOrigin();
  r.ramo('lote-x', () => r.escreve('web/lib/l.txt', 'l'));
  r.ramo('ticket', () => r.escreve('web/lib/t.txt', 't'), 'lote-x');
  r.g('checkout', '-q', 'base');
  const estado = () => JSON.parse(readFileSync(join(r.d, '.forge', 'lotes-prontos.json'), 'utf8'));
  return { ...r, mv: r.corre, estado };
}

test('critério 5: merge-verificado --aplicar --lote-pronto escreve o lote e o commit verificado no estado; sem a bandeira nada se escreve', () => {
  const r = repoMerge();
  try {
    let o = r.mv(['ticket', 'lote-x', '--aplicar']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.ok(!existsSync(join(r.d, '.forge', 'lotes-prontos.json')), 'um ticket que não é o último não marca o lote');
    r.g('checkout', '-q', '-b', 'ticket2', 'lote-x'); r.escreve('web/lib/t2.txt', 't'); r.g('add', '.'); r.g('commit', '-q', '-m', 't2'); r.g('checkout', '-q', 'base');
    o = r.mv(['ticket2', 'lote-x', '--aplicar', '--lote-pronto']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    const l = r.estado().lotes;
    assert.equal(l.length, 1);
    assert.equal(l[0].lote, 'lote-x');
    assert.equal(l[0].commit, r.g('rev-parse', 'lote-x'), 'o commit para que o lote avançou (o verificado)');
    assert.ok(Number.isFinite(Date.parse(l[0].pronto_em)));
    assert.equal(l[0].completa, l[0].commit, 'a marca diz a corrida completa que a verificou');
  } finally { r.limpa(); }
});

test('critério 5: --lote-pronto exige --aplicar e um destino lote-*; um ensaio não escreve estado', () => {
  const r = repoMerge();
  try {
    assert.equal(r.mv(['ticket', 'lote-x', '--lote-pronto']).status, 2);
    r.g('branch', 'outro', 'lote-x');
    assert.equal(r.mv(['ticket', 'outro', '--aplicar', '--lote-pronto']).status, 2);
    assert.ok(!existsSync(join(r.d, '.forge', 'lotes-prontos.json')));
  } finally { r.limpa(); }
});

test('critério 5: um estado ilegível faz o --lote-pronto falhar (saída 2) antes das suítes, e o lote não avança', () => {
  const r = repoMerge();
  try {
    mkdirSync(join(r.d, '.forge'), { recursive: true });
    writeFileSync(join(r.d, '.forge', 'lotes-prontos.json'), '{ não é json');
    const antes = r.g('rev-parse', 'lote-x');
    const o = r.mv(['ticket', 'lote-x', '--aplicar', '--lote-pronto']);
    assert.equal(o.status, 2, o.stdout + o.stderr);
    assert.match(o.stderr, /lotes-prontos\.json não é JSON/);
    assert.doesNotMatch(o.stdout, /suítes afetadas/, 'nenhuma suíte correu');
    assert.equal(r.g('rev-parse', 'lote-x'), antes);
  } finally { r.limpa(); }
});
