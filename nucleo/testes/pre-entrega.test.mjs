// L2 da v2.1.0 (porta do pre-entrega do projeto anterior, #743): as recusas baratas do merge verificado, ditas ao implementador antes de entregar, todas de uma vez.
// Casos de origem (projeto anterior, registo de retrabalho de 09/12): 11 recusas evitáveis num dia, classe (c): ENTREGA 3 (R6 ci_run velho, R14 sem o campo e2e,
// R18 sem registo), FLOOR 3 (R20, R24, R25), CONFLITO 1 (R21: duas linhas no fim do registo das decisões), SEM-MAIN 4 (R9, R10, R12, R15); e as colisões
// de números (#731: uma migração e uma decisão com o número que outro lote já usou). Repositórios git sintéticos com um origin local (bare); nunca rede.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig, validarConfig } from '../config.mjs';
import * as entrega from '../motor/entrega-e2e.mjs';
import { mergeVerificado } from '../motor/merge-verificado.mjs';
import { colisoes, conflitos, main, problemasDaEntrega } from '../motor/pre-entrega.mjs';
import { regrasDe, configDe } from '../motor/merge-verificado.mjs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const DEC = (...l) => `# Decisões\n\n${l.map((x) => `## ${x}\n- Decisão: texto\n`).join('\n')}`;
const MIG = { nome: 'migração', pasta: 'db/mig', expressao: '^(\\d+)_' };
const CONFIG = {
  versao: 1, projeto: { nome: 't' }, perfil_stack: 't',
  entrega_e2e: { ligado: true, pasta: 'entregas', specs: ['web/e2e/**/*.spec.mjs'], exercita: ['web/app/**'] },
  pre_entrega: { numeracoes: [{ nome: 'decisão', ficheiro: 'docs/agents/decisoes.md', expressao: '^## (D-\\d+)\\b' }, MIG] },
};
const SALTO = 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n';
const NA = JSON.stringify({ ticket: 1, e2e: { nao_aplicavel: 'só ficheiros neutros, nada que o E2E exercite' } });

