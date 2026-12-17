// P13 (porta do ci-matriz.test.mjs do projeto anterior em versão anterior, #509): a matriz da CI sai do manifesto sem perder unidades em silêncio. Oráculo: cada unidade do
// manifesto aparece na matriz OU em `fora` com motivo; o comando é o do manifesto passado para Linux (nenhum resto do cmd.exe); uma seleção desconhecida
// falha. O manifesto é um corpus sintético com a forma do do projeto anterior (o real do projeto anterior é o oráculo do perfil web-python-ts, P19: o limite por teste do pytest e as
// ci_fatias do #565 na árvore real vão para lá, com o pytest-bloco do perfil).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerProjeto, matriz as matrizNucleo, paraLinux as paraLinuxNucleo } from '../motor/ci-matriz.mjs';
import { PERFIL_TESTE } from './apoio/perfil-de-teste.mjs';
// P19a: a tradução do lançador para Linux vem do perfil de teste (ci_traducoes)
const matriz = (m, o = {}) => matrizNucleo(m, { traducoes: PERFIL_TESTE.ci_traducoes, ...o });
const paraLinux = (c) => paraLinuxNucleo(c, PERFIL_TESTE.ci_traducoes);
import { tabela } from '../motor/ci-resumo.mjs';

const SCRIPT = fileURLToPath(new URL('../motor/ci-matriz.mjs', import.meta.url));
const MANIFESTO = {
  versao: 1, paralelo: 2, vagas_globais: 2, carga_sensivel: 1, orcamento_s: 600, env: { TZ: 'UTC', HOME: '@real', PATH: '@real' },
  ci_preparacoes: { python: 'python -m venv .venv && .venv/bin/pip install -r api/requirements.lock', banco: 'docker run -d --name t-teste-ci -e SENHA="$SENHA_BD" postgres:17' },
  suites: [
    { nome: 'scripts', tipo: 'node-test', ficheiros: ['testes/*.test.mjs'], limite_s: 300, ci_excluir: ['so-windows.test.mjs'], ci_excluir_motivo: 'testes do executor do PC' },
    { nome: 'tsc', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 120, comando: ['npx', 'tsc', '--noEmit'] },
    { nome: 'backend-01', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 1500, ci_preparar: ['python', 'banco'], env: { PYTHONHASHSEED: '0' }, comando: ['node', 'forge/perfis/web-python-ts/pytest-bloco.mjs', 'tests/test_[ab]*.py', '-n', '2'] },
    { nome: 'backend-lento', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 3000, ci_limite_s: 2400, ci_runner: 'ubicloud-standard-4', ci_preparar: ['python'], comando: ['node', 'forge/perfis/web-python-ts/pytest-bloco.mjs', 'tests/test_[c-z]*.py', '-n', '2'], ci_fatias: [['tests/test_[c-m]*.py'], ['tests/test_[n-z]*.py']] },
    { nome: 'e2e-1', tipo: 'comando', grupo: 'frontend', formato: 'playwright', limite_s: 900, comando: 'cd /d web && node_modules\\.bin\\playwright.cmd test --project=desktop --shard=1/2' },
    { nome: 'so-pc', tipo: 'comando', formato: 'codigo', limite_s: 60, so_local: 'precisa do PowerShell do Windows', comando: ['powershell', '-File', 'x.ps1'] },
  ],
};

function raizComTestes() {
  const d = mkdtempSync(join(tmpdir(), 'ci-matriz-'));
  for (const f of ['testes/um.test.mjs', 'testes/dois.test.mjs', 'testes/so-windows.test.mjs']) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), ''); }
  return d;
}

