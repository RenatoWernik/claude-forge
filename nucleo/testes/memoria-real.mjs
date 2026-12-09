#!/usr/bin/env node
// P17, critério 2b: a prova do `forge memoria --aplicar` com o ai-memory REAL, só num rascunho. Não é um *.test.mjs: não corre na
// suíte nem na CI (lá não há binário real). Corre-se à mão, nesta máquina:
//   node nucleo/testes/memoria-real.mjs --rascunho [--binario <ai-memory>]
// O binário: --binario, senão pastas.ai_memory_binario do perfil do responsável (o do utilizador, senão o de exemplo), senão a lista
// do ai-memory.cjs. Tudo o resto fica numa pasta nova dentro da pasta temporária do sistema: o repositório git do rascunho, a
// pasta-mãe dos dados (ao lado do repositório, nunca dentro), o perfil de teste e as cópias de segurança.
//  1. Antes de qualquer comando: cópias e sha256 dos ficheiros do utilizador (settings*.json e .claude.json do Claude Code, a pasta
//     global do ai-memory). Depois compara: os settings e a pasta do ai-memory byte a byte; o .claude.json, que as sessões vivas do
//     Claude Code reescrevem sozinhas, só nas partes que um instalador escreveria (hooks, mcpServers, enabledMcpjsonServers, as entradas
//     de projetos do rascunho, e qualquer texto com o caminho do rascunho ou a porta). Igual → «utilizador: sem diferenças»; diferente
//     → repõe (o .claude.json só nessas partes), diz QUE mudou (nunca valores) e sai 1.
//  2. Portas: as do perfil de exemplo e as do perfil do utilizador são proibidas; o --plano escolhe a porta, o --aplicar fica preso a ela, e um
//     fio de disparo no fetch, no run e no spawn recusa qualquer URL ou argumento que nomeie uma porta proibida, e qualquer comando que
//     fale com o servidor enquanto o config.toml da pasta de dados nomeia outra porta.
//  3. O --aplicar corre em processo (main do memoria.mjs) duas vezes; o servidor que o arranque lança é parado no fim só pelo PID que
//     o spawn devolveu (nunca por nome nem por porta) e a porta tem de deixar de responder.
//  4. No rascunho: git status vazio e só o .claude/settings.local.json e o .mcp.json novos ou mudados.
//  5. Medidas (para o PLANO e a ADR-0006): token nos hooks (sim/não), a forma dos hooks, se o enabledMcpjsonServers já vem do
//     install-hooks, as cópias de segurança do install-hooks, o código e as linhas do doctor, onde o --scope project escreve numa
//     worktree (worktree temporária do rascunho).
// Saída: 0 tudo certo; 1 alguma das verificações falhou (as linhas «FALHA:» dizem qual); 2 uso errado.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argsInstallHooks, main, sistemaReal } from '../memoria/memoria.mjs';
import { ficheiroDoUtilizador, lerPerfil } from '../perfil.mjs';
import { git, instantaneo } from './apoio/memoria-caixa.mjs';

const aim = createRequire(import.meta.url)('../memoria/ai-memory.cjs');
const EXEMPLO = JSON.parse(readFileSync(fileURLToPath(new URL('../../perfis/exemplo-responsavel/responsavel.json', import.meta.url)), 'utf8'));
// as portas proibidas: as do perfil de exemplo e as do perfil do utilizador (os servidores ai-memory que já correm na máquina)
const doUtilizador = () => { const env = { ...process.env }; delete env.FORGE_RESPONSAVEL; try { return lerPerfil({ env }).perfil; } catch { return {}; } };
const PROIBIDAS = [...new Set([...(EXEMPLO.portas_proibidas ?? []), ...(doUtilizador().portas_proibidas ?? [])])];
if (!PROIBIDAS.length) throw new Error('sem portas proibidas no perfil de exemplo nem no do utilizador: a prova recusa correr');
const PORTA_PROIBIDA = new RegExp(`(?<![0-9])(${PROIBIDAS.join('|')})(?![0-9])`);
const fwd = (p) => String(p).replace(/\\/g, '/');
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
// nada que pareça um token chega ao ecrã: chaves aim_…, cadeias longas base64/hex, valores de Authorization/Bearer
const limpa = (s) => String(s).replace(/(Bearer\s+)\S+/gi, '$1<redigido>').replace(/\baim_[A-Za-z0-9_-]+/g, '<redigido>').replace(/[A-Za-z0-9+/_-]{32,}={0,2}/g, (m) => (/[/\\.:]/.test(m) ? m : '<redigido>'));

