#!/usr/bin/env node
// Lançador de um bloco do pytest do backend (perfil web-python-ts; porta do pytest-bloco.mjs do projeto anterior em versão anterior). Dá ao pytest o que o
// manifesto escreve em globs: os ficheiros de teste que o bloco nomeia (um teste novo que case com o glob entra sozinho) menos os
// `--ignore=<glob>`. O seletor das afetadas lê os mesmos tokens por aqui, por isso o executor e o «que suítes um diff afeta» nunca
// discordam. Só biblioteca padrão.
//   node <perfil>/pytest-bloco.mjs [--ignore=<glob>]... <glob de tests/>... [opções do pytest]      (cwd = raiz do repositório)
// A pasta do backend é a `raiz` do grupo `backend` do mapa das suítes (forge.config.json → manifesto.mapa). O que não começa por
// `tests/` passa ao pytest tal como está; `--junitxml=` relativo conta a partir da raiz (o cwd da chamada), não do backend.
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const eAlvo = (t) => /^tests[\\/]/.test(t) && !t.includes('::'); // um node id (tests/x.py::teste) é um alvo do pytest tal como está
const norm = (f) => f.replaceAll('\\', '/');

// os ficheiros de teste de um bloco: os globs de `tests/` do `comando` (a lista de tokens) menos os `--ignore=`; relativos à pasta do backend
export function ficheirosDoBloco(dirBackend, comando) {
  const expande = (g) => globSync(norm(g), { cwd: dirBackend }).map(norm).filter((f) => f.endsWith('.py'));
  const ignorados = new Set(comando.filter((t) => t.startsWith('--ignore=')).flatMap((t) => expande(t.slice(9))));
  return [...new Set(comando.filter(eAlvo).flatMap(expande))].filter((f) => !ignorados.has(f)).sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const raiz = process.cwd();
  const sair = (m) => {
    console.error(`pytest-bloco: ${m}`);
    process.exit(2);
  };
  let backend;
  try {
    const config = JSON.parse(readFileSync(join(raiz, 'forge.config.json'), 'utf8'));
    const mapa = JSON.parse(readFileSync(join(raiz, config.manifesto?.mapa ?? 'forge/mapa-suites.json'), 'utf8'));
    backend = join(raiz, mapa.grupos.backend.raiz);
  } catch (e) {
    sair(`não consegui ler a pasta do backend (forge.config.json → mapa → grupos.backend.raiz): ${e.message}`);
  }
  const args = process.argv.slice(2);
  const ficheiros = ficheirosDoBloco(backend, args);
  if (!ficheiros.length && !args.some((t) => /^tests[\\/].*::/.test(t))) sair('nenhum ficheiro de teste casa com os globs do bloco');
  const resto = args.filter((t) => !eAlvo(t) && !t.startsWith('--ignore=')).map((t) => {
    if (!t.startsWith('--junitxml=')) return t;
    const xml = resolve(raiz, t.slice(11));
    mkdirSync(dirname(xml), { recursive: true });
    return `--junitxml=${xml}`;
  });
  // numa worktree não há .venv: FORGE_PYTHON aponta para o Python da cache (a suíte do Forge define-o)
  const local = process.platform === 'win32' ? join(backend, '.venv', 'Scripts', 'python.exe') : join(backend, '.venv', 'bin', 'python');
  const python = existsSync(local) ? local : process.env.FORGE_PYTHON || local;
  if (!existsSync(python)) sair(`falta o venv do backend (${local}) e o FORGE_PYTHON não aponta para um Python que exista`);
  const r = spawnSync(python, ['-m', 'pytest', ...ficheiros, ...resto], { cwd: backend, stdio: 'inherit', windowsHide: true });
  process.exit(r.status ?? 1);
}
