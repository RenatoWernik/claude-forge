// O git do portão (P07 e P08), partilhado pelo motor e pelas regras desta pasta. Autónomo: só importa node: (a cópia em uso fica sozinha em
// .forge/hooks/portao/).
// As regras que «bloqueiam em erro» (P08) separam dois casos: «não se aplica» (o diretório não está num repositório git: nenhum `.git` num
// antepassado, lido no disco, sem spawn e sem depender da língua do git) e «ilegível» (o git falhou num repositório: lança, e o motor barra).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// O prazo comum de uma avaliação (P08-ajustes, A4): o Claude Code mata o hook aos 60 s (o `timeout: 60` do portão no .claude/settings.json do projeto anterior em
// versão anterior) e um hook morto DEIXA PASSAR. Um push faz vários spawns (as leituras dos commits, o git, o gh) e a soma dos timeouts de cada um passava os
// 60 s; por isso o motor abre um prazo de 50 s no início de cada avaliação (abrePrazo) e cada spawn corre só no que resta dele. Passado o prazo, o spawn
// não corre e devolve um erro: quem o chamou lança e a regra barra. Fora do motor (CLI, scripts) não há prazo: vale o timeout de cada spawn.
export const PRAZO_MS = 50000;
let fim = Infinity;
export const abrePrazo = (ms = PRAZO_MS) => { fim = Date.now() + ms; };
export function dentroDoPrazo(exe, args, opcoes = {}) {
  const resta = fim - Date.now();
  if (resta <= 0) return { status: null, stdout: '', stderr: '', error: new Error(`passou o prazo do portão (${PRAZO_MS / 1000} s, abaixo dos 60 s do hook)`) };
  return spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28, ...opcoes, timeout: Math.min(opcoes.timeout ?? 45000, resta) });
}
// 45 s por spawn (o `git log -p` de 2000 commits cabe com folga: medida no teste do floor-guard), dentro do prazo
export const git = (dir, ...a) => dentroDoPrazo('git', ['-C', dir, ...a], { timeout: 45000 });
export const ramoDe = (dir) => { const r = git(dir, 'symbolic-ref', '--short', '-q', 'HEAD'); return r.status === 0 ? r.stdout.trim() : ''; };

// um `.git` (pasta, ou ficheiro de uma worktree) em `dir` ou num antepassado
export function dentroDeRepositorio(dir) {
  for (let d = resolve(dir), antes = ''; d !== antes; antes = d, d = dirname(d)) if (existsSync(join(d, '.git'))) return true;
  return false;
}

const primeira = (r) => String(r.error?.message ?? (r.stderr || `saída ${r.status}`)).trim().split('\n')[0];
export const erroGit = (o, r) => new Error(`não consegui ler ${o} (git: ${primeira(r)}); não correu, e não correu conta como falha`);

// o ramo atual de um repositório: '' com a HEAD solta (symbolic-ref sai 1); qualquer outra falha lança
export function ramoEstrito(dir, g = git) {
  const r = g(dir, 'symbolic-ref', '--short', '-q', 'HEAD');
  if (r.status === 0) return r.stdout.trim();
  if (r.status === 1 && !r.error) return '';
  throw erroGit(`o ramo de ${dir}`, r);
}

// a raiz do repositório (rev-parse --show-toplevel); lança se o git falhar
export function topoDe(dir, g = git) {
  const r = g(dir, 'rev-parse', '--show-toplevel');
  if (r.status !== 0 || r.error) throw erroGit(`a raiz do repositório de ${dir}`, r);
  return r.stdout.trim();
}

// a pasta do checkout principal (a mãe do git-common-dir): comum a todas as worktrees do repositório
export function checkoutPrincipal(dir, g = git) {
  const r = g(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (r.status !== 0 || r.error) throw erroGit(`o checkout principal de ${dir}`, r);
  return dirname(r.stdout.trim());
}

// uma ref existe? (rev-parse --verify --quiet sai 1 quando não existe); qualquer outra falha lança
export function existeRef(dir, ref, g = git) {
  const r = g(dir, 'rev-parse', '--verify', '--quiet', ref);
  if (r.status === 0) return true;
  if (r.status === 1 && !r.error) return false;
  throw erroGit(`a ref ${ref} em ${dir}`, r);
}
