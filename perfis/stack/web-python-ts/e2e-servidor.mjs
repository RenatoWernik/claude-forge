// Gancho `e2e.servidor` do perfil web-python-ts (porta do e2e-servidor.mjs do projeto anterior, INFRA-01 C2, #577): arranca a API e a web de teste do E2E fazendo o
// build UMA vez por commit. Corre-se com o cwd na raiz da worktree:
//   E2E_API_PORT=… E2E_WEB_PORT=… [E2E_DB=…] [E2E_PYTHON=…] node forge/perfis/web-python-ts/e2e-servidor.mjs [--repor]
// A versão da worktree é o HEAD + o hash do que está por commitar (diff e ficheiros novos): uma alteração por commitar conta como versão nova. O build só
// corre quando essa chave mudou, e só fica marcado depois de acabar bem. Os servidores ficam de pé (destacados) para a corrida seguinte; a configuração
// do Playwright do projeto reusa-os (`reuseExistingServer`). Uma versão nova com servidores de pé mata só os PIDs que este script registou (nunca
// por nome); de pé e sem registo, recusa em vez de servir código velho. Dados nunca se reusam: com `--repor` a API (só ela; o build e a web ficam)
// reinicia-se e o `tests.e2e_serve` do backend recria o banco do E2E vazio. O banco (`E2E_DB`, com o prefixo `FORGE_TEST_PREFIXO` se existir) fica
// no registo para a configuração do Playwright usar o mesmo.
// As pastas da API e da web são as `raiz` dos grupos `backend` e `frontend` do mapa das suítes (como o pytest-bloco.mjs). As sondas: a API em
// E2E_API_SONDA (por omissão /api/health) e a web em E2E_WEB_SONDA (por omissão /). Matar uma árvore: taskkill no Windows, o grupo do processo (o
// servidor nasce destacado, líder do seu grupo) nos outros sistemas.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const raiz = process.cwd();
function pastasDoMapa() {
  try {
    const config = JSON.parse(readFileSync(join(raiz, 'forge.config.json'), 'utf8'));
    const g = JSON.parse(readFileSync(join(raiz, config.manifesto?.mapa ?? 'forge/mapa-suites.json'), 'utf8')).grupos;
    return { fe: join(raiz, g.frontend.raiz), be: join(raiz, g.backend.raiz) };
  } catch (e) { console.error(`e2e-servidor: não consegui ler as pastas da API e da web (forge.config.json → mapa → grupos.backend/frontend.raiz): ${e.message}`); process.exit(2); }
}
const { fe, be } = pastasDoMapa();
const api = process.env.E2E_API_PORT, web = process.env.E2E_WEB_PORT, repor = process.argv.includes('--repor');
if (!api || !web) { console.error('e2e-servidor: defina E2E_API_PORT e E2E_WEB_PORT'); process.exit(2); }
const win = process.platform === 'win32';
const python = process.env.E2E_PYTHON ?? join(be, '.venv', win ? 'Scripts' : 'bin', win ? 'python.exe' : 'python');
const registo = join(fe, '.next', 'e2e-servidor.json');
const URL_API = `http://127.0.0.1:${api}${process.env.E2E_API_SONDA ?? '/api/health'}`, URL_WEB = `http://127.0.0.1:${web}${process.env.E2E_WEB_SONDA ?? '/'}`;

// E2E_SONDA_MS: o tempo da sonda «há um servidor de pé?» (1 s por omissão; um teste numa máquina carregada dá-lhe mais, para uma API de pé nunca parecer em baixo; uma porta fechada recusa de imediato)
const sondaMs = Number(process.env.E2E_SONDA_MS) > 0 ? Number(process.env.E2E_SONDA_MS) : 1000;
const responde = async (u) => { try { return (await fetch(u, { signal: AbortSignal.timeout(sondaMs) })).ok; } catch { return false; } };
const git = (...a) => spawnSync('git', a, { cwd: raiz, encoding: 'buffer', maxBuffer: 1 << 28, windowsHide: true }).stdout ?? Buffer.alloc(0);
const mataArvore = (pid) => {
  if (!pid) return;
  if (win) { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); return; }
  try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* já morreu */ } }
};
const lerRegisto = () => { try { return JSON.parse(readFileSync(registo, 'utf8')); } catch { return {}; } };

