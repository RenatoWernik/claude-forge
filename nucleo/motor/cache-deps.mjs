#!/usr/bin/env node
// Dependências em cache (porta do projeto anterior INFRA-01 C6, P14b): instala cada dependência do perfil de stack UMA vez por hash do lockfile numa cache
// comum às worktrees, e liga-a à worktree por junction/symlink ou por CÓPIA (projeto anterior OT-012: um build que resolve o caminho real parte-se com uma
// ligação para fora da raiz da worktree).
//   node forge/motor/cache-deps.mjs --raiz <worktree> [--sem-deps]
// O que instalar vem do perfil de stack instalado em <raiz>/forge/perfis/<perfil_stack>/perfil.json:
//   "dependencias": [{ "tipo": "<tipo>", "lock": "web/<lockfile>", "manifesto": "web/<manifesto>", "ligacao": "web/<pasta das dependências>", "modo": "copia" },
//                    { "tipo": "<outro>", "lock": "api/<lockfile>", "ligacao": "api/<ambiente>", "exige": ["<executável no Windows>", "<executável no POSIX>"] }]
//   "instalador_deps": "instalar-deps.mjs"    (relativo à pasta do perfil)
// O instalador corre como `node <instalador> <tipo> <pasta-a-encher> <lock> [manifesto]` e sai 0; FORGE_CACHE_INSTALAR substitui-o (o seam dos testes).
// Cache: FORGE_CACHE_DIR; senão `pastas.cache` do perfil do responsável; senão <checkout principal>/.forge/cache. `<cache>/<tipo>-<hash>/` só é usada
// depois de a marca `.pronto` existir e de o que o `exige` pede estar lá: a instalação corre numa pasta temporária e só então é renomeada (uma
// interrompida nunca fica a ser usada). Duas worktrees ao mesmo tempo esperam uma pela outra (trava por ficheiro; a de um processo morto recupera-se).
// Saídas: 0 dependências prontas (ou nada a instalar, ou --sem-deps); 1 instalação falhou ou trava presa; 2 uso errado ou configuração inválida.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig, lerConfig } from '../config.mjs';
import { perfisDoProjeto } from '../perfis-stack.mjs';
import { lerPerfil } from '../perfil.mjs';
import { ehPrincipal } from '../principal.mjs';

export class ErroDeps extends Error {}
const ESPERA_MAX_MS = 15 * 60_000;

const dorme = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// a chave da cache: os 16 primeiros hex do sha256 dos bytes do lock (a mesma conta do preflight do P14a)
export const hashDoLock = (lock) => createHash('sha256').update(readFileSync(lock)).digest('hex').slice(0, 16);

