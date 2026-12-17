#!/usr/bin/env node
// Vigia de agentes parados (projeto anterior #552, C2 da proposta do merge de 05/12; complementa o hook espera-corrida da #508). O orquestrador corre-o em cada batimento.
// Caso de origem: um limite fixo de 10 min dispara à toa numa verificação de ~193 min, e um texto «a trabalhar» não prova progresso; a 06/12 três implementadores ficaram
// à espera de avisos que nunca vieram e um reinício às ~15:42 matou todos os merges a meio sem ninguém dar por isso.
//   node forge/continuidade/vigia-parados.mjs [--raiz R] [--agora ISO] [--registo registo.json] [--log <ficheiro>]... [--janela-h 48] [--estado f.json] [--json]
// Julga CADA agente pelos EFEITOS, nunca pelo texto de estado: commit, push (o reflog de origin/<ramo>), ficheiros editados na worktree, checkpoint (só se o conteúdo mudou) e
// crescimento do log (só se mudou). Marca PARADO quando o último efeito é mais velho que o limite do TIPO do agente; MORTO quando a execução desapareceu sem SAIDA_FINAL
// (o pid já não existe e não há `fim` no registo, ou o último efeito é anterior ao arranque da máquina). Nunca mata nem relança nada: só diz.
// Quem se vigia (tudo o que o orquestrador lançou):
//   implementador  as worktrees dos ramos de ticket (as do ramo principal e dos lotes, ramos.principal e ramos.prefixo_lote da configuração, ficam de fora); o checkpoint é
//                  .checkpoints/<vigia.papel_implementador>-<x>.md, com <x> a acabar no nome do ramo
//   merge          as execuções destacadas do merge-verificado (.forge/merge-verificado/execucoes/*.json: pid, log, fim) e cada `--log` (um log com a linha SAIDA_FINAL=<código>)
//   registo        `--registo` = JSON [{ id, tipo: implementador|merge|suite|revisor, fontes: [ficheiros ou pastas], pid? }]: os revisores (pasta de achados), suítes e o que mais haja
// Limite por tipo (sempre do histórico quando há amostras suficientes; senão o valor por omissão, vigia.limites_padrao_s do forge.config.json, que por omissão é PADRAO_S): p95 das lacunas entre efeitos das corridas passadas do tipo × 1,5,
// com o piso de 10 min; as pausas > 4 h (noites, quota) não contam. Histórico: implementador = commits de cada ramo integrado pelo merge-verificado (git); merge e suite = as
// durações das unidades do executor (.forge/resultados e as provas do merge-verificado); revisor = sem fonte, usa a omissão. Os checkpoints (.checkpoints/*.md) não trazem datas
// nas linhas, por isso só dizem a que ramo pertence cada agente e se terminou (ENTREGUE ou SAIDA_FINAL).
// Saída: tabela + código: 0 tudo ok ou terminado; 1 há PARADO; 2 há MORTO; 3 erro de uso.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, closeSync, readSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESQUEMA_CONFIG, ErroConfig, lerConfig } from '../config.mjs';
import { comPadroes } from '../esquema.mjs';
import { ehPrincipal } from '../principal.mjs';

export const PADRAO_S = { implementador: 1800, merge: 1200, suite: 1200, revisor: 1800 }; // sem histórico: 30 / 20 / 20 / 30 min (= os padrões do esquema da configuração)
export const PISO_S = 600; // nenhum limite abaixo de 10 min
export const MARGEM = 1.5;
export const PAUSA_S = 4 * 3600; // uma lacuna maior é uma pausa (noite, quota), não ritmo de trabalho
export const MIN_AMOSTRAS = 5;
const TIPOS = Object.keys(PADRAO_S);
const SAIDA_FINAL = /SAIDA_FINAL=/;
const ENTREGUE = /\bENTREGUE\b|SAIDA_FINAL/;
class Uso extends Error {}

