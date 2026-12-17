// Ataques e controlos pré-código do ticket T21: drenagem de ligações HTTP e timeouts no ai-memory (aimem_backlog) e rejeição de extras em identidade-agente (T20#1).
// Só biblioteca padrão do Node; português europeu (ADR-0012); todas as chamadas externas com windowsHide: true.
import './ambiente-executor.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as forge from '../../bin/forge.mjs';
import * as memoriaMod from '../memoria/memoria.mjs';
import * as risco from '../motor/risco.mjs';
import { FALSO, NOME, apaga, caixa, paraServidores, sysDaCaixa } from './apoio/memoria-caixa.mjs';

const require = createRequire(import.meta.url);
const aim = require('../memoria/ai-memory.cjs');
const MEMORIA_SCRIPT = fileURLToPath(new URL('../memoria/memoria.mjs', import.meta.url));
const FIX_PERFIS = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));

const limpar = [];
after(async () => {
  for (const fn of limpar.reverse()) await fn();
});

function novaCaixa(o) {
  const c = caixa(o);
  limpar.push(() => apaga(c.dir), () => paraServidores(c));
  return c;
}

function envGitLimpo(extra = {}) {
  const env = { ...process.env };
  for (const k of [
    'GIT_AUTHOR_NAME',
    'GIT_AUTHOR_EMAIL',
    'GIT_COMMITTER_NAME',
    'GIT_COMMITTER_EMAIL',
    'GIT_CONFIG_GLOBAL',
    'GIT_CONFIG_SYSTEM',
    'GIT_CONFIG_PARAMETERS',
    'GIT_CONFIG_COUNT',
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
  ]) {
    delete env[k];
  }
  return { ...env, ...extra };
}

function gitEm(cwd, args, { permitirFalha = false } = {}) {
  const r = spawnSync('git', ['-C', cwd, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: envGitLimpo(),
  });
  if (!permitirFalha && (r.status !== 0 || r.error)) {
    throw Error(`git ${args.join(' ')} falhou (${r.status}): ${(r.stderr || r.error?.message || '').trim()}`);
  }
  return r;
}

function criaRepoComWorktrees(t, nomes) {
  const base = mkdtempSync(join(tmpdir(), 'forge-t21-wt-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const principal = join(base, 'principal');
  mkdirSync(principal, { recursive: true });
  gitEm(principal, ['init', '-q', '-b', 'main']);
  gitEm(principal, ['config', '--local', 'user.name', 'Responsável']);
  gitEm(principal, ['config', '--local', 'user.email', 'responsavel@example.invalid']);
  writeFileSync(join(principal, 'README.md'), '# base\n');
  gitEm(principal, ['add', '-A']);
  gitEm(principal, ['commit', '-q', '-m', 'base']);
  const worktrees = {};
  for (const nome of nomes) {
    const wt = join(base, nome);
    gitEm(principal, ['worktree', 'add', '-q', '-b', `ramo-${nome}`, wt, 'main']);
    worktrees[nome] = wt;
  }
  return { base, principal, worktrees };
}

function cabecalho(headers, nome) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(nome);
  const alvo = nome.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === alvo) return v;
  }
  return undefined;
}

// ---- C1.1: ai-memory.cjs serverState ----

