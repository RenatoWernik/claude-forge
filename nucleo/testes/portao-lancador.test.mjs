// O lançador do portão com o processo real (ADR-0013; critério 1 do P07): `node forge/portao/portao-forge.mjs` com o JSON do PreToolUse no stdin, num
// projeto temporário com o portão copiado para forge/portao/. Casos: cópia em uso, só a do repositório, nenhuma, motor que não carrega (erro de sintaxe,
// sem decide, regras do perfil que não carregam), regra do perfil que rebenta (0) e que rebenta marcada «bloqueia em erro» (2), JSON partido (0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORTAO = join(dirname(fileURLToPath(import.meta.url)), '..', 'portao');
const LANCADOR = 'portao-forge.mjs';

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'fv2-portao-'));
  cpSync(PORTAO, join(raiz, 'forge', 'portao'), { recursive: true });
  return raiz;
}
const corre = (raiz, command, input) => spawnSync(process.execPath, [join(raiz, 'forge', 'portao', LANCADOR)],
  { input: input ?? JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: raiz }), encoding: 'utf8', windowsHide: true });
const escreve = (f, texto) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, texto); };

test('o nome do lançador cala o portão global da máquina (o kit procura portao-(?!global)…mjs no settings.json)', () => {
  assert.match(LANCADOR, /portao-(?!global)[\w-]+\.mjs/);
});

test('só a cópia do repositório: um comando barrado sai com 2 e a correção; um permitido com 0; JSON partido com 0', (t) => {
  const raiz = projeto(); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  let r = corre(raiz, 'taskkill /IM node.exe /F');
  assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /portão: não mate processos pelo nome/);
  r = corre(raiz, 'ls');
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stderr, '');
  r = corre(raiz, null, '{ partido');
  assert.equal(r.status, 0, r.stderr);
});

test('a cópia em uso (.forge/hooks/portao/) manda sobre a do repositório', (t) => {
  const raiz = projeto(); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  escreve(join(raiz, '.forge', 'hooks', 'portao', 'portao.mjs'), "export const decide = (e) => 'portão em uso: ' + e.tool_input.command;\n");
  const r = corre(raiz, 'ls');
  assert.equal(r.status, 2); assert.match(r.stderr, /^portão em uso: ls/);
});

test('nenhum motor, motor com erro de sintaxe, sem decide, ou regras do perfil que não carregam: sai 2 com «portão em falta: corra forge sync-hooks»', (t) => {
  const casos = {
    nenhum: (raiz) => rmSync(join(raiz, 'forge', 'portao', 'portao.mjs')),
    sintaxe: (raiz) => escreve(join(raiz, '.forge', 'hooks', 'portao', 'portao.mjs'), 'export const decide = (=> ;\n'),
    'sem decide': (raiz) => escreve(join(raiz, '.forge', 'hooks', 'portao', 'portao.mjs'), 'export const outra = 1;\n'),
    'perfil partido': (raiz) => {
      escreve(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'falso' }));
      escreve(join(raiz, 'forge', 'perfis', 'falso', 'perfil.json'), JSON.stringify({ versao: 1, nome: 'falso', suites: 's.json', mapa: 'm.json', portao: 'nao-existe.mjs' }));
    },
  };
  for (const [nome, estraga] of Object.entries(casos)) {
    const raiz = projeto(); t.after(() => rmSync(raiz, { recursive: true, force: true }));
    estraga(raiz);
    const r = corre(raiz, 'ls');
    assert.equal(r.status, 2, `${nome}: ${r.stderr}`);
    assert.match(r.stderr, /^portão em falta: corra forge sync-hooks/, nome);
  }
});

test('uma regra (do perfil) que rebenta deixa passar; marcada «bloqueiaEmErro» barra; a regra do perfil que acerta barra', (t) => {
  const raiz = projeto(); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  escreve(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'falso' }));
  escreve(join(raiz, 'forge', 'perfis', 'falso', 'perfil.json'), JSON.stringify({ versao: 1, nome: 'falso', suites: 's.json', mapa: 'm.json', portao: 'portao.mjs' }));
  const regras = (marca) => `export const REGRAS = [{ nome: 'rebenta', ${marca ? 'bloqueiaEmErro: true, ' : ''}testa: (s) => { if (s.startsWith('rebenta')) throw new Error('bug'); return false; }, msg: 'x' },
    { nome: 'docker-run-pg', testa: (s) => /^docker\\s+run\\b/.test(s) && /postgres/.test(s), msg: 'perfil: use o compose' }];\n`;
  escreve(join(raiz, 'forge', 'perfis', 'falso', 'portao.mjs'), regras(false));
  assert.equal(corre(raiz, 'rebenta agora').status, 0);
  let r = corre(raiz, 'docker run -d postgres:17');
  assert.equal(r.status, 2); assert.match(r.stderr, /perfil: use o compose/);
  escreve(join(raiz, 'forge', 'perfis', 'falso', 'portao.mjs'), regras(true));
  r = corre(raiz, 'rebenta agora');
  assert.equal(r.status, 2); assert.match(r.stderr, /a regra rebenta não correu \(bug\)/);
  assert.equal(basename(raiz).startsWith('fv2-portao-'), true);
});

test('o lançador lê o forge.config.json do projeto: o checkpoint do orquestrador e o prefixo dos lotes que a configuração nomeia', (t) => {
  const raiz = projeto(); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  escreve(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'nenhum', orquestrador: { nome: 'chefe' }, ramos: { prefixo_lote: 'onda-' } }));
  const edita = (file_path) => corre(raiz, null, JSON.stringify({ tool_name: 'Edit', tool_input: { file_path }, cwd: raiz })).status;
  assert.equal(edita('.checkpoints/chefe.md'), 2);
  assert.equal(edita('.checkpoints/orquestrador.md'), 0);
  spawnSync('git', ['-C', raiz, 'init', '-q', '-b', 'onda-3'], { windowsHide: true });
  const r = corre(raiz, 'git merge x');
  assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /direto num ramo `onda-\*`/);
  spawnSync('git', ['-C', raiz, 'checkout', '-q', '-b', 'lote-3'], { windowsHide: true });
  assert.equal(corre(raiz, 'git merge x').status, 0);
});
