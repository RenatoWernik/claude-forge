// O detetor de stack (P19c, critério 3; ADR-0020 decisão 4). Oráculo: o corpus nucleo/testes/fixtures/detetor/<caso>/, um esperado.json por
// caso (as propostas EXATAS: perfil, variante, pasta, evidências e avisos), contra o catálogo real perfis/stack/. Cada caso é copiado para uma
// pasta temporária fora de qualquer repositório (o `gitignore` do caso vira `.gitignore`) e, salvo `git: false`, ganha um `git init`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detetar } from '../detetor.mjs';
import { detetorPadrao, proposta, textoDaProposta } from '../../bin/forge.mjs';
import { gerarManifesto } from '../manifesto-gerado.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(AQUI, 'fixtures', 'detetor');
const CATALOGO = join(AQUI, '..', '..', 'perfis', 'stack');
const CASOS = readdirSync(CORPUS).sort();

// copia o caso sem o esperado.json; → a pasta temporária
function montarCaso(caso, { git = true } = {}) {
  const d = mkdtempSync(join(tmpdir(), `forge-detetor-${caso}-`));
  cpSync(join(CORPUS, caso), d, { recursive: true, filter: (f) => !f.endsWith('esperado.json') });
  if (existsSync(join(d, 'gitignore'))) renameSync(join(d, 'gitignore'), join(d, '.gitignore'));
  if (git) assert.equal(spawnSync('git', ['init', '-q', d], { windowsHide: true }).status, 0);
  return d;
}

test('o corpus tem pelo menos 24 casos, cada um com o seu esperado.json', () => {
  assert.ok(CASOS.length >= 24, `${CASOS.length} casos`);
  for (const c of CASOS) assert.ok(existsSync(join(CORPUS, c, 'esperado.json')), c);
});

for (const caso of CASOS) {
  test(`corpus do detetor: ${caso}`, () => {
    const esperado = JSON.parse(readFileSync(join(CORPUS, caso, 'esperado.json'), 'utf8'));
    const d = montarCaso(caso, { git: esperado.git !== false });
    try {
      const ilegiveis = new Set(esperado.ilegiveis ?? []);
      const lerFicheiro = ilegiveis.size
        ? (f) => { if (ilegiveis.has(f)) throw Object.assign(new Error('sem permissão'), { code: 'EACCES' }); return readFileSync(join(d, f), 'utf8'); }
        : undefined;
      assert.deepEqual(detetar(d, { catalogos: [CATALOGO], ...(lerFicheiro && { lerFicheiro }) }), esperado.propostas);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
}

test('o catálogo por omissão é o perfis/stack/ do Forge; uma pasta que não existe, um catálogo inexistente ou um perfil inválido nunca lançam', () => {
  const d = montarCaso('go');
  try {
    assert.deepEqual(detetar(d).map((x) => x.perfil), ['go']);
    assert.deepEqual(detetar(d, { catalogos: [join(d, 'nao-existe')] }).map((x) => [x.perfil, x.pasta]), [['generico', '.']]);
    const r = detetar(join(d, 'nao-existe'), { catalogos: [CATALOGO] });
    assert.equal(r.length, 1);
    assert.equal(r[0].perfil, 'generico');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// P19c-2: o intermédio do P19c-1 (o AVISO do doctor «{comandos.x} por resolver») saiu: o forge init gera o manifesto com os comandos da variante
// de cada pasta (oráculo: os comandos do catálogo, sem nenhum marcador por resolver).
test('critério 6: o seam do forge init carrega o detetor real e passa-lhe os catálogos do init; o manifesto gerado resolve os {comandos.x} pela variante de cada pasta', () => {
  assert.equal(detetorPadrao(), detetar);
  const d = montarCaso('monorepo-3-pastas');
  try {
    const p = proposta(d, { catalogos: [CATALOGO], env: {} });
    assert.deepEqual(p.perfis.map((x) => [x.perfil, x.variante, x.pasta]), [['go', 'go', 'api'], ['python', 'pip', 'scripts'], ['node-ts', 'npm', 'web']]);
    assert.match(textoDaProposta(p), /perfil de stack: node-ts \(variante npm\) em web — web\/package-lock\.json, web\/package\.json/);
    assert.deepEqual(proposta(d, { catalogos: [join(d, 'vazio')], env: {} }).perfis.map((x) => x.perfil), ['generico']);
    const doCatalogo = (n) => ({ dir: join(CATALOGO, n), perfil: JSON.parse(readFileSync(join(CATALOGO, n, 'perfil.json'), 'utf8')) });
    const g = gerarManifesto(p.perfis, doCatalogo, { raiz: d });
    const cmd = (n, v, k) => doCatalogo(n).perfil.comandos[v][k];
    assert.deepEqual(g.suites.suites.map((s) => [s.nome, s.grupo, s.pasta, s.comando]), [
      ['api-testes', 'api', 'api', cmd('go', 'go', 'testar')], ['scripts-testes', 'scripts', 'scripts', cmd('python', 'pip', 'testar')], ['web-testes', 'web', 'web', cmd('node-ts', 'npm', 'testar')],
    ]);
    assert.deepEqual(g.suites.prepara, [{ pasta: 'api', comando: cmd('go', 'go', 'instalar') }, { pasta: 'scripts', comando: cmd('python', 'pip', 'instalar') }, { pasta: 'web', comando: cmd('node-ts', 'npm', 'instalar') }]);
    assert.deepEqual(Object.entries(g.mapa.grupos).map(([k, v]) => [k, v.raiz]), [['api', 'api'], ['scripts', 'scripts'], ['web', 'web']]);
    assert.doesNotMatch(JSON.stringify(g), /\{comandos\./);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('profundidade: um marcador a mais de 4 pastas da raiz, ou dentro de uma pasta ignorada por um perfil, não conta', () => {
  const d = montarCaso('arvore-vazia');
  try {
    const poe = (f) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), '{}\n'); };
    for (const f of ['a/b/c/d/e/go.mod', 'node_modules/x/package.json', 'a/target/Cargo.toml']) poe(f);
    assert.deepEqual(detetar(d, { catalogos: [CATALOGO] }).map((x) => x.perfil), ['generico']);
    poe('a/b/c/d/go.mod');
    assert.deepEqual(detetar(d, { catalogos: [CATALOGO] }).map((x) => [x.perfil, x.pasta]), [['go', 'a/b/c/d']]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