test('C1.1 ataque: serverState pede connection: close ao fetch e aguarda res.body.cancel() antes de chamar run', async () => {
  const dataDir = '/tmp/dados-t21';
  let chamadaFetch = null;
  let cancelChamado = false;
  let cancelResolvido = false;
  let cancelResolvidoAntesDoRun = false;

  const fetchMock = async (url, opts) => {
    chamadaFetch = { url, opts };
    return {
      status: 200,
      body: {
        cancel: () => new Promise((resolveCancel) => {
          cancelChamado = true;
          setTimeout(() => {
            cancelResolvido = true;
            resolveCancel();
          }, 25);
        }),
      },
    };
  };

  const runMock = () => {
    cancelResolvidoAntesDoRun = cancelResolvido;
    return { code: 0, stdout: JSON.stringify({ data_dir: dataDir }), stderr: '' };
  };

  const res = await aim.serverState({
    serverUrl: 'http://127.0.0.1:4321',
    dataDir,
    bin: 'ai-memory',
    platform: 'linux',
    fetch: fetchMock,
    run: runMock,
    env: {},
  });

  assert.equal(res.state, 'on');
  assert.ok(chamadaFetch, 'fetch não foi chamado');
  assert.equal(chamadaFetch.url, 'http://127.0.0.1:4321/healthz');
  assert.equal(
    String(cabecalho(chamadaFetch.opts?.headers, 'connection') ?? '').toLowerCase(),
    'close',
    'serverState deve enviar header connection: close no /healthz',
  );
  assert.equal(cancelChamado, true, 'serverState deve chamar res.body.cancel()');
  assert.equal(cancelResolvidoAntesDoRun, true, 'serverState deve aguardar res.body.cancel() antes de seguir');
});

test('C1.1 controlo: serverState tolera resposta undefined, objeto vazio {} ou erro em body.cancel()', async () => {
  const dataDir = '/tmp/dados-t21-tolera';
  const runMock = () => ({ code: 0, stdout: JSON.stringify({ data_dir: dataDir }), stderr: '' });
  for (const resposta of [
    undefined,
    {},
    { body: {} },
    { body: { cancel: () => Promise.reject(new Error('stream já fechado')) } },
  ]) {
    const res = await aim.serverState({
      serverUrl: 'http://127.0.0.1:4322',
      dataDir,
      bin: 'ai-memory',
      platform: 'linux',
      fetch: async () => resposta,
      run: runMock,
      env: {},
    });
    assert.equal(res.state, 'on');
  }
});

// ---- C1.2: keep-alive HTTP real + memoria.mjs --aplicar via spawnSync ----

test('C1.2 ataque: memoria.mjs --aplicar termina depressa mesmo com servidor HTTP local em keep-alive longo', async (t) => {
  const c = novaCaixa();
  const dd = `${c.dados}/${NOME}`;
  const codigoSrv = [
    "import { createServer } from 'node:http';",
    'const dd = process.argv[1];',
    'const srv = createServer((req, res) => {',
    "  if (req.url === '/falso-estado') {",
    "    res.writeHead(200, { 'content-type': 'application/json' });",
    "    res.end(JSON.stringify({ version: '3.3.0', data_dir: dd }));",
    '    return;',
    '  }',
    "  res.writeHead(200, { 'content-type': 'application/json' });",
    "  res.end('{\"ok\":true}');",
    '});',
    'srv.keepAliveTimeout = 60000;',
    'srv.headersTimeout = 65000;',
    "srv.listen(0, '127.0.0.1', () => process.stdout.write(`${srv.address().port}\\n`));",
  ].join('\n');
  const srvProc = spawn(process.execPath, ['--input-type=module', '-e', codigoSrv, dd], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  t.after(async () => {
    if (srvProc.exitCode === null && srvProc.signalCode === null) {
      await new Promise((res) => {
        srvProc.once('close', res);
        srvProc.kill();
        setTimeout(res, 2000).unref();
      });
    }
  });

  const porta = await new Promise((res, rej) => {
    let out = '';
    let err = '';
    const relogio = setTimeout(() => rej(new Error(`servidor HTTP de teste não abriu porta: ${err}`)), 5000);
    srvProc.stderr.on('data', (d) => { err += d; });
    srvProc.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/^(\d+)\r?\n/);
      if (m) {
        clearTimeout(relogio);
        res(Number(m[1]));
      }
    });
    srvProc.once('error', (e) => { clearTimeout(relogio); rej(e); });
    srvProc.once('exit', (code) => {
      clearTimeout(relogio);
      rej(new Error(`servidor HTTP de teste saiu cedo (${code}): ${err}`));
    });
  });

  const serverUrl = `http://127.0.0.1:${porta}`;
  mkdirSync(dd, { recursive: true });
  writeFileSync(join(dd, 'config.toml'), `bind = "127.0.0.1:${porta}"\nserver_url = "${serverUrl}"\n`);
  writeFileSync(
    join(c.proj, '.mcp.json'),
    JSON.stringify({
      mcpServers: {
        'ai-memory': {
          type: 'stdio',
          command: 'node',
          args: [FALSO, 'mcp-bridge', '--server-url', `${serverUrl}/mcp`, '--data-dir', dd],
        },
      },
    }, null, 2) + '\n',
  );

  const inicio = Date.now();
  const r = spawnSync(process.execPath, [MEMORIA_SCRIPT, '--aplicar', '--raiz', c.proj], {
    cwd: c.proj,
    env: { ...c.env, FORGE_RESPONSAVEL: c.perfilFicheiro },
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  const ms = Date.now() - inicio;

  assert.equal(r.error, undefined, `erro ao correr memoria.mjs (${ms}ms): ${r.error?.message}`);
  assert.equal(r.status, 0, `saída ${r.status} (${ms}ms):\n${r.stdout}\n${r.stderr}`);
  assert.ok(ms < 10000, `demorou ${ms}ms com servidor keep-alive`);
  assert.match(r.stdout, /ai-memory: já ligado/);
  assert.match(r.stdout, /ai-memory doctor: ok/);
});

