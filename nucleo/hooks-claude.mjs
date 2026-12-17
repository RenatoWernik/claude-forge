#!/usr/bin/env node
// Os hooks do Claude Code de um projeto (P21; forma de v1:scripts/hooks.mjs em fb08180, MIT: as entradas do Forge saem e voltam, o resto do
// settings.json fica como está). `forge sync-hooks` e o hook SessionStart correm isto; o `forge init` também.
//   node forge/hooks-claude.mjs [--raiz <projeto>] [--hook]
// Faz duas coisas, idempotentes (a 2.ª corrida não muda nada):
//   1. o .claude/settings.json (versionado) com as ENTRADAS abaixo, só com ${CLAUDE_PROJECT_DIR} (ADR-0014: nada da máquina; o que é da máquina
//      vai para o settings.local.json, que o `forge memoria` escreve);
//   2. a cópia em uso do portão em .forge/hooks/portao/ (ADR-0013), a partir da ponta da principal (origin/<principal>, senão <principal>; sem
//      nenhuma das duas com forge/portao/, a pasta forge/portao/ do disco).
// Saída: 0 feito (ou nada a fazer); 1 o settings.json não é JSON ou não tem a forma de um settings do Claude Code (nunca se reescreve); 2 uso errado.
// Com --hook (SessionStart): nunca segura o início da sessão: um erro vira uma linha no stderr e sai 0; só fala quando mudou alguma coisa.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ehPrincipal } from './principal.mjs';

export const PREFIXO = '${CLAUDE_PROJECT_DIR}/forge/';
// Cada entrada é um grupo do evento no settings.json (por esta ordem). O caminho do script a seguir a PREFIXO é a marca que as volta a encontrar.
export const ENTRADAS = [
  { evento: 'PreToolUse', matcher: 'Bash|PowerShell|Edit|Write|MultiEdit|Agent', script: 'portao/portao-forge.mjs', timeout: 60 }, // P07: o portão
  { evento: 'PreToolUse', matcher: 'Agent', script: 'motor/limpar-testes.mjs', args: ['--hook'], timeout: 30 }, // P14b: redes de teste órfãs (só avisa)
  { evento: 'UserPromptSubmit', script: 'continuidade/contexto.mjs', timeout: 10 }, // P16: aviso aos 85 e aos 90 %
  { evento: 'PostToolUse', script: 'continuidade/contexto.mjs', timeout: 10 },
  { evento: 'SessionStart', script: 'hooks-claude.mjs', args: ['--hook'], timeout: 30 }, // P21: este ficheiro (refresca o portão em uso)
  { evento: 'SessionStart', script: 'memoria/ai-memory-garantir.mjs', timeout: 15 }, // P17: o servidor do ai-memory do projeto
  { evento: 'SessionStart', matcher: 'startup|resume|compact', script: 'continuidade/retoma.mjs', timeout: 30 }, // P16: retoma sem perguntar
  { evento: 'SubagentStop', script: 'continuidade/espera-corrida.mjs', timeout: 30 }, // P16: um subagente não acaba com uma corrida viva
];

export class SettingsInvalido extends Error {}

const objeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const doForge = (h) => objeto(h) && h.command === 'node' && Array.isArray(h.args) && typeof h.args[0] === 'string' && h.args[0].startsWith(PREFIXO);
const hookDe = (e) => ({ type: 'command', command: 'node', args: [PREFIXO + e.script, ...(e.args ?? [])], timeout: e.timeout });
const grupoDe = (e) => ({ ...(e.matcher && { matcher: e.matcher }), hooks: [hookDe(e)] });

// Os grupos do Forge esperados, por evento.
function esperados() {
  const r = {};
  for (const e of ENTRADAS) (r[e.evento] ??= []).push(grupoDe(e));
  return r;
}