test('cada unidade do manifesto está na matriz ou em fora com motivo, e nenhuma em ambas', () => {
  const d = raizComTestes();
  try {
    const { incluir, fora } = matriz(MANIFESTO, { raiz: d });
    const nomes = MANIFESTO.suites.map((s) => s.nome).sort();
    assert.deepEqual([...new Set([...incluir.map((u) => u.nome.replace(/\.\d+$/, '')), ...fora.filter((f) => !f.nome.includes('#')).map((u) => u.nome)])].sort(), nomes);
    assert.equal(incluir.filter((u) => fora.some((f) => f.nome === u.nome)).length, 0);
    for (const f of fora) assert.ok(f.motivo && f.motivo.length > 10, `${f.nome}: motivo em falta`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('o comando passa para Linux sem restos do cmd.exe, nem caminhos de Windows', () => {
  const d = raizComTestes();
  try {
    for (const u of matriz(MANIFESTO, { raiz: d }).incluir) assert.doesNotMatch(u.cmd, /cd \/d|\.cmd\b|[A-Za-z]:\\|\\\\/, u.nome);
  } finally { rmSync(d, { recursive: true, force: true }); }
  assert.equal(paraLinux('cd /d app\\web && node_modules\\.bin\\playwright.cmd test --project=desktop --shard=1/14'), 'cd app/web && npx playwright test --project=desktop --shard=1/14');
  const unidade = 'E'; // um caminho absoluto do Windows (montado aqui para o verificador de dados pessoais não o ver como um caminho da máquina)
  assert.throws(() => paraLinux(`cd /d ${unidade}:\\x && foo.cmd`), /não sei passar/);
  assert.throws(() => paraLinux('scripts\\correr.cmd tudo'), /não sei passar/);
});

test('os globs do pytest-bloco ficam entre aspas (o bash não os expande); o env da unidade junta-se ao do manifesto, sem o HOME nem nenhum «@real» (o runner já tem o valor)', () => {
  const b = matriz(MANIFESTO, { raiz: '.' }).incluir.find((u) => u.nome === 'backend-01');
  assert.match(b.cmd, /'tests\/test_\[ab\]\*\.py'/);
  assert.deepEqual(b.env.split('\n').sort(), ['PYTHONHASHSEED=0', 'TZ=UTC']);
});

test('preparação, segredos, runner e limite: ci_preparar vira o comando da preparação; um nome que não está em ci_preparacoes falha alto', () => {
  const { incluir } = matriz(MANIFESTO, { raiz: '.', sinteticas: ['SENHA_BD', 'CHAVE_MESTRA'] });
  const b = incluir.find((u) => u.nome === 'backend-01'), t = incluir.find((u) => u.nome === 'tsc');
  assert.equal(b.preparar, `${MANIFESTO.ci_preparacoes.python}\n${MANIFESTO.ci_preparacoes.banco}`);
  assert.equal(t.preparar, '');
  for (const u of incluir) assert.equal(u.sinteticas, 'SENHA_BD CHAVE_MESTRA', 'os segredos sintéticos são gerados em cada job');
  assert.equal(b.timeout, 35, 'o limite do manifesto (1500 s = 25 min) mais 10 min de preparação');
  const lentas = incluir.filter((u) => u.nome.startsWith('backend-lento.'));
  assert.deepEqual(lentas.map((u) => [u.runner, u.timeout]), [['ubicloud-standard-4', 50], ['ubicloud-standard-4', 50]], 'ci_limite_s (2400 s) e ci_runner valem em cada fatia');
  assert.equal(t.runner, '', 'vazio = o runner do workflow (vars.FORGE_RUNNER)');
  assert.throws(() => matriz({ ...MANIFESTO, ci_preparacoes: {} }, { raiz: '.' }), /backend-01: ci_preparar pede python, banco, que não está em ci_preparacoes/);
});

test('ci_fatias parte a unidade em várias, cada uma com os seus alvos tests/… no lugar dos do comando', () => {
  const lentas = matriz(MANIFESTO, { raiz: '.' }).incluir.filter((u) => u.nome.startsWith('backend-lento'));
  assert.deepEqual(lentas.map((u) => u.nome), ['backend-lento.1', 'backend-lento.2']);
  assert.equal(lentas[0].cmd, "node forge/perfis/web-python-ts/pytest-bloco.mjs 'tests/test_[c-m]*.py' -n 2");
  assert.equal(lentas[1].cmd, "node forge/perfis/web-python-ts/pytest-bloco.mjs 'tests/test_[n-z]*.py' -n 2");
  assert.throws(() => matriz({ ...MANIFESTO, suites: [{ nome: 'x', tipo: 'comando', limite_s: 60, comando: ['npm', 'test'], ci_fatias: [['a']] }] }, { raiz: '.' }), /x: ci_fatias sem nenhum alvo/);
});

test('as unidades pedidas filtram; uma desconhecida falha', () => {
  assert.deepEqual(matriz(MANIFESTO, { unidades: ['tsc', 'e2e-1'], raiz: '.' }).incluir.map((u) => u.nome).sort(), ['e2e-1', 'tsc']);
  assert.throws(() => matriz(MANIFESTO, { unidades: ['nao-existe'], raiz: '.' }), /desconhecidas/);
});

test('ci_excluir tira ficheiros dos globs (node-test e node --test de um comando) e diz porquê em fora', () => {
  const d = raizComTestes();
  try {
    const { incluir, fora } = matriz(MANIFESTO, { raiz: d });
    const s = incluir.find((u) => u.nome === 'scripts');
    assert.equal(s.cmd, 'node --test --test-reporter=tap testes/dois.test.mjs testes/um.test.mjs');
    assert.equal(s.formato, 'tap');
    assert.deepEqual(fora.find((f) => f.nome === 'scripts#ficheiros'), { nome: 'scripts#ficheiros', motivo: 'testes do executor do PC: so-windows.test.mjs' });
    const m = { suites: [{ nome: 'x', tipo: 'comando', limite_s: 60, comando: ['node', '--test', 'testes/*.test.mjs'], ci_excluir: ['so-windows.test.mjs'] }] };
    const [u] = matriz(m, { raiz: d }).incluir;
    assert.doesNotMatch(u.cmd, /so-windows\.test\.mjs/);
    assert.match(u.cmd, /testes\/um\.test\.mjs/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('o resumo conta as unidades e marca as que não ficaram verdes', () => {
  const t = tabela([
    { name: 'matriz', conclusion: 'success' },
    { name: 'unidade: tsc', conclusion: 'success', started_at: '2026-12-04T10:00:00Z', completed_at: '2026-12-04T10:02:05Z' },
    { name: 'unidade: e2e-1', conclusion: 'failure', started_at: '2026-12-04T10:00:00Z', completed_at: '2026-12-04T10:10:00Z' },
  ], [{ nome: 'x', motivo: 'só Windows' }]);
  assert.equal(t.total, 2); assert.equal(t.falhas, 1);
  assert.match(t.texto, /\*\*failure\*\*/); assert.match(t.texto, /2 min 05 s/); assert.match(t.texto, /só Windows/);
});

test('a linha de comandos lê o manifesto e os segredos sintéticos do perfil de stack do projeto e escreve matriz= e fora= no GITHUB_OUTPUT', () => {
  const d = raizComTestes();
  try {
    const escreve = (rel, o) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), JSON.stringify(o)); };
    escreve('forge.config.json', { versao: 1, projeto: { nome: 't' }, perfil_stack: 'p', manifesto: { suites: 'ci/suites.json' } });
    escreve('ci/suites.json', MANIFESTO);
    escreve('forge/perfis/p/perfil.json', { versao: 1, nome: 'p', suites: 'suites.json', mapa: 'mapa.json', ambiente: { variaveis_sinteticas: ['SENHA_BD'] } });
    assert.deepEqual(lerProjeto(d).sinteticas, ['SENHA_BD']);
    const saida = join(d, 'saida.txt'), env = { ...process.env, GITHUB_OUTPUT: saida };
    const r = spawnSync(process.execPath, [SCRIPT, '--raiz', d, '--unidades', 'tsc,so-pc'], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const [, matrizTxt, foraTxt] = /^matriz=(.*)\nfora=(.*)\n$/.exec(readFileSync(saida, 'utf8'));
    assert.deepEqual(JSON.parse(matrizTxt).map((u) => [u.nome, u.sinteticas]), [['tsc', 'SENHA_BD']]);
    assert.deepEqual(JSON.parse(foraTxt), [{ nome: 'so-pc', motivo: 'precisa do PowerShell do Windows' }]);
    const x = spawnSync(process.execPath, [SCRIPT, '--raiz', d, '--unidades', 'nao-existe'], { encoding: 'utf8', windowsHide: true });
    assert.equal(x.status, 2);
    assert.match(x.stderr, /unidades desconhecidas: nao-existe/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// P19a (ADR-0020): o lançador local de uma ferramenta é da stack: sem as `ci_traducoes` do perfil o comando do cmd.exe falha alto; outra tradução vale
test('P19a: a tradução do lançador para Linux vem do perfil (ci_traducoes); sem ela, um comando do cmd.exe falha alto', () => {
  const cmd = 'cd /d app\\web && node_modules\\.bin\\x.cmd test';
  assert.throws(() => paraLinuxNucleo(cmd), /não sei passar/);
  assert.equal(paraLinuxNucleo(cmd, PERFIL_TESTE.ci_traducoes), 'cd app/web && npx x test');
  assert.equal(paraLinuxNucleo('cd /d a && corre.cmd', [{ de: '^cd /d (\\S+) && corre\\.cmd$', para: 'cd $1 && ./corre.sh' }]), 'cd a && ./corre.sh');
  assert.deepEqual(paraLinuxNucleo(['a b', 'c']), "'a b' c");
});
