// P09, critério 1: o replay corre o portão sobre os comandos das transcrições (Bash e PowerShell dos .jsonl, por projeto, sem repetidos) e lista cada
// barrado, sem imprimir segredos. Oráculo: as transcrições SINTÉTICAS de fixtures/replay (3 projetos; um subagente numa subpasta; um repetido; um texto
// do utilizador, uma linha estragada, um tool_use que não é de shell e um ficheiro que não é .jsonl, que não contam) e a lista exata do que barra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redige } from '../portao/replay.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const REPLAY = resolve(AQUI, '..', 'portao', 'replay.mjs');
const PASTA = join(AQUI, 'fixtures', 'replay');
// os valores sintéticos que as transcrições levam dentro de comandos barrados
const SEGREDOS = ['SenhaSinteticaDoReplay01', 'tokenSinteticoDoReplay02'];

const corre = (args, env = {}) => spawnSync(process.execPath, [REPLAY, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true });
const semSegredos = (t) => { for (const s of SEGREDOS) assert.ok(!t.includes(s), `o replay imprimiu um segredo sintético (${s.slice(0, 4)}…)`); };

const ESPERADO = [
  'proj-a: 6 comandos, 3 barrados {"apagar-dados":2,"matar-pelo-nome":1}',
  '  [apagar-dados] docker volume rm dados-antigos',
  '  [apagar-dados] docker compose down -v && psql "postgresql://teste:***@localhost:5432/db" -c "select 1"',
  '  [matar-pelo-nome] Stop-Process -Name node',
  'proj-b: 3 comandos, 1 barrados {"git-sem-hooks":1}',
  '  [git-sem-hooks] git commit --no-verify -m "wip" && curl --token *** exemplo.invalid',
  'TOTAL: 9 comandos distintos, 4 barrados (44.444 %)',
];

test('o portão do Forge sobre as transcrições sintéticas: cada barrado listado, por projeto, sem repetidos e sem segredos', () => {
  const r = corre(['--transcricoes', PASTA]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trimEnd().split('\n'), ESPERADO);
  semSegredos(r.stdout + r.stderr);
});

test('--json grava a lista dos barrados (redigida); --filtro escolhe os projetos', () => {
  const d = mkdtempSync(join(tmpdir(), 'replay-'));
  try {
    const saida = join(d, 'barrados.json');
    const r = corre(['--transcricoes', PASTA, '--filtro', '^proj-b$', '--json', saida]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trimEnd().split('\n'), [ESPERADO[4], ESPERADO[5], 'TOTAL: 3 comandos distintos, 1 barrados (33.333 %)']);
    const json = readFileSync(saida, 'utf8');
    assert.deepEqual(JSON.parse(json), [{ proj: 'proj-b', regra: 'git-sem-hooks', cmd: 'git commit --no-verify -m "wip" && curl --token *** exemplo.invalid' }]);
    semSegredos(json);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a pasta vem do perfil do responsável quando não vem por argumento; sem nenhuma das duas, sai com 2', () => {
  const d = mkdtempSync(join(tmpdir(), 'replay-perfil-'));
  try {
    const perfil = join(d, 'responsavel.json');
    writeFileSync(perfil, JSON.stringify({ versao: 1, pastas: { transcricoes: PASTA } }));
    const r = corre([], { FORGE_RESPONSAVEL: perfil });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trimEnd().split('\n').at(-1), ESPERADO.at(-1));
    // perfil neutro (sem ficheiro do utilizador nesta «casa» vazia) e sem argumento
    const sem = corre([], { FORGE_RESPONSAVEL: '', HOME: d, USERPROFILE: d });
    assert.equal(sem.status, 2);
    assert.match(sem.stderr, /--transcricoes/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('--portao: outro portão que exporte regraPartida (o uso de origem, com o portão do kit)', () => {
  const d = mkdtempSync(join(tmpdir(), 'replay-portao-'));
  try {
    const hook = join(d, 'portao-falso.mjs');
    writeFileSync(hook, "export const regraPartida = (cmd) => (/^ls\\b/.test(cmd) ? { nome: 'listar' } : null);\n");
    const r = corre(['--transcricoes', PASTA, '--portao', hook]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trimEnd().split('\n'), [
      'proj-a: 6 comandos, 1 barrados {"listar":1}', '  [listar] ls -la',
      'proj-b: 3 comandos, 1 barrados {"listar":1}', '  [listar] ls -la',
      'TOTAL: 9 comandos distintos, 2 barrados (22.222 %)']);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('redige: os segredos conhecidos, a senha num URL, chave=valor com nome de segredo e os prefixos de tokens; o resto fica', () => {
  assert.equal(redige('psql -W SenhaSinteticaDoReplay01', ['SenhaSinteticaDoReplay01']), 'psql -W ***');
  assert.equal(redige('git clone https://eu:abc123@exemplo.invalid/r.git'), 'git clone https://eu:***@exemplo.invalid/r.git');
  assert.equal(redige('export DB_PASSWORD=xyz; curl -H "x" --token abc'), 'export DB_PASSWORD=***; curl -H "x" --token ***');
  assert.equal(redige("MASTER_KEY='k1k2k3'"), "MASTER_KEY='***'");
  assert.equal(redige('gh auth login --with-token ghp_AbCdEf123456 sk-ant-abcdefgh1234'), 'gh auth login --with-token *** ***');
  assert.equal(redige('docker volume rm dados && git status'), 'docker volume rm dados && git status');
});

test('o código do replay não fixa caminhos da máquina', () => {
  const t = readFileSync(REPLAY, 'utf8');
  assert.doesNotMatch(t, /['"`][A-Za-z]:[\\/]/);
  assert.doesNotMatch(t, /AgentHomes|projects['"`]/);
});
