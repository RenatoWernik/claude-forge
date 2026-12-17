// Ataques fechados do Ticket T22 ([F6] itens 7, 8, 9 + ANSI, e 10 + correComplemento).
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afetadas, preparar } from '../motor/afetadas.mjs';
import * as executorMod from '../motor/executor.mjs';
import * as formatosMod from '../motor/formatos.mjs';
import { executaCi } from '../motor/mv-ci.mjs';
import { decide } from '../portao/portao.mjs';
import { FLUXO, FLUXO_FORGE, manifesto, passo, shaNaOrigem, ts } from './apoio/ci-repo.mjs';

const RAIZ_REPO = fileURLToPath(new URL('../..', import.meta.url));
const PERFIL_NODE_TS = JSON.parse(readFileSync(join(RAIZ_REPO, 'perfis', 'stack', 'node-ts', 'perfil.json'), 'utf8'));

function escreve(raiz, rel, conteudo) {
  const destino = join(raiz, rel);
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, conteudo);
}

function instalaNodeTs(raiz) {
  escreve(raiz, 'forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't22' }, perfil_stack: 'node-ts' }));
  escreve(raiz, 'forge/perfis/node-ts/perfil.json', JSON.stringify(PERFIL_NODE_TS, null, 2));
}

function ambienteCiNodeTs(t, { suites, prepara, extras = {} }) {
  const d = mkdtempSync(join(tmpdir(), 't22-ci-'));
  const origem = `${d}-origin`;
  t.after(() => {
    for (const x of [d, origem]) rmSync(x, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  });
  const g = (cwd, ...a) => {
    const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  spawnSync('git', ['init', '-q', '--bare', origem], { encoding: 'utf8', windowsHide: true });
  g(tmpdir(), 'init', '-q', '-b', 'base', d);
  instalaNodeTs(d);
  escreve(d, 'forge/suites.json', JSON.stringify(manifesto(suites, prepara !== undefined ? { prepara } : {})));
  escreve(d, 'forge/mapa-suites.json', JSON.stringify({ versao: 2, sempre: {}, grupos: { frontend: { raiz: 'web' }, scripts: { raiz: 'testes' } }, neutros: [] }));
  escreve(d, FLUXO, FLUXO_FORGE);
  escreve(d, '.gitignore', '.forge/\n');
  for (const [rel, txt] of Object.entries(extras)) escreve(d, rel, txt);
  g(d, 'add', '.');
  g(d, 'commit', '-q', '-m', 'base');
  g(d, 'remote', 'add', 'origin', origem);
  return { d, origem, g };
}

function ghFalso(r, { jobs, logs = {} }) {
  const chamadas = [];
  const gh = (args) => {
    chamadas.push(args);
    const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
    if (args[0] === 'workflow') return ok('');
    if (args[0] === 'run' && args[1] === 'list') {
      return ok([{ databaseId: 77, headSha: shaNaOrigem(r, args[args.indexOf('--branch') + 1]), event: 'workflow_dispatch', status: 'completed' }]);
    }
    if (args[0] === 'run' && args[1] === 'view') {
      return ok({ status: 'completed', conclusion: 'success', url: 'https://github.com/x/y/actions/runs/77', createdAt: '2026-12-16T10:00:00Z', updatedAt: '2026-12-16T10:01:00Z', jobs });
    }
    if (args[0] === 'api') {
      const id = /jobs\/(\d+)\/logs/.exec(args[1])?.[1];
      return ok(logs[id] ?? '');
    }
    return { status: 1, stdout: '', stderr: `gh falso: ${args.join(' ')}` };
  };
  return { gh, chamadas };
}

const job = (id, nome, conclusion = 'success') => ({
  databaseId: id,
  name: `unidade: ${nome}`,
  status: 'completed',
  conclusion,
  startedAt: '2026-12-16T10:00:00Z',
  completedAt: '2026-12-16T10:00:30Z',
  steps: [passo('Set up job', 'success'), passo(nome, conclusion)],
});

// ---- C1: afetadas.mjs (EISDIR em pastas *.js e detecao.ignorar agnóstico) ----
test('C1: afetadas.mjs ignora diretórios *.js (sem EISDIR) e pastas de detecao.ignorar do perfil, sem nomear node_modules', async (t) => {
  const d = mkdtempSync(join(tmpdir(), 't22-c1-'));
  t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  instalaNodeTs(d);
  escreve(d, 'forge/suites.json', JSON.stringify({
    versao: 1,
    suites: [
      { nome: 'web-test', grupo: 'web', comando: 'echo ok' },
      { nome: 'api-test', grupo: 'api', comando: 'echo ok' },
    ],
  }));
  escreve(d, 'forge/mapa-suites.json', JSON.stringify({
    versao: 2,
    sempre: {},
    grupos: { web: { raiz: 'apps/web' }, api: { raiz: 'apps/api' } },
    neutros: ['forge'],
    documentos: { pastas: ['docs'], ficheiros: [] },
  }));
  escreve(d, 'docs/guia.md', '# Guia\n');
  escreve(d, 'apps/web/src/ok.js', "export const doc = 'docs/guia.md';\n");
  escreve(d, 'apps/web/highlight.js/core.js', 'export const hl = true;\n');
  escreve(d, 'apps/web/dist/app.js', "export const distDoc = 'docs/guia.md';\n");
  escreve(d, 'apps/api/dist/app.js', "export const apiDistDoc = 'docs/guia.md';\n");

  const ctx = await preparar(d);
  const r = afetadas(['docs/guia.md'], ctx);
  assert.ok(ctx.ignorar instanceof Set && ctx.ignorar.has('dist'), 'preparar deve expor ignorar com detecao.ignorar do perfil');
  assert.deepEqual(r.suites, ['web-test'], 'dist ignorado não deve trazer api-test');
  assert.deepEqual(r.porque['web-test'], [{ regra: 'documento: lido por apps/web/src/ok.js', ficheiro: 'docs/guia.md' }]);

  const fonteAfetadas = readFileSync(join(RAIZ_REPO, 'nucleo', 'motor', 'afetadas.mjs'), 'utf8');
  assert.equal(/node_modules/.test(fonteAfetadas), false, 'nucleo/motor/afetadas.mjs não pode nomear node_modules');
});

// ---- C2: portão (SSH/Codespace + pkill -f amplo) ----
test('C2: portão barra pkill e comandos destrutivos dentro de ssh / gh codespace ssh e pkill -f amplo, sem falsos positivos', () => {
  const barra = (c) => decide({ tool_name: 'Bash', tool_input: { command: c }, cwd: tmpdir() });

  for (const c of [
    "gh codespace ssh -c meu-cs -- 'pkill node'",
    'gh codespace ssh -c meu-cs -- \'pkill -f "next dev"\'',
    'ssh user@host \'pkill -f "next dev"\'',
    'pkill -f "next dev"',
    'pkill -f "node"',
    "ssh user@host 'bash -c \"pkill node\"'",
    'gh codespace ssh -c meu-cs -- pkill node',
  ]) {
    assert.match(barra(c) ?? '', /portão: não mate/, `devia barrar matar pelo nome: ${c}`);
  }

  assert.match(barra('pkill -f "next dev"') ?? '', /PID|caminho específico/i, 'mensagem deve orientar PID ou caminho específico');
  assert.match(barra("ssh -i ~/.ssh/k user@host 'git reset --hard'") ?? '', /portão: não deite fora/, 'devia barrar git reset --hard dentro de ssh');

  for (const c of [
    'pkill -f "scripts/meu.mjs"',
    'pkill -f "/workspaces/app/server"',
    "gh codespace ssh -c meu-cs -- 'git status'",
    "ssh user@host 'ls -la'",
    'ssh-keygen -t ed25519',
    'git clone ssh://git@example.com/repo.git',
  ]) {
    assert.equal(barra(c), null, `falso positivo em: ${c}`);
  }
});

// ---- C3: formatos.mjs (semAnsi) + node-ts/perfil.json (vitest falha_id) ----
test('C3: semAnsi limpa escapes ANSI e vitest de node-ts lê contagens e falha_id com códigos de cor', () => {
  assert.equal(typeof formatosMod.semAnsi, 'function', 'formatos.mjs deve exportar semAnsi');
  assert.equal(
    formatosMod.semAnsi('\u001b[31mFAIL\u001b[39m src/a.test.ts \u001b[2m[ 14ms ]\u001b[22m'),
    'FAIL src/a.test.ts [ 14ms ]',
  );

  const formatos = formatosMod.formatosDoPerfil(PERFIL_NODE_TS);
  const vitest = formatos.vitest;
  assert.ok(vitest, 'node-ts deve declarar formato vitest');
  assert.equal(vitest.verificado, false);
  assert.ok(vitest.falha_id, 'vitest deve declarar falha_id');

  const log = [
    '\u001b[31mFAIL\u001b[39m apps/design/src/a.test.ts > bloco > caso \u001b[2m[ 14ms ]\u001b[22m',
    '\u001b[31mFAIL\u001b[39m apps/design/src/quebrou.test.ts',
    '\u001b[31m Tests  2 failed | 10 passed (12)\u001b[39m',
  ].join('\n');

  const c = formatosMod.contagensResumo(vitest, log);
  assert.equal(c.pass, 10);
  assert.equal(c.fail, 2);
  assert.equal(c.skip, 0);

  const cOk = formatosMod.contagensResumo(vitest, '\u001b[32mTests  10 passed (10)\u001b[39m');
  assert.equal(cOk.pass, 10);
  assert.equal(cOk.fail, 0);

  assert.deepEqual(
    formatosMod.idsDeFalha(vitest, log),
    ['apps/design/src/a.test.ts > bloco > caso', 'apps/design/src/quebrou.test.ts'],
  );
  assert.equal(
    formatosMod.nomesDeFalha(vitest, '\u001b[31mFAIL\u001b[39m src/a.test.ts \u001b[2m[ 14ms ]\u001b[22m'),
    'src/a.test.ts [ 14ms ]',
  );
});

// ---- C4: mv-ci.mjs + executor.mjs (--preparar e prepararManifesto) ----
test('C4 Caso A: executaCi com so_local e perfil sem dependencias repassa --preparar para executaLocal', async (t) => {
  const r = ambienteCiNodeTs(t, {
    prepara: 'node -e "process.exit(0)"',
    suites: [{ nome: 'l', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 60, so_local: 'só Windows', comando: ['node', '--test'] }],
  });

  const chamadas = [];
  const executaLocal = async (argv) => {
    chamadas.push(argv);
    return 0;
  };
  const codigo = await executaCi(['--suites', 'l', '--raiz', r.d], { saida: () => {}, dorme: async () => {}, sondaMs: 0, executaLocal });
  assert.equal(codigo, 0);
  assert.equal(chamadas.length, 1);
  assert.ok(chamadas[0].includes('--preparar'), `executaLocal devia receber --preparar: ${JSON.stringify(chamadas[0])}`);
});

test('C4 Caso B: executaCi com @windows + so_local chama preparaManifesto antes do complemento, não duplica --preparar e falha fechado se prepara falhar', async (t) => {
  const r = ambienteCiNodeTs(t, {
    prepara: 'node -e "process.exit(0)"',
    suites: [
      { nome: 'b', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['node', '-e', 'console.log("ok")'] },
      { nome: 'scr', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 60, ci_excluir: ['w1.test.mjs'], comando: ['node', '--test', '--test-reporter=tap', 'testes/*.test.mjs'] },
      { nome: 'l', tipo: 'comando', grupo: 'scripts', formato: 'tap', limite_s: 60, so_local: 'só Windows', comando: ['node', '--test'] },
    ],
    extras: {
      'testes/w1.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\ntest('prepara correu antes', () => assert.ok(existsSync('.marca-prepara-ok'), 'preparaManifesto devia correr antes do complemento'));\n",
    },
  });

  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;

  // Sucesso: preparaLocal -> preparaManifesto -> correComplemento -> executaLocal (sem --preparar)
  const ordem = [];
  const chamadasLocal = [];
  const { gh } = ghFalso(r, {
    jobs: [job(12, 'b'), job(13, 'scr')],
    logs: {
      12: ts(['+ node -e ok', 'ok']),
      13: ts(['+ node --test', 'TAP version 13', 'ok 1 - a', '1..1', '# tests 1', '# pass 1', '# fail 0']),
    },
  });
  const executaLocal = async (argv) => {
    chamadasLocal.push(argv);
    mkdirSync(join(r.d, '.forge', 'resultados'), { recursive: true });
    writeFileSync(join(r.d, '.forge', 'resultados', 'local.json'), JSON.stringify({
      completo: true,
      unidades: [{ suite: 'l', estado: 'pass', pass: 1, fail: 0, skip: 0, todo: 0 }],
    }));
    return 0;
  };
  const codigo = await executaCi(['--suites', 'b,scr,scr@windows,l', '--raiz', r.d], {
    saida: () => {},
    dorme: async () => {},
    sondaMs: 0,
    gh,
    executaLocal,
    preparaLocal: async (_w, ss) => { ordem.push(`preparaLocal:${ss.join(',')}`); },
    preparaManifesto: async (w) => {
      ordem.push('preparaManifesto');
      writeFileSync(join(w, '.marca-prepara-ok'), '1');
      return { ok: true, executados: 1 };
    },
    complementoEnv: () => env,
  });

  assert.equal(codigo, 0);
  assert.deepEqual(ordem, ['preparaLocal:scr', 'preparaManifesto', 'preparaLocal:l']);
  assert.equal(chamadasLocal.length, 1);
  assert.equal(chamadasLocal[0].includes('--preparar'), false, `executaLocal não devia duplicar --preparar: ${JSON.stringify(chamadasLocal[0])}`);

  // Falha fechada: preparaManifesto retorna { ok: false, motivo: 'falha simula' }
  const linhasErro = [];
  const chamadasLocalErro = [];
  const { gh: ghNaoChamado, chamadas: ghChamadasErro } = ghFalso(r, { jobs: [] });
  const codigoErro = await executaCi(['--suites', 'b,scr,scr@windows,l', '--raiz', r.d], {
    saida: (l) => linhasErro.push(l),
    dorme: async () => {},
    sondaMs: 0,
    gh: ghNaoChamado,
    executaLocal: async (argv) => { chamadasLocalErro.push(argv); return 0; },
    preparaLocal: async () => {},
    preparaManifesto: async () => ({ ok: false, motivo: 'falha simula' }),
    complementoEnv: () => env,
  });
  assert.equal(codigoErro, 1, 'preparaManifesto falhado deve fechar com saída 1');
  assert.match(linhasErro.join('\n'), /falha simula/);
  assert.equal(ghChamadasErro.length, 0, 'não deve despachar CI quando preparaManifesto falha');
  assert.equal(chamadasLocalErro.length, 0, 'não deve correr executaLocal quando preparaManifesto falha');
});

test('C4 Caso C: prepararManifesto real executa o prepara do suites.json e grava .forge/motor/arvore-preparada.json', async (t) => {
  assert.equal(typeof executorMod.prepararManifesto, 'function', 'executor.mjs deve exportar prepararManifesto');

  const r = ambienteCiNodeTs(t, {
    prepara: 'node -e "require(\'node:fs\').writeFileSync(\'prepara-ok.txt\', \'ok\')"',
    suites: [{ nome: 'a', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['node', '-e', 'process.exit(0)'] }],
  });

  const res = await executorMod.prepararManifesto(r.d, { saida: () => {} });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.executados, 1);
  assert.equal(readFileSync(join(r.d, 'prepara-ok.txt'), 'utf8'), 'ok');

  const fotoPath = join(r.d, '.forge', 'motor', 'arvore-preparada.json');
  assert.ok(existsSync(fotoPath), 'deve gravar .forge/motor/arvore-preparada.json');
  const foto = executorMod.lerFotoPreparada(r.d);
  assert.equal(foto?.git, true);
  assert.ok(foto?.caminhos?.includes('prepara-ok.txt'), `arvore-preparada.json deve incluir prepara-ok.txt: ${JSON.stringify(foto)}`);
  const logs = readdirSync(join(r.d, '.forge', 'resultados', 'logs'));
  assert.ok(logs.some((n) => n.includes('prepara')), `deve gravar log do prepara em .forge/resultados/logs/: ${logs}`);

  // Sem prepara no manifesto -> ok: true, executados: 0
  const rSem = ambienteCiNodeTs(t, {
    suites: [{ nome: 'a', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['node', '-e', 'process.exit(0)'] }],
  });
  const resSem = await executorMod.prepararManifesto(rSem.d, { saida: () => {} });
  assert.deepEqual(resSem, { ok: true, executados: 0 });

  // Prepara que falha -> ok: false, motivo preenchido
  const rFalha = ambienteCiNodeTs(t, {
    prepara: 'node -e "process.exit(3)"',
    suites: [{ nome: 'a', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['node', '-e', 'process.exit(0)'] }],
  });
  const resFalha = await executorMod.prepararManifesto(rFalha.d, { saida: () => {} });
  assert.equal(resFalha.ok, false);
  assert.ok(resFalha.motivo && /3/.test(resFalha.motivo), `motivo devia mencionar saída 3: ${JSON.stringify(resFalha)}`);
});