const falhas = [];
const diz = (t) => console.log(limpa(t));
const falha = (t) => { falhas.push(t); diz(`FALHA: ${t}`); };

function binario(argv) {
  const i = argv.indexOf('--binario');
  if (i >= 0) return argv[i + 1];
  if (existsSync(ficheiroDoUtilizador())) return doUtilizador().pastas?.ai_memory_binario ?? null;
  return EXEMPLO.pastas?.ai_memory_binario ?? null;
}

// ---------- 1. os ficheiros do utilizador ----------
function ficheirosDoUtilizador() {
  const h = homedir(), e = process.env;
  const real = (p) => { try { return realpathSync.native(p); } catch { return p; } };
  const pastasClaude = [...new Map([e.CLAUDE_CONFIG_DIR, join(h, '.claude')].filter(Boolean).map((p) => [fwd(real(p)).toLowerCase(), p])).values()];
  const estritos = pastasClaude.flatMap((p) => [join(p, 'settings.json'), join(p, 'settings.local.json')]);
  const volateis = [...new Map([e.CLAUDE_CONFIG_DIR && join(e.CLAUDE_CONFIG_DIR, '.claude.json'), join(h, '.claude.json')].filter(Boolean).map((p) => [fwd(real(p)).toLowerCase(), p])).values()];
  // a pasta global do ai-memory: dirs::data_local_dir()/ai-memory, e as de configuração que um instalador poderia usar
  const local = process.platform === 'win32' ? e.LOCALAPPDATA || join(h, 'AppData', 'Local') : process.platform === 'darwin' ? join(h, 'Library', 'Application Support') : e.XDG_DATA_HOME || join(h, '.local', 'share');
  const pastasAim = [join(local, 'ai-memory'), join(h, '.config', 'ai-memory'), join(h, '.ai-memory'), ...(e.APPDATA ? [join(e.APPDATA, 'ai-memory')] : [])];
  return { estritos, volateis, pastasAim };
}

function anda(dir, lista = []) {
  let es = [];
  try { es = readdirSync(dir, { withFileTypes: true }); } catch { return lista; }
  for (const x of es) { const f = join(dir, x.name); if (x.isDirectory()) anda(f, lista); else lista.push(f); }
  return lista;
}

function salvaguarda(base) {
  const { estritos, volateis, pastasAim } = ficheirosDoUtilizador();
  const copias = join(base, 'copias');
  mkdirSync(copias, { recursive: true });
  let n = 0;
  const guarda = (f) => {
    if (!existsSync(f)) return { f, existia: false };
    const copia = join(copias, `${n++}-${f.split(/[\\/]/).pop()}`);
    copyFileSync(f, copia);
    return { f, existia: true, copia, sha: sha(copia) };
  };
  return { copias, estritos: estritos.map(guarda), volateis: volateis.map(guarda), pastasAim, aim: pastasAim.flatMap((p) => anda(p)).map(guarda) };
}