// Os grupos do Forge que o ficheiro tem, por evento (na forma de grupoDe: matcher + só os hooks do Forge).
function atuais(s) {
  const r = {};
  for (const [evento, grupos] of Object.entries(s.hooks ?? {})) {
    for (const g of grupos) {
      const nossos = Array.isArray(g?.hooks) ? g.hooks.filter(doForge) : [];
      for (const h of nossos) (r[evento] ??= []).push({ ...(g.matcher && { matcher: g.matcher }), hooks: [h] });
    }
  }
  return r;
}

// O texto novo do settings.json, ou null quando fica como está. previo: o texto atual (undefined = não há ficheiro).
export function juntarSettings(previo) {
  let s = {};
  if (previo !== undefined) {
    try {
      s = JSON.parse(previo.replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new SettingsInvalido(`.claude/settings.json não é JSON válido (${String(e.message).split('\n')[0]}). O Forge não escreveu nada. Correção: corrija o ficheiro ou mova-o e corra forge sync-hooks`);
    }
    if (!objeto(s) || (s.hooks !== undefined && (!objeto(s.hooks) || !Object.values(s.hooks).every(Array.isArray)))) {
      throw new SettingsInvalido('.claude/settings.json não tem a forma de um settings do Claude Code (um objeto, com "hooks" um objeto de listas). O Forge não escreveu nada. Correção: corrija o ficheiro e corra forge sync-hooks');
    }
  }
  const quer = esperados();
  // por evento: a ordem das chaves do ficheiro é a do projeto (v2.0.1: um settings com SessionStart primeiro nunca dava null)
  const tem = atuais(s);
  const iguais = [...new Set([...Object.keys(tem), ...Object.keys(quer)])].every((ev) => JSON.stringify(tem[ev]) === JSON.stringify(quer[ev]));
  if (previo !== undefined && iguais) return null;
  // tira só os hooks do Forge (um grupo que fica vazio sai; um evento que fica vazio sai) e volta a pôr as ENTRADAS no fim de cada evento
  for (const [evento, grupos] of Object.entries(s.hooks ?? {})) {
    const resto = grupos.flatMap((g) => {
      if (!Array.isArray(g?.hooks)) return [g];
      const ficam = g.hooks.filter((h) => !doForge(h));
      return ficam.length === g.hooks.length ? [g] : ficam.length ? [{ ...g, hooks: ficam }] : [];
    });
    if (resto.length) s.hooks[evento] = resto;
    else delete s.hooks[evento];
  }
  s.hooks ??= {};
  for (const [evento, grupos] of Object.entries(quer)) s.hooks[evento] = [...(s.hooks[evento] ?? []), ...grupos];
  return `${JSON.stringify(s, null, 2)}\n`;
}

const gitPadrao = (raiz, args, opcoes = {}) => spawnSync('git', ['-C', raiz, ...args], { windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opcoes });

// O ramo principal, lido cru do forge.config.json (este ficheiro corre sozinho, sem o validador do núcleo).
function principal(raiz) {
  try {
    return JSON.parse(readFileSync(join(raiz, 'forge.config.json'), 'utf8').replace(/^\uFEFF/, '')).ramos?.principal || 'main';
  } catch {
    return 'main';
  }
}

// → { origem: '<ref>' | 'disco', ficheiros: Map<caminho relativo a forge/portao, Buffer> }
export function fonteDoPortao(raiz, { git = gitPadrao } = {}) {
  const p = principal(raiz);
  for (const ref of [`origin/${p}`, p]) {
    const ls = git(raiz, ['ls-tree', '-r', '-z', '--name-only', ref, '--', 'forge/portao'], { encoding: 'utf8' });
    const nomes = ls.status === 0 ? ls.stdout.split('\0').filter(Boolean) : [];
    if (!nomes.length) continue;
    const ficheiros = new Map();
    for (const n of nomes) {
      const r = git(raiz, ['show', `${ref}:${n}`]);
      if (r.status !== 0) throw new Error(`git show ${ref}:${n} falhou`);
      ficheiros.set(n.slice('forge/portao/'.length), r.stdout);
    }
    return { origem: ref, ficheiros };
  }
  const base = join(raiz, 'forge', 'portao');
  const ficheiros = new Map();
  const andar = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) andar(f);
      else ficheiros.set(relative(base, f).split('\\').join('/'), readFileSync(f));
    }
  };
  if (existsSync(base)) andar(base);
  return { origem: 'disco', ficheiros };
}

