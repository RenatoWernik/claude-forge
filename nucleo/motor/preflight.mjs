#!/usr/bin/env node
// Preflight do ambiente de testes, parte do núcleo (P14a; porta da parte genérica do preflight-testes.mjs do projeto anterior em versão anterior, D-0108): corre em
// segundos antes da suíte e falha cedo, com a correção escrita. Regra do projeto anterior: cada falha de ambiente nova vira uma verificação AQUI (ou no
// preflight do perfil de stack), nunca uma linha num brief.
//   node forge/motor/preflight.mjs [--raiz <dir>] [--suites a,b]
// O núcleo verifica: as variáveis do manifesto (`ambiente`), o disco livre (mínimo: FORGE_MIN_DISCO_GB → `recursos.min_disco_gb` do perfil do
// responsável → 30; o mesmo do executor), a pasta das vagas (criável e escrevível) e o node (≥ 22). Depois corre o gancho `preflight` do perfil de
// stack (forge/perfis/<perfil_stack>/perfil.json, um .mjs relativo à pasta do perfil; ADR-0004):
//   export function preflight({ raiz, suites, manifesto, env, nucleo }) → { problemas: [], env?: {} }   (pode ser async)
// `env` = o ambiente que essa worktree precisa (ex.: o interpretador do lock DELA, projeto anterior #570); `nucleo` = as funções da cache de dependências, para o
// perfil não importar o núcleo por um caminho relativo (o perfil corre instalado em forge/perfis/ e no repositório do Forge em perfis/stack/).
// Com `ambiente` no manifesto e sem o gancho: problema (saída 4), como no merge verificado (P10a). As variáveis verificam-se depois do gancho,
// com o ambiente que ele devolve.
// Saída: 0 ambiente certo; 2 erro de uso; 4 ambiente errado (cada problema numa linha «preflight AMBIENTE: …», com o que fazer).
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig, lerConfig, lerJson } from '../config.mjs';
import { ganchoComposto, perfisDoProjeto } from '../perfis-stack.mjs';
import { alvosDoPerfil, hashDoLock, pastaDaCache, prepararDependencias } from './cache-deps.mjs';
import { discoLivreGB, minDiscoGB } from './disco.mjs';
import { pastaDasVagas } from './executor.mjs';
import { ehPrincipal } from '../principal.mjs';

export const NODE_MINIMO = 22;
const COMO = 'prepare o ambiente e corra nele: node forge/motor/suite.mjs --so-ambiente -- <o seu comando>';

// O núcleo, puro: tudo o que lê do mundo chega por argumento (para os testes). Devolve a lista de problemas (vazia = ok).
export function avaliaNucleo({ env = {}, manifesto = null, discoLivre = null, minDisco = 30, vagas = null, node = process.versions.node }) {
  const p = [];
  const faltam = (manifesto?.ambiente ?? []).filter((v) => !env[v]);
  if (faltam.length) p.push(`variáveis em falta: ${faltam.join(', ')} (${COMO})`);
  if (discoLivre !== null && discoLivre < minDisco) p.push(`só ${discoLivre.toFixed(1)} GB livres no disco da worktree (mínimo ${minDisco} GB): com o disco cheio o motor morre com ENOSPC a meio. Limpe: node forge/motor/limpar-testes.mjs --fechar-integradas (worktrees já integradas) e apague o que sobra de tmp e das caches`);
  if (vagas && !vagas.ok) p.push(`a pasta das vagas ${vagas.dir ?? '(sem caminho)'} não se pode criar nem escrever (${vagas.erro}): corrija a permissão ou aponte FORGE_VAGAS_DIR (ou pastas.vagas do perfil do responsável) para uma pasta escrevível`);
  const maior = Number(String(node).split('.')[0]);
  if (!(maior >= NODE_MINIMO)) p.push(`node ${node}: o Forge precisa de node ≥ ${NODE_MINIMO} (instale-o e volte a correr)`);
  return p;
}

// a pasta das vagas que o executor vai usar existe (ou cria-se) e pode escrever-se
export function vagasOk(raiz, { env = process.env } = {}) {
  let dir = null;
  try {
    dir = pastaDasVagas(raiz, { env });
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    return { ok: true, dir };
  } catch (e) { return { ok: false, dir, erro: String(e.message ?? e).split('\n')[0] }; }
}

// os perfis de stack instalados (o carregador único, P19c-2): [{ nome, pasta, perfil, entradas }], pela ordem da configuração
export const perfisDeStack = (raiz) => perfisDoProjeto(raiz);

// o gancho `preflight` dos perfis de stack (composto pela ordem da configuração quando há vários), ou null
export const preflightDoPerfil = (raiz) => ganchoComposto(perfisDeStack(raiz), (p) => p.preflight, 'preflight');

// o que o núcleo dá ao gancho do perfil (a cache de dependências do P14b)
export const NUCLEO = Object.freeze({ alvosDoPerfil, hashDoLock, pastaDaCache, prepararDependencias });

export function manifestoDe(raiz) {
  const f = join(raiz, lerConfig(raiz).manifesto.suites);
  return existsSync(f) ? lerJson(f, 'manifesto das suítes') : null;
}

// O preflight completo de uma worktree: o núcleo e o gancho do perfil. `gancho`: injetado (testes, o merge verificado); undefined = o do perfil.
// Devolve { problemas, env } (env = o que o gancho devolveu; quem chama põe-no no ambiente das suítes dessa worktree).
export async function preflight({ raiz, suites, manifesto = manifestoDe(raiz), env = process.env, gancho, medidas = {} }) {
  const problemas = avaliaNucleo({
    env: {}, manifesto: null,
    discoLivre: medidas.discoLivre !== undefined ? medidas.discoLivre : discoLivreGB(raiz),
    minDisco: medidas.minDisco ?? minDiscoGB({ env }),
    vagas: medidas.vagas !== undefined ? medidas.vagas : vagasOk(raiz, { env }),
    node: medidas.node ?? process.versions.node,
  });
  const f = gancho === undefined ? await preflightDoPerfil(raiz) : gancho;
  let doPerfil = {};
  if (f) {
    const r = await f({ raiz, suites, manifesto, env, nucleo: NUCLEO });
    problemas.push(...(r?.problemas ?? []));
    doPerfil = r?.env ?? {};
  } else if (manifesto?.ambiente?.length) {
    problemas.push('o manifesto declara `ambiente` e o perfil de stack não tem o gancho `preflight`: sem ele o ambiente de testes não se verifica, e nada corre');
  }
  problemas.unshift(...avaliaNucleo({ env: { ...env, ...doPerfil }, manifesto, node: NODE_MINIMO }));
  return { problemas, env: doPerfil };
}

export async function main(argv, { escrever = (t) => console.log(t), env = process.env } = {}) {
  let raiz = process.cwd(), suites;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = resolve(argv[++i]);
    else if (argv[i] === '--suites' && argv[i + 1] !== undefined) suites = argv[++i].split(',').map((x) => x.trim()).filter(Boolean);
    else { escrever(`preflight: argumento desconhecido ou sem valor: ${argv[i]}\nuso: preflight.mjs [--raiz <dir>] [--suites a,b]`); return 2; }
  }
  let r;
  try { r = await preflight({ raiz, suites, env }); } catch (e) {
    if (e instanceof ErroConfig) { escrever(`preflight: ${e.message}`); return 2; }
    throw e;
  }
  if (!r.problemas.length) { escrever('preflight: ambiente de testes ok'); return 0; }
  for (const x of r.problemas) escrever(`preflight AMBIENTE: ${x}`);
  return 4;
}

if (ehPrincipal(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