function chaveDaVersao() {
  const h = createHash('sha256').update(git('rev-parse', 'HEAD')).update(git('diff', 'HEAD', '--binary'));
  for (const f of git('ls-files', '-z', '-o', '--exclude-standard').toString('utf8').split('\0').filter(Boolean)) {
    try { h.update(`\0${f}\0`).update(readFileSync(join(raiz, f))); } catch { h.update(`\0${f}\0?`); }
  }
  return h.digest('hex');
}

function destacado(comando, args, cwd, env, nomeLog, shell = false) {
  const dir = process.env.E2E_LOG_DIR;
  let saida = 'ignore';
  if (dir) { mkdirSync(dir, { recursive: true }); saida = openSync(join(dir, nomeLog), 'a'); }
  const p = spawn(comando, args, { cwd, env: { ...process.env, ...env }, shell, detached: true, stdio: ['ignore', saida, saida], windowsHide: true });
  p.unref();
  return p.pid;
}

const chave = chaveDaVersao();
const antes = lerRegisto();
const atual = antes.chave === chave && existsSync(join(fe, '.next', 'BUILD_ID'));
let [upApi, upWeb] = await Promise.all([responde(URL_API), responde(URL_WEB)]);
const prefixo = (process.env.FORGE_TEST_PREFIXO ?? '').replace(/_+$/, ''); // sem os _ do fim (a mesma normalização que o backend deve usar)
const db = process.env.E2E_DB || antes.db || `${prefixo ? `${prefixo}_` : ''}e2e_${randomBytes(4).toString('hex')}`;

if (!atual) {
  for (const [nome, pid] of [['api', antes.apiPid], ['web', antes.webPid]]) {
    if (nome === 'api' ? upApi : upWeb) {
      if (!pid) { console.error(`e2e-servidor: há um servidor ${nome} de pé que este script não lançou e a versão mudou; pare-o ou use outra porta`); process.exit(1); }
      mataArvore(pid);
    }
  }
  upApi = upWeb = false;
  rmSync(registo, { force: true }); // um build a meio nunca fica marcado
  const build = spawnSync('npm run build', { cwd: fe, shell: true, stdio: 'inherit', windowsHide: true });
  if (build.status) { console.error('e2e-servidor: o build falhou'); process.exit(1); }
  writeFileSync(registo, JSON.stringify({ chave, db }));
}

if (repor && upApi) { // a API de pé tem o banco com os dados da corrida anterior: pára-se (só o PID registado) e sobe outra, que recria o banco
  const pid = atual ? antes.apiPid : undefined;
  if (!pid) { console.error('e2e-servidor: --repor precisa de parar a API de pé, mas este script não registou o PID dela; pare-a ou use outra porta'); process.exit(1); }
  mataArvore(pid);
  for (let i = 0; i < 50 && await responde(URL_API); i++) await new Promise((r) => setTimeout(r, 100));
  upApi = false;
}

const novo = { chave, db, apiPid: atual ? antes.apiPid : undefined, webPid: atual ? antes.webPid : undefined };
if (!upApi) {
  const dev = process.env.E2E_DEV_PORT;
  const origens = [web, ...(dev ? [dev] : [])].flatMap((p) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]).join(',');
  novo.apiPid = destacado(python, ['-m', 'tests.e2e_serve'], be, { E2E_DB: db, ORIGENS_PERMITIDAS: process.env.ORIGENS_PERMITIDAS ?? origens, HOSTS_PERMITIDOS: '127.0.0.1,localhost' }, 'api.out.log');
}
if (!upWeb) novo.webPid = destacado(`npm run start -- -p ${web}`, [], fe, { API_URL: `http://127.0.0.1:${api}` }, 'web.out.log', true);
writeFileSync(registo, JSON.stringify(novo));

const limite = Date.now() + 90_000;
while (Date.now() < limite) {
  if (await responde(URL_API) && await responde(URL_WEB)) { console.log(upApi && upWeb ? 'e2e-servidor: reusa os servidores de pé' : 'e2e-servidor: servidores prontos'); process.exit(0); }
  await new Promise((r) => setTimeout(r, 300));
}
console.error('e2e-servidor: a API ou a web não responderam a tempo');
process.exit(1);
