// P15 (porta do dora-547 do projeto anterior, #547): métricas DORA do fecho do lote. Oráculo: um repositório git sintético com datas fixas e provas sintéticas; números conferidos à mão no comentário de cada teste.
// Sem fonte, «sem dados» (null): cada fonte (merges no git, merge na principal, provas, CI nas provas, tabela de defeitos, linha de base) é tirada uma a uma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErroConfig, validarConfig } from '../config.mjs';
import { SemLotes, aplicarSecao, calcular, causaDe, colherMerges, colherProvas, correr, defeitosDaTabela, eTicketDe, janelaMovel, renderSecao } from '../motor/dora.mjs';
import * as grupo from '../motor/mv-grupo.mjs';

const prova = (origem, quando, codigo, extra = {}) => ({ origem, destino: 'lote-x', quando, inicio: null, codigo, falhas: [], conflitos: [], intermitentes: [], ci: [], entrada: null, ...extra });
const H = (h, m = 0) => `2026-12-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;

// ---- critério 3: a janela móvel (1 falha em 10 → 10 %; 2 em 10 → 20 %) ----
test('janela móvel: 1 recusada em 10 provas é 10 %, 2 em 10 é 20 %; só conta as 10 últimas e só provas de ticket', () => {
  const dez = (recusadas) => Array.from({ length: 10 }, (_, i) => prova(`origin/fix-${i}`, H(1, i), recusadas.includes(i) ? 1 : 0));
  assert.deepEqual(janelaMovel(dez([3])), { janela: 10, provas: 10, falhas: 1, taxa_falha_pct: 10 });
  assert.equal(janelaMovel(dez([3, 7])).taxa_falha_pct, 20);
  const antigas = [prova('origin/fix-a', H(0, 1), 1), prova('origin/fix-b', H(0, 2), 1), prova('origin/main', H(0, 3), 1)];
  assert.equal(janelaMovel([...antigas, ...dez([])]).taxa_falha_pct, 0, 'as recusadas fora das 10 últimas e as de origin/main não contam');
});

// ---- critério 5: sem dados nunca é 0 ----
test('histórico vazio: todas as métricas são «sem dados» (null), nunca 0', () => {
  const m = calcular({ lote: 'lote-x', merges: [], provas: [] });
  for (const v of [m.change_fail_rate_merges_pct, m.change_fail_rate_depois_pct, m.rework_pct, m.recuperacao_mediana_ms, m.fila_mediana_ms, m.agente_parado_horas, m.lead_time.lancado_a_main_mediana_ms, m.ci.minutos_jobs, m.ci.custo_usd, m.janela.taxa_falha_pct]) assert.equal(v, null);
  const s = renderSecao(m);
  assert.doesNotMatch(s, /\b0 %/);
  assert.equal(s.match(/sem dados/g).length >= 10, true);
});

// ---- critério 1: as métricas contra um histórico conferido à mão ----
test('métricas: lead time, fila, recusas por causa, rework, recuperação e CI (fixture à mão)', () => {
  const merges = [
    { ticket: 'fix-1', sha: 'a', lancado: H(1), entregue: H(2), noLote: H(5), emMain: H(9) }, // lançado→lote 4 h, entregue→lote 3 h, lançado→main 8 h
    { ticket: 'fix-2', sha: 'b', lancado: H(2), entregue: H(3), noLote: H(8), emMain: H(9) }, // 6 h, 5 h, 7 h
  ];
  const provas = [
    prova('origin/fix-1', H(3, 30), 1, { inicio: H(3), falhas: [{ classe: 'nova' }, { classe: 'pre-existente' }] }), // recusado, NOVA FALHA, 30 min
    prova('origin/fix-1', H(5), 0, { inicio: H(4, 20), ci: [{ minutos_jobs: 14, minutos_equiv_standard2: 14, parede_s: 600 }] }), // verde; recuperação 3:30→5:00 = 90 min
    prova('origin/fix-2', H(8), 0, { inicio: H(6), ci: [{ minutos_jobs: 4, minutos_equiv_standard2: 4, parede_s: 100 }] }), // verde à 1.ª
    prova('origin/main', H(7), 1), // junção da main: não é um ticket
  ];
  const m = calcular({ lote: 'lote-x', merges, provas, defeitos: new Map([['fix-1', 0], ['fix-2', 1]]), precoMin: 0.5 });
  const h = 3600000;
  assert.equal(m.lead_time.lancado_a_lote_mediana_ms, 5 * h); // mediana de 4 h e 6 h
  assert.equal(m.lead_time.entregue_a_lote_mediana_ms, 4 * h);
  assert.equal(m.lead_time.lancado_a_main_mediana_ms, 7.5 * h);
  assert.equal(m.fila_mediana_ms, 2 * h); // 1.ª prova de cada ticket: 3:00 − 2:00 = 1 h e 6:00 − 3:00 = 3 h
  assert.deepEqual(m.merge_verificado.causas, { 'NOVA FALHA': 1 });
  assert.equal(m.merge_verificado.provas, 3);
  assert.equal(m.change_fail_rate_merges_pct, 33.3);
  assert.equal(m.change_fail_rate_depois_pct, 50);
  assert.equal(m.rework_pct, 50);
  assert.equal(m.recuperacao_mediana_ms, 90 * 60000);
  assert.deepEqual(m.ci, { minutos_jobs: 18, minutos_equiv_standard2: 18, custo_usd: 9 });
  assert.equal(m.agente_parado_horas, null);
});

test('causaDe: conflito, NOVA FALHA, carga, flaky, entrada da fila e sem causa', () => {
  assert.equal(causaDe(prova('o', H(1), 1, { conflitos: ['x'] })), 'conflito');
  assert.equal(causaDe(prova('o', H(1), 1, { falhas: [{ classe: 'nova' }, { classe: 'carga' }] })), 'NOVA FALHA + carga');
  assert.equal(causaDe(prova('o', H(1), 1, { intermitentes: ['t'] })), 'flaky');
  assert.equal(causaDe(prova('o', H(1), 1, { entrada: {} })), 'entrada da fila');
  assert.match(causaDe(prova('o', H(1), 1)), /^outra/);
});

test('a tabela do velocidade.md dá os defeitos depois por ticket', () => {
  const t = '| Ticket | Lote | Lançado | Entregue | Na integração | Fim do lote | Em main | Rondas | Defeitos depois |\n|---|---|---|---|---|---|---|---|---|\n| P13-P1 #415 | 5 | a | b | c | d | e | 2 | 0 até agora |\n| X #416 | 5 | a | b | c | d | e | 2 | 2 (#600, #601) |\n';
  assert.deepEqual([...defeitosDaTabela(t)], [['415', 0], ['416', 2]]);
});

// ---- critério 2: idempotente, só a secção nova no diff ----
test('aplicarSecao: acrescenta uma vez, a 2.ª corrida não duplica e o resto do ficheiro fica igual', () => {
  const base = '# Velocidade\n\ntexto antigo\n';
  const m = calcular({ lote: 'lote-x', merges: [], provas: [] });
  const um = aplicarSecao(base, m), dois = aplicarSecao(um, m);
  assert.equal(um, dois);
  assert.ok(um.startsWith(base.trimEnd()));
  assert.equal(um.match(/<!-- dora:lote-x -->/g).length, 1);
  const outro = aplicarSecao(um, { ...m, lote: 'lote-y' });
  assert.equal(outro.match(/<!-- dora:/g).length, 2);
});

// ---- o git sintético: critério 1 (fontes) e 4 (a escrita) ----
function repo({ config = {}, principal = 'main', lote = 'lote-x', naPrincipal = true } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'dora547-'));
  const g = (data, ...a) => { const r = spawnSync('git', ['-C', raiz, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: data, GIT_COMMITTER_DATE: data } }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  g(H(0), 'init', '-q', '-b', principal);
  mkdirSync(join(raiz, 'docs', 'agents'), { recursive: true });
  writeFileSync(join(raiz, 'docs', 'agents', 'velocidade.md'), '# Velocidade\n');
  writeFileSync(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ...config })); // P15: os ramos e os caminhos vêm da configuração
  g(H(0), 'add', '-A'); g(H(0), 'commit', '-q', '-m', 'base');
  g(H(0), 'checkout', '-q', '-b', lote);
  for (const [n, ini, fim, mesclado] of [['1', H(1), H(2), H(5)], ['2', H(2), H(3), H(8)]]) {
    g(ini, 'checkout', '-q', '-b', `fix-${n}`, lote);
    writeFileSync(join(raiz, `f${n}.txt`), 'a'); g(ini, 'add', '-A'); g(ini, 'commit', '-q', '-m', `inicio ${n}`);
    writeFileSync(join(raiz, `f${n}.txt`), 'b'); g(fim, 'add', '-A'); g(fim, 'commit', '-q', '-m', `fim ${n}`);
    g(mesclado, 'checkout', '-q', lote); g(mesclado, 'merge', '--no-ff', '-q', '-m', `merge-verificado: origin/fix-${n} em ${lote}`, `fix-${n}`);
  }
  g(H(9), 'checkout', '-q', principal);
  if (naPrincipal) g(H(9), 'merge', '--no-ff', '-q', '-m', `merge: ${lote}`, lote);
  return raiz;
}

test('colherMerges lê do git: lançado = 1.º commit do ramo, entregue = o último, no lote = o merge, em main = o merge do lote', () => {
  const raiz = repo();
  try {
    const m = colherMerges(raiz, 'lote-x');
    assert.deepEqual(m.map((x) => [x.ticket, x.lancado, x.entregue, x.noLote, x.emMain]).map((r) => r.map((v) => v?.replace(/\+00:00$|Z$/, '') ?? v)), [
      ['fix-1', '2026-12-01T01:00:00', '2026-12-01T02:00:00', '2026-12-01T05:00:00', '2026-12-01T09:00:00'],
      ['fix-2', '2026-12-01T02:00:00', '2026-12-01T03:00:00', '2026-12-01T08:00:00', '2026-12-01T09:00:00'],
    ]);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('correr escreve a secção, o JSON do lote e a janela móvel; a 2.ª corrida não muda nada', () => {
  const raiz = repo();
  try {
    const provas = [prova('origin/fix-1', H(5), 0), prova('origin/fix-2', H(8), 0)];
    const m = correr('lote-x', { raiz, provas });
    const velo = readFileSync(join(raiz, 'docs', 'agents', 'velocidade.md'), 'utf8');
    assert.equal(m.tickets, 2);
    assert.match(velo, /## DORA: lote-x/);
    assert.equal(JSON.parse(readFileSync(join(raiz, 'docs', 'agents', 'dora', 'lote-x.json'), 'utf8')).tickets, 2);
    assert.deepEqual(JSON.parse(readFileSync(join(raiz, '.forge', 'dora-janela.json'), 'utf8')), { janela: 10, provas: 2, falhas: 0, taxa_falha_pct: 0 });
    correr('lote-x', { raiz, provas });
    assert.equal(readFileSync(join(raiz, 'docs', 'agents', 'velocidade.md'), 'utf8'), velo);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('outra tabela do velocidade.md (sem a coluna «Defeitos depois») nunca vira defeitos: caso de origem, o 100 % falso do 1.º ensaio no lote-checagens', () => {
  const t = '| Ticket | Minutos |\n|---|---|\n| #364 | 19 |\n\n| Ticket | Lote | Defeitos depois |\n|---|---|---|\n| X #416 | 5 | 0 |\n';
  assert.deepEqual([...defeitosDaTabela(t)], [['416', 0]]);
});

// ---- P15: as fontes uma a uma (sem a fonte → «sem dados», nunca um número), a configuração e a linha de base ----
const ramos = { principal: 'main', prefixo_lote: 'lote-' };
test('sem o merge do lote na principal: lançado → principal é «sem dados»; os lead times até ao lote continuam medidos', () => {
  const raiz = repo({ naPrincipal: false });
  try {
    const m = correr('lote-x', { raiz, provas: [], escrever: false });
    assert.equal(m.tickets, 2);
    assert.equal(m.lead_time.lancado_a_main_mediana_ms, null);
    assert.equal(m.lead_time.lancado_a_lote_mediana_ms, 5 * 3600000);
    assert.match(renderSecao(m), /lançado → na principal \(mediana\) \| sem dados \|/);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('sem provas do merge verificado: fila, recusas, change fail rate, rework, recuperação e CI são «sem dados»; sem a tabela de defeitos, os «depois» também', () => {
  const raiz = repo();
  try {
    const m = correr('lote-x', { raiz, provas: [], escrever: false });
    for (const v of [m.fila_mediana_ms, m.change_fail_rate_merges_pct, m.rework_pct, m.recuperacao_mediana_ms, m.merge_verificado.duracao_mediana_ms, m.ci.minutos_jobs, m.ci.custo_usd, m.change_fail_rate_depois_pct, m.janela.taxa_falha_pct]) assert.equal(v, null);
    assert.doesNotMatch(renderSecao(m), /\| 0 %|US\$/);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('provas sem CI: os minutos e o custo são «sem dados» (nunca 0), mesmo com preço; com CI e sem preço, o custo é «sem dados»', () => {
  const merges = [{ ticket: 'fix-1', sha: 'a', lancado: H(1), entregue: H(2), noLote: H(5), emMain: null }];
  const semCi = calcular({ lote: 'lote-x', merges, provas: [prova('origin/fix-1', H(5), 0)], precoMin: 0.5 });
  assert.deepEqual(semCi.ci, { minutos_jobs: null, minutos_equiv_standard2: null, custo_usd: null });
  const comCi = calcular({ lote: 'lote-x', merges, provas: [prova('origin/fix-1', H(5), 0, { ci: [{ minutos_jobs: 3, minutos_equiv_standard2: 3 }] })] });
  assert.deepEqual(comCi.ci, { minutos_jobs: 3, minutos_equiv_standard2: 3, custo_usd: null });
});

test('a tabela de defeitos do velocidade.md entra pelo número do ticket; sem ela, «sem dados»', () => {
  const raiz = repo();
  try {
    writeFileSync(join(raiz, 'docs', 'agents', 'velocidade.md'), '# Velocidade\n\n| Ticket | Defeitos depois |\n|---|---|\n| fix #1 | 1 (#9) |\n| fix #2 | 0 |\n');
    assert.equal(correr('lote-x', { raiz, provas: [], escrever: false }).change_fail_rate_depois_pct, 50);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('a linha de base só aparece quando a configuração a dá (dora.linha_de_base): nenhum número do projeto anterior no Forge', () => {
  const m = calcular({ lote: 'lote-x', merges: [], provas: [] });
  assert.doesNotMatch(renderSecao(m), /^> /m);
  assert.doesNotMatch(renderSecao(m), /193 min|mediana 193|60 %/);
  assert.match(renderSecao(m, { linhaDeBase: 'Linha de base (medida a 01/12): x' }), /^> Linha de base \(medida a 01\/12\): x$/m);
  const raiz = repo({ config: { dora: { linha_de_base: 'Linha de base medida: y' } } });
  try {
    correr('lote-x', { raiz, provas: [] });
    assert.match(readFileSync(join(raiz, 'docs', 'agents', 'velocidade.md'), 'utf8'), /^> Linha de base medida: y$/m);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('configuração: outra principal e outro prefixo de lote, outros caminhos (pastas criadas) e o preço do minuto', () => {
  const raiz = repo({ principal: 'trunk', lote: 'sprint-7', config: { ramos: { principal: 'trunk', prefixo_lote: 'sprint-' }, dora: { velocidade: 'notas/vel.md', pasta: 'notas/dora', preco_min_usd: 0.25 } } });
  try {
    const provas = [prova('origin/fix-1', H(5), 0, { destino: 'sprint-7', ci: [{ minutos_jobs: 4 }] }), prova('origin/trunk', H(6), 1, { destino: 'sprint-7' })];
    const m = correr('sprint-7', { raiz, provas });
    assert.equal(m.tickets, 2);
    assert.equal(m.lead_time.lancado_a_main_mediana_ms, 7.5 * 3600000);
    assert.equal(m.merge_verificado.provas, 1, 'a junção da principal não é uma prova de ticket');
    assert.equal(m.ci.custo_usd, 1);
    assert.match(readFileSync(join(raiz, 'notas', 'vel.md'), 'utf8'), /## DORA: sprint-7/);
    assert.equal(JSON.parse(readFileSync(join(raiz, 'notas', 'dora', 'sprint-7.json'), 'utf8')).lote, 'sprint-7');
    assert.equal(eTicketDe({ principal: 'trunk', prefixo_lote: 'sprint-' })('origin/main'), true, 'main não é a principal aqui');
    assert.equal(eTicketDe(ramos)('origin/main-velha'), true);
    assert.equal(eTicketDe(ramos)('refs/heads/lote-1'), false);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('modo direto: não há lotes, correr recusa (SemLotes) e nada se escreve', () => {
  const raiz = repo({ config: { modo: 'direto' } });
  try {
    assert.throws(() => correr('lote-x', { raiz, provas: [] }), SemLotes);
    assert.equal(readFileSync(join(raiz, 'docs', 'agents', 'velocidade.md'), 'utf8'), '# Velocidade\n');
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('esquema: dora com os padrões; caminho absoluto, «..», velocidade sem .md e preço negativo recusados com a correção', () => {
  const base = { versao: 1, projeto: { nome: 't' }, perfil_stack: 't' };
  assert.deepEqual(validarConfig(base).dora, { velocidade: 'docs/agents/velocidade.md', pasta: 'docs/agents/dora', linha_de_base: null, preco_min_usd: null });
  for (const dora of [{ velocidade: '/abs/v.md' }, { velocidade: '../v.md' }, { velocidade: 'docs/v.txt' }, { pasta: 'C' + ':/dora' }, { pasta: 'a/../../b' }, { preco_min_usd: -1 }, { outro: 1 }]) {
    assert.throws(() => validarConfig({ ...base, dora }), (e) => e instanceof ErroConfig && /dora/.test(e.message), JSON.stringify(dora));
  }
});

test('uma só implementação: o mv-grupo (P12) usa o colherProvas e a janelaMovel do dora; a política dele, sem eTicket, conta todas as provas', () => {
  assert.equal(grupo.colherProvas, colherProvas);
  assert.equal(grupo.janelaMovel, janelaMovel);
  const ps = [prova('origin/fix-1', H(1), 1), prova('origin/main', H(2), 1), prova('origin/lote-x', H(3), 0)];
  assert.deepEqual(janelaMovel(ps), { janela: 10, provas: 1, falhas: 1, taxa_falha_pct: 100 }, 'no dora, só as provas de ticket');
  assert.equal(janelaMovel(ps, 20, () => true).provas, 3);
  assert.equal(grupo.politica(ps).provas, 3);
});

// ---- a lacuna do fast-forward (P15b; igual no projeto anterior): um ticket juntado sem commit de merge reconhece-se pela prova verde cujo commit verificado é a ponta dele ----
test('fast-forward: o ticket juntado por avanço direto conta (lançado/entregue pelos commits dele, no lote = a hora da prova); uma prova de ensaio que não chegou ao lote não conta', () => {
  const raiz = repo({ naPrincipal: false });
  const g = (data, ...a) => { const r = spawnSync('git', ['-C', raiz, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: data, GIT_COMMITTER_DATE: data } }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  try {
    const antes = g(H(10), 'rev-parse', 'lote-x');
    g(H(10), 'checkout', '-q', '-b', 'fix-3', 'lote-x');
    writeFileSync(join(raiz, 'f3.txt'), 'a'); g(H(10), 'add', '-A'); g(H(10), 'commit', '-q', '-m', 'inicio 3');
    writeFileSync(join(raiz, 'f3.txt'), 'b'); g(H(11), 'add', '-A'); g(H(11), 'commit', '-q', '-m', 'fim 3');
    const ponta3 = g(H(11), 'rev-parse', 'HEAD');
    g(H(12), 'checkout', '-q', 'lote-x'); g(H(12), 'merge', '-q', '--ff-only', 'fix-3'); // o merge verificado com --aplicar: avanço direto, sem commit de merge
    g(H(13), 'checkout', '-q', '-b', 'fix-4', 'lote-x'); writeFileSync(join(raiz, 'f4.txt'), 'a'); g(H(13), 'add', '-A'); g(H(13), 'commit', '-q', '-m', 'ensaio 4');
    const ponta4 = g(H(13), 'rev-parse', 'HEAD');
    const ff = (origem, oSha, dSha, quando) => prova(origem, quando, 0, { origem_sha: oSha, destino_sha: dSha, commit_verificado: oSha });
    const provas = [ff('origin/fix-3', ponta3, antes, H(12)), ff('origin/fix-4', ponta4, ponta3, H(14))];
    const m = colherMerges(raiz, 'lote-x', ramos, provas);
    assert.deepEqual(m.map((x) => x.ticket), ['fix-1', 'fix-2', 'fix-3'], 'o fix-4 (ensaio, fora do lote) não conta');
    const f3 = m.find((x) => x.ticket === 'fix-3');
    assert.deepEqual([f3.lancado, f3.entregue, f3.noLote, f3.fast_forward].map((v) => (typeof v === 'string' ? v.replace(/\+00:00$|Z$|\.000Z$/, '') : v)), ['2026-12-01T10:00:00', '2026-12-01T11:00:00', '2026-12-01T12:00:00', true]);
    assert.equal(colherMerges(raiz, 'lote-x', ramos, [{ ...provas[0], commit_verificado: 'f'.repeat(40) }]).length, 2, 'um merge verdadeiro (commit verificado ≠ ponta) vem do git, não da prova');
    assert.equal(correr('lote-x', { raiz, provas, escrever: false }).tickets, 3);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});