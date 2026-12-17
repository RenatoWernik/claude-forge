// O executor lê o formato de cada suíte `comando` pelo perfil instalado (P19a, ADR-0020): `codigo` e `tap` são do núcleo; qualquer outro nome é uma
// declaração `resumo` do campo `formatos` do perfil. Os ganchos ligam-se pelos atributos do formato (`repetivel`, `relatorio`), nunca pelo nome.
// Oráculo: um perfil sintético com um formato neutro («bons/maus») e scripts falsos em node.
import './ambiente-executor.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as k from './apoio/executor-real.mjs';
import { limpo, registaRaiz } from './apoio/motor-robustez.mjs'; // R11/R8 (i): a limpeza do motor no fim de cada teste; o repo() regista a raiz

const PERFIL = JSON.stringify({
  versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa-suites.json',
  formatos: {
    conta: { tipo: 'resumo', modo: 'ultima', expressoes: ['(?<passados>\\d+) bons', '(?<falhados>\\d+) maus'], repetivel: true },
  },
});
const suite = (js, extra = {}) => ({ nome: 'conta', tipo: 'comando', formato: 'conta', limite_s: 60, comando: ['node', '-e', js], ...extra });
const resultado = (raiz) => { const p = join(raiz, '.forge', 'resultados'); return readdirSync(p).filter((f) => f.endsWith('.json')).map((f) => k.lerJson(join(p, f)))[0]; };
const corre = async (raiz, extra = {}) => { const p = k.lancaExecutor(raiz, k.ambiente(extra)); return { rc: await p.fim, saida: p.saida }; };
const repo = (nome, s, extra = {}) => registaRaiz(k.repo(nome, { 'forge/perfis/t/perfil.json': PERFIL, 'forge/suites.json': k.manifesto([s], extra) }));

test('um formato `resumo` do perfil conta passados e falhados do texto; saída 0 com «5 bons» é verde', limpo(async () => {
  const raiz = repo('verde', suite("console.log('5 bons, 0 maus')"));
  const r = await corre(raiz);
  assert.equal(r.rc, 0, r.saida);
  const u = resultado(raiz).unidades[0];
  assert.deepEqual([u.estado, u.pass, u.fail], ['pass', 5, 0]);
}));

test('vermelho ⇔ saída ≠ 0 ou falhados > 0: «4 bons, 1 maus» é fail; «5 bons» com saída 3 nunca é pass', limpo(async () => {
  let raiz = repo('maus', suite("console.log('4 bons, 1 maus'); process.exit(1)"));
  let r = await corre(raiz);
  assert.equal(r.rc, 1, r.saida);
  assert.deepEqual([resultado(raiz).unidades[0].estado, resultado(raiz).unidades[0].fail], ['fail', 1]);
  raiz = repo('saida3', suite("console.log('5 bons, 0 maus'); process.exit(3)"));
  r = await corre(raiz);
  assert.equal(r.rc, 1, r.saida);
  assert.notEqual(resultado(raiz).unidades[0].estado, 'pass');
}));

test('uma saída que o formato não lê é «erro» com «contagens: não lidas», mesmo com saída 0', limpo(async () => {
  const raiz = repo('ilegivel', suite("console.log('tudo bem')"));
  const r = await corre(raiz);
  assert.equal(r.rc, 1, r.saida);
  const u = resultado(raiz).unidades[0];
  assert.equal(u.estado, 'erro');
  assert.match(u.motivo, /contagens: não lidas/);
}));

test('um formato que o perfil não declara é erro de uso (saída 2) com a correção; sem perfil instalado, também', limpo(async () => {
  let raiz = repo('desconhecido', suite("console.log('1 bons')", { formato: 'junit' }));
  let r = await corre(raiz);
  assert.equal(r.rc, 2, r.saida);
  assert.match(r.saida, /suite conta: formato junit/);
  assert.match(r.saida, /formatos/);
  raiz = registaRaiz(k.repo('semperfil', { 'forge/suites.json': k.manifesto([suite("console.log('1 bons')")]) }));
  k.git(raiz, 'rm', '-rq', 'forge/perfis');
  k.git(raiz, 'commit', '-qm', 'sem perfil');
  r = await corre(raiz);
  assert.equal(r.rc, 2, r.saida);
  assert.match(r.saida, /formato conta/);
}));

test('o repetidor liga-se pelo atributo `repetivel` do formato (um nome qualquer), e FORGE_REPETIR=0 desliga-o', limpo(async () => {
  const REP = "console.log('forge-repetir: flaky novo (#7) tentativa=2: a::b'); console.log('3 bons');\n";
  const fazer = (nome) => registaRaiz(k.repo(nome, { 'forge/perfis/t/perfil.json': PERFIL, 'forge/suites.json': k.manifesto([suite("console.log('2 bons')")], { repetidor: 'forge/rep.mjs' }), 'forge/rep.mjs': REP }));
  let raiz = fazer('rep');
  let r = await corre(raiz);
  assert.equal(r.rc, 0, r.saida);
  let u = resultado(raiz).unidades[0];
  assert.equal(u.pass, 3);
  assert.deepEqual(u.flakies, [{ estado: 'novo', numero: '7', tentativa: 2, teste: 'a::b' }]);
  raiz = fazer('rep0');
  r = await corre(raiz, { FORGE_REPETIR: '0' });
  u = resultado(raiz).unidades[0];
  assert.equal(u.pass, 2, 'FORGE_REPETIR=0 corre o bloco direto');
}));