const lerJsonComRepeticao = async (f) => {
  for (let i = 0; ; i++) {
    try { return JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (e) { if (i >= 10) throw e; await espera(200); }
  }
};

// as partes de um .claude.json que um instalador de hooks ou de MCP escreveria
function partes(v, marcas) {
  const o = { hooks: v?.hooks, mcpServers: v?.mcpServers, enabledMcpjsonServers: v?.enabledMcpjsonServers };
  for (const [k, p] of Object.entries(v?.projects ?? {})) {
    const doRascunho = marcas.some((m) => fwd(k).toLowerCase().includes(m.toLowerCase()));
    if (doRascunho) o[`projects[${k}]`] = p;
    else for (const c of ['hooks', 'mcpServers', 'enabledMcpjsonServers', 'disabledMcpjsonServers']) if (p?.[c] !== undefined) o[`projects[${k}].${c}`] = p[c];
  }
  return o;
}

// repõe a cópia inteira; a pasta pode ter sido apagada
const repoe = (x) => { mkdirSync(dirname(x.f), { recursive: true }); copyFileSync(x.copia, x.f); };

async function compara(s, marcas, porta) {
  const mudou = [];
  for (const x of [...s.estritos, ...s.aim]) {
    const agora = existsSync(x.f);
    if (agora !== x.existia || (agora && sha(x.f) !== x.sha)) {
      mudou.push(x.f);
      if (x.existia) repoe(x); else rmSync(x.f, { force: true });
    }
  }
  const antes = new Set(s.aim.map((x) => fwd(x.f).toLowerCase()));
  for (const f of s.pastasAim.flatMap((p) => anda(p))) {
    if (!antes.has(fwd(f).toLowerCase())) { mudou.push(f); rmSync(f, { force: true }); }
  }
  const pista = [...marcas, `127.0.0.1:${porta}`];
  for (const x of s.volateis) {
    if (!existsSync(x.f)) { if (x.existia) { mudou.push(`${x.f} (apagado)`); repoe(x); } continue; }
    // um que não existia compara-se com {}: saem as partes de um instalador, fica o que uma sessão viva tenha escrito
    const shaMudou = !x.existia || sha(x.f) !== x.sha;
    const a = x.existia ? await lerJsonComRepeticao(x.copia) : {}, d = await lerJsonComRepeticao(x.f);
    const pa = partes(a, marcas), pd = partes(d, marcas);
    const chaves = [...new Set([...Object.keys(pa), ...Object.keys(pd)])].filter((k) => JSON.stringify(pa[k]) !== JSON.stringify(pd[k]));
    const texto = fwd(JSON.stringify(d)).toLowerCase().replace(/\/\//g, '/');
    const comPista = pista.filter((m) => texto.includes(fwd(m).toLowerCase()));
    // um que não existia conta sempre como mudança (como antes de c1ed642), mesmo sem partes de instalador
    if (!x.existia || chaves.length || comPista.length) {
      mudou.push(`${x.f} (${x.existia ? '' : 'não existia; '}partes: ${chaves.join(', ') || '-'}; texto do rascunho: ${comPista.length ? 'sim' : 'não'})`);
      // repõe só essas partes, sobre o ficheiro de agora (o resto é das sessões vivas)
      const novo = { ...d };
      for (const c of ['hooks', 'mcpServers', 'enabledMcpjsonServers']) { if (a[c] === undefined) delete novo[c]; else novo[c] = a[c]; }
      if (novo.projects) {
        novo.projects = Object.fromEntries(Object.entries(novo.projects).filter(([k]) => !marcas.some((m) => fwd(k).toLowerCase().includes(m.toLowerCase()))).map(([k, p]) => {
          const q = { ...p };
          for (const c of ['hooks', 'mcpServers', 'enabledMcpjsonServers', 'disabledMcpjsonServers']) { const ant = a.projects?.[k]?.[c]; if (ant === undefined) delete q[c]; else q[c] = ant; }
          return [k, q];
        }));
      }
      writeFileSync(`${x.f}.p17-tmp`, JSON.stringify(novo, null, 2));
      renameSync(`${x.f}.p17-tmp`, x.f);
    } else if (shaMudou) diz(`nota: ${x.f} mudou (sha256), mas nada nas partes de um instalador nem texto do rascunho: são as sessões vivas do Claude Code`);
  }
  return mudou;
}

// ---------- 2. o rascunho ----------
function rascunho(base, bin) {
  const nome = `rascunho-p17-real-${process.pid}`;
  const repo = join(base, nome);
  const dados = fwd(join(base, 'dados'));
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, '.gitignore'), '.claude/settings.local.json\n.mcp.json\n');
  writeFileSync(join(repo, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome } }, null, 2) + '\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'rascunho');
  const perfilFicheiro = join(base, 'responsavel.json');
  writeFileSync(perfilFicheiro, JSON.stringify({ versao: 1, portas_proibidas: PROIBIDAS, pastas: { ai_memory_binario: bin, ai_memory_dados: dados } }, null, 2));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(AI_MEMORY_|FORGE_RESPONSAVEL$|AIM_FALSO_)/i.test(k)) env[k] = v;
  Object.assign(env, { FORGE_RESPONSAVEL: perfilFicheiro, AI_MEMORY_DATA_DIR: `${dados}/${nome}` });
  return { nome, repo, dados, dataDir: `${dados}/${nome}`, env };
}

