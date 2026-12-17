#!/usr/bin/env node
// forge memoria (P17, ADR-0006): o ai-memory DESTE projeto, com pasta de dados e porta próprias.
//   --plano   mostra a pasta de dados, a porta escolhida, os ficheiros que escreve e os comandos que corre; não escreve nada
//   --aplicar faz o plano: `ai-memory init` (só se falta o config.toml da pasta de dados) e a linha bind dele; o servidor MCP no
//             .mcp.json; `ai-memory install-hooks --apply --agent claude-code --scope project --data-dir <pasta> --server-url
//             http://127.0.0.1:<porta> --project-strategy repo-root` (SEM --auth-token e com o ambiente sem AI_MEMORY_AUTH_TOKEN);
//             o servidor escondido; e por fim `ai-memory doctor`
//   node forge/memoria/memoria.mjs --plano|--aplicar [--raiz <projeto>]     (o mesmo que `forge memoria …`; a raiz por omissão é a pasta atual)
// Dentro do projeto só se escrevem o .claude/settings.local.json (pelo install-hooks) e o .mcp.json, e só se o git os ignora (ADR-0014);
// a porta e a pasta de dados ficam só aí (o .mcp.json é a fonte: uma 2.ª corrida reusa-as).
// A porta: a do .mcp.json, senão a do config.toml da pasta de dados que já existe, senão uma livre em 127.0.0.1 que não está em
// portas_proibidas do perfil do responsável nem no config.toml de outra pasta de dados ao lado. Uma porta proibida nunca se toca,
// nem para ver se está livre. A pasta de dados: pastas.ai_memory_dados do perfil (ou a pasta da plataforma) + o nome do projeto
// (workspace--project do .ai-memory.toml, senão projeto.nome do forge.config.json, senão o nome da pasta).
// Porte de v1:scripts/memoria.mjs (fb08180, MIT), que escrevia os hooks à mão e nunca corria o install-hooks (embutia o token).
// Saída: 0 feito; 1 erro (sem binário, caminho recusado, ficheiro que não é JSON, ficheiro que o git não ignora, install-hooks
// falhou); 2 uso errado, ou outro servidor responde na porta; 3 instalado e ligado, mas o `ai-memory doctor` saiu com ≠ 0.
import * as nodeFs from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { lerPerfil } from '../perfil.mjs';
import { arranca } from './start-ai-memory.mjs';
import { ehPrincipal } from '../principal.mjs';

const aim = createRequire(import.meta.url)('./ai-memory.cjs');
const NOME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const URL_LOCAL = /^http:\/\/127\.0\.0\.1:([0-9]{1,5})$/;
const CARACTER_MAU = new RegExp('["\\p{Cc}\\u2028\\u2029]', 'u'); // um caminho com estes partiria o JSON e o TOML escritos a partir dele
const SETTINGS = '.claude/settings.local.json';
const MCP = '.mcp.json';
const ESCRITOS = [SETTINGS, MCP]; // os únicos ficheiros do projeto em que se escreve: têm os caminhos e a porta desta máquina
export const SUBCOMANDO_TIMEOUT_MS = 30000;
export const USO = 'uso: forge memoria --plano [--raiz <projeto>]\n     forge memoria --aplicar [--raiz <projeto>]';

const fwd = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
// um valor que veio do ambiente ou de um ficheiro nunca acaba uma linha nem começa outra
const mostra = (v) => String(v).replace(new RegExp('[\\p{Cc}\\u2028\\u2029]', 'gu'), (ch) => '\\u' + ch.codePointAt(0).toString(16).padStart(4, '0'));
const eObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function paiPadrao({ platform, env, home }) {
  const base = platform === 'win32' ? env.LOCALAPPDATA || `${home}/AppData/Local`
    : platform === 'darwin' ? `${home}/Library/Application Support`
      : env.XDG_DATA_HOME || `${home}/.local/share`;
  return `${fwd(base)}/forge/ai-memory`;
}

function nomeDoProjeto(fs, raiz) {
  const m = aim.lerMarcador(raiz);
  if (NOME.test(m.workspace ?? '') && NOME.test(m.project ?? '')) return `${m.workspace}--${m.project}`;
  try {
    const n = JSON.parse(fs.readFileSync(join(raiz, 'forge.config.json'), 'utf8').replace(/^﻿/, '')).projeto?.nome;
    if (NOME.test(n ?? '')) return n;
  } catch {}
  return basename(resolve(raiz)).replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64) || 'projeto';
}