// ---- núcleo puro ----
// séries de instantes (ms) de efeitos, uma por corrida passada → lacunas em segundos, sem as pausas
export function lacunas(series) {
  const g = [];
  for (const s of series) {
    const t = [...s].sort((a, b) => a - b);
    for (let i = 1; i < t.length; i++) { const d = (t[i] - t[i - 1]) / 1000; if (d > 0 && d <= PAUSA_S) g.push(d); }
  }
  return g;
}
const percentil = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil(p * s.length) - 1)]; };
export function limiteDoTipo(tipo, gaps, padrao = PADRAO_S) {
  if (!(tipo in padrao)) throw new Uso(`tipo desconhecido: ${tipo} (${TIPOS.join(', ')})`);
  if (gaps.length < MIN_AMOSTRAS) return { limite_s: padrao[tipo], origem: 'omissão' };
  const p95 = percentil(gaps, 0.95);
  return { limite_s: Math.round(Math.max(PISO_S, p95 * MARGEM)), origem: `histórico (${gaps.length} lacunas, p95 ${Math.round(p95 / 60)} min × ${MARGEM})` };
}
// agente: { id, tipo, inicio, efeitos: [{ t, fonte }], terminado?, morto? }; o `texto` não é efeito
export function avaliar(a, agora, limite_s) {
  const efeitos = (a.efeitos ?? []).filter((e) => e.fonte !== 'texto' && e.t <= agora);
  const ultimo = efeitos.reduce((m, e) => (!m || e.t > m.t ? e : m), null) ?? { t: a.inicio ?? agora, fonte: 'lançamento' };
  const idade_s = Math.max(0, Math.round((agora - ultimo.t) / 1000));
  const estado = a.terminado ? 'terminado' : a.morto ? 'MORTO' : idade_s > limite_s ? 'PARADO' : 'ok';
  return { estado, ultimo, idade_s };
}

// ---- coletores (leitura de git e do disco; o relógio, o arranque e «vivo» vêm de fora) ----
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
const lerJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const lerFim = (f, n = 65536) => { // os últimos n bytes (os logs têm horas)
  const fd = openSync(f, 'r'); try { const tam = statSync(f).size, pos = Math.max(0, tam - n), b = Buffer.alloc(tam - pos); readSync(fd, b, 0, b.length, pos); return b.toString('utf8'); } finally { closeSync(fd); }
};

// fonte (ficheiro ou pasta) → { t, assinatura }: o instante só avança quando o CONTEÚDO mudou desde a última leitura (estado em disco); um `touch` ou a mesma frase regravada não conta
function efeitoDeFonte(chave, caminho, estado) {
  if (!existsSync(caminho)) return null;
  const s = statSync(caminho);
  let mtime = s.mtimeMs, assinatura;
  if (s.isDirectory()) {
    const fs = readdirSync(caminho, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => { const x = statSync(join(caminho, d.name)); return `${d.name}:${x.size}:${createHash('sha1').update(readFileSync(join(caminho, d.name))).digest('hex')}`; });
    mtime = readdirSync(caminho, { withFileTypes: true }).filter((d) => d.isFile()).reduce((m, d) => Math.max(m, statSync(join(caminho, d.name)).mtimeMs), 0);
    if (!mtime) return null; // pasta vazia: nenhum efeito
    assinatura = createHash('sha1').update(fs.sort().join('|')).digest('hex');
  } else assinatura = `${s.size}:${createHash('sha1').update(lerFim(caminho)).digest('hex')}`;
  const antes = estado.fontes[chave];
  const t = antes && antes.assinatura === assinatura ? antes.t : mtime;
  estado.fontes[chave] = { assinatura, t };
  return t;
}