// ---------- 3. o sys com o fio de disparo ----------
function sysVigiado(r, med) {
  const sys = sistemaReal({ env: r.env, home: homedir() });
  const nomeia = (x) => PORTA_PROIBIDA.test(String(x));
  const portaDoConfig = () => aim.enderecosDoConfig(r.dataDir).bind;
  const falaComServidor = (args) => !args.includes('--version') && !args.includes('init');
  const confere = (o, args, env) => {
    for (const a of args) if (nomeia(a)) throw new Error(`fio de disparo: ${o} com um argumento que nomeia uma porta proibida`);
    for (const [k, v] of Object.entries(env ?? {})) if (/^AI_MEMORY_/i.test(k) && nomeia(v)) throw new Error(`fio de disparo: ${o} com ${k} numa porta proibida`);
    if (med.porta && falaComServidor(args) && existsSync(join(r.dataDir, 'config.toml')) && portaDoConfig() !== med.porta) throw new Error(`fio de disparo: ${o} com o config.toml a nomear a porta ${portaDoConfig()}, não a do projeto`);
  };
  const fetch0 = sys.fetch, run0 = sys.run, spawn0 = sys.spawn;
  sys.fetch = (url, o) => { if (nomeia(new URL(String(url)).port)) throw new Error('fio de disparo: fetch a uma porta proibida'); return fetch0(url, o); };
  sys.run = (cmd, args, o = {}) => {
    confere('run', args, o.env);
    const res = run0(cmd, args, o);
    if (args[0] === 'install-hooks') {
      const f = join(o.cwd ?? r.repo, '.claude', 'settings.local.json');
      let s = null;
      try { s = JSON.parse(readFileSync(f, 'utf8')); } catch {}
      med.installs.push({ code: res.code, cwd: o.cwd, enabled: Array.isArray(s?.enabledMcpjsonServers) && s.enabledMcpjsonServers.includes('ai-memory'), claude: (() => { try { return readdirSync(join(o.cwd ?? r.repo, '.claude')).sort(); } catch { return []; } })() });
    }
    if (args[0] === 'doctor') med.doctor.push({ code: res.code, linhas: `${res.stdout}${res.stderr}`.split(/\r?\n/).filter((l) => l.trim()) });
    return res;
  };
  sys.spawn = (exe, args, o) => {
    confere('spawn', args, o?.env);
    const filho = spawn0(exe, args, o);
    if (filho.pid) med.pids.push(filho.pid);
    return filho;
  };
  return sys;
}

