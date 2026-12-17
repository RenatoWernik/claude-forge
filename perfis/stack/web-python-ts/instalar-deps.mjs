#!/usr/bin/env node
// O instalador de dependências do perfil web-python-ts (porta do instalar() do cache-deps.mjs do projeto anterior, P14b), chamado pelo forge/motor/cache-deps.mjs:
//   node instalar-deps.mjs <node|python> <pasta-a-encher> <lock> [manifesto]
// node: `npm ci` numa pasta com o package.json e o lock; a pasta a encher tem de se chamar node_modules (é onde o npm instala).
// python: venv na pasta a encher + `pip install -r <lock>` com o python desse venv (FORGE_PYTHON escolhe o python que cria o venv).
// shortcut (projeto anterior): o venv é criado na pasta temporária e renomeado; os lançadores pytest/pip ficam com o caminho velho. `python -m pytest` funciona.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const [tipo, destino, lock, manifesto] = process.argv.slice(2);
const win = process.platform === 'win32';

function node() {
  if (basename(destino) !== 'node_modules' || !manifesto) { console.error('instalar-deps: node precisa de uma pasta node_modules e do manifesto (package.json)'); return 2; }
  const pasta = dirname(destino);
  mkdirSync(pasta, { recursive: true });
  copyFileSync(manifesto, join(pasta, 'package.json'));
  copyFileSync(lock, join(pasta, 'package-lock.json'));
  const r = spawnSync(win ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'], { cwd: pasta, stdio: 'inherit', shell: win, windowsHide: true });
  if (!r.status) mkdirSync(destino, { recursive: true }); // um lock sem pacotes não cria node_modules, e a ligação precisa do alvo
  return r.status ?? 1;
}

function python() {
  const venv = spawnSync(process.env.FORGE_PYTHON || (win ? 'python' : 'python3'), ['-m', 'venv', destino], { stdio: 'inherit', windowsHide: true });
  if (venv.status) return venv.status ?? 1;
  return spawnSync(join(destino, win ? 'Scripts' : 'bin', win ? 'python.exe' : 'python'), ['-m', 'pip', 'install', '-q', '-r', lock], { stdio: 'inherit', windowsHide: true }).status ?? 1;
}

const f = { node, python }[tipo];
if (!f || !destino || !lock) { console.error('uso: instalar-deps.mjs <node|python> <pasta-a-encher> <lock> [manifesto]'); process.exit(2); }
process.exit(f());