function worktrees(raiz) {
  const r = git(raiz, 'worktree', 'list', '--porcelain');
  const out = []; let cur = null;
  for (const l of r.stdout.split(/\r?\n/)) {
    if (l.startsWith('worktree ')) { cur = { caminho: resolve(l.slice(9)) }; out.push(cur); } else if (cur && l.startsWith('branch ')) cur.ramo = l.slice(7).replace(/^refs\/heads\//, '');
  }
  return out;
}
const tokens = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const contem = (nome, x) => { const a = tokens(nome), b = tokens(x); return b.length > 0 && a.some((_, i) => b.every((t, j) => a[i + j] === t)); };
// A configuração do vigia: os limites por omissão de cada tipo, o papel do checkpoint do implementador e os ramos de base (P16). Sem forge.config.json, os padrões do esquema.
export function configDoVigia(topo) {
  let c;
  try { c = existsSync(join(topo, 'forge.config.json')) ? lerConfig(topo) : comPadroes(ESQUEMA_CONFIG, {}); } catch (e) { if (e instanceof ErroConfig) throw new Uso(e.message); throw e; }
  return { padrao_s: c.vigia.limites_padrao_s, papel: c.vigia.papel_implementador, principal: c.ramos.principal, prefixoLote: c.ramos.prefixo_lote };
}
const ehBase = (ramo, cfg) => ramo === cfg.principal || ramo.startsWith(cfg.prefixoLote);

function checkpointDoRamo(raiz, ramo, papel) {
  const dir = join(raiz, '.checkpoints');
  if (!existsSync(dir)) return null;
  const pre = `${papel}-`;
  const c = readdirSync(dir).filter((f) => f.startsWith(pre) && f.endsWith('.md') && f.length > pre.length + 3).filter((f) => contem(ramo, f.slice(pre.length, -3)))
    .sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs);
  return c.length ? join(dir, c[0]) : null;
}
const refsDeBase = (raiz, cfg) => git(raiz, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin').stdout.split(/\r?\n/)
  .filter((r) => { const m = /^refs\/(?:heads|remotes\/origin)\/(.+)$/.exec(r); return Boolean(m) && m[1] !== 'HEAD' && ehBase(m[1], cfg); });

// Uma worktree acabada de criar também tem a ponta contida na base; o que a distingue é o reflog do ramo ter um commit próprio (#614: não basta «mais que a criação»: um ramo avançado por fast-forward
// para a ponta do lote antes do 1.º commit do implementador tem a ponta no lote e ainda não fez nada; esse está «a começar» e é vigiado).
function integrado(w, raiz, cfg) {
  const tip = git(w.caminho, 'rev-parse', 'HEAD').stdout.trim();
  if (!tip) return false;
  const padroes = ['refs/heads/', 'refs/remotes/origin/'].flatMap((p) => [`${p}${cfg.principal}`, `${p}${cfg.prefixoLote}*`]);
  const nas = git(raiz, 'for-each-ref', '--contains', tip, '--format=%(refname)', ...padroes).stdout.trim();
  if (!nas) return false;
  return git(raiz, 'reflog', 'show', '--format=%gs', `refs/heads/${w.ramo}`).stdout.split('\n').some((x) => /^(?:commit|cherry-pick)/.test(x));
}

export function coletarImplementadores(raiz, estado, topo = raiz, cfg = configDoVigia(topo)) {
  const bases = refsDeBase(raiz, cfg), out = [];
  for (const w of worktrees(raiz).filter((x) => x.ramo && resolve(x.caminho) !== resolve(raiz) && !ehBase(x.ramo, cfg))) {
    const efeitos = [];
    const proprios = git(w.caminho, 'log', '-1', '--format=%ct', 'HEAD', '--not', ...bases).stdout.trim(); // só commits do próprio ramo, não os da base
    if (proprios) efeitos.push({ t: Number(proprios) * 1000, fonte: 'commit' });
    const push = git(raiz, 'reflog', 'show', '-n', '1', '--format=%ct', `refs/remotes/origin/${w.ramo}`).stdout.trim();
    if (push) efeitos.push({ t: Number(push) * 1000, fonte: 'push' });
    for (const f of git(w.caminho, 'status', '--porcelain', '-z').stdout.split('\0').map((x) => x.slice(3)).filter(Boolean)) { try { efeitos.push({ t: statSync(join(w.caminho, f)).mtimeMs, fonte: 'ficheiro' }); } catch { /* apagado */ } }
    const ck = checkpointDoRamo(topo, w.ramo, cfg.papel);
    let terminado = integrado(w, raiz, cfg); // a ponta já está no ramo principal ou em qualquer lote: o trabalho foi entregue
    if (ck) { const t = efeitoDeFonte(`checkpoint|${ck}`, ck, estado); if (t) efeitos.push({ t, fonte: 'checkpoint' }); terminado ||= ENTREGUE.test(readFileSync(ck, 'utf8')); }
    let inicio; try { inicio = statSync(join(w.caminho, '.git')).birthtimeMs; } catch { inicio = Date.now(); }
    out.push({ id: w.ramo, tipo: 'implementador', inicio, efeitos, terminado });
  }
  return out;
}

export function coletarExecucoes(raiz, estado, { boot, vivo }) {
  const out = [], vistos = new Set();
  for (const base of [raiz, ...worktrees(raiz).map((w) => w.caminho)]) {
    const dir = join(base, '.forge', 'merge-verificado', 'execucoes');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const r = lerJson(join(dir, f)); if (!r?.id || vistos.has(r.id)) continue; vistos.add(r.id);
      out.push(agenteDeLog({ id: r.id, tipo: 'merge', inicio: Date.parse(r.inicio), fontes: r.log ? [r.log] : [], pid: r.pid, fim: r.fim }, estado, { boot, vivo }));
    }
  }
  return out;
}

