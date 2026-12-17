// Skills, plugins e MCP por camada: o núcleo (a), o responsável (b) e os domínios fora (c).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig } from '../config.mjs';
import { NEUTRO, validarPerfil } from '../perfil.mjs';
import { lerSkillsNucleo, problemasDaLista, skillsDoProjeto } from '../skills.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXEMPLO_DIR = join(RAIZ, 'perfis', 'exemplo-responsavel');
const EXEMPLO = JSON.parse(readFileSync(join(EXEMPLO_DIR, 'responsavel.json'), 'utf8'));
const NUCLEO = lerSkillsNucleo();
const item = (extra) => ({ nome: 'x', tipo: 'skill', fonte: 'repo x', versao: '1.0.0', licenca: 'MIT', acao: 'conferir', ...extra });

test('a camada do núcleo valida e tem o processo D-0093 com versões fixadas e licenças conhecidas', () => {
  assert.deepEqual(NUCLEO.map((i) => i.nome).sort(), ['ai-memory', 'humanizer', 'mattpocock-skills', 'ponytail', 'spec-kit', 'specify-cli']);
  assert.equal(NUCLEO.find((i) => i.nome === 'humanizer').versao, '3.1.0', 'o humanizer fica na 3.1.0 (proíbe acrescentar factos)');
});

test('a lista do responsável junta-se à do núcleo, sem repetir nomes', () => {
  const todas = skillsDoProjeto(EXEMPLO, NUCLEO);
  assert.equal(new Set(todas.map((i) => i.nome)).size, todas.length);
  assert.equal(todas.filter((i) => i.camada === 'nucleo').length, NUCLEO.length);
  for (const n of ['explicar-com-exemplos', 'ui-ux-pro-max', 'hallmark', 'guia-de-design-local', 'grilling', 'playwright']) {
    assert.ok(todas.some((i) => i.nome === n && i.camada === 'responsavel'), n);
  }
  assert.deepEqual(skillsDoProjeto(NEUTRO, NUCLEO).map((i) => i.camada), NUCLEO.map(() => 'nucleo'), 'sem perfil, só o núcleo');
});

// Oráculo da camada (c): os nomes de famílias de domínio encontrados nesta máquina nunca aparecem nas camadas (a) e (b).
const DOMINIO = /meta-ads|google-ads|^ads$|ad-creative|^seo|marketing|copywriting|copy-editing|^offers?$|^pricing$|^hook-|shopify|^cro$|^emails$|pt-legal/;
test('nenhuma skill de domínio (marketing, anúncios, SEO, e-commerce) entra nas camadas', () => {
  for (const i of skillsDoProjeto(EXEMPLO, NUCLEO)) assert.doesNotMatch(i.nome, DOMINIO, i.nome);
  assert.throws(() => skillsDoProjeto({ skills_e_plugins: { responsavel: [item({ nome: 'campaign-meta-ads' })], dominios_fora: ['ads'] } }, NUCLEO), /domínio «ads»/);
});

test('política: instalar no projeto exige versão e licença conhecida; nomes únicos; nada da camada (a) repetido na (b)', () => {
  assert.match(problemasDaLista([item({ acao: 'instalar-no-projeto', versao: null })], 'l')[0], /exige versão fixada/);
  assert.match(problemasDaLista([item({ acao: 'instalar-no-projeto', licenca: 'por confirmar na fonte' })], 'l')[0], /licença conhecida/);
  assert.deepEqual(problemasDaLista([item({ licenca: 'por confirmar na fonte', versao: null })], 'l'), [], 'conferir aceita licença por confirmar');
  assert.match(problemasDaLista([item(), item()], 'l')[0], /nome repetido/);
  assert.throws(() => skillsDoProjeto({ skills_e_plugins: { responsavel: [item({ nome: 'ponytail' })] } }, NUCLEO), (e) => e instanceof ErroConfig && /já está na camada do núcleo/.test(e.message));
});

test('no perfil de exemplo, tudo o que tem licença por confirmar ou própria é só «conferir»', () => {
  for (const i of EXEMPLO.skills_e_plugins.responsavel) {
    if (/por confirmar|própria|do responsável|Elastic|Anthropic/.test(i.licenca)) assert.equal(i.acao, 'conferir', i.nome);
  }
});

test('o esquema do perfil aceita a secção skills_e_plugins e recusa um item mal formado', () => {
  assert.doesNotThrow(() => validarPerfil({ versao: 1, skills_e_plugins: EXEMPLO.skills_e_plugins }));
  assert.throws(() => validarPerfil({ versao: 1, skills_e_plugins: { responsavel: [{ nome: 'x', tipo: 'skill' }] } }), /responsavel\[0\]\.fonte: em falta/);
  assert.throws(() => validarPerfil({ versao: 1, skills_e_plugins: { responsavel: [item({ acao: 'instalar-no-utilizador' })] } }), /acao: devia ser um de/);
});

// Uma skill ou um plugin nomeia-se pelo nome; um MCP só pela referência de MCP (`mcp__<nome>`, `@<nome>/mcp`, «MCP do <nome>»), porque o nome
// de alguns é também o de uma ferramenta que o núcleo conhece por si (o formato `playwright` do executor conta o resumo do test runner).
const referencia = (i) => {
  const n = i.nome.replace(/[.]/g, '\\.');
  return i.tipo === 'mcp' ? new RegExp(`mcp__${n}|@${n}/mcp|MCP d[oa] ${n}`, 'i') : new RegExp(`(^|[^a-z0-9-])${n}([^a-z0-9-]|$)`, 'i');
};
test('o núcleo não nomeia nenhuma skill, plugin ou MCP da camada do responsável', () => {
  const itens = EXEMPLO.skills_e_plugins.responsavel;
  const ficheiros = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'testes' ? [] : ficheiros(join(d, e.name))) : [join(d, e.name)]));
  for (const f of ficheiros(join(RAIZ, 'nucleo'))) {
    const texto = readFileSync(f, 'utf8');
    for (const i of itens) assert.ok(!referencia(i).test(texto), `${f} nomeia «${i.nome}»`);
  }
});

test('a regra das referências: um MCP conta pela referência de MCP, não pelo nome da ferramenta', () => {
  const mcp = { nome: 'playwright', tipo: 'mcp' };
  assert.ok(!referencia(mcp).test("formato: 'playwright' conta o resumo do test runner"));
  assert.ok(referencia(mcp).test('use mcp__playwright__browser_navigate'));
  assert.ok(referencia(mcp).test('npx @playwright/mcp@latest'));
  assert.ok(referencia({ nome: 'hallmark', tipo: 'skill' }).test('corra a skill hallmark'));
});

test('o inventário mostra cada item das camadas (a) e (b)', () => {
  const inv = readFileSync(join(EXEMPLO_DIR, 'inventario-skills.md'), 'utf8');
  for (const i of [...NUCLEO, ...EXEMPLO.skills_e_plugins.responsavel]) assert.ok(inv.includes(i.nome), i.nome);
  for (const c of ['## (a)', '## (b)', '## (c)']) assert.ok(inv.includes(c), c);
});
