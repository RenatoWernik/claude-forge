// Testes do evals/prova-plugin.mjs (P25, critério 1): o plugin instalado pelo Claude Code numa pasta de configuração temporária,
// e o forge init --sim + forge doctor corridos a partir da cópia instalada, numa pasta nova. Aqui com o Claude Code falso
// (apoio/claude-falso.mjs); a corrida real é o job instalacao-* do forge.yml. Oráculos: as chamadas registadas pelo falso, a saída
// e o forge.config.json escrito na pasta nova.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROVA = fileURLToPath(new URL('../prova-plugin.mjs', import.meta.url));
const FALSO = fileURLToPath(new URL('./apoio/claude-falso.mjs', import.meta.url));

function corre(envExtra = {}) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-prova-plugin-'));
  const log = join(base, 'log.jsonl');
  const pasta = join(base, 'projeto');
  const env = { ...process.env, FORGE_CLAUDE: JSON.stringify([process.execPath, FALSO]), FALSO_LOG: log, ...envExtra };
  delete env.FORGE_RESPONSAVEL;
  const x = spawnSync(process.execPath, [PROVA, '--pasta', pasta], { env, encoding: 'utf8', windowsHide: true });
  const chamadas = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).args) : [];
  return { ...x, chamadas, pasta, limpar: () => rmSync(base, { recursive: true, force: true }) };
}

test('caminho feliz: valida, junta o marketplace, instala forge@forge e corre init --sim e doctor a partir da cópia instalada', () => {
  const x = corre();
  try {
    assert.equal(x.status, 0, x.stdout + x.stderr);
    assert.deepEqual(x.chamadas.map((a) => a.slice(0, 3).join(' ')), ['plugin validate ' + x.chamadas[0][2], 'plugin marketplace add', 'plugin install forge@forge', 'plugin list --json']);
    assert.deepEqual(x.chamadas[2], ['plugin', 'install', 'forge@forge', '--scope', 'user']);
    const config = JSON.parse(readFileSync(join(x.pasta, 'forge.config.json'), 'utf8'));
    assert.equal(config.perfil_stack, 'generico'); // pasta nova sem stack: o detetor propõe o generico e o --sim aceita
    assert.match(x.stdout, /^ok init --sim \(saída 0\)$/m);
    assert.match(x.stdout, /^ok doctor \(saída 0\)$/m);
    assert.match(x.stdout, /instalado em .*[\\/]plugins[\\/]cache[\\/]forge[\\/]forge[\\/]0/);
  } finally {
    x.limpar();
  }
});

test('a validação do plugin falha: sai 1 e não instala nada', () => {
  const x = corre({ FALSO_VALIDATE: '1' });
  try {
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.equal(x.chamadas.length, 1);
    assert.match(x.stderr, /plugin validate saiu com 1/);
    assert.equal(existsSync(join(x.pasta, 'forge.config.json')), false);
  } finally {
    x.limpar();
  }
});

test('o forge@forge não aparece na lista dos instalados: sai 1 sem correr o init', () => {
  const x = corre({ FALSO_SEM_FORGE: '1' });
  try {
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stderr, /forge@forge não está na lista dos plugins instalados/);
    assert.equal(existsSync(join(x.pasta, 'forge.config.json')), false);
  } finally {
    x.limpar();
  }
});

test('a cópia instalada fora da pasta de configuração temporária (instalação não isolada): sai 1 sem correr o init', () => {
  const fora = mkdtempSync(join(tmpdir(), 'fv2-fora-'));
  const x = corre({ FALSO_INSTALL_FORA: fora });
  try {
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stderr, /fora da pasta de configuração temporária/);
    assert.equal(existsSync(join(x.pasta, 'forge.config.json')), false);
  } finally {
    x.limpar();
    rmSync(fora, { recursive: true, force: true });
  }
});

test('evals/claude.mjs: um executável sem caminho (como o claude.cmd do npm no Windows, pela shell) recebe os argumentos com espaços inteiros', async () => {
  const { claude } = await import('../claude.mjs');
  const base = mkdtempSync(join(tmpdir(), 'fv2-claude cmd-'));
  try {
    const log = join(base, 'log.jsonl');
    const x = claude(['plugin', 'validate', join(base, 'pasta com espaços')], { env: { ...process.env, FORGE_CLAUDE: JSON.stringify(['node', FALSO]), FALSO_LOG: log } });
    assert.equal(x.status, 0, `${x.stdout}${x.stderr}`);
    assert.deepEqual(JSON.parse(readFileSync(log, 'utf8')).args, ['plugin', 'validate', join(base, 'pasta com espaços')]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('uso: um argumento desconhecido sai 2 sem chamar o Claude Code', () => {
  const base = mkdtempSync(join(tmpdir(), 'fv2-prova-plugin-'));
  try {
    const log = join(base, 'log.jsonl');
    const x = spawnSync(process.execPath, [PROVA, '--xpto'], { env: { ...process.env, FORGE_CLAUDE: JSON.stringify([process.execPath, FALSO]), FALSO_LOG: log }, encoding: 'utf8', windowsHide: true });
    assert.equal(x.status, 2, x.stdout + x.stderr);
    assert.equal(existsSync(log), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