// um agente descrito por ficheiros/pastas (log de merge, achados de um revisor, ...)
function agenteDeLog({ id, tipo, inicio, fontes, pid, fim }, estado, { boot, vivo }) {
  const efeitos = [];
  let terminado = Boolean(fim);
  for (const f of fontes) {
    const t = efeitoDeFonte(`${tipo}|${id}|${f}`, f, estado);
    if (t) efeitos.push({ t, fonte: statSync(f).isDirectory() ? 'ficheiro' : 'log' });
    if (existsSync(f) && statSync(f).isFile() && SAIDA_FINAL.test(lerFim(f, 8192))) terminado = true;
  }
  const ultimo = Math.max(0, ...efeitos.map((e) => e.t));
  let morto = false;
  if (!terminado) {
    if (pid !== undefined && !vivo(pid)) morto = true; // o processo desapareceu sem SAIDA_FINAL nem `fim`
    else if (ultimo && ultimo < boot) morto = true; // o último efeito é anterior ao arranque da máquina: um reinício matou-o
  }
  return { id, tipo, inicio: Number.isFinite(inicio) ? inicio : undefined, efeitos, terminado, morto };
}

export function coletarRegisto(ficheiro, estado, ctx) {
  const lista = lerJson(ficheiro);
  if (!Array.isArray(lista)) throw new Uso(`registo ilegível ou não é uma lista: ${ficheiro}`);
  return lista.map((e) => { if (!e.id || !TIPOS.includes(e.tipo) || !Array.isArray(e.fontes)) throw new Uso(`entrada do registo inválida: ${JSON.stringify(e)}`); return agenteDeLog({ ...e, inicio: e.inicio ? Date.parse(e.inicio) : undefined }, estado, ctx); });
}

// histórico das corridas passadas, por tipo → lacunas em segundos
export function historico(raiz) {
  const impl = [];
  const merges = git(raiz, 'log', '--all', '--merges', '-n', '300', '--format=%P%x09%s').stdout.split(/\r?\n/).filter((l) => /\tmerge-verificado: origin\/\S+ em /.test(l));
  for (const l of merges) {
    const [pais, ct, ass] = l.split('\t'), [p1, p2] = pais.split(' ');
    if (!p2) continue;
    const t = git(raiz, 'log', '--no-merges', '--format=%ct', `${p1}..${p2}`).stdout.split(/\r?\n/).filter(Boolean).map((x) => Number(x) * 1000);
    if (t.length > 1) impl.push(t);
  }
  const duracoes = [];
  for (const base of [raiz, ...worktrees(raiz).map((w) => w.caminho)]) {
    const pastas = [join(base, '.forge', 'resultados')];
    const mv = join(base, '.forge', 'merge-verificado');
    if (existsSync(mv)) for (const id of readdirSync(mv)) for (const o of ['juncao', 'destino']) pastas.push(join(mv, id, o, '.forge', 'resultados'));
    for (const p of pastas.filter(existsSync)) for (const f of readdirSync(p).filter((x) => x.endsWith('.json'))) for (const u of lerJson(join(p, f))?.unidades ?? []) if (u.duracao_s > 0) duracoes.push(u.duracao_s);
  }
  return { implementador: lacunas(impl), merge: duracoes, suite: duracoes, revisor: [] };
}

