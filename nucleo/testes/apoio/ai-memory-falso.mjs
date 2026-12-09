#!/usr/bin/env node
// O ai-memory FALSO dos testes do P17: um script node que o memoria.mjs corre como binário (o ai-memory.cjs corre um binário .mjs
// pelo node, em qualquer SO, sem shell). Nunca toca no ai-memory real, na configuração do utilizador nem na rede fora de 127.0.0.1.
// Regista cada chamada (argumentos, pasta, NOMES das variáveis de ambiente e se o AI_MEMORY_AUTH_TOKEN veio) numa linha JSON em
// $AIM_FALSO_REGISTO, se definido. Imita o que os testes precisam da 3.3.0:
//   --version                                    → «ai-memory 3.3.0» (depois de $AIM_FALSO_VERSAO_ATRASO_MS, se definido: um binário lento)
//   [--data-dir D] init                          → D/config.toml (server_url e bind com a porta $AIM_FALSO_BIND_INICIAL, por omissão 8787) e
//                                                  D/auth-tokens/default com $AIM_FALSO_TOKEN (o canário do token)
//   install-hooks --apply --scope project …      → junta os 9 hooks ao .claude/settings.local.json da raiz do git da pasta atual
//                                                  (com --auth-token, o token vai para o env dos hooks: é o que o teste vigia);
//                                                  $AIM_FALSO_INSTALL_SAIDA ≠ 0 falha sem escrever
//   --data-dir D serve --transport http --bind 127.0.0.1:P [--no-watcher]  → servidor HTTP em P (GET /healthz, /falso-estado e /falso-parar, que o
//                                                  termina); acaba sozinho ao fim de $AIM_FALSO_VIDA_MS (60 s por omissão);
//                                                  com $AIM_FALSO_SERVE_SAIDA sai logo, sem responder
//   [--data-dir D] status --json                 → pergunta a $AI_MEMORY_SERVER_URL/falso-estado e imprime { version, data_dir }
//   doctor …                                     → uma linha; sai com $AIM_FALSO_DOCTOR_SAIDA (0 por omissão)
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const env = process.env;
if (env.AIM_FALSO_REGISTO) {
  appendFileSync(env.AIM_FALSO_REGISTO, JSON.stringify({ args, cwd: process.cwd(), env: Object.keys(env).sort(), token: Boolean(env.AI_MEMORY_AUTH_TOKEN) }) + '\n');
}
const valor = (f) => { const i = args.indexOf(f); return i >= 0 && i + 1 < args.length ? args[i + 1] : null; };
const COM_VALOR = new Set(['--data-dir', '--config', '--agent', '--scope', '--server-url', '--project-strategy', '--auth-token', '--transport', '--bind', '--workspace', '--project']);
let sub = null;
for (let i = 0; i < args.length; i++) {
  if (COM_VALOR.has(args[i])) i++;
  else if (!args[i].startsWith('-')) { sub = args[i]; break; }
}
const dataDir = valor('--data-dir');
const EVENTOS = [['SessionStart', 'session-start'], ['UserPromptSubmit', 'user-prompt-submit'], ['PreToolUse', 'pre-tool-use'], ['PostToolUse', 'post-tool-use'],
  ['PreCompact', 'pre-compact'], ['Stop', 'stop'], ['SessionEnd', 'session-end'], ['SubagentStart', 'subagent-start'], ['SubagentStop', 'subagent-stop']];

function raizGit(d) {
  for (let x = d; ; x = dirname(x)) {
    if (existsSync(join(x, '.git'))) return x;
    if (dirname(x) === x) return null;
  }
}

if (args.length === 1 && (args[0] === '--version' || args[0] === '-V')) {
  if (env.AIM_FALSO_VERSAO_ATRASO_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(env.AIM_FALSO_VERSAO_ATRASO_MS));
  console.log('ai-memory 3.3.0');
} else if (sub === 'init') {
  if (!dataDir) { console.error('falso: init sem --data-dir'); process.exit(2); }
  mkdirSync(join(dataDir, 'auth-tokens'), { recursive: true });
  if (!existsSync(join(dataDir, 'config.toml'))) { const p = env.AIM_FALSO_BIND_INICIAL ?? 8787; writeFileSync(join(dataDir, 'config.toml'), `# ai-memory (falso)\nserver_url = "http://127.0.0.1:${p}"\nbind = "127.0.0.1:${p}"\n\n[auth]\nmode = "token"\n`); }
  if (!existsSync(join(dataDir, 'auth-tokens', 'default'))) writeFileSync(join(dataDir, 'auth-tokens', 'default'), `${env.AIM_FALSO_TOKEN ?? 'CANARIO-P17-TOKEN-FICHEIRO'}\n`);
  console.log(`initialized ${dataDir}`);
} else if (sub === 'install-hooks') {
  if (Number(env.AIM_FALSO_INSTALL_SAIDA ?? 0)) { console.error('falso: install-hooks falhou'); process.exit(Number(env.AIM_FALSO_INSTALL_SAIDA)); }
  if (!args.includes('--apply') || valor('--scope') !== 'project') { console.log('{"hooks":{}}'); process.exit(0); }
  const raiz = raizGit(process.cwd());
  if (!raiz) { console.error('falso: fora de um repositório git'); process.exit(1); }
  const f = join(raiz, '.claude', 'settings.local.json');
  const s = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  const hooks = { ...(s.hooks ?? {}) };
  const tok = valor('--auth-token');
  for (const [ev, nome] of EVENTOS) {
    const meu = { type: 'command', command: 'ai-memory', args: ['--data-dir', dataDir, 'hook', '--event', nome, '--agent', 'claude-code', '--server-url', valor('--server-url')], ...(tok ? { env: { AI_MEMORY_AUTH_TOKEN: tok } } : {}) };
    hooks[ev] = [...(hooks[ev] ?? []).filter((g) => !JSON.stringify(g).includes('"hook","--event"')), { matcher: '', hooks: [meu] }];
  }
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify({ ...s, hooks }, null, 2) + '\n');
  console.log(`applied ${f}`);
} else if (sub === 'serve') {
  if (env.AIM_FALSO_SERVE_SAIDA) process.exit(Number(env.AIM_FALSO_SERVE_SAIDA)); // um servidor que nunca chega a responder
  const porta = Number(String(valor('--bind') ?? '').split(':').pop());
  const srv = createServer((req, res) => {
    if (req.url === '/falso-parar') { res.end('{}', () => process.exit(0)); return; }
    if (req.url === '/falso-estado') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ version: '3.3.0', data_dir: dataDir })); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  srv.listen(porta, '127.0.0.1');
  setTimeout(() => process.exit(0), Number(env.AIM_FALSO_VIDA_MS ?? 60000));
} else if (sub === 'status') {
  const url = env.AI_MEMORY_SERVER_URL;
  try {
    const r = await fetch(`${url}/falso-estado`, { signal: AbortSignal.timeout(2000) });
    console.log(JSON.stringify(await r.json()));
  } catch { console.error('falso: servidor inacessível'); process.exit(1); }
} else if (sub === 'doctor') {
  console.log('doctor (falso): capture coverage ok');
  process.exit(Number(env.AIM_FALSO_DOCTOR_SAIDA ?? 0));
} else {
  console.error(`falso: comando não imitado: ${args.join(' ')}`);
  process.exit(2);
}