// origin bare + main + lote-x (e lote-y), no origin; o ticket fix-1 sai da ponta do lote-x
function repo() {
  const d = mkdtempSync(join(tmpdir(), 'pre-entrega-')), o = mkdtempSync(join(tmpdir(), 'pre-entrega-origin-'));
  const g = (...a) => spawnSync('git', ['-C', d, '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true });
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', o], { windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  for (const [f, t] of Object.entries({ 'forge.config.json': JSON.stringify(CONFIG), 'web/e2e/x.spec.mjs': "import test from 'node:test';\n", 'web/app/p.mjs': 'export const p = 1;\n',
    'api/tests/test_a.py': 'def test_a():\n    assert 1\n', 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b'), 'db/mig/0100_a.sql': '--\n', 'notas/n.md': 'n\n' })) escreve(f, t);
  instalaPerfilDeTeste(d);
  g('add', '.'); g('commit', '-q', '-m', 'base'); g('remote', 'add', 'origin', o); g('branch', 'lote-x'); g('branch', 'lote-y');
  g('push', '-q', 'origin', 'main', 'lote-x', 'lote-y'); g('fetch', '-q', 'origin');
  const commita = (fs, msg = 'obra') => { for (const [f, t] of Object.entries(fs)) escreve(f, t); g('add', '.'); const r = g('commit', '-q', '-m', msg); assert.equal(r.status, 0, r.stderr); };
  return {
    d, g, commita,
    ramo: (n = 'fix-1', de = 'lote-x') => g('checkout', '-q', '-b', n, de),
    em: (ref, fs, msg) => { g('checkout', '-q', ref); commita(fs, msg); },
    limpa: () => { rmSync(d, { recursive: true, force: true }); rmSync(o, { recursive: true, force: true }); },
  };
}
const com = async (f) => { const r = repo(); try { return await f(r); } finally { r.limpa(); } };
const O = { origem: 'fix-1', destino: 'lote-x' };
const cli = (r, opcoes = {}) => problemasDaEntrega(r.d, O, { entrega, ...opcoes });

test('entrega em ordem (registo, principal e ponta do lote contidas, sem conflito nem colisões): nenhum problema; o CLI sai 0', () => com(async (r) => {
  r.ramo(); r.commita({ 'notas/n.md': 'n2\n', 'entregas/fix-1.json': NA });
  assert.deepEqual(cli(r), []);
  const out = [];
  assert.equal(await main(['fix-1', 'lote-x', '--raiz', r.d], { escrever: (t) => out.push(t), erro: (t) => out.push(t) }), 0, out.join(''));
  assert.match(out.join(''), /em ordem/);
}));

test('ENTREGA (R18): sem o registo de entrega', () => com((r) => {
  r.ramo(); r.commita({ 'notas/n.md': 'n2\n' });
  assert.match(cli(r).join('\n'), /entrega E2E[\s\S]*falta o registo de entrega entregas\/<ticket>\.json/);
}));

test('ENTREGA (R14): o registo sem o campo e2e', () => com((r) => {
  r.ramo(); r.commita({ 'entregas/fix-1.json': JSON.stringify({ ticket: 1 }) });
  assert.match(cli(r).join('\n'), /o campo "e2e" tem de trazer exatamente um/);
}));

test('ENTREGA (R6): o ci_run é anterior a uma mudança no que o E2E exercita (idade do run face à ponta do ramo)', () => com((r) => {
  r.ramo(); r.commita({ 'web/app/p.mjs': 'export const p = 2;\n' });
  const sha = r.g('rev-parse', 'HEAD').stdout.trim();
  r.commita({ 'web/app/p.mjs': 'export const p = 3;\n', 'entregas/fix-1.json': JSON.stringify({ ticket: 1, e2e: { corridos: [{ spec: 'web/e2e/x.spec.mjs', passou: 1, falhou: 0, ci_run: 4242 }] } }) });
  const gh = (a) => (a[0] === 'run' ? { status: 0, stdout: JSON.stringify({ headSha: sha, conclusion: 'success', jobs: [{ name: 'unidade: alvos-web', databaseId: 7, conclusion: 'success' }] }) }
    : { status: 0, stdout: 'forge-alvos: web/e2e/x.spec.mjs\n' });
  assert.match(cli(r, { gh }).join('\n'), /o código do E2E mudou depois do run 4242/);
}));

test('FLOOR (R24/R25): um teste saltado num commit do ramo sem Limiar-revisto', () => com((r) => {
  r.ramo(); r.commita({ 'api/tests/test_a.py': SALTO, 'entregas/fix-1.json': NA });
  assert.match(cli(r).join('\n'), /floor-guard \(#553\)[\s\S]*Limiar-revisto/);
}));

test('SEM-MAIN (R9/R10/R12/R15): a principal avançou e nem o lote nem o ramo a têm', () => com((r) => {
  r.ramo(); r.commita({ 'entregas/fix-1.json': NA });
  r.em('main', { 'notas/m.md': 'm\n' }, 'main avança'); r.g('push', '-q', 'origin', 'main');
  assert.match(cli(r).join('\n'), /junte primeiro a principal neste lote: lote-x/);
}));

test('CONFLITO (R21): dois ramos acrescentam uma decisão no fim do registo; o CLI vê-o, o merge verificado deixa-o à sua junção (saída 1 com prova)', () => com((r) => {
  r.ramo(); r.commita({ 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b', 'D-0102 — do ramo'), 'entregas/fix-1.json': NA });
  r.em('lote-x', { 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b', 'D-0103 — do lote') }, 'outro ticket');
  const c = conflitos(r.d, O);
  assert.equal(c.length, 1); assert.match(c[0], /CONFLITO ao juntar fix-1 em lote-x: docs\/agents\/decisoes\.md/);
  assert.match(cli(r).join('\n'), /CONFLITO ao juntar fix-1 em lote-x/);
  assert.doesNotMatch(cli(r, { conflito: false, pontaDoLote: false }).join('\n'), /CONFLITO/);
}));

test('a ponta do lote: o CLI exige-a (o passo do implementador); o merge verificado não (o lote avança enquanto o ticket espera na fila)', () => com((r) => {
  r.ramo(); r.commita({ 'entregas/fix-1.json': NA });
  r.em('lote-x', { 'notas/outra.md': 'o\n' }, 'outro ticket');
  assert.match(cli(r).join('\n'), /fix-1 não tem a ponta de lote-x/);
  assert.deepEqual(cli(r, { pontaDoLote: false, conflito: false }), []);
}));

test('colisões (#731): uma decisão e uma migração com o número que OUTRO lote aberto ou a principal já usam; a mesma entrada não é colisão', () => com((r) => {
  r.ramo(); r.commita({ 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b', 'D-0102 — do ramo'), 'db/mig/0101_ramo.sql': '--\n', 'entregas/fix-1.json': NA });
  r.em('lote-y', { 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b', 'D-0102 — do lote y') }, 'lote y');
  r.em('main', { 'db/mig/0101_main.sql': '--\n' }, 'main'); r.g('push', '-q', 'origin', 'main', 'lote-y'); r.g('fetch', '-q', 'origin');
  const R = regrasDe(configDe(r.d, r.g('rev-parse', 'lote-x').stdout.trim()));
  const c = colisoes(r.d, O, R).join('\n');
  assert.match(c, /decisão D-0102 repetida: «## D-0102 — do ramo» \(do ramo\) e «## D-0102 — do lote y» \(já em (?:origin\/)?lote-y/);
  assert.match(c, /migração 0101 repetida: «0101_ramo\.sql» \(do ramo\) e «0101_main\.sql» \(já em (?:origin\/)?main/);
  r.em('lote-y', { 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b', 'D-0102 — do ramo') }, 'a mesma decisão'); r.g('push', '-q', 'origin', 'lote-y'); r.g('fetch', '-q', 'origin'); // já juntada por outro caminho (no lote local e no da origem)
  assert.doesNotMatch(colisoes(r.d, O, R).join('\n'), /D-0102.*lote y|lote-y/);
}));

test('editar o título de uma decisão que já existia ou renomear uma migração numerada não é uma numeração nova', () => com((r) => {
  r.ramo(); r.g('mv', 'db/mig/0100_a.sql', 'db/mig/0100_renomeada.sql'); r.commita({ 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b, editada') });
  r.em('lote-y', { 'notas/y.md': 'y\n' }, 'lote y'); r.g('push', '-q', 'origin', 'lote-y'); r.g('fetch', '-q', 'origin');
  const R = regrasDe(configDe(r.d, r.g('rev-parse', 'lote-x').stdout.trim()));
  assert.deepEqual(colisoes(r.d, O, R), []);
}));

test('colisão no próprio ramo: duas migrações novas com o mesmo número; um número livre passa', () => com((r) => {
  r.ramo(); r.commita({ 'db/mig/0150_a.sql': '--\n', 'db/mig/0150_b.sql': '--\n', 'db/mig/0151_c.sql': '--\n' });
  const R = regrasDe(configDe(r.d, r.g('rev-parse', 'lote-x').stdout.trim()));
  assert.deepEqual(colisoes(r.d, O, R), ['migração 0150 repetida no próprio ramo: 0150_a.sql | 0150_b.sql']);
}));

test('a junção da principal num lote não é uma entrega de ticket: sem conflito, ponta nem colisões', () => com((r) => {
  r.em('lote-x', { 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b', 'D-0105 — lote') }, 'lote');
  r.em('main', { 'docs/agents/decisoes.md': DEC('D-0100 — a', 'D-0101 — b', 'D-0105 — main') }, 'main'); r.g('push', '-q', 'origin', 'main');
  const p = problemasDaEntrega(r.d, { origem: 'origin/main', destino: 'lote-x' }, { entrega });
  assert.doesNotMatch(p.join('\n'), /CONFLITO|repetida|ponta de/);
}));

test('o CLI lista TODOS os problemas de uma vez (saída 1) e o merge verificado recusa com as mesmas mensagens antes de qualquer worktree', () => com(async (r) => {
  r.ramo(); r.commita({ 'api/tests/test_a.py': SALTO, 'db/mig/0150_a.sql': '--\n', 'db/mig/0150_b.sql': '--\n' });
  const err = [];
  assert.equal(await main(['fix-1', 'lote-x', '--raiz', r.d], { escrever: () => {}, erro: (t) => err.push(t) }), 1);
  assert.match(err.join(''), /NÃO está pronta \(3 problema\(s\)\)[\s\S]*floor-guard[\s\S]*falta o registo[\s\S]*0150 repetida no próprio ramo/);
  const executar = async () => { throw new Error('o merge verificado não devia ter corrido suítes'); };
  await assert.rejects(mergeVerificado(['fix-1', 'lote-x', '--raiz', r.d], { saida: () => {}, executar }), (e) => /floor-guard[\s\S]*falta o registo[\s\S]*0150 repetida/.test(e.message));
}));

test('CLI: uso errado sai 2', async () => {
  const err = [];
  assert.equal(await main(['so-um'], { erro: (t) => err.push(t) }), 2);
  assert.match(err.join(''), /uso: forge pre-entrega <ramo> <lote>/);
});

test('configuração: cada numeração tem exatamente um de pasta/ficheiro e uma expressão com um grupo de captura', () => {
  const v = (numeracoes) => validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', pre_entrega: { numeracoes } });
  assert.equal(v([MIG]).pre_entrega.numeracoes.length, 1);
  assert.match(validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }).pre_entrega.numeracoes[0].ficheiro, /decisoes\.md$/, 'por omissão, as decisões do responsável');
  assert.throws(() => v([{ ...MIG, ficheiro: 'x.md' }]), (e) => e instanceof ErroConfig && /exatamente um de "pasta" ou "ficheiro"/.test(e.message));
  assert.throws(() => v([{ nome: 'x', pasta: 'p', expressao: '^\\d+_' }]), /sem grupo de captura/);
  assert.throws(() => v([{ nome: 'x', pasta: 'p', expressao: '^(\\d+' }]), /expressao/);
  assert.doesNotThrow(() => v([{ nome: 'x', pasta: 'p', expressao: '^(?<n>\\d+)_' }]));
});

test('os modelos do agente desenvolvedor (Claude Code e Codex) exigem o forge pre-entrega com saída 0 antes de entregar', () => {
  for (const f of ['modelos/.claude/agents/desenvolvedor.md', 'modelos/.codex/agents/desenvolvedor.toml']) {
    const t = readFileSync(join(RAIZ, f), 'utf8');
    assert.match(t, /node forge\/motor\/pre-entrega\.mjs <ramo> <lote>/, f);
    assert.match(t, /só entregas com saída 0/, f);
  }
});

// T5a, critério V1 (resposta do orquestrador de 13/12): a lista do núcleo crítico só vale quando o destino tem forge.risco.json. Sem política o
// controlo continua desligado, e um ticket que mexe no verificador entrega como antes (os projetos de teste do merge verificado fazem-no).
test('T5 V1 (controlo): destino sem forge.risco.json: um ticket que muda forge/motor/**, forge/portao/** e forge/suites.json continua em ordem', () => com((r) => {
  r.ramo(); r.commita({ 'forge/motor/risco.mjs': 'export function verificar() { return; }\n', 'forge/portao/portao.mjs': 'export const decide = () => null;\n',
    'forge/suites.json': '{"versao":1,"suites":[]}', 'entregas/fix-1.json': NA });
  assert.equal(r.g('ls-tree', '--name-only', 'lote-x', '--', 'forge.risco.json').stdout.trim(), '', 'o destino não tem política');
  assert.deepEqual(cli(r), []);
}));
