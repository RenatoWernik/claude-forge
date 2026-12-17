// 6. Segredos do ambiente de testes no push. P09: porte de projeto-anterior (linhas 339–364 em versão anterior), tal e qual; só o `git`
//    passa a ser o do portão (../git.mjs). Autónomo: só importa da pasta do portão (a cópia em uso fica sozinha em .forge/hooks/portao/).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { comDiretorio, GIT_PUSH } from '../comandos.mjs';
import { git, topoDe } from '../git.mjs';

// 6. Segredos do ambiente de testes no push: as senhas e MASTER_KEY sintéticas de todos os .forge/ambiente-teste.json das worktrees do
//    repositório (uma evidência copiada de outra worktree também conta), procuradas no diff dos commits que ainda não estão no remoto.
export function segredosDeTeste(top, g = git) {
  const r = g(top, 'worktree', 'list', '--porcelain');
  const raizes = new Set([top, ...(r.status === 0 ? r.stdout.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).trim()) : [])]);
  const fora = new Set();
  for (const w of raizes) {
    const f = join(w, '.forge', 'ambiente-teste.json');
    if (!existsSync(f)) continue;
    // o ambiente de testes pode gravar com BOM (UTF-8 do PowerShell): sem tirar o BOM, o JSON.parse falha e a checagem fica cega
    // P14a: o estado do forge/motor/suite.mjs guarda os valores sintéticos em `sinteticas` ({ NOME: valor }); `senha`/`master_key` são do formato do projeto anterior
    try { const j = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')); for (const v of [j.senha, j.master_key, ...Object.values(j.sinteticas ?? {})]) if (typeof v === 'string' && v.length >= 12) fora.add(v); } catch {}
  }
  return [...fora];
}
export function segredosNoPush(top, segredos = segredosDeTeste(top), g = git) {
  if (!segredos.length) return [];
  const r = g(top, 'log', '-p', '--no-merges', '--max-count=200', '--format=@@commit %h %s', 'HEAD', '--not', '--remotes');
  if (r.status !== 0) return [];
  const maus = new Map();
  let atual = null;
  for (const l of r.stdout.split('\n')) {
    if (l.startsWith('@@commit ')) { atual = l.slice(9); continue; }
    if (atual && l.startsWith('+') && segredos.some((s) => l.includes(s))) maus.set(atual, true);
  }
  return [...maus.keys()];
}

// P09 (critério 5): a regra 6 na ranhura `segredos-de-teste` do motor (deixa passar em erro, como a ranhura a declara). Lê cada diretório de onde o push
// corre (como o fix-sem-checagem: um caminho literal resolve-se, um com expansão não se lê) e sobe à raiz do repositório, onde está o .forge/. A mensagem
// é a do projeto anterior (versão anterior, portao-original.mjs 657–663) sem o script do projeto anterior; os valores saem redigidos também do assunto dos commits (o diff nunca se mostra).
export const REGRA = {
  testaTudo: (cmd, ctx) => {
    const g = ctx.git ?? git;
    const dirs = [...new Set(comDiretorio(cmd, ctx.cwd, { literais: true }).filter(({ s, incerto }) => GIT_PUSH.test(s) && !incerto).map(({ dir }) => dir))];
    const tops = [...new Set(dirs.flatMap((d) => { try { return [topoDe(d, g)]; } catch { return []; } }))];
    const achados = tops.flatMap((top) => { const segredos = segredosDeTeste(top, g); return segredosNoPush(top, segredos, g).map((c) => segredos.reduce((t, s) => t.split(s).join('<segredo-de-teste>'), c)); });
    return achados.length ? achados : false;
  },
  msg: (vazados) => 'portão: push barrado: segredo do ambiente de testes nos commits por enviar (3 vezes em 29–30/11 no projeto anterior: senha do contentor em evidências e no histórico):\n  '
    + vazados.join('\n  ')
    + '\nO valor vem de um .forge/ambiente-teste.json (senha ou MASTER_KEY sintética do ambiente de testes). Troque-o por <senha-de-teste> no '
    + 'ficheiro e refaça o commit ANTES do push: o último com `git commit --amend`; um mais antigo com `git reset --soft <commit antes dele>` '
    + 'e um commit novo (estes commits ainda não estão no remoto, por isso não é reescrever história publicada).',
};
