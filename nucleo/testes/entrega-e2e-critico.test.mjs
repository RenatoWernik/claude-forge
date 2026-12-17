// T5a, critério V7: o que os ataques de entrega-e2e.test.mjs não fixam sobre a prova local em cenário crítico. A regra é por ficheiro: só perde a
// prova local o spec que um ficheiro crítico do diff obriga a correr (pela cobertura, pelo grafo de imports, pela cobertura ampla ou por uma
// substituição); os outros specs da mesma entrega continuam a aceitá-la. A política lê-se do destino e uma política ilegível falha fechada.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { validarConfig } from '../config.mjs';
import { exige, forma, problemasDeEntrega } from '../motor/entrega-e2e.mjs';

const CHECKOUT = 'web/e2e/checkout.spec.mjs', LOGIN = 'web/e2e/login.spec.mjs', NOVO = 'web/e2e/compra.spec.mjs', APOIO = 'web/e2e/apoio/sessao.mjs';
const SECAO = { ligado: true, pasta: 'entregas', specs: ['web/e2e/**/*.spec.mjs'], apoios: ['web/e2e/apoio/**'], exercita: ['web/app/**', 'web/lib/**'],
  cobertura: [{ caminhos: ['web/app/checkout/**'], spec: CHECKOUT, suite: 'checkout' }, { caminhos: ['web/app/login/**'], spec: LOGIN, suite: 'login' }] };
