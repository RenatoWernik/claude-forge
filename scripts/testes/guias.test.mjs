// P23 (critério 1): os guias do Forge (`guias/`).
// Oráculos fechados:
//   - os 5 guias da secção 3.1 do PLANO existem, e cada um dos 7 tópicos do critério tem a sua secção no guia certo (lista TOPICOS);
//   - cada script ou comando citado existe (o mesmo oráculo dos modelos de texto: forge/<x> → nucleo/<x>, `forge <comando>` → bin/forge.mjs);
//   - cada ligação relativa aponta para um ficheiro do repositório;
//   - nenhum termo proibido: os dois verificadores do repositório e a lista EXTRA (projeto de origem, pessoa, nomes de modelo…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RAIZ, citacoes, problemasDeCitacao, termosProibidos } from '../../nucleo/testes/apoio/oraculos-de-texto.mjs';

const GUIAS = join(RAIZ, 'guias');
const FICHEIROS = ['ferramentas.md', 'cloud-e-sandbox.md', 'evidencias-e-formularios.md', 'infraestrutura-e-escala.md', 'estrutura-de-pastas.md'];
const ler = (f) => readFileSync(join(GUIAS, f), 'utf8');
const seccoes = (f) => [...ler(f).matchAll(/^## (.+)$/gm)].map((m) => m[1]);

// os 7 tópicos do critério 1 do P23 → [guia, secção que o cobre]
const TOPICOS = [
  ['Playwright (MCP por omissão)', 'ferramentas.md', /^Playwright MCP \(por omissão\)$/],
  ['MCPs', 'ferramentas.md', /^MCPs$/],
  ['Chrome DevTools', 'ferramentas.md', /^Chrome DevTools$/],
  ['Claude in Chrome', 'ferramentas.md', /^Claude in Chrome$/],
  ['regras de cloud e de sandbox', 'cloud-e-sandbox.md', /^Contas reais e modo ao vivo$|^Ambientes isolados \(sandbox\)$/],
  ['infraestrutura e escalabilidade', 'infraestrutura-e-escala.md', /^Quando escalar$/],
  ['estrutura de pastas e do código', 'estrutura-de-pastas.md', /^Um projeto instalado$|^A forma do código$/],
];

test('os 5 guias existem, cada um com título, e o índice liga a todos', () => {
  const presentes = readdirSync(GUIAS).filter((f) => f.endsWith('.md') && f !== 'README.md').sort();
  assert.deepEqual(presentes, [...FICHEIROS].sort());
  for (const f of FICHEIROS) assert.match(ler(f), /^# \S/, `${f} sem título`);
  const indice = readFileSync(join(GUIAS, 'README.md'), 'utf8');
  for (const f of FICHEIROS) assert.ok(indice.includes(`](${f})`), `o README.md dos guias não liga a ${f}`);
});

test('cada tópico do critério 1 tem a sua secção no guia certo', () => {
  for (const [topico, f, re] of TOPICOS) assert.ok(seccoes(f).some((s) => re.test(s)), `${topico}: falta a secção em ${f} (tem: ${seccoes(f).join(' | ')})`);
  // as duas secções da cloud e as duas da estrutura existem (a regex aceita uma ou outra, a soma exige as duas)
  for (const [f, n] of [['cloud-e-sandbox.md', 2], ['estrutura-de-pastas.md', 2]]) {
    assert.equal(seccoes(f).filter((s) => TOPICOS.some(([, g, re]) => g === f && re.test(s))).length, n, f);
  }
});

test('cada script ou comando citado nos guias existe; os guias citam de facto o núcleo', () => {
  const todos = ['README.md', ...FICHEIROS];
  assert.deepEqual(todos.flatMap((f) => problemasDeCitacao(ler(f)).map((p) => `${f}: ${p}`)), []);
  const citados = new Set(todos.flatMap((f) => citacoes(ler(f)).forge));
  for (const s of ['motor/executor.mjs', 'formularios/pagina-local.mjs', 'hooks-git/segredos-no-commit.mjs', 'portao/portao.mjs']) assert.ok(citados.has(s), `nenhum guia cita forge/${s}`);
  // o oráculo apanha um script por portar (o guia não pode prometer o que não existe); o mv-ci, que servia de exemplo, chegou no P13
  assert.ok(problemasDeCitacao('`node forge/motor/script-por-portar.mjs a b`').length > 0);
});

test('cada ligação relativa dos guias aponta para um ficheiro do repositório', () => {
  const maus = [];
  for (const f of ['README.md', ...FICHEIROS]) {
    for (const [, alvo] of ler(f).matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(alvo)) continue;
      if (!existsSync(resolve(GUIAS, alvo))) maus.push(`${f}: ${alvo}`);
    }
  }
  assert.deepEqual(maus, []);
});

test('nenhum termo proibido nos guias (projeto de origem, pessoa, máquina, segredos, nomes de modelo)', () => {
  assert.deepEqual(['README.md', ...FICHEIROS].flatMap((f) => termosProibidos(ler(f)).map((a) => `${f}:${a}`)), []);
});

test('o exemplo de perguntas do guia dos formulários é aceite pela página local', async () => {
  const { validarPerguntas } = await import('../../nucleo/formularios/pagina-local.mjs');
  const bloco = ler('evidencias-e-formularios.md').match(/```json\r?\n([\s\S]*?)\r?\n```/);
  assert.ok(bloco, 'o guia não tem o exemplo em JSON');
  assert.doesNotThrow(() => validarPerguntas(JSON.parse(bloco[1].replace(/\r/g, ''))));
});
