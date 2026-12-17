// Os casos do projeto anterior que testam a configuração do Playwright de um PROJETO (P19-CI, decisão E1 do orquestrador de 09/12): o c1 (o banco do E2E leva
// o prefixo), o «reuseExistingServer» do c2 (build uma vez por commit) e o «playwright.config.ts em modo externo» do infra-01-e2e-repor, sobre o
// projeto de exemplo instalado. Não é um *.test.mjs: precisa do @playwright/test instalado, por isso corre só no job perfil-web-python-ts:
//   PROJETO=<raiz do projeto> node --test perfis/stack/web-python-ts/testes/config-playwright-real.mjs
// Sem o PROJETO ou sem o @playwright/test FALHA (nunca salta: não correu nunca conta como verde).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LER = join(dirname(fileURLToPath(import.meta.url)), 'config-playwright-ler.mjs');
const FRONTEND = process.env.PROJETO ? join(process.env.PROJETO, 'frontend') : null;

function config(extra = {}, cwd = FRONTEND) {
  const env = { ...process.env, ...extra };
  for (const k of ['E2E_DB', 'E2E_API_PORT', 'E2E_WEB_PORT', 'E2E_LOG_DIR', 'E2E_SERVIDOR_EXTERNO', 'FORGE_TEST_PREFIXO', 'FORGE_MODO_LOTE', 'E2E_RELATORIO', 'PLAYWRIGHT_JUNIT_OUTPUT_NAME', 'PLAYWRIGHT_JUNIT_OUTPUT_FILE']) if (!(k in extra)) delete env[k];
  const r = spawnSync(process.execPath, [LER], { cwd, env, encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.equal(r.status, 0, `o playwright.config.ts não carregou: ${r.stderr.slice(-1500)}`);
  return JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1));
}

test('o projeto de exemplo está instalado, com o @playwright/test', () => {
  assert.ok(FRONTEND, 'defina PROJETO (a raiz do projeto de exemplo instalado)');
  assert.ok(existsSync(join(FRONTEND, 'node_modules', '@playwright', 'test', 'package.json')), `sem @playwright/test em ${FRONTEND}/node_modules`);
});

test('C1 com FORGE_TEST_PREFIXO o banco do E2E começa pelo prefixo e tem «e2e»; sem prefixo é e2e_<hex>', () => {
  const p = `critico_${Date.now().toString(16)}`;
  const c = config({ FORGE_TEST_PREFIXO: p });
  assert.ok(c.e2eDb?.startsWith(p) && /e2e/.test(c.e2eDb.slice(p.length)), `com FORGE_TEST_PREFIXO=${p} o E2E usa o banco ${c.e2eDb}`);
  assert.match(config().e2eDb ?? '', /^e2e_[a-f0-9]+$/);
});

test('C2 com a API e a web de pé, reuseExistingServer: true nas duas', async () => {
  const servidores = [];
  try {
    const portas = [];
    for (let i = 0; i < 2; i++) {
      const s = createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
      await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
      servidores.push(s);
      portas.push(s.address().port);
    }
    const c = config({ E2E_API_PORT: String(portas[0]), E2E_WEB_PORT: String(portas[1]) });
    for (const porta of portas) {
      const w = c.servidores.find((x) => x.url && new URL(x.url).port === String(porta));
      assert.ok(w, `nenhum webServer na porta ${porta}: ${JSON.stringify(c.servidores)}`);
      assert.equal(w.reutiliza, true, `o webServer ${w.url} não reusa o servidor de pé`);
    }
  } finally { for (const s of servidores) s.close(); }
});

test('repor: em modo externo lê o banco do registo; sem o modo externo escolhe um novo; o prefixo perde o _ final', () => {
  const dir = mkdtempSync(join(tmpdir(), 'repor-cfg-'));
  try {
    copyFileSync(join(FRONTEND, 'playwright.config.ts'), join(dir, 'playwright.config.ts'));
    copyFileSync(join(FRONTEND, 'package.json'), join(dir, 'package.json'));
    symlinkSync(join(FRONTEND, 'node_modules'), join(dir, 'node_modules'), 'junction');
    mkdirSync(join(dir, '.next'), { recursive: true });
    writeFileSync(join(dir, '.next', 'e2e-servidor.json'), JSON.stringify({ chave: 'x', db: 'dev_x_e2e_deadbeef' }));
    assert.equal(config({ E2E_SERVIDOR_EXTERNO: '1' }, dir).e2eDb, 'dev_x_e2e_deadbeef');
    assert.match(config({}, dir).e2eDb, /^e2e_[a-f0-9]{8}$/, 'sem o modo externo o registo não conta');
    assert.match(config({ FORGE_TEST_PREFIXO: 'dev_z_' }, dir).e2eDb, /^dev_z_e2e_[a-f0-9]{8}$/, 'prefixo com _ final: sem sublinhado duplo');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('modo lote: 2 repetições e o relatório JSON; fora dele, 0 repetições e só o line (o JUnit só com o destino definido)', () => {
  const lote = config({ FORGE_MODO_LOTE: '1' });
  assert.equal(lote.retries, 2);
  assert.ok(lote.reporters.includes('json'));
  const normal = config();
  assert.equal(normal.retries, 0);
  assert.deepEqual(normal.reporters, ['line']);
  assert.deepEqual(config({ PLAYWRIGHT_JUNIT_OUTPUT_NAME: 'x.xml' }).reporters, ['line', 'junit']);
});

test('o JUnit do manifesto (.forge/relatorios/e2e-1.xml) vai para a .forge/relatorios da RAIZ do repositório, não para a do frontend', () => {
  const c = config({ PLAYWRIGHT_JUNIT_OUTPUT_NAME: '.forge/relatorios/e2e-1.xml' });
  assert.equal(c.destinos.junit, join(process.env.PROJETO, '.forge', 'relatorios', 'e2e-1.xml'));
  const absoluto = join(tmpdir(), 'junit-absoluto.xml');
  assert.equal(config({ PLAYWRIGHT_JUNIT_OUTPUT_FILE: absoluto }).destinos.junit, absoluto);
});