// ---- apresentação ----
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}` : `${Math.round(s / 60)} min`);
const ACAO = { PARADO: 'acordar (SendMessage) ou substituir a partir do checkpoint', MORTO: 'relançar a partir do checkpoint (a execução acabou sem SAIDA_FINAL)' };

export function vigia({ raiz, agora, registo, logs = [], janelaH = 48, estado: ficheiroEstado, boot, vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } } }) {
  const t0 = typeof agora === 'number' ? agora : agora ? Date.parse(agora) : Date.now();
  if (!Number.isFinite(t0)) throw new Uso(`--agora inválido: ${agora}`);
  const bootMs = boot ?? Date.now() - uptime() * 1000;
  const comum = resolve(raiz, git(raiz, 'rev-parse', '--git-common-dir').stdout.trim() || '.git');
  const topo = dirname(comum); // o checkout principal: é lá que ficam .checkpoints, .forge e o forge.config.json
  const cfg = configDoVigia(topo);
  const caminhoEstado = ficheiroEstado ?? join(topo, '.forge', 'vigia', 'estado.json');
  const estado = { fontes: {}, vistos: {}, ...(lerJson(caminhoEstado) ?? {}) };
  const ctx = { boot: bootMs, vivo };
  const agentes = [
    ...coletarImplementadores(raiz, estado, topo, cfg),
    ...coletarExecucoes(raiz, estado, ctx),
    ...logs.map((l) => agenteDeLog({ id: basename(l), tipo: 'merge', fontes: [resolve(l)] }, estado, ctx)),
    ...(registo ? coletarRegisto(registo, estado, ctx) : []),
  ];
  const hist = historico(raiz);
  const limites = Object.fromEntries(TIPOS.map((t) => [t, limiteDoTipo(t, hist[t], cfg.padrao_s)]));
  const linhas = [];
  let antigas = 0;
  for (const a of agentes) {
    if (a.inicio === undefined && !a.efeitos.length) a.inicio = estado.vistos[a.id] ??= t0; // sem efeitos nem lançamento conhecido: o relógio começa no 1.º batimento que o viu
    const l = limites[a.tipo], j = avaliar(a, t0, l.limite_s);
    if (j.estado !== 'MORTO' && j.idade_s > janelaH * 3600) { antigas++; continue; } // lançamentos de há dias: não são do batimento
    linhas.push({ id: a.id, tipo: a.tipo, estado: j.estado, limite_s: l.limite_s, origem: l.origem, ultimo: j.ultimo, idade_s: j.idade_s });
  }
  try { mkdirSync(dirname(caminhoEstado), { recursive: true }); const tmp = `${caminhoEstado}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(estado)); renameSync(tmp, caminhoEstado); } catch { /* o estado é melhor esforço */ }
  const cab = ['ID', 'TIPO', 'ESTADO', 'LIMITE', 'ÚLTIMO EFEITO', 'AÇÃO'];
  const rows = linhas.map((l) => [l.id, l.tipo, l.estado, `${dur(l.limite_s)} (${l.origem.split(' ')[0]})`, `${l.ultimo.fonte} há ${dur(l.idade_s)}`, ACAO[l.estado] ?? '']);
  const larg = cab.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const fmt = (r) => r.map((c, i) => c.padEnd(larg[i])).join('  ').trimEnd();
  const texto = [fmt(cab), ...rows.map(fmt), antigas ? `(${antigas} ${antigas === 1 ? 'antiga omitida' : 'antigas omitidas'}: último efeito há mais de ${janelaH} h)` : ''].filter(Boolean).join('\n');
  const codigo = linhas.some((l) => l.estado === 'MORTO') ? 2 : linhas.some((l) => l.estado === 'PARADO') ? 1 : 0;
  return { linhas, texto, codigo, limites };
}

if (ehPrincipal(import.meta.url)) {
  try {
    const a = process.argv.slice(2), o = { logs: [] };
    let json = false;
    for (let i = 0; i < a.length; i++) {
      const v = () => { if (a[i + 1] === undefined) throw new Uso(`${a[i]} pede um valor`); return a[++i]; };
      if (a[i] === '--raiz') o.raiz = resolve(v()); else if (a[i] === '--agora') o.agora = v(); else if (a[i] === '--registo') o.registo = resolve(v());
      else if (a[i] === '--log') o.logs.push(v()); else if (a[i] === '--janela-h') o.janelaH = Number(v()); else if (a[i] === '--estado') o.estado = resolve(v());
      else if (a[i] === '--json') json = true; else throw new Uso(`opção desconhecida: ${a[i]}`);
    }
    o.raiz ??= git(process.cwd(), 'rev-parse', '--show-toplevel').stdout.trim() || process.cwd();
    const r = vigia(o);
    console.log(json ? JSON.stringify({ linhas: r.linhas, limites: r.limites, codigo: r.codigo }, null, 1) : r.texto);
    process.exitCode = r.codigo;
  } catch (e) { console.error(`vigia-parados: ${e instanceof Uso ? e.message : e.stack}`); process.exitCode = 3; }
}
