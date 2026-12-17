#!/usr/bin/env node
// Reverificação por `git patch-id` (pacote P12; porta do mv-patchid.mjs do projeto anterior, #551): alternativa ao grupo de tickets (mv-grupo.mjs), medida SÓ em replay.
// DESLIGADA (ADR-0015): nada aqui corre ao vivo e nenhum módulo do motor a importa. O veredito de um ticket guarda-se pela chave `git patch-id` do diff dele
// + a configuração das checagens (os blobs do manifesto e do mapa das suítes que o forge.config.json do destino nomeia); quando o lote avança e o mesmo patch
// volta, reverifica-se por níveis em vez de repetir tudo:
//   A: o lote não mexeu em ficheiro do patch nem em suítes que o patch cobre → só as suítes do patch sobre o resultado do merge;
//   B: o lote mexeu num ficheiro do patch ou em suítes que ele também cobre → as suítes do patch + as que o lote toca nelas;
//   completa: sem veredito verde em cache (patch novo, configuração mudada, vermelho antes) ou conflito → o que o merge-verificado faz hoje.
// Ao 3.º rebase forçado do mesmo ticket o fluxo para e escala (ControloDeRebases). O replay compara, sobre as MESMAS provas guardadas (<pasta>/<id>.json +
// <id>/juncao/.forge/resultados), um a um, o grupo (bisseção) e o patch-id, com corridas, minutos e vermelhos perdidos (oráculo: cada id NOVA da prova tem de
// estar numa suíte que a forma reverificou).
//   node forge/motor/mv-patchid.mjs --pasta <dir de provas> [--pasta <outra>] [--raiz <repo com os commits das provas>]   saída: 0; 1 vermelho perdido; 2 uso; 3 sem provas
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validarConfig } from '../config.mjs';
import { afetadas, preparar } from './afetadas.mjs';
import { unidadesDaJuncao } from './mv-historico.mjs';
import { ehPrincipal } from '../principal.mjs';

