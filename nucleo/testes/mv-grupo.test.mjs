// P12 (porta do mv-grupo-550 do projeto anterior, #550 e #612): piloto de grupos de 2–4 tickets numa só junção do merge verificado, DESLIGADO por omissão (ADR-0015).
// Repositório sintético (apoio/mv-repo.mjs) e o executor real sobre três suítes de node --test: sa e sb do frontend (web/), sc do backend (api/). O ticket t2
// traz `bad.mjs`, com o qual o teste da sa falha (NOVA FALHA: passa no destino, falha na junção); os outros não falham. «A sc correu uma vez» é uma contagem
// de marcas, nunca um tempo.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executa } from '../motor/executor.mjs';
import { custoEsperado, emGrupo, politica } from '../motor/mv-grupo.mjs';
import { MANIFESTO, emProcesso, repo as repoBase } from './apoio/mv-repo.mjs';
// R11: a limpeza do motor no fim de cada teste que lança o executor real (repo() regista a raiz e atira fora de um test('…', limpo(fn))).
// Os motores das worktrees descartáveis do merge verificado (<tmp>/mv-*) não se registam: morrem com a remoção dela (classe raiz apagada)
import { limpo, registaRaiz } from './apoio/motor-robustez.mjs';

const suite = (nome, grupo, ficheiro) => ({ nome, tipo: 'comando', grupo, formato: 'tap', limite_s: 60, comando: ['node', '--test', '--test-reporter=tap', ficheiro] });
const MANIFESTO_G = { ...MANIFESTO, suites: [suite('sa', 'frontend', 'web/lib/a.test.mjs'), suite('sb', 'frontend', 'web/lib/b.test.mjs'), suite('sc', 'backend', 'api/c.test.mjs')] };
const marca = (nome) => `import test from 'node:test';\nimport { appendFileSync } from 'node:fs';\ntest('${nome}', () => { appendFileSync(process.env.MV_MARCA, '${nome}\\n'); });\n`;
const testeA = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { appendFileSync, existsSync } from 'node:fs';\nimport { dirname, join } from 'node:path';\nimport { fileURLToPath } from 'node:url';\n`
  + `test('a', () => { appendFileSync(process.env.MV_MARCA, 'a\\n'); assert.ok(!existsSync(join(dirname(fileURLToPath(import.meta.url)), 'bad.mjs')), 'bad.mjs presente'); });\n`;

function repo() {
  const r = repoBase({ manifesto: MANIFESTO_G }), m = join(mkdtempSync(join(tmpdir(), 'mv-grupo-marca-')), 'marca.txt');
  registaRaiz(r.d);
  r.escreve('web/lib/a.test.mjs', testeA); r.escreve('web/lib/b.test.mjs', marca('b')); r.escreve('api/c.test.mjs', marca('c'));
  r.g('add', '.'); r.g('commit', '-q', '-m', 'suites');
  r.ramo('t1', () => r.escreve('web/lib/x1.mjs', 'export const x = 1;\n'));
  r.ramo('t2', () => r.escreve('web/lib/bad.mjs', 'export const bad = 1;\n'));
  r.ramo('t3', () => r.escreve('api/y3.py', 'y = 3\n'));
  r.ramo('t4', () => r.escreve('web/lib/x4.mjs', 'export const x = 4;\n'));
  r.g('checkout', '-q', 'base'); r.g('branch', 'destino', 'base');
  const pasta = join(r.d, '.forge', 'merge-verificado');
  const provaFalsa = (i, codigo) => { mkdirSync(pasta, { recursive: true }); writeFileSync(join(pasta, `h${i}.json`), JSON.stringify({ origem: { ref: `tk${i}` }, destino: { ref: 'destino' }, codigo, quando: `2026-12-0${1 + (i % 9)}T10:${String(i).padStart(2, '0')}:00Z`, suites: [], falhas: [] })); };
  return { ...r, m, provaFalsa,
    ran: () => (existsSync(m) ? readFileSync(m, 'utf8').split('\n').filter(Boolean) : []),
    noDestino: (t) => spawnSync('git', ['-C', r.d, 'merge-base', '--is-ancestor', t, 'destino'], { windowsHide: true }).status === 0,
    provas: () => readdirSync(pasta).filter((n) => /^[0-9a-f]{7}-[0-9a-f]{7}\.json$/.test(n)).map((n) => JSON.parse(readFileSync(join(pasta, n), 'utf8'))),
    limpa: () => { r.limpa(); rmSync(dirname(m), { recursive: true, force: true }); } };
}
const saudavel = (r, n = 10) => { for (let i = 0; i < n; i++) r.provaFalsa(i, 0); }; // histórico verde: a política liga o grupo
async function chama(r, args, opcoes = {}) {
  const antes = process.env.MV_MARCA;
  process.env.MV_MARCA = r.m;
  try { return await emProcesso(r, args, { executar: executa, ...opcoes }); } finally { if (antes === undefined) delete process.env.MV_MARCA; else process.env.MV_MARCA = antes; }
}
const conta = (xs, x) => xs.filter((y) => y === x).length;

// ---- desligado por omissão (o «Reprova» do P12) ----
test('desligado por omissão: sem --grupo o seam do grupo nunca é chamado; nenhum módulo do motor importa o grupo, o replay ou o patch-id (só o mv-seams, a pedido)', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    let chamadas = 0;
    const espiao = { MAX_GRUPO: 4, lerProvaDe: () => () => null, emGrupo: async () => { chamadas++; return 1; } };
    const o = await chama(r, ['t1', 'destino'], { seams: { grupo: espiao } });
    assert.equal(o.codigo, 0, o.texto);
    assert.equal(chamadas, 0, 'a corrida normal não passa pelo grupo');
  } finally { r.limpa(); }
  const motor = fileURLToPath(new URL('../motor/', import.meta.url));
  for (const f of readdirSync(motor).filter((n) => n.endsWith('.mjs'))) {
    assert.doesNotMatch(readFileSync(join(motor, f), 'utf8'), /^\s*import\b[^;]*['"]\.\/mv-(?:grupo|grupo-replay|patchid)\.mjs['"]/m, `${f} importa um piloto`);
  }
}));

test('desligado por omissão: num projeto sem provas que cheguem, --grupo corre um ticket por corrida (a taxa de falha não se mede)', limpo(async () => {
  const r = repo();
  try {
    const { codigo, texto } = await chama(r, ['--grupo', 't1,t3', 'destino']);
    assert.equal(codigo, 0, texto);
    assert.match(texto, /GRUPO DESLIGADO \(#550\): só 0 prova\(s\) na janela \(mínimo 5\)/);
    assert.equal(r.provas().length, 2, 'uma junção por ticket');
  } finally { r.limpa(); }
}));

// ---- o grupo ligado (histórico verde) ----
test('2 tickets verdes entram numa só junção, com uma só prova e um só veredito', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    const { codigo, texto } = await chama(r, ['--grupo', 't1,t3', 'destino', '--aplicar']);
    assert.equal(codigo, 0, texto);
    assert.match(texto, /GRUPO LIGADO/);
    assert.ok(r.noDestino('t1') && r.noDestino('t3'), 'os dois entraram');
    assert.equal(r.provas().length, 1, 'uma só junção');
    assert.equal(conta(r.ran(), 'a'), 1, 'cada suíte correu uma vez');
    assert.match(r.g('log', '--format=%s', 'destino'), /merge-verificado: t1 em destino/, 'um merge por ticket');
  } finally { r.limpa(); }
}));

test('3 tickets verdes entram numa só junção', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    const { codigo, texto } = await chama(r, ['--grupo', 't1,t3,t4', 'destino', '--aplicar']);
    assert.equal(codigo, 0, texto);
    assert.ok(['t1', 't3', 't4'].every((t) => r.noDestino(t)));
    assert.equal(r.provas().length, 1);
  } finally { r.limpa(); }
}));

test('um grupo de 3 com um culpado: o culpado é identificado, os outros 2 entram, nunca um VERDE que esconde o vermelho; a sc não repete', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    const { codigo, texto } = await chama(r, ['--grupo', 't1,t2,t3', 'destino', '--aplicar', '--sem-fail-fast']);
    assert.equal(codigo, 1, texto);
    assert.match(texto, /CULPADO t2: reprova sozinho; NOVA FALHA sa::a/);
    assert.doesNotMatch(texto, /CULPADO t[13]/);
    assert.ok(r.noDestino('t1') && r.noDestino('t3') && !r.noDestino('t2'), 'entraram t1 e t3; o t2 ficou fora');
    const provas = r.provas();
    assert.ok(provas.some((p) => p.codigo === 1 && p.origem.ref.startsWith('refs/mv-grupo/')), 'a corrida do grupo ficou reprovada na prova');
    assert.ok(provas.filter((p) => p.codigo === 0).length >= 1, 'o que entrou passou por uma corrida verde que o inclui');
    // a sc (backend) passou na corrida do grupo e os ficheiros retirados (do frontend) não a afetam: a sub-corrida do t3 não a repete
    assert.ok(provas.some((p) => (p.reaproveitadas ?? []).includes('sc')), 'a sc foi reaproveitada');
    assert.match(texto, /REAPROVEITADAS \(#550\)/);
    assert.equal(r.g('for-each-ref', 'refs/mv-grupo'), '', 'os refs do grupo apagam-se');
  } finally { r.limpa(); }
}));

test('sem --aplicar o grupo é um ensaio: o destino não muda e o culpado vem à mesma', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    const antes = r.g('rev-parse', 'destino'), { codigo, texto } = await chama(r, ['--grupo', 't2,t4', 'destino']);
    assert.equal(codigo, 1, texto);
    assert.match(texto, /CULPADO t2/);
    assert.equal(r.g('rev-parse', 'destino'), antes);
  } finally { r.limpa(); }
}));

test('a política lê a taxa da janela móvel das provas de ticket: 9 % agrupa, 11 % corre um a um; sem provas que cheguem, um a um; lotes e principal não contam', () => {
  const hist = (k, n, origem = (i) => `tk${i}`) => Array.from({ length: n }, (_, i) => ({ origem: origem(i), destino: 'lote-x', quando: `2026-12-01T10:${String(i % 60).padStart(2, '0')}:${String(Math.floor(i / 60)).padStart(2, '0')}Z`, codigo: i < k ? 1 : 0 }));
  assert.deepEqual([politica(hist(9, 100), { janela: 100 }).modo, politica(hist(11, 100), { janela: 100 }).modo], ['grupo', 'um']);
  assert.equal(politica(hist(3, 4)).modo, 'um', 'poucas provas: a taxa não se mede');
  assert.equal(politica(hist(3, 10), { janela: 10 }).modo, 'um', '30 %: corre um a um');
  const eTicket = (o) => !/^(?:origin\/)?(?:principal|lote-)/.test(o);
  const misto = [...hist(0, 10), ...hist(10, 10, (i) => (i % 2 ? 'lote-x' : 'principal')).map((p) => ({ ...p, quando: p.quando.replace('10:', '11:') }))];
  assert.equal(politica(misto, { eTicket }).modo, 'grupo', 'as 10 recusas de lote → principal não contam como provas de ticket');
  assert.equal(politica(misto).modo, 'um', 'sem o eTicket contariam');
});

test('com a taxa acima do limiar o --grupo corre um ticket por corrida, sem decisão manual', limpo(async () => {
  const r = repo();
  try {
    for (let i = 0; i < 10; i++) r.provaFalsa(i, i < 4 ? 1 : 0);
    const { codigo, texto } = await chama(r, ['--grupo', 't1,t3', 'destino', '--aplicar']);
    assert.equal(codigo, 0, texto);
    assert.match(texto, /GRUPO DESLIGADO \(#550\): taxa de falha 40 %/);
    assert.ok(r.noDestino('t1') && r.noDestino('t3'));
    assert.equal(r.provas().filter((p) => p.origem.ref === 't1' || p.origem.ref === 't3').length, 2, 'duas junções, uma por ticket');
  } finally { r.limpa(); }
}));

test('o conflito de um ticket tira só esse ticket do grupo', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    r.ramo('t5', () => r.escreve('web/lib/x1.mjs', 'export const x = 5;\n')); r.g('checkout', '-q', 'base');
    const { codigo, texto } = await chama(r, ['--grupo', 't1,t5,t3', 'destino', '--aplicar']);
    assert.equal(codigo, 1, texto);
    assert.match(texto, /CONFLITO t5/);
    assert.ok(r.noDestino('t1') && r.noDestino('t3') && !r.noDestino('t5'));
  } finally { r.limpa(); }
}));

test('uso: 1 ou 5 tickets, repetidos, ou com --lote-pronto recusam', limpo(async () => {
  const r = repo();
  try {
    for (const lista of ['t1', 't1,t2,t3,t4,t1', 't1,t1']) await assert.rejects(() => chama(r, ['--grupo', lista, 'destino']), /--grupo: 2 a 4 tickets/);
    await assert.rejects(() => chama(r, ['--grupo', 't1,t3', 'destino', '--aplicar', '--lote-pronto']), /lote/);
  } finally { r.limpa(); }
}));

test('o custo esperado da bisseção: a 10 % de falhas o grupo poupa corridas; a 30 % já não poupa', () => {
  assert.equal(custoEsperado(1, 0.3), 1);
  assert.ok(Math.abs(custoEsperado(2, 0.1) - 1.38) < 1e-9);
  assert.ok(custoEsperado(4, 0.1) < 2, `4 tickets a 10 %: ${custoEsperado(4, 0.1)} corridas contra 4`);
  assert.ok(custoEsperado(2, 0.3) > 2, `2 tickets a 30 %: ${custoEsperado(2, 0.3)} corridas contra 2`);
  assert.ok(custoEsperado(4, 0.3) > 4, `4 tickets a 30 %: ${custoEsperado(4, 0.3)} corridas contra 4`);
});

// projeto anterior #612 (1): com a entrega E2E (seam do P15) ligada, cada ticket do grupo passa o pré-check sozinho e a junção do grupo (refs/mv-grupo/*) não o repete
test('com a entrega E2E ligada (falso do seam), um grupo de 2 tickets entra; um ticket sem a entrega é recusado à entrada e o outro segue', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    r.comOrigin('destino'); r.g('branch', 'lote-e', 'destino');
    for (const [n, f] of [['e1', 'api/e1.py'], ['e2', 'api/e2.py'], ['e3', 'api/e3.py']]) r.ramo(n, () => r.escreve(f, `${n}\n`), 'lote-e');
    r.g('checkout', '-q', 'base');
    const pedidos = [];
    const entrega = { exige: (raiz, o) => { pedidos.push(o.origem); return o.origem === 'e3' ? ['falta o registo da entrega'] : []; } };
    const { codigo, texto } = await chama(r, ['--grupo', 'e1,e2', 'lote-e', '--aplicar'], { seams: { entrega } });
    assert.equal(codigo, 0, texto);
    assert.match(texto, /GRUPO LIGADO/);
    assert.deepEqual(pedidos, ['e1', 'e2'], 'só os tickets, cada um sozinho; nunca a junção do grupo');
    assert.equal(r.g('merge-base', '--is-ancestor', 'e1', 'lote-e'), ''); assert.equal(r.g('merge-base', '--is-ancestor', 'e2', 'lote-e'), '');
    const semRegisto = await chama(r, ['--grupo', 'e3,e1', 'lote-e'], { seams: { entrega } });
    assert.equal(semRegisto.codigo, 1, semRegisto.texto);
    assert.match(semRegisto.texto, /RECUSADO À ENTRADA e3: .*entrega E2E/);
  } finally { r.limpa(); }
}));

// projeto anterior #612 (2) e (3): o emGrupo com um `verificar` falso (o git é real; as suítes não): o grupo de 3 reprova, a 1.ª metade e a 2.ª passam
async function bisseta(r, { aoPrimeiro = () => {}, intermitencia = () => {}, aplicar = true } = {}) {
  const extras = [], linhas = [];
  const verificar = async (ref, extra = {}) => { extras.push({ ref, extra }); if (ref.startsWith('refs/mv-grupo/') && extras.length === 1) return 1; if (extras.length === 2) aoPrimeiro(); return 0; };
  const prova = { suites: ['sa', 'sb'], falhas: [{ classe: 'nova', id: 'sa::a', suite: 'sa' }], nao_corridas: [] };
  const codigo = await emGrupo({ raiz: r.d, destino: 'destino', tickets: ['t1', 't2', 't3'], aplicar }, { verificar, saida: (l) => linhas.push(l), lerProva: () => ({ ...prova }), intermitencia });
  return { codigo, extras, texto: linhas.join('\n') };
}

test('a 2.ª metade da bisseção só reaproveita as suítes da corrida-mãe se o destino não ganhou mais nada; um ticket X que entrou entretanto obriga a correr tudo', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    const sem = await bisseta(r);
    assert.ok(sem.extras[1].extra.reaproveitar, 'destino quieto: a 1.ª metade reaproveita');
    assert.ok(sem.extras[2].extra.reaproveitar, 'destino quieto: a 2.ª metade reaproveita');
    const x = r.g('commit-tree', r.g('rev-parse', 'destino^{tree}'), '-p', 'destino', '-m', 'merge-verificado: X em destino');
    const com = await bisseta(r, { aoPrimeiro: () => r.g('update-ref', 'refs/heads/destino', x) });
    assert.ok(com.extras[1].extra.reaproveitar, 'a 1.ª metade ainda vê o destino da corrida-mãe');
    assert.equal(com.extras[2].extra.reaproveitar, undefined, 'a 2.ª: o destino ganhou X que a mãe não viu, corre tudo');
    assert.match(com.texto, /ganhou commits que a corrida-mãe não viu/);
  } finally { r.limpa(); }
}));

test('o grupo vermelho com as duas metades verdes regista os testes como flaky em vez de passar em silêncio; no ensaio não', limpo(async () => {
  const r = repo();
  try {
    saudavel(r);
    const vistos = [];
    const a = await bisseta(r, { intermitencia: (x) => vistos.push(x) });
    assert.equal(a.codigo, 0);
    assert.deepEqual(vistos, [{ ids: ['sa::a'], grupo: ['t1', 't2', 't3'] }]);
    const ensaio = [];
    const e = await bisseta(r, { aplicar: false, intermitencia: (x) => ensaio.push(x) });
    assert.equal(e.codigo, 1, 'o ensaio continua a recusar');
    assert.deepEqual(ensaio, [], 'no ensaio a 2.ª metade corre sem a 1.ª: pode ser uma interação real, não se regista flaky');
  } finally { r.limpa(); }
}));
