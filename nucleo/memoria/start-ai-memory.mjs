// Arranca o servidor ai-memory deste projeto (escondido, destacado) quando está desligado, e diz em que estado está.
// Porte de v1:templates/.claude/start-ai-memory.mjs (fb08180, MIT); a forma do arranque é a do hook ai-memory-garantir do projeto anterior.
//   node forge/memoria/start-ai-memory.mjs [--raiz <projeto>]
// Saída: 0 ligado (já estava, ou arrancou agora); 1 tudo o resto (sem .mcp.json, sem binário, não chegou a responder, porta proibida);
// 2 outro servidor responde nesta porta.
// Também importado pelo memoria.mjs e pelo hook ai-memory-garantir.mjs. Só a biblioteca padrão, o ai-memory.cjs e o perfil.
//   estado(raiz, sys): { state: 'on' | 'off' | 'conflict' | 'nobin' | 'unset' | 'proibida', cfg, bin, detail }
//   arranca(raiz, sys, escrever, { esperaMs }): corre a tabela acima e devolve o código de saída
// sys = { env, home, platform, run, fetch, spawn, perfil }: run(cmd, args, opts) -> { code, stdout, stderr } (como no ai-memory.cjs),
// spawn é o node:child_process.spawn; perfil.portas_proibidas são portas em que nunca se liga nem se arranca nada
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { lerPerfil } from '../perfil.mjs'
import { ehPrincipal } from '../principal.mjs';

const aim = createRequire(import.meta.url)('./ai-memory.cjs')
const sleep = ms => new Promise(r => setTimeout(r, ms))
export const REAL = () => ({ env: process.env, home: homedir(), platform: process.platform, run: aim.run, fetch: globalThis.fetch, spawn, perfil: lerPerfil().perfil })
export const ESPERA_MS = 15000

export async function estado(raiz, sys = REAL()) {
  const cfg = aim.lerMcp(raiz)
  if (!cfg.serverUrl || !cfg.dataDir) return { state: 'unset', cfg }
  const porta = Number(/^http:\/\/127\.0\.0\.1:([0-9]{1,5})$/.exec(cfg.serverUrl)?.[1])
  // uma porta proibida pelo perfil é de outro servidor (ex.: os do ai-memory que já existem): nunca se lhe liga
  // (nem a do .mcp.json nem as do config.toml da pasta de dados, que o status usaria para o encontrar)
  const proibidas = sys.perfil?.portas_proibidas ?? []
  const doConfig = aim.enderecosDoConfig(cfg.dataDir)
  if ([porta, doConfig.bind, doConfig.serverUrl].some(p => p !== null && proibidas.includes(p))) return { state: 'proibida', cfg }
  const { bin } = aim.resolveBin({ env: sys.env, home: sys.home, run: sys.run, primeiro: [cfg.bin, sys.perfil?.pastas?.ai_memory_binario] })
  if (!bin) return { state: 'nobin', cfg }
  return { ...(await aim.serverState({ serverUrl: cfg.serverUrl, dataDir: cfg.dataDir, bin, platform: sys.platform, fetch: sys.fetch, run: sys.run, env: sys.env ?? process.env })), cfg, bin }
}

// as linhas que o script e o hook partilham; null para on e off, que cada um diz à sua maneira
export const aviso = e => e.state === 'conflict' ? `ai-memory: CONFLITO em ${e.cfg.serverUrl}: outro servidor responde nesta porta ${e.detail ?? ''}. Correção: corra forge memoria --plano e veja a porta.`
  : e.state === 'proibida' ? `ai-memory: a porta de ${e.cfg.serverUrl}, ou uma do config.toml da pasta de dados, é proibida pelo perfil (portas_proibidas): nada se liga a ela. Correção: apague a entrada ai-memory do .mcp.json e corra forge memoria --aplicar.`
  : e.state === 'nobin' ? 'ai-memory: binário não encontrado. Correção: instale o ai-memory ou ponha o caminho em pastas.ai_memory_binario do perfil.'
  : e.state === 'unset' ? 'ai-memory: não instalado neste projeto (sem a entrada ai-memory no .mcp.json). Correção: corra forge memoria --aplicar.'
  : null

export async function arranca(raiz, sys = REAL(), escrever = console.log, { esperaMs = ESPERA_MS } = {}) {
  const e = await estado(raiz, sys), url = e.cfg.serverUrl
  if (e.state === 'on') { escrever(`ai-memory: já ligado em ${url}`); return 0 }
  if (e.state !== 'off') { escrever(aviso(e)); return e.state === 'conflict' ? 2 : 1 }
  const { hostname, port } = new URL(url)
  if (hostname !== '127.0.0.1' || !port) { escrever(`ai-memory: ${url} não é um endereço local (127.0.0.1:<porta>): arranque o servidor à mão.`); return 1 }
  // --no-watcher como o projeto anterior: sem o vigia de ficheiros, o servidor pesa menos no PC
  const [exe, args] = aim.comando(e.bin, ['--data-dir', e.cfg.dataDir, 'serve', '--transport', 'http', '--bind', `127.0.0.1:${port}`, '--no-watcher'])
  const filho = sys.spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true, env: aim.semToken(sys.env ?? process.env) })
  filho.on('error', () => {}) // um binário que não arranca distingue-se abaixo, pelo servidor que nunca responde
  filho.unref()
  let s = e
  for (const t = Date.now(); Date.now() - t < esperaMs && s.state !== 'on'; await sleep(250)) s = await estado(raiz, sys)
  if (s.state === 'on') { escrever(`ai-memory: arrancou em ${url}`); return 0 }
  escrever(`ai-memory: não arrancou em ${url} em ${esperaMs / 1000} s ${s.detail || '(nada responde)'}`)
  return 1
}

if (ehPrincipal(import.meta.url)) {
  const i = process.argv.indexOf('--raiz')
  process.exitCode = await arranca(resolve(i > 0 && process.argv[i + 1] ? process.argv[i + 1] : process.cwd()))
}
