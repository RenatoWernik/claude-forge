// O ai-memory deste projeto: o módulo partilhado pelo `forge memoria` (memoria.mjs), pelo arranque (start-ai-memory.mjs) e pelo
// hook SessionStart. Só a biblioteca padrão. Porte de v1:templates/.claude/ai-memory.cjs (fb08180, MIT).
//   CANDIDATOS: onde se procura o binário, por esta ordem, depois dos caminhos dados em `primeiro` (o do .mcp.json, o do perfil)
//   resolveBin({ env, home, run, primeiro }): { bin, version } do 1.º candidato cujo `--version` diz «ai-memory X.Y.Z», senão { bin: null, tried }
//   comando(bin, args): [executável, argumentos]; um binário .mjs/.cjs/.js corre pelo node (é o binário falso dos testes, em qualquer SO)
//   lerMcp(raiz): { bin, serverUrl, dataDir } da entrada ai-memory do .mcp.json (escrita pelo forge memoria --aplicar), null onde falta;
//     um .mcp.json que não é JSON, ou sem a forma de um .mcp.json, lança um Error com a correção
//   lerMarcador(raiz): { workspace, project } do .ai-memory.toml (o marcador do próprio ai-memory), null onde falta
//   enderecosDoConfig(dataDir): { bind, serverUrl } — as portas das linhas bind e server_url do topo do <dataDir>/config.toml, null onde faltam
//   semToken(env): o ambiente sem o AI_MEMORY_AUTH_TOKEN (o de todos os comandos e do servidor do ai-memory)
//   serverState({ serverUrl, dataDir, bin, platform, fetch, run, env }): { state: 'on' | 'off' | 'conflict', detail }, 'on' só quando o servidor
//     da porta é o deste projeto (o `status --json` dele diz a mesma pasta de dados)
// run(cmd, args, { env, input, timeout, cwd }) -> { code, stdout, stderr }: nunca por shell, por isso um AI_MEMORY_BIN hostil é só um
// nome de ficheiro; um código ≠ 0 é uma falha
'use strict'
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process')

const CANDIDATES = ['%AI_MEMORY_BIN%', 'ai-memory', '%LOCALAPPDATA%/ai-memory/ai-memory.exe', '~/Applications/ai-memory/ai-memory', '~/.local/bin/ai-memory']
const VERSION = /ai-memory ([0-9]+[.][0-9]+[.][0-9]+)/

const ehScript = (bin) => /\.(c|m)?js$/i.test(String(bin))
const comando = (bin, args) => (ehScript(bin) ? [process.execPath, [bin, ...args]] : [bin, args])

const defaultRun = (cmd, args, opts = {}) => {
  const [exe, a] = comando(cmd, args)
  const r = cp.spawnSync(exe, a, { encoding: 'utf8', windowsHide: true, ...opts, shell: false })
  const stderr = r.stderr || (r.error && r.error.code === 'ETIMEDOUT' ? 'tempo limite excedido (ETIMEDOUT)' : '')
  return { code: r.error || r.status === null ? -1 : r.status, stdout: r.stdout || '', stderr }
}

// "~/" é a pasta do utilizador, "%VAR%" uma variável de ambiente; null quando a variável não existe (ou está vazia)
const envVar = (env, k) => { const key = k in env ? k : Object.keys(env).find(x => x.toUpperCase() === k.toUpperCase()); return key === undefined ? '' : env[key] }
const expand = (c, env, home) => {
  const t = c.startsWith('~/') ? path.join(home, c.slice(2)) : c
  return [...t.matchAll(/%(\w+)%/g)].some(m => !envVar(env, m[1])) ? null : t.replace(/%(\w+)%/g, (_, v) => envVar(env, v))
}

function resolveBin({ env = process.env, home = os.homedir(), run = defaultRun, primeiro = [] } = {}) {
  const tried = []
  for (const c of [...[].concat(primeiro).filter(x => typeof x === 'string' && x), ...CANDIDATES]) {
    const bin = expand(c, env, home)
    if (bin === null || tried.includes(bin)) continue
    tried.push(bin)
    let r
    try { r = run(bin, ['--version'], { env: semToken(env), timeout: 10000 }) } catch (e) { continue }
    const m = r && r.code === 0 ? (String(r.stdout) + String(r.stderr)).match(VERSION) : null
    if (m) return { bin, version: m[1] }
  }
  return { bin: null, tried }
}

const eObjeto = v => v !== null && typeof v === 'object' && !Array.isArray(v)

