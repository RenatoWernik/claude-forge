#!/usr/bin/env node
// Verificador do pre-commit (#449): procura, nos ficheiros em stage, a senha e a MASTER_KEY sintéticas do ambiente de testes (os valores que o
// `segredosDeTeste` do portão lê dos .forge/ambiente-teste.json de todas as worktrees). Casos de origem: 4 vezes em 29–30/11 o valor chegou a
// evidências ou ao histórico. Lê o conteúdo em stage (não o disco) e decodifica o BOM de UTF-8 e UTF-16, que é como o PowerShell grava `>` e Set-Content.
// `--rastreados <prefixo>`: o mesmo sobre os ficheiros versionados de um prefixo (ex.: specs).
// Nunca imprime um valor: só ficheiro:linha. Saída 0 limpo, 1 barrado.
// P09 (porte de projeto-anterior em versão anterior): só o import mudou (o `segredosDeTeste` vive na regra 6 do portão) e a
// mensagem deixa de nomear o script do projeto anterior que grava o .forge/ambiente-teste.json. Num projeto instalado corre de forge/hooks-git/.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { segredosDeTeste } from '../portao/regras/segredos-de-teste.mjs';

const MAX = 64 * 1024 * 1024;
const git = (top, ...a) => spawnSync('git', ['-C', top, ...a], { windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
const BOM = /^﻿/;

// BOM de UTF-16 → essa descodificação; sem BOM, o utf8 e, se tiver NUL (UTF-16 sem marca), também o utf16le: um NUL perdido num log não esconde o valor
export function textos(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return [new TextDecoder('utf-16le').decode(b)];
  if (b[0] === 0xfe && b[1] === 0xff) return [new TextDecoder('utf-16be').decode(b)];
  const u8 = b.toString('utf8').replace(BOM, '');
  return b.includes(0) ? [u8, new TextDecoder('utf-16le').decode(b)] : [u8];
}

export function linhasComSegredo(b, segredos) {
  const achadas = new Set();
  for (const t of textos(b)) t.split(/\r\n|\r|\n/).forEach((l, i) => { if (segredos.some((s) => l.includes(s))) achadas.add(i + 1); });
  return [...achadas].sort((x, y) => x - y);
}

// Devolve os `ficheiro:linha` com o valor, ou `null` se não foi possível verificar (quem chama barra: um portão de segredos falha fechado).
// Um só `git cat-file --batch` para todos os ficheiros (um processo por ficheiro levava 77 s em specs/); nomes com mudança de linha vão um a um (o protocolo é por linha).
export function achados(top, caminhos, segredos, aviso = () => {}) {
  const out = [];
  const lote = [];
  const um = (c) => { const r = git(top, 'show', `:${c}`); return r.status === 0 ? r.stdout : null; };
  const regista = (c, b) => { for (const l of linhasComSegredo(b, segredos).slice(0, 5)) out.push(`${c}:${l}`); };
  for (const c of caminhos) {
    if (!/[\r\n]/.test(c)) { lote.push(c); continue; }
    const b = um(c);
    if (!b) return null;
    regista(c, b);
  }
  if (!lote.length) return out;
  const sizes = spawnSync('git', ['-C', top, 'cat-file', '--batch-check'], { input: lote.map((c) => `:${c}\n`).join(''), windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (sizes.status !== 0) return null;
  const linhas = sizes.stdout.toString('utf8').split('\n');
  const pequenos = lote.filter((c, i) => {
    const n = Number(linhas[i].split(' ')[2]);
    if (!(n > MAX)) return true;
    aviso(`${c}: ${Math.round(n / 1048576)} MB, grande demais para verificar`);
    return false;
  });
  if (!pequenos.length) return out;
  const r = spawnSync('git', ['-C', top, 'cat-file', '--batch'], { input: pequenos.map((c) => `:${c}\n`).join(''), windowsHide: true, maxBuffer: 2 * 1024 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const b = r.stdout;
  let p = 0;
  for (const c of pequenos) {
    const fim = b.indexOf(10, p);
    if (fim < 0) return null;
    const cab = b.toString('latin1', p, fim).split(' ');
    p = fim + 1;
    if (cab[1] === 'missing') continue;
    const n = Number(cab[2]);
    regista(c, b.subarray(p, p + n));
    p += n + 1;
  }
  return out;
}

const lista = (r) => r.stdout.toString('utf8').split('\0').filter(Boolean);

export function main(argv, cwd = process.cwd()) {
  const t = git(cwd, 'rev-parse', '--show-toplevel');
  if (t.status !== 0) return 0;
  const top = t.stdout.toString('utf8').trim();
  const segredos = segredosDeTeste(top);
  if (!segredos.length) return 0;
  const i = argv.indexOf('--rastreados');
  const caminhos = i >= 0 ? lista(git(top, 'ls-files', '-z', '--', argv[i + 1] ?? '.')) : lista(git(top, 'diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'));
  const a = achados(top, caminhos, segredos, (m) => process.stderr.write(`pre-commit: aviso: ${m}\n`));
  if (a === null) { process.stderr.write('pre-commit: não consegui ler os ficheiros em stage para procurar a senha de teste (git cat-file falhou); o commit fica barrado por segurança.\n'); return 1; }
  if (!a.length) return 0;
  process.stderr.write('pre-commit: segredo do ambiente de testes ' + (i >= 0 ? 'nos ficheiros versionados' : 'nos ficheiros em stage')
    + ' (4 vezes em 29–30/11 a senha do contentor chegou a evidências e ao histórico):\n  ' + a.join('\n  ')
    + '\nO valor vem de um .forge/ambiente-teste.json (senha ou MASTER_KEY sintética do ambiente de testes) e não é impresso aqui. Troque-o por <senha-de-teste> '
    + '(em password= e em ://utilizador:…@, por ***) no ficheiro, faça `git add` outra vez e refaça o commit. Não use --no-verify.\n');
  return 1;
}

const ehPrincipal = (u, a = process.argv[1]) => { if (!a) return false; const m = fileURLToPath(u), t = resolve(a); if (m === t) return true; try { return realpathSync.native(m) === realpathSync.native(t); } catch { return false; } };
if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
