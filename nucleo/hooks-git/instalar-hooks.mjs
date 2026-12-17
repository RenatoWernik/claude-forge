#!/usr/bin/env node
// Instala os hooks versionados do projeto (porte do projeto anterior #449): `core.hooksPath=.githooks`. O valor é relativo, por isso cada worktree
// usa o `.githooks` do seu próprio checkout; a configuração é a do repositório (partilhada por todas as worktrees), nunca a global.
// #2: nunca troca em silêncio um core.hooksPath diferente, nem desliga hooks ativos em .git/hooks/ (o core.hooksPath faz o git deixar de os correr):
// recusa (saída 1) com o que fazer; `--forcar` troca e diz o que deixou de correr.
//   node forge/hooks-git/instalar-hooks.mjs [--raiz <pasta>] [--forcar]
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const git = (...a) => spawnSync('git', a, { encoding: 'utf8', windowsHide: true });
const i = process.argv.indexOf('--raiz');
const forcar = process.argv.includes('--forcar');
const top = i >= 0 ? { status: 0, stdout: process.argv[i + 1] ?? '.' } : git('rev-parse', '--show-toplevel');
if (top.status !== 0) process.exit(0);
const raiz = top.stdout.trim();
const atual = git('-C', raiz, 'config', '--local', '--get', 'core.hooksPath').stdout.trim();
if (atual !== '.githooks') {
  const pastaGit = join(raiz, '.git', 'hooks');
  const ativos = !atual && existsSync(pastaGit) ? readdirSync(pastaGit).filter((n) => !n.endsWith('.sample')).sort() : [];
  const conflito = atual ? `o core.hooksPath do repositório é «${atual}»` : ativos.length ? `há hooks ativos em .git/hooks/ (${ativos.join(', ')}), que deixariam de correr` : '';
  if (conflito && !forcar) {
    process.stderr.write(`instalar-hooks: ${conflito}; nada mudou. Correção: junte esses hooks aos de .githooks/ e corra de novo com --forcar\n`);
    process.exit(1);
  }
  const r = git('-C', raiz, 'config', '--local', 'core.hooksPath', '.githooks');
  if (r.status !== 0) { process.stderr.write(`instalar-hooks: não consegui definir core.hooksPath: ${r.stderr}`); process.exit(1); }
  process.stdout.write(`instalar-hooks: core.hooksPath=.githooks${conflito ? ` (--forcar: ${conflito})` : ''}\n`);
}