// a entrada ai-memory do .mcp.json: { type: 'stdio', command: <bin>, args: ['mcp-bridge', '--server-url', <url>/mcp, '--data-dir', <pasta>] }
// (com um binário .mjs: command 'node' e o binário como 1.º argumento)
function lerMcp(raiz = process.cwd()) {
  const vazio = { bin: null, serverUrl: null, dataDir: null }
  let texto
  try { texto = fs.readFileSync(path.join(raiz, '.mcp.json'), 'utf8').replace(/^\uFEFF/, '') } catch (e) { return vazio }
  let v
  try { v = JSON.parse(texto) } catch (e) { throw new Error(`.mcp.json não é JSON válido (${String(e.message).split('\n')[0]}). Correção: corrija o ficheiro ou mova-o; nada foi escrito.`) }
  if (!eObjeto(v) || (v.mcpServers !== undefined && !eObjeto(v.mcpServers))) throw new Error('.mcp.json não tem a forma de um .mcp.json (um objeto, "mcpServers" um objeto). Correção: corrija o ficheiro ou mova-o; nada foi escrito.')
  const e = v.mcpServers?.['ai-memory']
  if (!eObjeto(e)) return vazio
  const args = Array.isArray(e.args) ? e.args.map(String) : []
  const depois = (f) => { const i = args.indexOf(f); return i >= 0 && i + 1 < args.length ? args[i + 1] : null }
  const url = depois('--server-url')
  return {
    bin: e.command === 'node' && ehScript(args[0]) ? args[0] : typeof e.command === 'string' ? e.command : null,
    serverUrl: url ? url.replace(/\/mcp\/?$/, '') : null,
    dataDir: depois('--data-dir'),
  }
}

// atalho: dos escapes TOML só se desfazem \\ e \" (é o que um nome precisa)
const untoml = s => s.replace(/\\(["\\])/g, '$1')

// .ai-memory.toml (versionado, o marcador do ai-memory): workspace e project do topo do ficheiro
function lerMarcador(raiz = process.cwd()) {
  const cfg = { workspace: null, project: null }
  let text = ''
  try { text = fs.readFileSync(path.join(raiz, '.ai-memory.toml'), 'utf8').replace(/^\uFEFF/, '') } catch (e) { return cfg }
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) break
    const kv = line.match(/^\s*(workspace|project)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(#.*)?$/)
    if (kv) cfg[kv[1]] = kv[2] !== undefined ? untoml(kv[2]) : kv[3]
  }
  return cfg
}

// as portas das linhas bind e server_url do topo do config.toml de uma pasta de dados (null onde faltam): a do servidor e a que os
// comandos do ai-memory (status, doctor) podem usar para o encontrar; nenhuma pode ser uma porta proibida
function enderecosDoConfig(dataDir) {
  const r = { bind: null, serverUrl: null }
  let t = ''
  try { t = fs.readFileSync(path.join(dataDir, 'config.toml'), 'utf8').replace(/^\uFEFF/, '') } catch (e) { return r }
  for (const l of t.split(/\r?\n/)) {
    if (/^\s*\[/.test(l)) break
    const b = l.match(/^\s*bind\s*=\s*["'][^"']*:([0-9]{1,5})["']/), s = l.match(/^\s*server_url\s*=\s*["']https?:\/\/[^"'/]*:([0-9]{1,5})/)
    if (b && r.bind === null) r.bind = Number(b[1])
    if (s && r.serverUrl === null) r.serverUrl = Number(s[1])
  }
  return r
}

// as pastas de dados comparam-se sem o prefixo \\?\, com / e sem a / do fim; sem distinguir maiúsculas só no win32
const norm = (p, platform) => { const s = String(p).replace(/\\/g, '/').replace(/^\/\/\?\//, '').replace(/\/$/, ''); return platform === 'win32' ? s.toLowerCase() : s }

// o ambiente dos comandos e do servidor do ai-memory: sem o token (o install-hooks embutiria o AI_MEMORY_AUTH_TOKEN nos hooks, e um
// servidor com ele exigiria-o aos hooks, que não o têm)
const semToken = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => k.toUpperCase() !== 'AI_MEMORY_AUTH_TOKEN'))

async function serverState({ serverUrl, dataDir, bin, platform = process.platform, fetch = globalThis.fetch, run = defaultRun, env = process.env }) {
  try {
    const res = await fetch(serverUrl + '/healthz', { signal: AbortSignal.timeout(3000), headers: { connection: 'close' } })
    try { await res?.body?.cancel?.() } catch (e) {}
  } catch (e) { return { state: 'off', detail: '(desligado: nada responde)' } }
  let reported
  try {
    const r = await run(bin, ['--data-dir', dataDir, 'status', '--json'], { env: { ...semToken(env), AI_MEMORY_SERVER_URL: serverUrl }, timeout: 10000 })
    if (r.code === 0) reported = JSON.parse(String(r.stdout)).data_dir
  } catch (e) {}
  if (typeof reported !== 'string' || !reported) return { state: 'conflict', detail: '(conflito de porta: o servidor em ' + serverUrl + ' responde mas não disse a pasta de dados)' }
  if (norm(reported, platform) !== norm(dataDir, platform)) return { state: 'conflict', detail: '(conflito de porta: o servidor em ' + serverUrl + ' diz a pasta de dados ' + reported + ', não a deste projeto, ' + dataDir + ')' }
  return { state: 'on', detail: '' }
}

module.exports = { CANDIDATES, resolveBin, comando, ehScript, lerMcp, lerMarcador, enderecosDoConfig, serverState, semToken, run: defaultRun }