// ---- C1.3: timeouts em memoria.mjs e defaultRun em ai-memory.cjs ----

test('C1.3 ataque: aim.run (defaultRun) preenche stderr com mensagem ETIMEDOUT quando o processo excede o timeout', (t) => {
  const pasta = mkdtempSync(join(tmpdir(), 'forge-t21-run-'));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  const scriptLento = join(pasta, 'lento.mjs');
  writeFileSync(scriptLento, 'setTimeout(() => {}, 10000);\n');

  const inicio = Date.now();
  const r = aim.run(scriptLento, [], { timeout: 250 });
  const ms = Date.now() - inicio;

  assert.ok(ms < 4000, `esperava interrupção rápida, levou ${ms}ms`);
  assert.equal(r.code, -1);
  assert.match(r.stderr, /tempo limite excedido \(ETIMEDOUT\)/);
});

test('C1.3 ataque: memoria.mjs exporta SUBCOMANDO_TIMEOUT_MS = 30000 e encaminha timeout para git e subcomandos', async () => {
  assert.equal(memoriaMod.SUBCOMANDO_TIMEOUT_MS, 30000, 'memoria.mjs deve exportar SUBCOMANDO_TIMEOUT_MS = 30000');

  for (const [rotulo, timeoutMs, gitEsperado, subEsperado] of [
    ['omissão', undefined, 15000, 30000],
    ['explícito', 321, 321, 321],
  ]) {
    const c = novaCaixa();
    const sys = sysDaCaixa(c);
    if (timeoutMs !== undefined) sys.timeoutMs = timeoutMs;
    const chamadas = [];
    const runReal = sys.run;
    sys.run = (cmd, args, opts = {}) => {
      chamadas.push({ cmd, args, timeout: opts.timeout });
      return runReal(cmd, args, opts);
    };
    const r = await memoriaMod.main(['--aplicar', '--raiz', c.proj], { sys, escrever: () => {} });
    assert.equal(r, 0, `${rotulo}: falhou com código ${r}`);

    const gits = chamadas.filter((x) => x.cmd === 'git');
    assert.ok(gits.length >= 3, `${rotulo}: esperava chamadas git`);
    for (const g of gits) {
      assert.equal(g.timeout, gitEsperado, `${rotulo}: git ${g.args.join(' ')} devia receber timeout ${gitEsperado}`);
    }
    for (const sub of ['init', 'install-hooks', 'doctor']) {
      const cSub = chamadas.find((x) => x.args.includes(sub));
      assert.ok(cSub, `${rotulo}: falta chamada ${sub}`);
      assert.equal(cSub.timeout, subEsperado, `${rotulo}: ${sub} devia receber timeout ${subEsperado}`);
    }
  }
});