// a pasta da cache, comum às worktrees e fora do repositório (a mesma ordem das vagas do executor)
export function pastaDaCache(raiz, { env = process.env } = {}) {
  if (env.FORGE_CACHE_DIR) return env.FORGE_CACHE_DIR;
  const doPerfil = lerPerfil({ env, home: (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir() }).perfil.pastas?.cache;
  if (doPerfil) return doPerfil;
  const comum = spawnSync('git', ['-C', raiz, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', windowsHide: true });
  if (comum.status !== 0) throw new ErroDeps(`${raiz} não é um repositório git: sem FORGE_CACHE_DIR nem pastas.cache não sei onde pôr a cache`);
  return join(dirname(comum.stdout.trim()), '.forge', 'cache');
}

// → { alvos: [{ tipo, lock, manifesto, ligacao, copia, exige, instalador }] (caminhos absolutos), instalador } a partir dos perfis de stack instalados
// (validados pelo esquema: caminhos relativos, sem ".."). P19c-2: os caminhos de cada dependência são relativos à pasta da entrada do perfil
// (a raiz para o perfil em texto); um perfil em duas pastas dá os alvos das duas; cada alvo leva o instalador do seu perfil (`instalador` = o 1.º).
export function alvosDoPerfil(raiz) {
  const alvos = [];
  for (const p of perfisDoProjeto(raiz)) {
    const instalador = p.perfil.instalador_deps ? join(p.pasta, p.perfil.instalador_deps) : null;
    for (const e of p.entradas) {
      const em = (x) => join(raiz, e.pasta, x);
      for (const d of p.perfil.dependencias ?? []) alvos.push({ tipo: d.tipo, lock: em(d.lock), manifesto: d.manifesto && em(d.manifesto), ligacao: em(d.ligacao), copia: d.modo === 'copia', exige: d.exige ?? [], instalador });
    }
  }
  return { alvos, instalador: alvos.find((a) => a.instalador)?.instalador ?? null };
}

// P19c-2 (critério 5): nenhum perfil declara `dependencias` (o caminho só de dados): quem corre as suítes numa worktree (a suite.mjs, o merge verificado)
// pede ao executor o `prepara` do manifesto (o `comandos.instalar` de cada pasta) antes delas, com --preparar
export function semDependencias(raiz) {
  try {
    const perfis = perfisDoProjeto(raiz);
    if (!perfis.length || perfis.some((p) => (p.perfil.dependencias ?? []).length)) return false;
    const m = JSON.parse(readFileSync(join(raiz, lerConfig(raiz).manifesto.suites), 'utf8').replace(/^﻿/, ''));
    return m.prepara != null && m.prepara !== '' && !(Array.isArray(m.prepara) && !m.prepara.length); // só quando o manifesto tem o que preparar
  } catch { return false; } // sem configuração, manifesto ou perfil legível: como antes (o executor/preflight diz o que falta)
}

function travar(ficheiro) {
  const limite = Date.now() + ESPERA_MAX_MS;
  for (;;) {
    try { const fd = openSync(ficheiro, 'wx'); writeFileSync(fd, String(process.pid)); closeSync(fd); return; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let pid = 0;
    try { pid = Number(readFileSync(ficheiro, 'utf8')); } catch { /* o dono está a escrevê-la agora */ }
    if (pid && !vivo(pid)) { try { unlinkSync(ficheiro); } catch { /* outro processo recuperou-a primeiro */ } continue; }
    if (Date.now() > limite) throw new ErroDeps(`trava ${ficheiro} ocupada há mais de 15 min`);
    dorme(200);
  }
}

// projeto anterior #482 (01/12): a `.pronto` não prova nada se a pasta foi esvaziada depois (as ligações das worktrees apontam para ela): a cache só vale com
// o que a torna útil (uma das alternativas do `exige`; sem `exige`, a pasta instalada).
const pronta = (a, final, sub) => existsSync(join(final, '.pronto')) && (a.exige.length ? a.exige.some((e) => existsSync(join(final, sub, e))) : existsSync(join(final, sub)));

function ligar(link, destino, erro) {
  let existente = null;
  try { existente = lstatSync(link); } catch { /* ainda não existe */ }
  if (existente && !existente.isSymbolicLink()) {
    if (readdirSync(link).length) { erro(`cache-deps: ${link} é uma pasta real com conteúdo; não a substituo (apague-a para usar a cache)`); return false; }
    rmdirSync(link);
  } else if (existente) { try { rmdirSync(link); } catch { unlinkSync(link); } }
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(destino, link, 'junction');
  return true;
}

// shortcut (projeto anterior): cópia inteira (cpSync) e não hardlinks: um ficheiro alterado no sítio numa worktree não pode estragar a cache partilhada.
// A troca é atómica (projeto anterior OT-012, R3): a cópia nova faz-se em `.forge/cache-deps-tmp/<pid>-novo` (fora das pastas do projeto; o .forge/ é ignorado
// pelo git), a marca `.cache-deps` (o hash do lock) escreve-se no fim, a pasta atual passa a `<pid>-velho` por renomeação, a nova entra por
// renomeação e só então se apaga a velha. Um processo morto em qualquer fase deixa ou a pasta antiga ou a nova, nunca uma meio apagada; os restos
// de PIDs mortos limpam-se no arranque. Só vale uma cópia com a marca do hash atual; sem marca ou com outro hash é dado derivado e substitui-se.
function limparRestos(tmpCopia) {
  if (!existsSync(tmpCopia)) return;
  for (const n of readdirSync(tmpCopia)) {
    const m = /^(\d+)-(novo|velho)$/.exec(n);
    if (m && !vivo(Number(m[1]))) rmSync(join(tmpCopia, n), { recursive: true, force: true });
  }
}
function copiar(link, destino, hash, tmpCopia, escrever) {
  mkdirSync(tmpCopia, { recursive: true });
  travar(join(tmpCopia, 'copia.trava')); // duas corridas na mesma worktree não trocam ao mesmo tempo
  try {
    limparRestos(tmpCopia);
    const marca = join(link, '.cache-deps');
    let existente = null;
    try { existente = lstatSync(link); } catch { /* ainda não existe */ }
    if (existente?.isSymbolicLink()) { try { rmdirSync(link); } catch { unlinkSync(link); } existente = null; } // ligação de uma versão antiga
    if (existente && existsSync(marca) && readFileSync(marca, 'utf8').trim() === hash) { escrever(`cache-deps: ${link} já é a cópia de ${hash}`); return; }
    const novo = join(tmpCopia, `${process.pid}-novo`), velho = join(tmpCopia, `${process.pid}-velho`);
    rmSync(novo, { recursive: true, force: true }); // um PID reciclado pode ter deixado um resto com este nome
    cpSync(destino, novo, { recursive: true, verbatimSymlinks: true });
    writeFileSync(join(novo, '.cache-deps'), hash);
    mkdirSync(dirname(link), { recursive: true });
    if (existente) renameSync(link, velho);
    renameSync(novo, link);
    rmSync(velho, { recursive: true, force: true });
    escrever(`cache-deps: ${link} <- cópia de ${destino}`);
  } finally { try { unlinkSync(join(tmpCopia, 'copia.trava')); } catch { /* já não existe */ } }
}

// Instala e liga cada alvo; lança ErroDeps se uma instalação falhar. `instalador` = o script do perfil (ou FORGE_CACHE_INSTALAR).
export function cacheDeps({ raiz, alvos, instalador, cache, env = process.env, escrever = (t) => console.log(t), erro = (t) => console.error(t) }) {
  if (!alvos.length) { escrever('cache-deps: o perfil de stack não declara dependências; nada a instalar'); return; }
  if (alvos.some((a) => !(instalador || a.instalador))) throw new ErroConfig('o perfil de stack declara dependencias mas não o instalador_deps (nem há FORGE_CACHE_INSTALAR)');
  mkdirSync(cache, { recursive: true });
  for (const a of alvos) {
    const inst = instalador || a.instalador;
    if (!existsSync(a.lock)) throw new ErroDeps(`falta ${a.lock}`);
    const hash = hashDoLock(a.lock), sub = basename(a.ligacao);
    const final = join(cache, `${a.tipo}-${hash}`);
    if (!pronta(a, final, sub)) {
      if (existsSync(join(final, '.pronto'))) erro(`cache-deps: a cache ${final} tem a marca .pronto mas falta ${a.exige.join(' ou ') || sub}; reconstruo-a`);
      travar(`${final}.trava`);
      try {
        if (!pronta(a, final, sub)) { // outra worktree pode tê-la acabado enquanto esperávamos
          const tmp = `${final}.tmp-${process.pid}`;
          rmSync(tmp, { recursive: true, force: true });
          const rc = spawnSync(process.execPath, [inst, a.tipo, join(tmp, sub), a.lock, ...(a.manifesto ? [a.manifesto] : [])], { stdio: 'inherit', windowsHide: true, env }).status;
          if (rc !== 0) { rmSync(tmp, { recursive: true, force: true }); throw new ErroDeps(`a instalação ${a.tipo} falhou (saída ${rc})`); }
          if (!(a.exige.length ? a.exige.some((e) => existsSync(join(tmp, sub, e))) : existsSync(join(tmp, sub)))) {
            rmSync(tmp, { recursive: true, force: true });
            throw new ErroDeps(`a instalação ${a.tipo} não produziu ${a.exige.join(' ou ') || sub}`);
          }
          writeFileSync(join(tmp, '.pronto'), '');
          rmSync(final, { recursive: true, force: true }); // resto de uma tentativa antiga sem `.pronto`
          renameSync(tmp, final);
        }
      } finally { try { unlinkSync(`${final}.trava`); } catch { /* já não existe */ } }
    }
    if (a.copia) { copiar(a.ligacao, join(final, sub), hash, join(raiz, '.forge', 'cache-deps-tmp'), escrever); continue; }
    if (ligar(a.ligacao, join(final, sub), erro)) escrever(`cache-deps: ${a.ligacao} -> ${join(final, sub)}`);
  }
}

// O seam `--sem-deps` do merge verificado (P10a): com ele, nada se instala (a worktree descartável usa o que já tem).
export function prepararDependencias(raiz, { semDeps = false, env = process.env, escrever, erro } = {}) {
  if (semDeps) { (escrever ?? console.log)('cache-deps: --sem-deps: dependências não instaladas'); return false; }
  const { alvos } = alvosDoPerfil(raiz);
  cacheDeps({ raiz, alvos, instalador: env.FORGE_CACHE_INSTALAR || null,cache: alvos.length ? pastaDaCache(raiz, { env }) : null, env, escrever, erro });
  return true;
}

export function main(argv, { env = process.env } = {}) {
  const i = argv.indexOf('--raiz');
  const desconhecidos = argv.filter((a, j) => a.startsWith('--') && !['--raiz', '--sem-deps'].includes(a) && argv[j - 1] !== '--raiz');
  if (i < 0 || !argv[i + 1] || desconhecidos.length) { console.error('uso: cache-deps.mjs --raiz <worktree> [--sem-deps]'); return 2; }
  try {
    prepararDependencias(resolve(argv[i + 1]), { semDeps: argv.includes('--sem-deps'), env });
    return 0;
  } catch (e) {
    if (e instanceof ErroConfig) { console.error(`cache-deps: ${e.message}`); return 2; }
    if (e instanceof ErroDeps) { console.error(`cache-deps: ${e.message}`); return 1; }
    throw e;
  }
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