// Escreve só o que difere e apaga o que já não está na fonte (só dentro de .forge/hooks/portao/). → número de ficheiros mudados.
export function refrescarPortao(raiz, opcoes = {}) {
  const { ficheiros } = fonteDoPortao(raiz, opcoes);
  if (!ficheiros.size) return 0;
  const destino = join(raiz, '.forge', 'hooks', 'portao');
  let mudados = 0;
  const existentes = [];
  const andar = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) andar(f);
      else existentes.push(relative(destino, f).split('\\').join('/'));
    }
  };
  if (existsSync(destino)) andar(destino);
  for (const f of existentes) {
    if (!ficheiros.has(f)) {
      rmSync(join(destino, f), { force: true });
      mudados++;
    }
  }
  for (const [f, conteudo] of ficheiros) {
    const alvo = join(destino, f);
    if (existsSync(alvo) && readFileSync(alvo).equals(conteudo)) continue;
    mudados++;
    mkdirSync(dirname(alvo), { recursive: true });
    writeFileSync(alvo, conteudo);
  }
  return mudados;
}

// O que o sync mudaria, sem escrever nada (para o «Pular se» do forge init e para o forge doctor). → [problemas]; [] = sincronizado.
export function porSincronizar(raiz, opcoes = {}) {
  raiz = resolve(raiz);
  const f = join(raiz, '.claude', 'settings.json');
  const p = [];
  try {
    if (juntarSettings(existsSync(f) ? readFileSync(f, 'utf8') : undefined) !== null) p.push('.claude/settings.json sem os hooks do Forge deste núcleo');
  } catch (e) {
    p.push(String(e.message).split(' O Forge não escreveu nada.')[0]);
  }
  const { ficheiros } = fonteDoPortao(raiz, opcoes);
  const destino = join(raiz, '.forge', 'hooks', 'portao');
  const diferentes = [...ficheiros].filter(([n, c]) => !existsSync(join(destino, n)) || !readFileSync(join(destino, n)).equals(c)).length;
  if (diferentes) p.push(`cópia em uso do portão (.forge/hooks/portao/) com ${diferentes} ficheiro(s) em falta ou diferentes da ponta da principal`);
  return p;
}

// → { settings: 'escrito' | 'igual', portao: <ficheiros mudados> }; lança SettingsInvalido.
export function sincronizar(raiz, opcoes = {}) {
  raiz = resolve(raiz);
  const f = join(raiz, '.claude', 'settings.json');
  const texto = juntarSettings(existsSync(f) ? readFileSync(f, 'utf8') : undefined);
  if (texto !== null) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, texto);
  }
  return { settings: texto === null ? 'igual' : 'escrito', portao: refrescarPortao(raiz, opcoes) };
}

// A raiz no hook: --raiz, senão CLAUDE_PROJECT_DIR, senão a pasta acima de forge/ (este ficheiro está em <raiz>/forge/).
export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t), env = process.env, ...opcoes } = {}) {
  let raiz = null;
  let hook = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else if (argv[i] === '--hook') hook = true;
    else {
      erro(`uso: hooks-claude.mjs [--raiz <projeto>] [--hook]\nargumento desconhecido ou sem valor: ${argv[i]}\n`);
      return 2;
    }
  }
  raiz ??= (hook && env.CLAUDE_PROJECT_DIR) || resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const r = sincronizar(raiz, opcoes);
    const linha = `forge sync-hooks: .claude/settings.json ${r.settings}; portão em uso (.forge/hooks/portao/): ${r.portao} ficheiro(s) mudado(s)\n`;
    if (!hook || r.settings === 'escrito' || r.portao) escrever(linha);
    return 0;
  } catch (e) {
    erro(`forge sync-hooks: ${String(e?.message ?? e).split('\n')[0]}\n`);
    return hook ? 0 : 1;
  }
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