test('C1.3 ataque: memoria.mjs falha fechado em < 5s quando init, install-hooks ou doctor travam (sys.timeoutMs = 300)', async (t) => {
  const dirWrap = mkdtempSync(join(tmpdir(), 'forge-t21-wrap-'));
  t.after(() => rmSync(dirWrap, { recursive: true, force: true }));
  const wrapper = join(dirWrap, 'ai-memory-wrapper.mjs');
  const falsoUrl = pathToFileURL(FALSO).href;
  writeFileSync(
    wrapper,
    [
      "const args = process.argv.slice(2);",
      "const trava = process.env.AIM_TRAVA_SUB;",
      "const COM_VALOR = new Set(['--data-dir', '--config', '--agent', '--scope', '--server-url', '--project-strategy', '--auth-token', '--transport', '--bind', '--workspace', '--project']);",
      "let sub = null;",
      "for (let i = 0; i < args.length; i++) {",
      "  if (COM_VALOR.has(args[i])) i++;",
      "  else if (!args[i].startsWith('-')) { sub = args[i]; break; }",
      "}",
      "if (trava && sub === trava) {",
      "  setTimeout(() => process.exit(0), 8000);",
      "} else {",
      `  await import(${JSON.stringify(falsoUrl)});`,
      "}",
      "",
    ].join('\n'),
  );

  for (const [sub, codigoEsperado, padraoErro] of [
    ['init', 1, /ai-memory init falhou \(saída -1\).*tempo limite excedido \(ETIMEDOUT\)/],
    ['install-hooks', 1, /ai-memory install-hooks falhou \(saída -1\).*tempo limite excedido \(ETIMEDOUT\)/],
    ['doctor', 3, /tempo limite excedido \(ETIMEDOUT\)[\s\S]*ai-memory doctor saiu com -1/],
  ]) {
    await t.test(`subcomando ${sub} travado sai ${codigoEsperado} em < 5s`, async () => {
      const c = novaCaixa();
      c.perfil.pastas.ai_memory_binario = wrapper;
      c.env.AIM_TRAVA_SUB = sub;
      const sys = sysDaCaixa(c);
      sys.timeoutMs = 300;
      const linhas = [];
      const inicio = Date.now();
      const code = await memoriaMod.main(['--aplicar', '--raiz', c.proj], {
        sys,
        escrever: (txt) => linhas.push(String(txt)),
      });
      const ms = Date.now() - inicio;
      const out = linhas.join('\n');
      assert.ok(ms < 5000, `${sub}: demorou ${ms}ms (esperava < 5000ms)`);
      assert.equal(code, codigoEsperado, `${sub}: saída ${code}, texto:\n${out}`);
      assert.match(out, padraoErro, `${sub}: saída sem detalhe esperado:\n${out}`);
    });
  }
});

// ---- C1.4: bin/forge.mjs MEMORIA_TIMEOUT_MS, memoriaPadrao e ErroInit ----

