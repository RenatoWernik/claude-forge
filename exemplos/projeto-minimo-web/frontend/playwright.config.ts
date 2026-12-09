import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { defineConfig, type ReporterDescription } from '@playwright/test';

// E2E: a API própria (banco `<prefixo>e2e_<id>` descartável, no Postgres de testes do perfil) e o front-end de produção, em portas livres.
// Os valores escolhem-se aqui, uma vez, no processo principal, e passam aos outros (workers, servidores) pelo ambiente.
// Para fixar um deles: E2E_API_PORT, E2E_WEB_PORT ou E2E_DB.
function portaLivre(): number {
  const codigo = "const s=require('node:net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})";
  return Number(execFileSync(process.execPath, ['-e', codigo], { windowsHide: true }).toString().trim());
}
function daExecucao(nome: string, valor: () => string): string {
  process.env[nome] ??= valor();
  return process.env[nome] as string;
}
const API_PORT = Number(daExecucao('E2E_API_PORT', () => String(portaLivre())));
const WEB_PORT = Number(daExecucao('E2E_WEB_PORT', () => String(portaLivre())));
// FORGE_TEST_PREFIXO: o banco do E2E leva o prefixo da worktree, como os bancos do pytest; sem os _ do fim (`a_` e `a` são o mesmo), como o
// e2e-servidor.mjs e o preflight do perfil.
const PREFIXO = process.env.FORGE_TEST_PREFIXO ? `${process.env.FORGE_TEST_PREFIXO.replace(/_+$/, '')}_` : '';
// Com os servidores do e2e-servidor.mjs do perfil de pé (E2E_SERVIDOR_EXTERNO=1) o banco é o da API deles, que o script guarda no registo.
function bancoDoServidorExterno(): string | undefined {
  if (process.env.E2E_SERVIDOR_EXTERNO !== '1') return undefined;
  try { return JSON.parse(readFileSync(path.resolve(process.cwd(), '.next', 'e2e-servidor.json'), 'utf8')).db; } catch { return undefined; }
}
daExecucao('E2E_DB', () => bancoDoServidorExterno() ?? `${PREFIXO}e2e_${randomBytes(4).toString('hex')}`);
const LOGS = daExecucao('E2E_LOG_DIR', () => path.join(os.tmpdir(), `e2e-${process.env.E2E_DB}`, 'logs'));
mkdirSync(LOGS, { recursive: true });
const PYTHON = daExecucao('E2E_PYTHON', () => path.resolve(process.cwd(), '../backend/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'));

// Modo lote do Forge (FORGE_MODO_LOTE=1): cada falha repete-se até 2 vezes e o relatório JSON (E2E_RELATORIO) alimenta o gancho flaky do perfil.
// O JUnit só com o destino definido (sem ele o reporter escreve o XML no stdout, que o executor lê). Um destino relativo conta a partir da RAIZ do
// repositório, como o --junitxml= do pytest-bloco.mjs do perfil (o manifesto escreve .forge/relatorios/<suíte>.xml, que a CI recolhe); o
// Playwright resolvê-lo-ia a partir da pasta desta config (frontend/).
const MODO_LOTE = process.env.FORGE_MODO_LOTE === '1';
function raizDoRepositorio(): string {
  try { return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return path.resolve(process.cwd(), '..'); }
}
const JUNIT = process.env.PLAYWRIGHT_JUNIT_OUTPUT_FILE || process.env.PLAYWRIGHT_JUNIT_OUTPUT_NAME;
const reporter: ReporterDescription[] = [['line']];
if (JUNIT) reporter.push(['junit', { outputFile: path.resolve(raizDoRepositorio(), JUNIT) }]);
if (MODO_LOTE) reporter.push(['json', { outputFile: process.env.E2E_RELATORIO ?? 'test-results/relatorio.json' }]);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: MODO_LOTE ? 2 : 0,
  reporter,
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } }],
  webServer: [
    {
      command: `"${PYTHON}" -m tests.e2e_serve > "${path.join(LOGS, 'api.out.log')}" 2>&1`,
      cwd: '../backend',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: { E2E_API_PORT: String(API_PORT) },
      timeout: 60_000,
      reuseExistingServer: true, // o e2e-servidor.mjs do perfil pode já ter a API de pé (build uma vez por commit)
    },
    {
      command: `npm run build && npm run start -- -p ${WEB_PORT} > "${path.join(LOGS, 'web.out.log')}" 2>&1`,
      url: `http://127.0.0.1:${WEB_PORT}/`,
      env: { API_URL: `http://127.0.0.1:${API_PORT}` },
      timeout: 240_000,
      reuseExistingServer: true,
    },
  ],
});
