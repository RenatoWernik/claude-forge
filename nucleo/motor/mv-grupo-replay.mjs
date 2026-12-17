#!/usr/bin/env node
// Replay do piloto de grupos (pacote P12; porta do mv-grupo-replay.mjs do projeto anterior, #550) sobre as provas guardadas do merge verificado
// (.forge/merge-verificado/<id>.json). Não corre testes: simula a bisseção do mv-grupo.mjs (a mesma ordem: 1.ª metade, depois 2.ª, as duas sempre) com o
// oráculo «uma corrida de um subconjunto é vermelha se algum membro tem NOVA FALHA na sua prova». Para cada grupo de k tickets consecutivos do mesmo
// destino (a 1.ª prova de cada ticket) confere, e sai 1 se falhar:
//   - os culpados são exatamente os tickets vermelhos (nenhum vermelho perdido) e os ids NOVA ficam no ticket certo (os da prova do próprio ticket);
//   - cada ticket acaba em exatamente um sítio: entrou (corrida verde) ou é culpado (nunca um vermelho numa corrida verde).
// Conta as corridas contra as k um a um. É uma simulação: o custo real e as interações entre tickets só se medem em corridas reais (o piloto).
//   node forge/motor/mv-grupo-replay.mjs --pasta <dir de provas> [--k 2,3,4]      saída: 0 ok; 1 o oráculo falhou; 2 uso; 3 nenhum grupo
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehPrincipal } from '../principal.mjs';

const semRef = (r) => String(r ?? '').replace(/^origin\//, '');

// Os membros de cada destino: a 1.ª prova de cada ticket (por data), vermelho = tem NOVA FALHA lida pelo nome.
export function membrosDe(pasta) {
  const provas = readdirSync(pasta).filter((n) => /^[0-9a-f]+-[0-9a-f]+\.json$/.test(n)).flatMap((n) => { try { return [JSON.parse(readFileSync(join(pasta, n), 'utf8'))]; } catch { return []; } })
    .filter((p) => p?.origem?.ref && p?.destino?.ref && p.quando && !p.conflitos?.length).sort((a, b) => (a.quando < b.quando ? -1 : 1));
  const vistos = new Set(), porDestino = new Map();
  for (const p of provas) {
    const t = semRef(p.origem.ref), d = semRef(p.destino.ref), chave = `${d}\0${t}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const ids = (p.falhas ?? []).filter((f) => f.classe === 'nova').map((f) => f.id);
    porDestino.set(d, [...(porDestino.get(d) ?? []), { ticket: t, vermelho: ids.length > 0, ids }]);
  }
  return porDestino;
}

export function simula(membros) {
  const r = { corridas: 0, culpados: [], entraram: [] };
  (function corre(ms) {
    r.corridas++;
    if (!ms.some((m) => m.vermelho)) { r.entraram.push(...ms.map((m) => m.ticket)); return; }
    if (ms.length === 1) { r.culpados.push(ms[0].ticket); return; }
    const meio = Math.ceil(ms.length / 2);
    corre(ms.slice(0, meio)); corre(ms.slice(meio));
  })(membros);
  return r;
}

export function replay(pasta, ks = [2, 3, 4]) {
  const linhas = [];
  for (const [destino, ms] of membrosDe(pasta)) for (const k of ks) for (let i = 0; i + k <= ms.length; i += k) {
    const g = ms.slice(i, i + k), r = simula(g), vermelhos = g.filter((m) => m.vermelho).map((m) => m.ticket);
    linhas.push({ destino, k, tickets: g.map((m) => m.ticket), vermelhos, ids: Object.fromEntries(g.filter((m) => m.vermelho).map((m) => [m.ticket, m.ids])), corridas: r.corridas, umAUm: k,
      ok: JSON.stringify([...r.culpados].sort()) === JSON.stringify([...vermelhos].sort()) && JSON.stringify([...r.entraram, ...r.culpados].sort()) === JSON.stringify(g.map((m) => m.ticket).sort()) });
  }
  return linhas;
}

export function formata(linhas) {
  const out = ['| destino | k | tickets | vermelhos → ids NOVA | corridas (um a um) | ok |', '|---|---|---|---|---|---|'];
  for (const l of linhas) out.push(`| ${l.destino} | ${l.k} | ${l.tickets.join(', ')} | ${l.vermelhos.map((t) => `${t}: ${l.ids[t].join('; ')}`).join(' / ') || '(nenhum)'} | ${l.corridas} (${l.umAUm}) | ${l.ok ? 'sim' : 'NÃO'} |`);
  for (const k of [...new Set(linhas.map((l) => l.k))]) { const ls = linhas.filter((l) => l.k === k); out.push(`k=${k}: ${ls.length} grupos, ${ls.reduce((s, l) => s + l.corridas, 0)} corridas contra ${ls.reduce((s, l) => s + l.umAUm, 0)} um a um; ${ls.filter((l) => !l.ok).length} falhas do oráculo`); }
  return out.join('\n');
}

if (ehPrincipal(import.meta.url)) {
  const a = process.argv.slice(2), v = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  if (!v('--pasta') || !existsSync(v('--pasta'))) { console.error('uso: mv-grupo-replay.mjs --pasta <dir de provas> [--k 2,3,4]'); process.exit(2); }
  const linhas = replay(resolve(v('--pasta')), (v('--k') ?? '2,3,4').split(',').map(Number));
  console.log(formata(linhas));
  process.exit(linhas.length && linhas.every((l) => l.ok) ? 0 : linhas.length ? 1 : 3);
}
