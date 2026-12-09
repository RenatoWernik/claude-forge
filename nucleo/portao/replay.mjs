#!/usr/bin/env node
// Replay do portão (P09; porte do replay-portao.mjs da pasta da Poteto): corre o portão sobre os comandos reais das transcrições de sessões do Claude
// Code (os `tool_use` Bash e PowerShell dos .jsonl, por projeto, sem repetidos) e lista cada comando que ele barraria. Serve para medir falsos
// positivos antes de ligar uma regra nova («replay sobre os comandos reais antes de ligar», camada do projeto do kit). Só lê.
//   node replay.mjs [--transcricoes <pasta>] [--portao <hook.mjs que exporta regraPartida>] [--filtro <regex do projeto>] [--json <saida.json>]
// A pasta das transcrições vem do argumento ou do perfil do responsável (`pastas.transcricoes`); nunca fixa no código. Sem --portao, o portão do
// Forge (esta pasta) só com as regras que leem o comando: as do git push que leem o estado do repositório não têm esse estado num replay.
// Nunca imprime um segredo: os comandos listados (no ecrã e no --json) passam pela redação (`redige`). Saída: 0 corrido; 2 uso errado.
import { createReadStream, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RANHURAS, avalia } from './portao.mjs';

// os valores que parecem segredos saem antes de mostrar um comando: os conhecidos (ex.: os do .forge/ambiente-teste.json), a senha num URL,
// `chave=valor` com um nome de segredo e os prefixos dos tokens mais comuns
const NOME = String.raw`[\w-]*(?:password|passwd|senha|secret|token|api[_-]?key|master[_-]?key|access[_-]?key)[\w-]*`;
export function redige(texto, conhecidos = []) {
  let t = String(texto);
  for (const s of conhecidos) if (s) t = t.split(s).join('***');
  return t
    .replace(/(:\/\/[^:/\s@]+:)[^@\s]+@/g, '$1***@')
    .replace(new RegExp(String.raw`\b(${NOME})(\s*[=:]\s*|\s+)(["']?)[^\s"';&|]+\3`, 'gi'), '$1$2$3***$3')
    .replace(/\b(?:ghp|gho|ghu|ghs|github_pat|glpat|xox[abpr]|sk(?:-ant)?|AKIA)[-_][\w-]{6,}/g, '***');
}

// o portão do Forge como `regraPartida`: as ranhuras do push, que leem os commits por enviar, ficam vazias; o git e o ramo são falsos
export function regraDoForge({ raiz = process.cwd() } = {}) {
  const vazia = { testaTudo: () => false, msg: '' };
  const ranhuras = Object.fromEntries(Object.entries(RANHURAS).filter(([, r]) => r.push).map(([n]) => [n, vazia]));
  const opcoes = { raiz, ranhuras, perfil: [], git: () => ({ status: 1, stdout: '', stderr: 'replay: sem git' }), ramo: () => '' };
  return (cmd, ferramenta = 'Bash') => avalia({ tool_name: ferramenta, tool_input: { command: cmd }, cwd: raiz }, opcoes)[0] ?? null;
}

export async function carregaRegra(modulo) {
  if (!modulo) return regraDoForge();
  const { regraPartida } = await import(pathToFileURL(resolve(modulo)).href);
  if (typeof regraPartida !== 'function') throw new Error(`${modulo} não exporta regraPartida`);
  return regraPartida;
}

const anda = (d, out) => { for (const f of readdirSync(d)) { const p = join(d, f); const s = statSync(p); if (s.isDirectory()) anda(p, out); else if (f.endsWith('.jsonl')) out.push(p); } };

// → { porProj: { proj: { comandos, barrados: { regra: n } } }, hits: [{ proj, regra, cmd }] }, com os comandos já redigidos
export async function replay({ pasta, regraPartida, filtro = null, segredos = [] }) {
  const porProj = {}; const hits = []; const vistos = new Set();
  for (const proj of readdirSync(pasta).sort()) {
    const pd = join(pasta, proj); if (!statSync(pd).isDirectory() || (filtro && !filtro.test(proj))) continue;
    const fs = []; anda(pd, fs);
    const st = (porProj[proj] = { comandos: 0, barrados: {} });
    for (const f of fs.sort()) {
      const rl = createInterface({ input: createReadStream(f, 'utf8'), crlfDelay: Infinity });
      for await (const linha of rl) {
        if (!linha.includes('"tool_use"') || !(linha.includes('"Bash"') || linha.includes('"PowerShell"'))) continue;
        let o; try { o = JSON.parse(linha); } catch { continue; }
        for (const c of o?.message?.content ?? []) {
          if (c?.type !== 'tool_use' || !['Bash', 'PowerShell'].includes(c.name)) continue;
          const cmd = String(c.input?.command ?? ''); if (!cmd) continue;
          const k = proj + '\u0000' + cmd; if (vistos.has(k)) continue; vistos.add(k);
          st.comandos++;
          const r = regraPartida(cmd, c.name); if (!r) continue;
          const regra = r.nome ?? r.id ?? String(r);
          st.barrados[regra] = (st.barrados[regra] ?? 0) + 1;
          hits.push({ proj, regra, cmd: redige(cmd, segredos).replace(/\s+/g, ' ').slice(0, 300) });
        }
      }
    }
  }
  return { porProj, hits };
}

export function relatorio({ porProj, hits }) {
  const linhas = [];
  let tot = 0, totB = 0;
  for (const [p, s] of Object.entries(porProj)) {
    if (!s.comandos) continue;
    const b = Object.values(s.barrados).reduce((a, x) => a + x, 0); tot += s.comandos; totB += b;
    if (!b) continue;
    linhas.push(`${p}: ${s.comandos} comandos, ${b} barrados ${JSON.stringify(s.barrados)}`);
    for (const h of hits.filter((x) => x.proj === p)) linhas.push(`  [${h.regra}] ${h.cmd}`);
  }
  linhas.push(`TOTAL: ${tot} comandos distintos, ${totB} barrados (${tot ? (100 * totB / tot).toFixed(3) : '0.000'} %)`);
  return linhas.join('\n') + '\n';
}

const valor = (argv, nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : undefined; };

export async function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t), perfil } = {}) {
  let pasta = valor(argv, '--transcricoes');
  if (!pasta) {
    const p = perfil ?? (await import('../perfil.mjs')).lerPerfil().perfil;
    pasta = p?.pastas?.transcricoes ?? undefined;
  }
  if (!pasta || !existsSync(pasta)) { erro('replay: diga a pasta das transcrições (--transcricoes <pasta> ou `pastas.transcricoes` no perfil do responsável)\n'); return 2; }
  const regraPartida = await carregaRegra(valor(argv, '--portao'));
  const f = valor(argv, '--filtro');
  const r = await replay({ pasta, regraPartida, filtro: f ? new RegExp(f, 'i') : null });
  escrever(relatorio(r));
  const saida = valor(argv, '--json');
  if (saida) writeFileSync(saida, JSON.stringify(r.hits, null, 1));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