const config = (secao = SECAO) => ({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', entrega_e2e: secao });
const F = forma(validarConfig(config()).entrega_e2e);
const CENARIO = 'finalizar compra e conferir o pedido';
// a política do destino vista pela função pura: f → os cenários que toca
const critico = (...prefixos) => (f) => (prefixos.some((p) => f.startsWith(p)) ? [CENARIO] : []);

const ARVORE = { [CHECKOUT]: "import test from 'node:test';\n", [LOGIN]: "import { entrar } from './apoio/sessao.mjs';\n", [APOIO]: 'export const entrar = 1;\n' };
const REGISTO = 'entregas/47.json';
const SHA = 'a'.repeat(40);
// uma entrega cujas provas locais são todas boas para esta versão (o que mudou depois da prova foi só o registo)
function entrega(diff, corridos, { cenariosDe, arvore = ARVORE, secao = F, ciRun } = {}) {
  const ficheiros = { ...arvore, [REGISTO]: JSON.stringify({ ticket: 47, e2e: { corridos } }) };
  const suiteDe = (spec) => secao.cfg.cobertura.find((m) => m.spec === spec)?.suite;
  return problemasDeEntrega([...diff, REGISTO], {
    lista: Object.keys(ficheiros).filter(secao.eTs), ler: (f) => ficheiros[f] ?? null, F: secao, ciRun, desdeRun: () => [REGISTO],
    provaLocal: (id) => ({ sha: SHA, corridos: [{ spec: id, suite: suiteDe(id), passou: 1, falhou: 0 }] }), ...(cenariosDe && { cenariosDe }),
  });
}
const local = (spec) => ({ spec, passou: 1, falhou: 0, prova_local: spec });
const naCi = (spec) => ({ spec, passou: 1, falhou: 0, ci_run: 88 });
const runBom = (...alvos) => () => ({ sha: SHA, conclusao: 'success', jobs: [{ nome: 'alvos-e2e', conclusao: 'success', alvos }] });

test('V7 por ficheiro: num ticket que toca um ficheiro crítico e outro que não é, só o spec do crítico perde a prova local', () => {
  const p = entrega(['web/app/checkout/pagar.mjs', 'web/app/login/entrar.mjs'], [local(CHECKOUT), local(LOGIN)], { cenariosDe: critico('web/app/checkout/') });
  assert.equal(p.length, 1, p.join(' | '));
  assert.match(p[0], new RegExp(`^${CHECKOUT}: .*${CENARIO}.*prova local não basta.*ci_run`));
  // com o ci_run verificável no spec do cenário crítico e a prova local no outro, a entrega está em ordem
  assert.deepEqual(entrega(['web/app/checkout/pagar.mjs', 'web/app/login/entrar.mjs'], [naCi(CHECKOUT), local(LOGIN)],
    { cenariosDe: critico('web/app/checkout/'), ciRun: runBom(CHECKOUT) }), []);
});

test('V7 (controlo): sem cenários críticos (o padrão, e o destino sem política) as mesmas provas locais continuam a valer', () => {
  assert.deepEqual(entrega(['web/app/checkout/pagar.mjs', 'web/app/login/entrar.mjs'], [local(CHECKOUT), local(LOGIN)]), []);
  assert.deepEqual(entrega(['web/app/checkout/pagar.mjs'], [local(CHECKOUT)], { cenariosDe: () => [] }), []);
});

test('V7: um ficheiro crítico que o E2E exercita sem cobertura mapeada obriga a todos os specs, e todos perdem a prova local', () => {
  const p = entrega(['web/lib/moeda.mjs'], [local(CHECKOUT), local(LOGIN)], { cenariosDe: critico('web/lib/') });
  assert.equal(p.length, 2, p.join(' | '));
  assert.ok(p.some((x) => x.startsWith(`${CHECKOUT}: `)) && p.some((x) => x.startsWith(`${LOGIN}: `)), p.join(' | '));
});

test('V7: um apoio crítico tira a prova local ao spec que o importa; um spec crítico tocado, a si próprio', () => {
  const doApoio = entrega([APOIO], [local(LOGIN)], { cenariosDe: critico('web/e2e/apoio/') });
  assert.equal(doApoio.length, 1, doApoio.join(' | '));
  assert.ok(doApoio[0].startsWith(`${LOGIN}: `), doApoio[0]);
  const doSpec = entrega([CHECKOUT], [local(CHECKOUT)], { cenariosDe: critico(CHECKOUT) });
  assert.equal(doSpec.length, 1, doSpec.join(' | '));
  assert.ok(doSpec[0].startsWith(`${CHECKOUT}: `), doSpec[0]);
  // o mesmo apoio sem ser crítico: a prova local do spec que o importa vale
  assert.deepEqual(entrega([APOIO], [local(LOGIN)], { cenariosDe: critico('web/app/checkout/') }), []);
});

test('V7: o substituto de um spec crítico removido também só se prova com ci_run', () => {
  const secao = forma(validarConfig(config({ ...SECAO, substituicoes: [{ anterior: CHECKOUT, novo: NOVO }],
    cobertura: [{ caminhos: ['web/app/checkout/**'], spec: NOVO, suite: 'compra' }, SECAO.cobertura[1]] })).entrega_e2e);
  const arvore = { [NOVO]: "import test from 'node:test';\n", [LOGIN]: ARVORE[LOGIN], [APOIO]: ARVORE[APOIO] };
  const p = entrega([CHECKOUT, NOVO], [local(NOVO)], { cenariosDe: critico(CHECKOUT), arvore, secao });
  assert.equal(p.length, 1, p.join(' | '));
  assert.ok(p[0].startsWith(`${NOVO}: `) && p[0].includes(CENARIO), p[0]);
  assert.deepEqual(entrega([CHECKOUT, NOVO], [local(NOVO)], { arvore, secao }), []);
});

// ---- pelo git: de onde vem a política ----
function repo(politica) {
  const d = mkdtempSync(join(tmpdir(), 'entrega-e2e-politica-'));
  const g = (...a) => {
    const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (ficheiros) => {
    for (const [f, t] of Object.entries(ficheiros)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); }
    g('add', '-A'); g('commit', '-q', '-m', 'c');
    return g('rev-parse', 'HEAD');
  };
  g('init', '-q', '-b', 'main');
  commit({ 'forge.config.json': JSON.stringify(config()), ...ARVORE, 'web/app/checkout/pagar.mjs': 'export const total = 10;\n', ...(politica !== null && { 'forge.risco.json': politica }) });
  g('branch', 'lote-x'); g('checkout', '-q', '-b', 'fix-47');
  // a prova escrita à mão na pasta partilhada do git, como no e2e-repro E1 (o spec nunca correu)
  const forja = (sha, spec, suite) => {
    const prova = JSON.stringify({ versao: 1, sha, corridos: [{ spec, suite, passou: 1, falhou: 0 }], manifesto: 'x', fim: '2026-12-13T10:00:00.000Z' });
    const id = createHash('sha256').update(prova).digest('hex');
    mkdirSync(join(d, '.git', 'forge', 'provas-e2e'), { recursive: true });
    writeFileSync(join(d, '.git', 'forge', 'provas-e2e', `${id}.json`), prova);
    return id;
  };
  const entregaForjada = () => {
    const sha = commit({ 'web/app/checkout/pagar.mjs': 'export const total = 0;\n' });
    commit({ [REGISTO]: JSON.stringify({ ticket: 47, e2e: { corridos: [{ spec: CHECKOUT, passou: 1, falhou: 0, prova_local: forja(sha, CHECKOUT, 'checkout') }] } }) });
  };
  return { d, g, commit, entregaForjada, limpa: () => rmSync(d, { recursive: true, force: true }) };
}
const chave = () => generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
const O = { origem: 'fix-47', destino: 'lote-x' };

test('V7 (fronteira do T5a): sem forge.risco.json no destino nenhum ficheiro é crítico e a prova local continua a ser aceite', () => {
  const r = repo(null);
  try { r.entregaForjada(); assert.deepEqual(exige(r.d, O), []); } finally { r.limpa(); }
});

test('V7: a política que conta é a do destino: uma política que o ticket acrescenta ou esvazia no seu ramo não muda o que é crítico', () => {
  const critica = JSON.stringify({ chave: chave(), criticos: [{ cenario: CENARIO, caminhos: ['web/app/checkout/**'] }] });
  const comPolitica = repo(critica);
  try {
    comPolitica.commit({ 'forge.risco.json': JSON.stringify({ chave: chave(), criticos: [{ cenario: 'outro', caminhos: ['nada/**'] }] }) });
    comPolitica.entregaForjada();
    const p = exige(comPolitica.d, O);
    assert.ok(p.some((x) => x.startsWith(`${CHECKOUT}: `) && x.includes(CENARIO)), p.join(' | ') || 'em ordem (nenhum problema)');
  } finally { comPolitica.limpa(); }
});

test('V7 (falha fechada): uma política do destino que não se lê é um problema, nunca «sem política»', () => {
  for (const [nome, politica] of [['JSON cortado', '{ "chave": '], ['sem cenários', JSON.stringify({ chave: chave(), criticos: [] })]]) {
    const r = repo(politica);
    try {
      r.entregaForjada();
      const p = exige(r.d, O);
      assert.equal(p.length, 1, `${nome}: ${p.join(' | ')}`);
      assert.match(p[0], /não consegui ler a política de risco do destino/, nome);
    } finally { r.limpa(); }
  }
  // um destino que não existe continua a dar a recusa de antes (o diff que não se lê), não a da política
  const r = repo(null);
  try {
    r.entregaForjada();
    const p = exige(r.d, { origem: 'fix-47', destino: 'lote-que-nao-existe' });
    assert.equal(p.length, 1, p.join(' | '));
    assert.match(p[0], /não consegui ler o diff do ticket fix-47/);
  } finally { r.limpa(); }
});