const git = (raiz, ...a) => { const r = spawnSync('git', a, { cwd: raiz, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true }); return r.status === 0 ? r.stdout : null; };
const semRef = (r) => String(r ?? '').replace(/^origin\//, '');

export function patchIdDe(raiz, base, ponta) {
  const diff = git(raiz, 'diff', base, ponta);
  const r = spawnSync('git', ['patch-id', '--stable'], { cwd: raiz, input: diff ?? '', encoding: 'utf8', windowsHide: true });
  return r.stdout.split(/\s/)[0] || null;
}

export class CacheDeVeredito {
  #m = new Map();
  guardar(patchId, config, entrada) { this.#m.set(`${patchId}\0${config}`, entrada); }
  obter(patchId, config) { return this.#m.get(`${patchId}\0${config}`); }
}

export class ControloDeRebases {
  #n = new Map();
  rebaseForcado(ticket) {
    const n = (this.#n.get(ticket) ?? 0) + 1;
    if (n > 3) throw new Error(`${ticket}: já escalado ao 3.º rebase forçado; o 4.º não se tenta`);
    this.#n.set(ticket, n);
    return { n, continuar: n < 3, escalar: n >= 3 };
  }
}

const inter = (a, b) => a.some((x) => b.includes(x));
export function decidirNivel({ entrada, patch, delta, conflito = false, suitesDe, baseline }) {
  if (!entrada || entrada.veredito !== 'VERDE' || conflito) return { nivel: 'completa', suites: baseline };
  const doPatch = suitesDe(patch);
  if (!inter(patch, delta) && !inter(doPatch, suitesDe(delta))) return { nivel: 'A', suites: doPatch };
  return { nivel: 'B', suites: suitesDe([...patch, ...delta]) };
}

// o complemento do Windows (`X@windows`, mv-ci) corre sempre que corre uma suíte do grupo X (`X` ou `X-...`); caso de origem no projeto anterior: complementos @windows perdidos no replay
const comPar = (suite, escolhida) => { const b = suite.replace(/@windows$/, ''); return suite === escolhida || (b !== suite && (escolhida === b || escolhida.startsWith(`${b}-`))); };
const soma = (p, suites) => suites.reduce((a, s) => a + (p.duracoes[s] ?? 0), 0);

// `provas`: as de UM destino. descreve(prova, entrada) → { delta }: os ficheiros que o lote mudou desde a base do veredito em cache.
// `teto`: finge um veredito verde em cache para TODA a prova (o delta é o do lote desde a base do ticket) → o melhor caso de poupança e o teste de segurança
// dos níveis, mesmo que nos dados nunca se repita um patch verde.
export function replayPatchId(provas, { suitesDe: sd, descreve, teto = false }) {
  const cache = new CacheDeVeredito(), r = { provas: 0, hits: 0, perdidos: 0, esperados: 0, segundos: 0, segundosBase: 0, niveis: { A: 0, B: 0, completa: 0 } };
  for (const p of [...provas].sort((a, b) => (a.quando < b.quando ? -1 : 1))) {
    const entrada = teto ? { veredito: 'VERDE' } : cache.obter(p.patchId, p.config), { delta } = descreve(p, entrada);
    const { nivel, suites: pedidas } = decidirNivel({ entrada, patch: p.ficheirosTicket, delta, conflito: p.conflito, suitesDe: sd, baseline: p.suites });
    const corridas = nivel === 'completa' ? p.suites : p.suites.filter((s) => pedidas.some((n) => comPar(s, n)));
    r.provas++; r.niveis[nivel]++; if (nivel !== 'completa') r.hits++;
    r.segundos += soma(p, corridas); r.segundosBase += soma(p, p.suites);
    r.esperados += p.novas.length; r.perdidos += p.novas.filter((f) => !corridas.includes(f.suite)).length;
    cache.guardar(p.patchId, p.config, { veredito: p.novas.length ? 'VERMELHO' : 'VERDE', base: p.destinoSha, ficheiros: p.ficheirosTicket });
  }
  return r;
}

// O grupo: grupos de k tickets consecutivos (membros distintos), bisseção determinística (1.ª metade, depois 2.ª; as duas sempre). Uma corrida custa as
// suítes da união dos membros.
export function replayGrupo(membros, k) {
  const r = { corridas: 0, segundos: 0, culpados: [], perdidos: 0, umAUm: membros.length };
  const corre = (ms) => {
    r.corridas++;
    const suites = [...new Set(ms.flatMap((m) => m.suites))];
    r.segundos += suites.reduce((a, s) => a + Math.max(...ms.map((m) => m.duracoes[s] ?? 0)), 0);
    if (!ms.some((m) => m.novas.length)) return;
    if (ms.length === 1) { r.culpados.push(ms[0].ticket); return; }
    const meio = Math.ceil(ms.length / 2); corre(ms.slice(0, meio)); corre(ms.slice(meio));
  };
  for (let i = 0; i < membros.length; i += k) corre(membros.slice(i, i + k));
  r.perdidos = membros.filter((m) => m.novas.length && !r.culpados.includes(m.ticket)).length;
  r.minutos = Math.round(r.segundos / 6) / 10;
  return r;
}

const min = (s) => Math.round(s / 6) / 10;
export function formata({ umAUm, grupo, patchId, teto }) {
  const l = (n, x, extra = '') => `| ${n} | ${x.corridas} | ${x.minutos} | ${x.perdidos} | ${extra} |`;
  return ['| forma | corridas | minutos | vermelhos perdidos | notas |', '|---|---|---|---|---|', l('um a um', umAUm),
    ...Object.entries(grupo ?? {}).map(([k, x]) => l(`grupo k=${k}`, x)),
    ...(patchId ? [l('patch-id', patchId, `${patchId.hits} reaproveitados (A ${patchId.niveis.A}, B ${patchId.niveis.B}, completa ${patchId.niveis.completa})`)] : []),
    ...(teto ? [l('patch-id (teto: veredito sempre em cache)', teto, `${teto.hits} níveis A/B (A ${teto.niveis.A}, B ${teto.niveis.B}, completa ${teto.niveis.completa}); ${teto.esperados} ids NOVA esperados`)] : [])].join('\n');
}

// ---- as provas guardadas → o que o replay consome (precisa dos commits das provas no repositório `raiz`) ----
const blob = (raiz, sha, f) => git(raiz, 'rev-parse', `${sha}:${f}`)?.trim() ?? '';
// a chave da configuração das checagens num commit: os blobs do manifesto e do mapa que o forge.config.json desse commit nomeia (sem config válida: '')
export function configDasChecagens(raiz, sha) {
  let m;
  try { m = validarConfig(JSON.parse((git(raiz, 'show', `${sha}:forge.config.json`) ?? '').replace(/^﻿/, ''))).manifesto; } catch { return ''; }
  return [m.suites, m.mapa].map((f) => blob(raiz, sha, f)).join(':');
}

export function carregaProvas(pastas, raiz) {
  const vistos = new Set(), provas = [];
  for (const pasta of pastas) for (const n of existsSync(pasta) ? readdirSync(pasta).filter((x) => /^[0-9a-f]+-[0-9a-f]+\.json$/.test(x)) : []) {
    const id = n.slice(0, -5);
    if (vistos.has(id)) continue;
    let j; try { j = JSON.parse(readFileSync(join(pasta, n), 'utf8')); } catch { continue; }
    if (j.parado || !j.origem?.sha || !j.destino?.sha || !j.quando) continue;
    vistos.add(id);
    const [B, A] = [j.origem.sha, j.destino.sha], mb = git(raiz, 'merge-base', A, B)?.trim();
    if (!mb) continue;
    const lista = (a, b) => (git(raiz, 'diff', '--name-only', a, b) ?? '').split('\n').filter(Boolean);
    const un = unidadesDaJuncao(pasta, id);
    provas.push({ id, ticket: semRef(j.origem.ref), destino: semRef(j.destino.ref), destinoSha: A, quando: j.quando, patchId: patchIdDe(raiz, mb, B), conflito: (j.conflitos?.length ?? 0) > 0,
      config: configDasChecagens(raiz, A), ficheirosTicket: lista(mb, B), ficheirosLote: lista(mb, A),
      suites: j.suites ?? [], duracoes: Object.fromEntries([...un].map(([s, u]) => [s, u.s])), novas: (j.falhas ?? []).filter((f) => f.classe === 'nova').map((f) => ({ id: f.id, suite: f.suite })) });
  }
  return provas;
}

// as suítes de uma lista de ficheiros pelo manifesto e pelo mapa da raiz (afetadas.mjs)
export async function suitesDaRaiz(raiz) {
  const ctx = await preparar(raiz);
  return (fs) => (fs.length ? afetadas(fs, ctx).suites : []).slice().sort();
}

// segurança dos níveis sobre UMA prova (teto: finge um veredito verde em cache): true se nenhum id NOVA da prova ficaria fora das suítes reverificadas
export async function seguraComTeto(p, raiz) {
  return replayPatchId([p], { suitesDe: await suitesDaRaiz(raiz), descreve: (q) => ({ delta: q.ficheirosLote }), teto: true }).perdidos === 0;
}

export async function compara(provas, raiz) {
  const sd = await suitesDaRaiz(raiz);
  const descreve = (p, e) => ({ delta: e?.base && e.base !== p.destinoSha ? (git(raiz, 'diff', '--name-only', e.base, p.destinoSha) ?? '').split('\n').filter(Boolean) : [] });
  const descreveTeto = (p) => ({ delta: p.ficheirosLote });
  const porDestino = Map.groupBy(provas, (p) => p.destino);
  const todos = { umAUm: { corridas: provas.length, minutos: 0, perdidos: 0 }, patchId: { corridas: 0, segundos: 0, perdidos: 0, hits: 0, niveis: { A: 0, B: 0, completa: 0 } } };
  const primeiras = [...porDestino].map(([d, ps]) => [d, ps.filter((p, i) => ps.findIndex((q) => q.ticket === p.ticket) === i).sort((a, b) => (a.quando < b.quando ? -1 : 1))]);
  const A = { umAUm: { corridas: 0, minutos: 0, perdidos: 0 }, grupo: {}, patchId: { corridas: 0, segundos: 0, perdidos: 0, hits: 0, niveis: { A: 0, B: 0, completa: 0 } } };
  const soma2 = (alvo, r) => { alvo.corridas += r.provas; alvo.segundos += r.segundos; alvo.perdidos += r.perdidos; alvo.hits += r.hits; for (const n of ['A', 'B', 'completa']) alvo.niveis[n] += r.niveis[n]; };
  let segBase = 0;
  for (const [, ps] of porDestino) { const r = replayPatchId(ps, { suitesDe: sd, descreve }); soma2(todos.patchId, r); segBase += r.segundosBase; }
  todos.umAUm.minutos = min(segBase); todos.patchId.minutos = min(todos.patchId.segundos);
  todos.teto = { corridas: 0, segundos: 0, perdidos: 0, esperados: 0, hits: 0, niveis: { A: 0, B: 0, completa: 0 } };
  for (const [, ps] of porDestino) { const r = replayPatchId(ps, { suitesDe: sd, descreve: descreveTeto, teto: true }); soma2(todos.teto, r); todos.teto.esperados += r.esperados; }
  todos.teto.minutos = min(todos.teto.segundos);
  let segA = 0;
  for (const [, ps] of primeiras) { const r = replayPatchId(ps, { suitesDe: sd, descreve }); soma2(A.patchId, r); segA += r.segundosBase; A.umAUm.corridas += ps.length; }
  A.umAUm.minutos = min(segA); A.patchId.minutos = min(A.patchId.segundos);
  for (const k of [2, 3, 4]) {
    const g = { corridas: 0, segundos: 0, perdidos: 0 };
    for (const [, ps] of primeiras) { const r = replayGrupo(ps, k); g.corridas += r.corridas; g.segundos += r.segundos; g.perdidos += r.perdidos; }
    A.grupo[k] = { corridas: g.corridas, minutos: min(g.segundos), perdidos: g.perdidos };
  }
  return { todos, primeiras: A, nProvas: provas.length, nTickets: primeiras.reduce((a, [, ps]) => a + ps.length, 0) };
}

if (ehPrincipal(import.meta.url)) {
  const a = process.argv.slice(2), todos = (k) => a.flatMap((x, i) => (x === k ? [a[i + 1]] : []));
  const pastas = todos('--pasta').map((p) => resolve(p)), raiz = resolve(todos('--raiz')[0] ?? '.');
  if (!pastas.length) { console.error('uso: mv-patchid.mjs --pasta <dir de provas> [--pasta ...] [--raiz <repo>]'); process.exit(2); }
  const provas = carregaProvas(pastas, raiz);
  if (!provas.length) { console.error('mv-patchid: nenhuma prova completa'); process.exit(3); }
  const r = await compara(provas, raiz);
  const fim = (x) => ({ ...x, minutos: x.minutos ?? min(x.segundos) });
  console.log(`${r.nProvas} provas, ${r.nTickets} tickets distintos\n\nPopulação A (a 1.ª prova de cada ticket):\n${formata({ ...r.primeiras, patchId: fim(r.primeiras.patchId) })}\n\nPopulação B (todas as provas, com repetições = o fluxo real):\n${formata({ umAUm: r.todos.umAUm, patchId: fim(r.todos.patchId), teto: r.todos.teto })}`);
  process.exit(r.todos.patchId.perdidos || r.primeiras.patchId.perdidos || r.todos.teto.perdidos ? 1 : 0);
}
