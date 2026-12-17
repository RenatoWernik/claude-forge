// Apoio dos testes do check-ticket (P15): um projeto sintético instalado (forge.config.json, forge/suites.json, forge/mapa-suites.json) com o perfil web-python-ts
// e o gancho `check_ticket` dele (perfis/stack/web-python-ts/check-ticket.mjs, copiado para forge/perfis/), as dependências declaradas (web/ = node, api/ = python),
// uma migração e um ataque da Ronda −1 na base, e um ramo `ramo` por cima da `main`. O executor é um falso (o passo 8 só lê o ficheiro de resultados).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFESTO, MAPA } from './mv-repo.mjs';

export const GANCHO = fileURLToPath(new URL('../../../perfis/stack/web-python-ts/check-ticket.mjs', import.meta.url));
export const SCRIPT = fileURLToPath(new URL('../../motor/check-ticket.mjs', import.meta.url));
export const DEPS = [
  { tipo: 'node', lock: 'web/package-lock.json', manifesto: 'web/package.json', ligacao: 'web/node_modules' },
  { tipo: 'python', lock: 'api/requirements.lock', manifesto: 'api/requirements.txt', ligacao: 'api/.venv' },
];
const PACOTE = { name: 'web', dependencies: { a: '^1.0.0' }, devDependencies: { b: '2.0.0' } };

// `gancho: false` instala o perfil sem o campo check_ticket; `perfil: false` não instala perfil nenhum
export function projeto({ gancho = true, perfil = true, manifesto = MANIFESTO, deps = DEPS } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'check-ticket-'));
  const git = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  const escreve = (rel, txt = 'select 1;\n') => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  const commita = (m) => { git('add', '-A'); git('commit', '-q', '-m', m); };
  git('init', '-q', '-b', 'main');
  escreve('.gitignore', '.forge/\nnode_modules/\n');
  escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 'web-python-ts' }));
  escreve('forge/suites.json', JSON.stringify(manifesto, null, 2));
  escreve('forge/mapa-suites.json', JSON.stringify(MAPA));
  if (perfil) {
    escreve('forge/perfis/web-python-ts/perfil.json', JSON.stringify({ versao: 1, nome: 'web-python-ts', suites: 'suites.json', mapa: 'mapa.json', dependencias: deps, ...(gancho ? { check_ticket: 'check-ticket.mjs' } : {}) }));
    if (gancho) copyFileSync(GANCHO, join(d, 'forge', 'perfis', 'web-python-ts', 'check-ticket.mjs'));
  }
  escreve('web/lib/m.mjs', 'export const versao = 1;\n');
  escreve('web/package.json', JSON.stringify(PACOTE, null, 2));
  escreve('web/package-lock.json', JSON.stringify({ name: 'web', lockfileVersion: 3, packages: { '': PACOTE } }, null, 2));
  mkdirSync(join(d, 'web', 'node_modules'), { recursive: true });
  escreve('api/requirements.txt', '-r requirements-base.txt\nhttpx[http2]>=0.27  # extra\n');
  escreve('api/requirements-base.txt', 'Fast_API>=0.1,<1\n');
  escreve('api/requirements.lock', 'fast-api==0.2\nhttpx==0.28.1\n');
  escreve('api/migrations/0010_a.sql'); escreve('api/migrations/0010_b.sql'); // números repetidos que já vinham da base
  escreve('api/tests/critico/test_ataque_base.py', 'def test_x():\n    assert 1\n');
  commita('base');
  git('checkout', '-q', '-b', 'ramo');
  const limpa = () => { spawnSync('git', ['-C', d, 'worktree', 'prune'], { windowsHide: true }); rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); };
  return { d, git, escreve, commita, limpa };
}

// o executor falso: grava os resultados em .forge/resultados/falso.json (o formato do executor) e devolve `codigo`; `sha` por omissão o HEAD
export function executorFalso(d, { codigo = 0, estado = 'pass', completo = true, sha = null, chamadas = [], ci = false } = {}) {
  return async (argv, { saida }) => {
    chamadas.push(argv);
    // o executor local recebe `--suites a,b`; o testes-ci (ci: true) recebe as unidades primeiro, antes das opções
    const suites = ci ? argv.slice(0, argv.findIndex((x) => x.startsWith('--'))) : argv[argv.indexOf('--suites') + 1].split(',');
    const f = join(d, '.forge', 'resultados', ci ? 'ci-falso.json' : 'falso.json');
    const head = spawnSync('git', ['-C', d, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify({ completo, valido: true, sha: sha ?? head, unidades: suites.map((s) => ({ suite: s, estado, ficheiro: `${s}.tap`, tap: `.forge/${s}.tap` })), suites: Object.fromEntries(suites.map((s) => [s, { estado }])) }));
    saida(`executor: ${suites.length} unidades → ${f}`);
    return codigo;
  };
}
