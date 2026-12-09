// Apoio dos testes do P17 (forge memoria e o hook que garante o servidor): uma caixa de areia com a pasta do utilizador, a
// pasta-mãe dos dados e um projeto git temporários, o perfil de teste com portas proibidas escolhidas na hora, o ai-memory falso
// (apoio/ai-memory-falso.mjs) e o registo dele. Nunca toca no ai-memory real, no perfil real nem nas portas proibidas do responsável.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emUso as emUsoReal, portaLivre as portaLivreReal, sistemaReal } from '../../memoria/memoria.mjs';

export const FALSO = fileURLToPath(new URL('./ai-memory-falso.mjs', import.meta.url));
export const FORGE = fileURLToPath(new URL('../../../bin/forge.mjs', import.meta.url));
export const CANARIO_AMBIENTE = 'CANARIO-P17-TOKEN-AMBIENTE-5c1e';
export const CANARIO_FICHEIRO = 'CANARIO-P17-TOKEN-FICHEIRO-9b2d';
export const NOME = 'rascunho-p17';
// as portas proibidas do perfil de exemplo (fictício) e, se quem corre os testes as der, as dos servidores que já correm na máquina dele:
// FORGE_TESTES_PORTAS_PROIBIDAS=4790,49374 (lista separada por vírgulas). As portas em uso evitam-se sempre (emUso).
export const portasDoAmbiente = (v = process.env.FORGE_TESTES_PORTAS_PROIBIDAS) =>
  String(v ?? '').split(',').map((p) => Number(p.trim())).filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535);
export const PROIBIDAS_DO_EXEMPLO = [...new Set([
  ...JSON.parse(readFileSync(fileURLToPath(new URL('../../../perfis/exemplo-responsavel/responsavel.json', import.meta.url)), 'utf8')).portas_proibidas,
  ...portasDoAmbiente(),
])];

const fwd = (p) => String(p).replace(/\\/g, '/');
export const apaga = (p) => { try { rmSync(p, { recursive: true, force: true }); } catch {} };
export const lerJsonl = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

export function git(dir, ...a) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

// um servidor TCP que só conta as ligações (o oráculo de «nunca se liga a uma porta proibida»)
export async function ouvinte(porta = 0) {
  const ligacoes = [];
  const s = createServer((c) => { ligacoes.push(Date.now()); c.destroy(); });
  await new Promise((r, j) => { s.once('error', j); s.listen(porta, '127.0.0.1', r); });
  return { porta: s.address().port, ligacoes, fecha: () => new Promise((r) => s.close(r)) };
}

// instantâneo (caminho → sha256) das pastas dadas, sem o .git
export function instantaneo(raizes) {
  const o = {};
  const anda = (raiz, abs) => {
    let es = [];
    try { es = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (e.name === '.git') continue;
      const f = join(abs, e.name);
      if (e.isDirectory()) anda(raiz, f);
      else o[`${raiz}|${fwd(relative(raiz, f))}`] = createHash('sha256').update(readFileSync(f)).digest('hex');
    }
  };
  for (const r of raizes) anda(r, r);
  return o;
}

// A caixa: { dir, home, local, dados, proj, registo, perfil, perfilFicheiro, env }. O projeto é um repositório git com um commit,
// o .gitignore do modelo do forge init (os dois ficheiros locais) e um forge.config.json com o nome NOME.
export function caixa({ proibidas = [], gitignore = '.claude/settings.local.json\n.mcp.json\n' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'p17-memoria-'));
  const c = { dir, home: join(dir, 'home'), local: join(dir, 'local'), dados: fwd(join(dir, 'dados')), proj: join(dir, NOME), registo: join(dir, 'registo.jsonl') };
  for (const p of [c.home, c.local, c.proj]) mkdirSync(p, { recursive: true });
  git(c.proj, 'init', '-q', '-b', 'main');
  writeFileSync(join(c.proj, '.gitignore'), gitignore);
  writeFileSync(join(c.proj, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: NOME } }, null, 2) + '\n');
  git(c.proj, 'add', '-A');
  git(c.proj, 'commit', '-q', '-m', 'rascunho');
  // as do perfil de exemplo do responsável vão sempre também: estão na gama das portas efémeras e nunca podem sair numa caixa
  c.perfil = { versao: 1, portas_proibidas: [...new Set([...proibidas, ...PROIBIDAS_DO_EXEMPLO])], pastas: { ai_memory_binario: FALSO, ai_memory_dados: c.dados } };
  c.perfilFicheiro = join(dir, 'responsavel.json');
  writeFileSync(c.perfilFicheiro, JSON.stringify(c.perfil, null, 2));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(AI_MEMORY_|AIM_FALSO_|FORGE_|NODE_TEST_CONTEXT$|CLAUDE_)/i.test(k)) env[k] = v;
  Object.assign(env, { HOME: c.home, USERPROFILE: c.home, LOCALAPPDATA: c.local, XDG_DATA_HOME: join(dir, 'xdg'), AI_MEMORY_BIN: '', AI_MEMORY_AUTH_TOKEN: CANARIO_AMBIENTE, AIM_FALSO_REGISTO: c.registo, AIM_FALSO_TOKEN: CANARIO_FICHEIRO, AIM_FALSO_VIDA_MS: '30000' });
  c.env = env;
  return c;
}

// O sys do memoria.mjs para a caixa: o real, com o perfil de teste, a fila de portas «livres» dada e o registo das portas que o
// plano testou com emUso (o oráculo das proibidas: nunca aparecem lá).
export function sysDaCaixa(c, { portas = [] } = {}) {
  const sys = sistemaReal({ env: c.env, home: c.home });
  sys.perfil = c.perfil;
  const fila = [...portas];
  sys.testadas = [];
  sys.portaLivre = () => (fila.length ? Promise.resolve(fila.shift()) : portaLivreReal());
  sys.emUso = (p) => { sys.testadas.push(p); return emUsoReal(p); };
  return sys;
}

// main do memoria.mjs com a saída apanhada
export async function corre(argv, sys) {
  const { main } = await import('../../memoria/memoria.mjs');
  const linhas = [];
  const code = await main(argv, { sys, escrever: (t) => linhas.push(String(t)) });
  const out = linhas.join('\n');
  let json = null;
  try { json = JSON.parse(out); } catch {}
  return { code, out, json };
}

// pára os servidores falsos que os testes lançaram: pede /falso-parar à porta do config.toml de cada pasta de dados da caixa
// (nunca se mata um processo; as portas da caixa nunca são as proibidas do responsável, que o perfil de teste não conhece)
// e à porta do .mcp.json do projeto; as proibidas do perfil de teste nunca se tocam
export async function paraServidores(c) {
  const portas = new Set();
  let nomes = [];
  try { nomes = readdirSync(c.dados); } catch {}
  for (const n of nomes) {
    const m = existsSync(join(c.dados, n, 'config.toml')) && readFileSync(join(c.dados, n, 'config.toml'), 'utf8').match(/^bind = "127\.0\.0\.1:(\d+)"/m);
    if (m) portas.add(Number(m[1]));
  }
  try { portas.add(Number(readFileSync(join(c.proj, '.mcp.json'), 'utf8').match(/127\.0\.0\.1:(\d+)\/mcp/)[1])); } catch {}
  for (const p of portas) {
    if (!p || c.perfil.portas_proibidas.includes(p)) continue;
    await fetch(`http://127.0.0.1:${p}/falso-parar`, { signal: AbortSignal.timeout(2000) }).catch(() => {});
  }
}
