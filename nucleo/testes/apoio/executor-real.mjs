// Apoio dos testes que lançam o executor real (P04; o essencial do critico-infra-01-r0-comum.mjs do projeto anterior, sem o específico do projeto anterior e a correr em
// Windows, macOS e Linux): repositórios descartáveis no layout do Forge, o executor em segundo plano e o registo de entradas e saídas das vagas.
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { instalaPerfilNoRepo } from './perfil-de-teste.mjs';

export const EXECUTOR = fileURLToPath(new URL('../../motor/executor.mjs', import.meta.url));
export const REGISTO = fileURLToPath(new URL('./registo-vaga.mjs', import.meta.url));
export const CONFIG = '{"versao":1,"projeto":{"nome":"t"},"perfil_stack":"t"}';

const BASE = mkdtempSync(join(tmpdir(), 'fv2-exec-'));
process.on('exit', () => {
  try {
    rmSync(BASE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* um processo ainda a segura: fica para a limpeza do tmp */
  }
});
export const pasta = (nome) => mkdtempSync(join(BASE, `${nome}-`));

export function git(dir, ...a) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

// um repositório descartável com estes ficheiros (caminho relativo → texto), a configuração do Forge e um commit
export function repo(nome, ficheiros) {
  const dir = pasta(nome);
  git(dir, 'init', '-q', '-b', 'main');
  instalaPerfilNoRepo(dir); // os formatos que o núcleo não nomeia (P19a); um ficheiro do teste em forge/perfis/t/ substitui-o
  for (const [rel, txt] of Object.entries({ 'forge.config.json': CONFIG, '.gitignore': '.forge/\n', ...ficheiros })) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), txt);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'inicio');
  return dir;
}

export const manifesto = (suites, extra = {}) => `${JSON.stringify({ versao: 1, paralelo: 1, vagas_globais: 3, carga_sensivel: 3, orcamento_s: 170, env: {}, suites, ...extra }, null, 2)}\n`;

// o ambiente de um executor de teste: sem tokens nem variáveis que mudam o executor; disco simulado; vagas próprias (o `extra` manda)
export function ambiente(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(GH_|GITHUB_)/i.test(k) || /^(NODE_OPTIONS|NODE_TEST_CONTEXT|FORGE_RESPONSAVEL)$|^(FORGE_|E2E_)/i.test(k)) continue;
    env[k] = v;
  }
  env.FORGE_TESTE_DISCO_LIVRE_GB = '500';
  env.FORGE_VAGAS_DIR = pasta('vagas');
  return { ...env, ...extra };
}

// R11: as raízes onde o teste em curso lança o executor (o limpo() de apoio/motor-robustez.mjs mata, no fim do teste, os motores delas)
export const ESCOPO = new AsyncLocalStorage();

// o executor contra um repositório; devolve o processo, com `saida` e `fim` (o código de saída)
export function lancaExecutor(raiz, env, args = ['--todas']) {
  ESCOPO.getStore()?.add(raiz);
  const p = spawn(process.execPath, [EXECUTOR, ...args, '--raiz', raiz], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  p.saida = '';
  p.stdout.on('data', (b) => { p.saida += b; });
  p.stderr.on('data', (b) => { p.saida += b; });
  p.fim = new Promise((ok) => p.on('close', (rc) => ok(rc)));
  return p;
}

// os PIDs que um teste já matou: o número pode ser reciclado por outro processo, por isso a limpeza não volta a matá-lo (ex.: o motor morto à
// mão na «trava órfã» do executor-vagas fica sem `fim` e com um batimento recente)
export const MORTOS_PID = new Set();
// só a árvore do PID que o teste lançou (nunca por nome): taskkill /T no Windows; o grupo do processo, ou o próprio, no resto
export function mataArvore(pid) {
  if (!pid) return;
  MORTOS_PID.add(pid);
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* já morreu */
      }
    }
  }
}
export const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
export const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
export const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
export const lerJsonl = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
export function concorrenciaMax(eventos) {
  let n = 0;
  let max = 0;
  for (const e of [...eventos].sort((a, b) => a.t - b.t || (a.ev === 'sai' ? -1 : 1))) {
    n += e.ev === 'entra' ? 1 : -1;
    max = Math.max(max, n);
  }
  return max;
}
