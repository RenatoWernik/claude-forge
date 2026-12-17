// Apoio dos testes do merge verificado (P10a): o repositório sintético dos testes do projeto anterior (merge-verificado*.test.mjs), com o layout de um projeto
// instalado: forge.config.json, forge/suites.json, forge/mapa-suites.json (versão 2: grupo frontend em web/, backend em api/) e um módulo com o seu
// teste em web/lib/. O executor e o git são os reais; as vagas e o disco vêm do ambiente-executor.mjs (importado pelo teste, primeiro).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeVerificado } from '../../motor/merge-verificado.mjs';
import { instalaPerfilNoRepo } from './perfil-de-teste.mjs';

export const SCRIPT = fileURLToPath(new URL('../../motor/merge-verificado.mjs', import.meta.url));
export const LISTA = 'forge/falhas-conhecidas.json';
export const MANIFESTO = {
  versao: 1, paralelo: 1, vagas_globais: 2, carga_sensivel: 1, orcamento_s: 120,
  suites: [{ nome: 'front', tipo: 'comando', grupo: 'frontend', formato: 'tap', limite_s: 60, comando: ['node', '--test', '--test-reporter=tap', 'web/lib/m.test.mjs'] }],
};
export const MAPA = { versao: 2, sempre: {}, grupos: { frontend: { raiz: 'web' }, backend: { raiz: 'api' } }, neutros: [], documentos: { pastas: ['docs'], ficheiros: [] } };
export const CMD = (...f) => ['node', '--test', '--test-reporter=tap', ...f.map((x) => `web/lib/${x}`)];
export const espera = (nome, v) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { versao } from './m.mjs';\ntest('${nome}', () => assert.equal(versao, ${v}));\n`;
export const comCorpo = (nome, corpo) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync, writeFileSync } from 'node:fs';\nimport { versao } from './m.mjs';\ntest('${nome}', () => { ${corpo} });\n`;
export const entradaDaLista = (teste, issue = '#999', motivo = 'catálogo em falta') => ({ teste, motivo, issue, dono: 'orquestrador', data: '2026-11-30' });
export const lista = (...falhas) => JSON.stringify({ versao: 1, falhas });

export function repo({ manifesto = MANIFESTO, config = {}, mapa = MAPA } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'mv-teste-'));
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  g('init', '-q', '-b', 'base');
  escreve('.gitignore', '.forge/\n');
  escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ...config }));
  escreve('forge/suites.json', JSON.stringify(manifesto, null, 2));
  escreve('forge/mapa-suites.json', JSON.stringify(mapa));
  escreve('web/lib/m.mjs', 'export const versao = 1;\n');
  escreve('web/lib/m.test.mjs', espera('versao um', 1));
  instalaPerfilNoRepo(d); // os formatos que o núcleo não nomeia (P19a)
  g('add', '.'); g('commit', '-q', '-m', 'base');
  const ramo = (nome, fn, de = 'base') => { g('checkout', '-q', '-b', nome, de); fn(); g('add', '.'); g('commit', '-q', '-m', nome); };
  const novoManifesto = (comando) => escreve('forge/suites.json', JSON.stringify({ ...manifesto, suites: [{ ...manifesto.suites[0], comando }] }, null, 2));
  const corre = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, '--raiz', d, '--sem-deps', ...args], { encoding: 'utf8', timeout: 240000, env: { ...process.env, ...env }, windowsHide: true });
  // o remoto `origin` é um repositório nu ao lado (o script faz fetch dele)
  const comOrigin = (de = 'base', principal = 'main') => { spawnSync('git', ['init', '-q', '--bare', `${d}-origin`], { windowsHide: true }); g('remote', 'add', 'origin', `${d}-origin`); g('push', '-q', 'origin', `${de}:${principal}`); g('fetch', '-q', 'origin'); };
  const limpa = () => { spawnSync('git', ['-C', d, 'worktree', 'prune'], { windowsHide: true }); for (const x of [d, `${d}-origin`]) rmSync(x, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); };
  return { d, g, escreve, ramo, novoManifesto, corre, comOrigin, limpa };
}

// lado-a muda o módulo; lado-b traz um teste que ainda espera a versão antiga: vermelho só na junção
export function juncaoVermelha(r, corpoB = espera('versao um (b)', 1)) {
  r.ramo('lado-a', () => { r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'); r.escreve('web/lib/m.test.mjs', espera('versao dois', 2)); });
  r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', corpoB); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); });
}

// o merge verificado no próprio processo (as funções injetáveis: isolar, registaFlaky, executar, gh, seams, preflight)
export async function emProcesso(r, args, opcoes = {}) {
  const linhas = [];
  const codigo = await mergeVerificado([...args, '--raiz', r.d, '--sem-deps'], { saida: (l) => linhas.push(l), registaFlaky: () => [], ...opcoes });
  return { codigo, texto: linhas.join('\n') };
}
// o mesmo, mas devolve também o erro (saídas 2, 4 e 5 são exceções em processo)
export const emProcessoOuErro = (r, args, opcoes) => emProcesso(r, args, opcoes).then((x) => ({ ...x, erro: null }), (erro) => ({ codigo: null, texto: '', erro }));

// um `gh` falso (um .mjs que o issuesVirarChecagem corre com o node) que diz que só a issue `n` tem o rótulo
export function ghFalso(dir, n) {
  const f = join(dir, 'gh-falso.mjs');
  writeFileSync(f, `console.log('[{"number":${n}}]');\n`);
  return f;
}
export const tabelaDoFecho = (n) => `| Achado | Uma checagem existente o apanharia? | Issue virar-checagem |\n|---|---|---|\n| R1 x | não | #${n} |\n`;