const responde = async (porta) => { try { await fetch(`http://127.0.0.1:${porta}/healthz`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; } };

async function paraServidores(med) {
  for (const pid of med.pids) { try { process.kill(pid); diz(`servidor do rascunho parado pelo PID que o script lançou (${pid})`); } catch (e) { diz(`PID ${pid}: ${e.code ?? e.message} (já tinha saído?)`); } }
  if (!med.porta || PROIBIDAS.includes(med.porta)) return;
  for (let t = Date.now(); Date.now() - t < 10000; await espera(250)) if (!(await responde(med.porta))) { diz(`porta ${med.porta}: deixou de responder`); return; }
  falha(`a porta ${med.porta} ainda responde 10 s depois de parar os PIDs ${med.pids.join(', ') || '(nenhum)'}; nada mais é parado (nunca por nome nem por porta)`);
}

// ---------- 5. as medidas ----------
function medeHooks(repo) {
  const f = join(repo, '.claude', 'settings.local.json');
  const texto = readFileSync(f, 'utf8');
  const s = JSON.parse(texto);
  const eventos = Object.keys(s.hooks ?? {});
  const cmds = eventos.flatMap((ev) => (s.hooks[ev] ?? []).flatMap((g) => (g.hooks ?? []).map((h) => ({ ev, matcher: g.matcher, ...h }))));
  const linha = (h) => [h.command, ...(h.args ?? [])].join(' ');
  diz(`medida: token nos hooks (AI_MEMORY_AUTH_TOKEN/Bearer/Authorization no settings.local.json):${/AI_MEMORY_AUTH_TOKEN|Bearer|Authorization/i.test(texto) ? 'SIM' : 'não'}`);
  diz(`medida: ${eventos.length} eventos com hooks: ${eventos.join(', ')}; ${cmds.length} comandos; chaves do topo: ${Object.keys(s).join(', ')}`);
  diz(`medida: --data-dir em todos os comandos: ${cmds.every((h) => /--data-dir/.test(linha(h))) ? 'sim' : 'NÃO'}; --server-url em todos: ${cmds.every((h) => /--server-url/.test(linha(h))) ? 'sim' : 'NÃO'}; env nos hooks: ${cmds.some((h) => h.env) ? Object.keys(Object.assign({}, ...cmds.map((h) => h.env ?? {}))).join(', ') : 'nenhum'}`);
  for (const h of cmds.slice(0, 2)) diz(`medida: forma (${h.ev}, matcher ${JSON.stringify(h.matcher ?? null)}): ${JSON.stringify({ ...h, ev: undefined, matcher: undefined })}`);
  return { s, cmds };
}

async function medeWorktree(r, p) {
  const wt = join(r.repo, '..', 'wt-medir');
  git(r.repo, 'worktree', 'add', '-q', '-b', 'medir-wt', wt);
  try {
    const antes = instantaneo([r.repo, wt]);
    const res = aim.run(p.bin, argsInstallHooks(p), { cwd: wt, env: aim.semToken(r.env) });
    const depois = instantaneo([r.repo, wt]);
    const mud = [...new Set([...Object.keys(antes), ...Object.keys(depois)])].filter((k) => antes[k] !== depois[k]).map((k) => (k.startsWith(`${wt}|`) ?`worktree:${k.split('|')[1]}` : `principal:${k.split('|')[1]}`));
    diz(`medida: install-hooks --scope project corrido numa worktree (saída ${res.code}) mudou: ${mud.join(', ') || 'nada'}`);
  } finally {
    rmSync(wt, { recursive: true, force: true });
    git(r.repo, 'worktree', 'prune');
  }
}

async function prova(r, med) {
  const sys = sysVigiado(r, med);
  const linhas = [];
  const escrever = (t) => linhas.push(String(t));
  // a porta: o --plano escolhe-a (fora das proibidas); o --aplicar fica preso a ela
  const plano = await main(['--plano', '--raiz', r.repo], { sys, escrever });
  const j = JSON.parse(linhas.splice(0).join('\n'));
  if (plano !== 0) throw new Error(`--plano saiu ${plano}`);
  if (PROIBIDAS.includes(j.porta)) throw new Error(`o --plano escolheu uma porta proibida (${j.porta})`);
  if (fwd(j.pasta_dados) !== r.dataDir) falha(`pasta de dados ${j.pasta_dados}, esperada ${r.dataDir}`);
  med.porta = j.porta;
  sys.portaLivre = () => Promise.resolve(j.porta);
  diz(`porta do rascunho: ${j.porta} (proibidas: ${PROIBIDAS.join(', ')}); binário ${j.binario} ${j.versao}`);
  const antes = instantaneo([r.repo]);
  for (const vez of [1, 2]) {
    const c = await main(['--aplicar', '--raiz', r.repo], { sys, escrever });
    for (const l of linhas.splice(0)) diz(`  [aplicar ${vez}] ${l}`);
    diz(`--aplicar ${vez}: saída ${c}${c === 3 ? ' (instalado e ligado; o doctor saiu ≠ 0)' : ''}`);
    if (c !== 0 && c !== 3) { falha(`--aplicar ${vez} saiu ${c}`); return; }
  }
  if (!(await responde(j.porta))) falha('depois do --aplicar a porta do rascunho não responde');
  // 4. o rascunho
  const st = git(r.repo, 'status', '--porcelain', '--untracked-files=all').trim();
  if (st) falha(`git status do rascunho não está vazio:\n${st}`); else diz('rascunho: git status vazio');
  const depois = instantaneo([r.repo]);
  const mud = [...new Set([...Object.keys(antes), ...Object.keys(depois)])].filter((k) => antes[k] !== depois[k]).map((k) => k.split('|')[1]).sort();
  const extra = mud.filter((m) => !['.claude/settings.local.json', '.mcp.json'].includes(m));
  if (extra.length) falha(`no rascunho mudaram mais ficheiros do que os dois locais: ${extra.join(', ')}`);
  diz(`rascunho: ficheiros novos ou mudados: ${mud.join(', ') || 'nenhum'}`);
  // 5. as medidas
  medeHooks(r.repo);
  med.installs.forEach((x, i) => diz(`medida: install-hooks ${i + 1}: saída ${x.code}; enabledMcpjsonServers com ai-memory logo a seguir: ${x.enabled ? 'sim' : 'não'}; .claude/ tem: ${x.claude.join(', ')}`));
  med.doctor.forEach((d, i) => { diz(`medida: doctor ${i + 1}: saída ${d.code}`); for (const l of d.linhas.slice(0, 40)) diz(`  doctor ${i + 1}: ${l}`); });
  const status = aim.run(j.binario, ['--data-dir', r.dataDir, 'status', '--json'], { env: { ...aim.semToken(r.env), AI_MEMORY_SERVER_URL: j.server_url }, timeout: 10000 });
  try { const v = JSON.parse(status.stdout); diz(`medida: status --json (saída ${status.code}): data_dir ${v.data_dir === undefined ? '(sem)' : fwd(v.data_dir).replace(/^\/\/\?\//, '') === r.dataDir ? '= a do rascunho' : v.data_dir}; chaves: ${Object.keys(v).join(', ')}`); } catch { diz(`medida: status --json saiu ${status.code} sem JSON`); }
  await medeWorktree(r, { bin: j.binario, dataDir: r.dataDir, serverUrl: j.server_url });
  const st2 = git(r.repo, 'status', '--porcelain', '--untracked-files=all').trim();
  if (st2) falha(`git status do rascunho depois da medida da worktree:\n${st2}`);
}

// ---------- principal ----------
async function principal(argv) {
  if (!argv.includes('--rascunho')) { console.log('uso: node nucleo/testes/memoria-real.mjs --rascunho [--binario <ai-memory>]'); return 2; }
  const candidato = binario(argv);
  const { bin, version } = aim.resolveBin({ env: aim.semToken(process.env), primeiro: [candidato] });
  if (!bin) { console.log('FALHA: ai-memory real não encontrado (use --binario ou pastas.ai_memory_binario do perfil)'); return 1; }
  const base = mkdtempSync(join(tmpdir(), 'p17-real-'));
  diz(`rascunho em ${base}; ai-memory ${version}`);
  const s = salvaguarda(base); // ANTES de qualquer comando que escreva
  diz(`cópias de segurança: ${[...s.estritos, ...s.volateis, ...s.aim].filter((x) => x.existia).length} ficheiros do utilizador (sha256 guardados)`);
  const med = { porta: null, pids: [], installs: [], doctor: [] };
  let r = null;
  try {
    r = rascunho(base, bin);
    try { await prova(r, med); } finally { await paraServidores(med); }
  } catch (e) { falha(e.message); }
  const mudou = await compara(s, r ? [fwd(base), r.nome] : [fwd(base)], med.porta ?? 0);
  if (mudou.length) { for (const m of mudou) falha(`utilizador: mudou e foi reposto: ${m}`); } else console.log('utilizador: sem diferenças');
  rmSync(s.copias, { recursive: true, force: true }); // as cópias têm credenciais
  if (falhas.length) { diz(`${falhas.length} falha(s); o rascunho fica em ${base} (sem as cópias)`); return 1; }
  try { rmSync(base, { recursive: true, force: true }); diz('rascunho apagado'); } catch (e) { diz(`rascunho não apagado (${e.code}): ${base}`); }
  return 0;
}

process.exitCode = await principal(process.argv.slice(2));
