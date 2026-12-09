// Testes do verificador de específicos do SC. As linhas barradas montam-se por partes, para este ficheiro passar no próprio verificador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, verificarTexto, TERMOS } from '../verificar-especificos.mjs';

const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const j = (...p) => p.join('');

// Corpus: linha → termo esperado.
const BARRADAS = [
  [j('const agente = "Jar', 'vis";'), 'assistente-do-sc'],
  [j('os Open', 'Bots correm'), 'bots-do-sc'],
  [j('dentro do Man', 'dato aprovado'), 'mandato'],
  [j('a Senti', 'nela pára tudo'), 'vigia-do-sc'],
  [j('process.env.AD', 'S_LIVE'), 'variavel-ADS'],
  [j('const c = process.env.AD', 'S_TEST_CONTAINER;'), 'variavel-ADS'],
  [j('docker compose -p ads', '-teste-wt1 up'), j('compose-ads', '-teste')],
  [j('pasta ads', '-claude/cache'), 'pasta-do-projeto-de-origem'],
  [j('o repositório Ads', '_Claude'), 'pasta-do-projeto-de-origem'],
  [j('cd plat', 'form/backend && pytest'), 'caminho-platform'],
  [j('node plat', 'form/scripts/executor.mjs'), 'caminho-platform'],
  [j('tools', '/ghp issue view 1'), 'tools-ghp'],
  [j('.checkpoints/orquestrador', '-sc-retoma.md'), 'checkpoint-do-sc'],
  [j('brain', '/00-inbox/links.md'), 'cerebro-do-sc'],
  // Caso de origem (A2 da auditoria pública): linhas da antiga fixture do floor-guard copiada de um commit do SC (o diff do prompt do agente que escolhe preços),
  // com `platform/` renomeado para `projeto/`; o verificador dava 0 porque nenhum termo apanhava a estratégia de produto e de preço.
  [j('19 a 29 ', '€ com ', 'IVA'), 'preco-com-iva'],
  [j('um preço de entrada em euros com ', 'IVA incluído'), 'preco-com-iva'],
  [j('com o preço com ', 'IVA que o bot escolhe'), 'preco-com-iva'],
  [j('**Fábrica de pro', 'dutos (v1)**:'), 'fabrica-de-produtos'],
  [j('from app.estra', 'tega import x'), 'estratega-do-sc'],
  [j('# Estratega de cria', 'tivos (método v1)'), 'estratega-do-sc'],
  [j('diff --git a/projeto/backend/app/agentes', '_api/router.py b/projeto/backend/app/agentes', '_api/router.py'), 'backend-do-sc'],
  [j('--- a/projeto/backend/app/fabri', 'ca/criador.py'), 'backend-do-sc'],
];

const PERMITIDAS = [
  'forge/motor/executor.mjs --suites a,b',
  'process.env.FORGE_CACHE_DIR',
  '<prefixo>-teste-<worktree>',
  'o mandato do subagente é curto (minúscula, uso comum)',
  'gh issue view 1 --json title',
  'ADS Claude (nome do projeto de origem, com espaço, em texto)',
  'reads_count e ADSL, LOADS_OF e BADS_X',
  'a platform independente e o backend/',
  '.checkpoints/orquestrador.md',
  // controlos negativos dos termos do A2: o vocabulário neutro das fixtures sintéticas do floor-guard passa
  'a taxa de IVA vem da configuração do projeto',
  'Nunca sugiras um preço abaixo de 9,90.',
  'a fábrica de objetos dos testes (padrão factory)',
  'diff --git a/projeto/prompts/estratega/v2/sistema.md b/projeto/prompts/estratega/v2/sistema.md',
  "analisa({ mensagem: '', diff: movido }, { prompts: ['app/ia/**'] }) → app/ia/estratega/v2/sistema.md",
  'a estratégia de criativos do exemplo',
  'diff --git a/projeto/backend/app/servico.py b/projeto/backend/app/metodo/__init__.py',
  'projeto/backend/app/triagem/regras.py e from app.triagem import regras',
];

test('cada termo da lista fechada é apanhado (corpus de barradas)', () => {
  for (const [linha, termo] of BARRADAS) {
    assert.deepEqual(verificarTexto(linha).map((a) => a.termo), [termo], linha);
  }
  const cobertos = new Set(BARRADAS.map(([, t]) => t));
  for (const t of TERMOS) assert.ok(cobertos.has(t.id), `o termo ${t.id} não tem caso no corpus`);
});

test('linhas legítimas do Forge passam (corpus de permitidas)', () => {
  for (const linha of PERMITIDAS) assert.deepEqual(verificarTexto(linha), [], linha);
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'fv2-esp-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, windowsHide: true });
  return dir;
}

function corre(argv) {
  let out = '';
  let err = '';
  const codigo = main(argv, { escrever: (t) => (out += t), erro: (t) => (err += t) });
  return { codigo, out, err };
}

test('no repositório: docs/, PLANO.md e as perguntas ficam fora; o resto conta, com a correção na saída', () => {
  const dir = repo();
  try {
    const linha = BARRADAS[4][0];
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'origem.md'), linha + '\n');
    writeFileSync(join(dir, 'PLANO.md'), linha + '\n');
    writeFileSync(join(dir, 'perguntas-ao-responsavel.md'), linha + '\n');
    assert.equal(corre(['--raiz', dir]).codigo, 0);
    mkdirSync(join(dir, 'nucleo'), { recursive: true });
    writeFileSync(join(dir, 'nucleo', 'x.mjs'), 'ok\n' + linha + '\n');
    const r = corre(['--raiz', dir]);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /nucleo\/x\.mjs:2: variavel-ADS \(em vez disto: variável FORGE_\*/);
    mkdirSync(join(dir, 'outra', 'docs'), { recursive: true });
    rmSync(join(dir, 'nucleo'), { recursive: true });
    writeFileSync(join(dir, 'outra', 'docs', 'y.md'), linha + '\n');
    assert.equal(corre(['--raiz', dir]).codigo, 1, 'só a pasta docs/ da raiz fica fora');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('uso errado e pasta fora de um repositório saem com 2', () => {
  assert.equal(corre(['--x']).codigo, 2);
  assert.equal(corre(['--raiz']).codigo, 2);
  const dir = mkdtempSync(join(tmpdir(), 'fv2-esp-nao-git-'));
  try {
    assert.equal(corre(['--raiz', dir]).codigo, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('o próprio repositório do Forge v2 está limpo', () => {
  const r = corre(['--raiz', RAIZ_FORGE]);
  assert.equal(r.codigo, 0, r.out);
});