// as portas dos config.toml das outras pastas de dados ao lado desta (servidores de outros projetos, ligados ou não)
function portasDeOutros(fs, pai, dataDir) {
  const portas = new Set();
  let nomes = [];
  try { nomes = fs.readdirSync(pai, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return portas; }
  for (const n of nomes) {
    if (`${pai}/${n}`.toLowerCase() === dataDir.toLowerCase()) continue;
    const e = aim.enderecosDoConfig(join(pai, n));
    for (const p of [e.bind, e.serverUrl]) if (p) portas.add(p);
  }
  return portas;
}

const linhaDeComando = (bin, args) => [bin, ...args].map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ');
export const argsInstallHooks = (p) => ['install-hooks', '--apply', '--agent', 'claude-code', '--scope', 'project', '--data-dir', p.dataDir, '--server-url', p.serverUrl, '--project-strategy', 'repo-root'];
export const argsDoctor = (p) => ['doctor', '--data-dir', p.dataDir];

// → o plano, ou { erro }; só lê (e só chama o binário com --version)
export async function planear(sys, raiz) {
  const perfil = sys.perfil ?? {};
  const proibidas = new Set(perfil.portas_proibidas ?? []);
  let atual;
  try { atual = aim.lerMcp(raiz); } catch (e) { return { erro: e.message }; }
  const { bin, version, tried } = aim.resolveBin({ env: sys.env, home: sys.home, run: sys.run, primeiro: [atual.bin, perfil.pastas?.ai_memory_binario] });
  if (!bin) return { erro: `ai-memory não encontrado (procurei em: ${tried.map(mostra).join(', ')}). Correção: instale o ai-memory ou ponha o caminho em pastas.ai_memory_binario do perfil do responsável.` };
  let porta = null;
  if (atual.serverUrl) {
    porta = Number(URL_LOCAL.exec(atual.serverUrl)?.[1]) || null;
    if (!porta) return { erro: `${MCP}: o servidor ai-memory não é http://127.0.0.1:<porta> (${mostra(atual.serverUrl)}). Correção: corrija ou apague a entrada ai-memory do ${MCP}.` };
    if (proibidas.has(porta)) return { erro: `${MCP}: a porta ${porta} está em portas_proibidas do perfil. Correção: apague a entrada ai-memory do ${MCP} e corra de novo.` };
  }
  const pai = perfil.pastas?.ai_memory_dados ? fwd(perfil.pastas.ai_memory_dados) : paiPadrao(sys);
  const dataDir = atual.dataDir ? fwd(atual.dataDir) : `${pai}/${nomeDoProjeto(sys.fs, raiz)}`;
  const mau = [['binário do ai-memory', bin], ['pasta de dados', dataDir]].find(([, v]) => CARACTER_MAU.test(v));
  if (mau) return { erro: `recusado: o caminho da ${mau[0]} tem aspas ou um carácter de controlo (${mostra(mau[1])}).` };
  // uma pasta de dados que já existe traz a sua porta (uma corrida que parou a meio repete-se igual); a de uma porta proibida é de outro servidor
  const doConfig = aim.enderecosDoConfig(dataDir);
  const proibidaNoConfig = [doConfig.bind, doConfig.serverUrl].find((x) => x !== null && proibidas.has(x));
  if (proibidaNoConfig !== undefined) return { erro: `a pasta de dados ${dataDir} já existe e o config.toml dela nomeia a porta ${proibidaNoConfig} (proibida pelo perfil): é de outro servidor. Correção: use outra pasta (pastas.ai_memory_dados) ou outro nome de projeto.` };
  if (porta === null && doConfig.bind !== null) porta = doConfig.bind;
  if (porta === null) {
    const outras = portasDeOutros(sys.fs, pai, dataDir);
    for (let i = 0; i < 20 && porta === null; i++) {
      const p = Number(await sys.portaLivre());
      if (!Number.isInteger(p) || p < 1 || p > 65535 || proibidas.has(p) || outras.has(p)) continue; // as proibidas nunca se tocam
      if (!(await sys.emUso(p))) porta = p;
    }
    if (porta === null) return { erro: 'nenhuma porta livre em 127.0.0.1 fora das proibidas do perfil (20 tentativas).' };
  }
  const p = { bin, versao: version, dataDir, porta, serverUrl: `http://127.0.0.1:${porta}` };
  return {
    ...p,
    escreveNoProjeto: [`${SETTINGS}: os hooks de captura (escritos pelo ai-memory install-hooks --scope project)`, `${MCP}: o servidor MCP ai-memory (mcp-bridge para ${p.serverUrl}/mcp)`],
    foraDoProjeto: [`${dataDir}/: a pasta de dados deste projeto (ai-memory init, só se faltar o config.toml)`, `${dataDir}/config.toml: a linha bind = "127.0.0.1:${porta}"`,
      `um servidor ai-memory escondido em 127.0.0.1:${porta}`],
    comandos: [linhaDeComando(bin, argsInstallHooks(p)), linhaDeComando(bin, argsDoctor(p))],
  };
}

const paraMostrar = (p) => ({ binario: p.bin, versao: p.versao, pasta_dados: p.dataDir, porta: p.porta, server_url: p.serverUrl, escreve_no_projeto: p.escreveNoProjeto, fora_do_projeto: p.foraDoProjeto, comandos: p.comandos });

function lerJson(fs, ficheiro, rel) {
  if (!fs.existsSync(ficheiro)) return {};
  let v;
  try { v = JSON.parse(fs.readFileSync(ficheiro, 'utf8').replace(/^﻿/, '')); } catch (e) {
    throw new Error(`${rel} não é JSON válido (${String(e.message).split('\n')[0]}). Correção: corrija o ficheiro ou mova-o; nada foi escrito.`);
  }
  const hooksOk = v?.hooks === undefined || (eObjeto(v.hooks) && Object.values(v.hooks).every(Array.isArray));
  if (!eObjeto(v) || !hooksOk || (v.enabledMcpjsonServers !== undefined && !Array.isArray(v.enabledMcpjsonServers)) || (v.mcpServers !== undefined && !eObjeto(v.mcpServers))) {
    throw new Error(`${rel} não tem a forma de um ficheiro do Claude Code (um objeto, "hooks" um objeto de listas). Correção: corrija o ficheiro; nada foi escrito.`);
  }
  return v;
}

const entradaMcp = (p) => {
  const args = ['mcp-bridge', '--server-url', `${p.serverUrl}/mcp`, '--data-dir', p.dataDir];
  return aim.ehScript(p.bin) ? { type: 'stdio', command: 'node', args: [p.bin, ...args] } : { type: 'stdio', command: p.bin, args };
};

// as linhas de endereço do topo do config.toml do ai-memory: uma só linha bind (acrescentada se falta) e a server_url, se existe,
// ambas com a porta do projeto (o init pode trazer outra, até uma proibida); o resto do ficheiro fica como está
function comEndereco(texto, porta) {
  const novas = { bind: `bind = "127.0.0.1:${porta}"`, server_url: `server_url = "http://127.0.0.1:${porta}"` };
  const vistas = new Set();
  let naTabela = false;
  const linhas = texto.split('\n').flatMap((l) => {
    naTabela ||= /^\s*\[/.test(l);
    const chave = naTabela ? null : l.match(/^\s*(bind|server_url)\s*=/)?.[1];
    if (!chave) return [l];
    if (vistas.has(chave)) return [];
    vistas.add(chave);
    return [novas[chave] + (l.endsWith('\r') ? '\r' : '')];
  });
  return vistas.has('bind') ? linhas.join('\n') : `${novas.bind}\n${linhas.join('\n')}`;
}

const semToken = aim.semToken; // o install-hooks embutiria o AI_MEMORY_AUTH_TOKEN do ambiente nos hooks

async function aplicar(sys, raiz, p, escrever) {
  const fs = sys.fs;
  const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
  const poe = (rel, texto) => {
    const f = join(raiz, rel);
    if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === texto) return;
    fs.mkdirSync(dirname(f), { recursive: true });
    fs.writeFileSync(f, texto);
  };
  // tudo o que pode recusar lê-se antes da 1.ª escrita
  const topo = await sys.run('git', ['-C', raiz, 'rev-parse', '--show-toplevel'], { timeout: sys.timeoutMs ?? 15000 });
  if (topo.code !== 0) { escrever(`${raiz} não é um repositório git; nada foi escrito. Correção: corra na raiz do repositório do projeto.`); return 1; }
  const real = (x) => { try { return fwd(fs.realpathSync.native(x)).toLowerCase(); } catch { return fwd(x).toLowerCase(); } };
  if (real(String(topo.stdout).trim()) !== real(raiz)) {
    escrever(`${raiz} não é a raiz do repositório (${mostra(String(topo.stdout).trim())}): o install-hooks --scope project escreve na raiz; nada foi escrito. Correção: corra com --raiz na raiz.`);
    return 1;
  }
  for (const rel of ESCRITOS) {
    const r = await sys.run('git', ['-C', raiz, 'check-ignore', '-q', '--', rel], { timeout: sys.timeoutMs ?? 15000 });
    if (r.code !== 0) { escrever(`${rel} não está ignorado pelo git (ou está versionado); nada foi escrito. Correção: acrescente ${rel} ao .gitignore (o forge init já o faz).`); return 1; }
  }
  let mcp;
  try {
    lerJson(fs, join(raiz, SETTINGS), SETTINGS);
    mcp = lerJson(fs, join(raiz, MCP), MCP);
  } catch (e) { escrever(e.message); return 1; }

  const config = join(p.dataDir, 'config.toml');
  if (!fs.existsSync(config)) { // nunca --force: uma pasta de dados que existe não se inicia de novo
    const r = await sys.run(p.bin, ['init', '--data-dir', p.dataDir], { env: semToken(sys.env), timeout: sys.timeoutMs ?? SUBCOMANDO_TIMEOUT_MS });
    if (r.code !== 0 || !fs.existsSync(config)) {
      const detalhe = `${r.stderr ?? ''}\n${r.stdout ?? ''}`.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      escrever(`ai-memory init falhou (saída ${r.code})${detalhe ? `: ${mostra(detalhe)}` : ''}; nada mais foi escrito.`);
      return 1;
    }
  }
  const cfgTexto = fs.readFileSync(config, 'utf8');
  const comPorta = comEndereco(cfgTexto, p.porta);
  if (comPorta !== cfgTexto) fs.writeFileSync(config, comPorta);
  // nada fala com o servidor (install-hooks, serve, status, doctor) enquanto o config.toml nomear outra porta
  const ficou = aim.enderecosDoConfig(p.dataDir);
  if (ficou.bind !== p.porta || (ficou.serverUrl !== null && ficou.serverUrl !== p.porta)) { escrever(`o ${config} não ficou com a porta ${p.porta} (bind ${ficou.bind}, server_url ${ficou.serverUrl}); nada mais foi feito. Correção: corrija as linhas do topo à mão.`); return 1; }
  // o .mcp.json primeiro: é a fonte da porta e da pasta, por isso uma corrida que pare a meio repete-se igual
  poe(MCP, json({ ...mcp, mcpServers: { ...mcp.mcpServers, 'ai-memory': entradaMcp(p) } }));
  const ih = await sys.run(p.bin, argsInstallHooks(p), { cwd: raiz, env: semToken(sys.env), timeout: sys.timeoutMs ?? SUBCOMANDO_TIMEOUT_MS });
  if (ih.code !== 0) { escrever(`ai-memory install-hooks falhou (saída ${ih.code}): ${mostra(String(ih.stderr).trim().split('\n')[0] ?? '')}`); return 1; }
  let s;
  try { s = lerJson(fs, join(raiz, SETTINGS), SETTINGS); } catch (e) { escrever(e.message); return 1; }
  const ativos = s.enabledMcpjsonServers ?? [];
  if (!ativos.includes('ai-memory')) poe(SETTINGS, json({ ...s, enabledMcpjsonServers: [...ativos, 'ai-memory'] }));
  escrever(`forge memoria: o ai-memory deste projeto está instalado (pasta de dados ${p.dataDir}, ${p.serverUrl}).`);
  const c = await arranca(raiz, sys, escrever);
  if (c !== 0) return c;
  const d = await sys.run(p.bin, argsDoctor(p), { cwd: raiz, env: { ...semToken(sys.env), AI_MEMORY_SERVER_URL: p.serverUrl }, timeout: sys.timeoutMs ?? SUBCOMANDO_TIMEOUT_MS });
  for (const l of `${d.stdout}${d.stderr}`.split(/\r?\n/).filter((x) => x.trim()).slice(0, 40)) escrever(`  doctor: ${mostra(l)}`);
  if (d.code !== 0) { escrever(`ai-memory doctor saiu com ${d.code}: veja as linhas acima.`); return 3; }
  escrever('ai-memory doctor: ok');
  return 0;
}

export const portaLivre = () => new Promise((res, rej) => {
  const s = createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});
// em uso = não dá para a ocupar em 127.0.0.1 (nunca se liga a ela)
export const emUso = (porta) => new Promise((res) => {
  const s = createServer();
  s.once('error', () => res(true));
  s.listen(porta, '127.0.0.1', () => s.close(() => res(false)));
});

export const sistemaReal = ({ env = process.env, home = homedir() } = {}) => ({
  platform: process.platform, env, home, fs: nodeFs, run: aim.run, spawn, fetch: globalThis.fetch, portaLivre, emUso, perfil: lerPerfil({ env, home }).perfil,
});

// as opções do forge memoria → os valores, ou null (um argumento desconhecido ou sem valor)
export function lerOpcoes(argv) {
  try { return parseArgs({ args: argv, options: { plano: { type: 'boolean' }, aplicar: { type: 'boolean' }, raiz: { type: 'string' } } }).values; } catch { return null; }
}

export async function main(argv, { sys = null, escrever = (t) => console.log(t) } = {}) {
  const o = lerOpcoes(argv) ?? {};
  if (Boolean(o.plano) === Boolean(o.aplicar)) { escrever(USO); return 2; }
  const raiz = resolve(o.raiz ?? process.cwd());
  try {
    sys ??= sistemaReal();
  } catch (e) { escrever(`forge memoria: ${e.message}`); return 1; } // perfil inválido
  const p = await planear(sys, raiz);
  if (p.erro) { escrever(p.erro); return 1; }
  if (o.plano) { escrever(JSON.stringify(paraMostrar(p), null, 2)); return 0; }
  return aplicar(sys, raiz, p, escrever);
}

if (ehPrincipal(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