test('C1.4 ataque: bin/forge.mjs exporta MEMORIA_TIMEOUT_MS = 60000 e memoriaPadrao respeita timeout curto', (t) => {
  assert.equal(forge.MEMORIA_TIMEOUT_MS, 60000, 'bin/forge.mjs deve exportar MEMORIA_TIMEOUT_MS = 60000');
  assert.equal(typeof forge.memoriaPadrao, 'function', 'bin/forge.mjs deve exportar memoriaPadrao');

  const base = mkdtempSync(join(tmpdir(), 'forge-t21-mempadrao-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const memDir = join(base, 'forge', 'memoria');
  mkdirSync(memDir, { recursive: true });
  writeFileSync(join(memDir, 'memoria.mjs'), 'setTimeout(() => process.exit(0), 7000);\n');

  const inicio = Date.now();
  const r = forge.memoriaPadrao(base, { timeout: 300 });
  const ms = Date.now() - inicio;

  assert.ok(ms < 4000, `memoriaPadrao demorou ${ms}ms (esperava < 4000ms)`);
  assert.equal(r.error?.code, 'ETIMEDOUT', `esperava error.code === 'ETIMEDOUT', veio ${r.error?.code}`);
});

test('C1.4 ataque: passo ai-memory de init() lança ErroInit com ETIMEDOUT e tempo limite excedido quando memoria() expira', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'forge-t21-init-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const pasta = join(base, 'proj');
  mkdirSync(home, { recursive: true });
  const perfil = join(base, 'responsavel.json');
  writeFileSync(perfil, JSON.stringify({ versao: 1, pastas: { ai_memory_binario: FALSO } }));

  assert.throws(
    () => forge.init(pasta, {
      nome: 'proj',
      sim: true,
      catalogos: [FIX_PERFIS],
      detetor: null,
      terminal: false,
      env: {},
      responsavel: { env: { FORGE_RESPONSAVEL: perfil }, home },
      gh: () => ({ status: 1, stdout: '', stderr: '' }),
      which: () => null,
      claudeDir: home,
      memoria: () => ({
        status: null,
        error: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }),
        stdout: '',
        stderr: '',
      }),
    }),
    (err) => err instanceof forge.ErroInit
      && /ETIMEDOUT/.test(err.message)
      && /tempo limite excedido/.test(err.message)
      && /forge memoria --plano --raiz/.test(err.message),
  );
});

// ---- C2: risco.mjs identidade-agente (T20#1) ----

test('C2 ataque: identidade-agente rejeita 2.º argumento posicional e opção desconhecida sem gravar na worktree', (t) => {
  const { worktrees } = criaRepoComWorktrees(t, ['wt-extra', 'wt-flag']);

  for (const [nomeWt, argvExtra] of [
    ['wt-extra', [worktrees['wt-extra'], 'extra-lixo']],
    ['wt-flag', [worktrees['wt-flag'], '--desconhecida']],
  ]) {
    const wt = worktrees[nomeWt];
    assert.throws(
      () => risco.main(['identidade-agente', ...argvExtra]),
      (err) => err instanceof Error && /risco\.mjs rota .*identidade-agente/.test(err.message),
      `esperava erro de uso para ${argvExtra.join(' ')}`,
    );
    assert.notEqual(
      gitEm(wt, ['config', '--worktree', '--get', 'user.name'], { permitirFalha: true }).status,
      0,
      `${nomeWt}: user.name não devia ter sido gravado`,
    );
    assert.notEqual(
      gitEm(wt, ['config', '--worktree', '--get', 'user.email'], { permitirFalha: true }).status,
      0,
      `${nomeWt}: user.email não devia ter sido gravado`,
    );
  }
});

test('C2 controlo: invocações válidas de identidade-agente continuam a funcionar', (t) => {
  const { worktrees } = criaRepoComWorktrees(t, ['wt1', 'wt2', 'wt3']);

  const r1 = risco.main(['identidade-agente', worktrees.wt1]);
  assert.equal(resolve(r1.worktree), resolve(worktrees.wt1));
  assert.equal(r1.papel, 'implementador');
  assert.equal(gitEm(worktrees.wt1, ['config', '--worktree', '--get', 'user.email']).stdout.trim(), 'forge-implementador@forge.invalid');

  const r2 = risco.main(['identidade-agente', '--raiz', worktrees.wt2]);
  assert.equal(resolve(r2.worktree), resolve(worktrees.wt2));
  assert.equal(r2.papel, 'implementador');
  assert.equal(gitEm(worktrees.wt2, ['config', '--worktree', '--get', 'user.name']).stdout.trim(), 'Forge (implementador)');

  const r3 = risco.main(['identidade-agente', worktrees.wt3, '--papel', 'critico']);
  assert.equal(resolve(r3.worktree), resolve(worktrees.wt3));
  assert.equal(r3.papel, 'critico');
  assert.equal(gitEm(worktrees.wt3, ['config', '--worktree', '--get', 'user.email']).stdout.trim(), 'forge-critico@forge.invalid');
});
