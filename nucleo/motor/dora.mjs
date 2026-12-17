#!/usr/bin/env node
// Métricas DORA do merge e dos tickets, escritas por script no fecho de cada lote (P15; porta do dora.mjs do projeto anterior, #547; https://dora.dev/guides/dora-metrics/).
// Nunca inventa: sem fonte → «sem dados» (null no JSON).
//   node forge/motor/dora.mjs <lote> [--raiz <repo>] [--provas <pasta>]... [--preco-min <usd>] [--sem-escrever] [--entregas <pasta>]...
// Escreve (idempotente, entre marcadores) a secção do lote em `dora.velocidade` do forge.config.json (docs/agents/velocidade.md), o JSON `dora.pasta`/<lote>.json
// e a janela móvel .forge/dora-janela.json. O merge verificado chama `correr` no fecho de um lote (lote → principal, verde; seam `dora` de mv-seams.mjs).
// Fontes: o histórico do git (os merges «merge-verificado: <ticket> em <lote>», as datas dos commits do ticket, o merge do lote na principal), as provas do merge
// verificado (.forge/merge-verificado/*.json de todas as worktrees: quando, inicio, codigo, falhas, conflitos, intermitentes, ci) e a tabela «Ticket … Defeitos
// depois» do velocidade.md. Os ramos (principal, prefixo dos lotes) vêm de `ramos` da configuração; em `modo: direto` não há lotes e nada se escreve.
// Honestidade das fontes: «lançado» = o 1.º commit do ramo do ticket; as recusas do floor-guard não deixam prova; «agente parado» não tem fonte (os checkpoints
// só guardam a hora do último), por isso é sempre «sem dados»; a linha de base só aparece se `dora.linha_de_base` a der (medida pelo projeto); as entregas em produção (P20) vêm de .forge/entregas/ e das pastas --entregas (os artefactos da CI descarregados).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { lerConfig } from '../config.mjs';
import { ehPrincipal } from '../principal.mjs';

const JANELA = 10;
const SEM = 'sem dados';
export const RAMOS_PADRAO = Object.freeze({ principal: 'main', prefixo_lote: 'lote-' });

const ms = (iso) => (iso ? Date.parse(iso) : NaN);
const ok = (n) => Number.isFinite(n);
export const mediana = (xs) => { const s = xs.filter(ok).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dif = (a, b) => (ok(ms(a)) && ok(ms(b)) && ms(b) >= ms(a) ? ms(b) - ms(a) : null);
const semRef = (r) => String(r ?? '').replace(/^(?:refs\/heads\/|refs\/remotes\/origin\/|origin\/)/, '');
// um ticket é tudo o que não é a principal nem um lote (o projeto anterior: /^(main|lote-)/)
export const eTicketDe = (ramos = RAMOS_PADRAO) => (r) => { const n = semRef(r); return n !== ramos.principal && !n.startsWith(ramos.prefixo_lote); };
export const fmt = (t) => (t == null ? SEM : t < 60000 ? `${Math.round(t / 1000)} s` : `${Math.floor(t / 3600000)} h ${String(Math.round((t % 3600000) / 60000)).padStart(2, '0')} min`);
const pct = (k, n) => (n ? Math.round((1000 * k) / n) / 10 : null);

// A causa de uma recusa do merge verificado, pelas classes que a prova guarda.
export function causaDe(p) {
  const c = [];
  if (p.conflitos?.length) c.push('conflito');
  if (p.falhas?.some((f) => f.classe === 'nova')) c.push('NOVA FALHA');
  if (p.falhas?.some((f) => f.classe === 'carga')) c.push('carga');
  if (p.intermitentes?.length) c.push('flaky');
  if (p.entrada && !c.length) c.push('entrada da fila');
  return c.length ? c.join(' + ') : 'outra (sem causa na prova)';
}

// A janela móvel (as últimas `n` provas de ticket por data): taxa = recusadas / provas.
export function janelaMovel(provas, n = JANELA, eTicket = eTicketDe()) {
  const u = provas.filter((p) => eTicket(p.origem)).sort((a, b) => (a.quando < b.quando ? -1 : 1)).slice(-n);
  const falhas = u.filter((p) => p.codigo !== 0).length;
  return { janela: n, provas: u.length, falhas, taxa_falha_pct: pct(falhas, u.length) };
}

// merges: [{ticket, sha, lancado, entregue, noLote, emMain}] ; provas: as provas do merge verificado ; defeitos: Map ticket → nº de defeitos depois (da tabela do velocidade.md)
export function calcular({ lote, merges, provas, defeitos = new Map(), precoMin = null, eTicket = eTicketDe() }) {
  const deste = provas.filter((p) => semRef(p.destino) === lote && eTicket(p.origem)).sort((a, b) => (a.quando < b.quando ? -1 : 1));
  const porTicket = new Map();
  for (const p of deste) porTicket.set(semRef(p.origem), [...(porTicket.get(semRef(p.origem)) ?? []), p]);
  const tickets = merges.map((m) => {
    const ps = porTicket.get(m.ticket) ?? [], rec = ps.filter((p) => p.codigo !== 0), ac = ps.find((p) => p.codigo === 0);
    const primeira = ps[0], inicio = primeira?.inicio;
    const rec1 = rec[0];
    const dur = (p) => (p.inicio ? dif(p.inicio, p.quando) : p.ci?.length ? p.ci.reduce((s, c) => s + (c.parede_s ?? 0) * 1000, 0) || null : null);
    return {
      ticket: m.ticket,
      lead_lancado_a_lote_ms: dif(m.lancado, m.noLote), lead_entregue_a_lote_ms: dif(m.entregue, m.noLote), lead_lancado_a_main_ms: dif(m.lancado, m.emMain),
      fila_ms: inicio ? dif(m.entregue, inicio) : null,
      provas: ps.map((p) => ({ quando: p.quando, veredito: p.codigo === 0 ? 'verde' : 'recusado', causa: p.codigo === 0 ? null : causaDe(p), duracao_ms: dur(p) })),
      recusas: rec.length,
      recuperacao_ms: rec1 && ac ? dif(rec1.quando, ac.quando) : null,
    };
  });
  const comProva = tickets.filter((t) => t.provas.length), medianaDe = (k) => mediana(tickets.map((t) => t[k]));
  const recusadas = deste.filter((p) => p.codigo !== 0), ci = deste.flatMap((p) => p.ci ?? []);
  const causas = {};
  for (const p of recusadas) causas[causaDe(p)] = (causas[causaDe(p)] ?? 0) + 1;
  const dd = tickets.map((t) => defeitos.get(t.ticket)).filter((x) => x != null);
  const minutos = ci.length ? ci.reduce((s, c) => s + (c.minutos_jobs ?? 0), 0) : null;
  return {
    lote, tickets: tickets.length, detalhe: tickets,
    lead_time: { lancado_a_lote_mediana_ms: medianaDe('lead_lancado_a_lote_ms'), entregue_a_lote_mediana_ms: medianaDe('lead_entregue_a_lote_ms'), lancado_a_main_mediana_ms: medianaDe('lead_lancado_a_main_ms') },
    fila_mediana_ms: medianaDe('fila_ms'),
    merge_verificado: { provas: deste.length, recusadas: recusadas.length, causas, duracao_mediana_ms: mediana(deste.map((p) => (p.inicio ? dif(p.inicio, p.quando) : null))) },
    change_fail_rate_merges_pct: pct(recusadas.length, deste.length),
    change_fail_rate_depois_pct: dd.length ? pct(dd.filter((x) => x > 0).length, dd.length) : null,
    rework_pct: comProva.length ? pct(comProva.filter((t) => t.recusas > 0).length, comProva.length) : null,
    recuperacao_mediana_ms: medianaDe('recuperacao_ms'),
    agente_parado_horas: null,
    ci: { minutos_jobs: minutos, minutos_equiv_standard2: ci.length ? ci.reduce((s, c) => s + (c.minutos_equiv_standard2 ?? 0), 0) : null, custo_usd: minutos != null && precoMin != null ? Math.round(minutos * precoMin * 100) / 100 : null },
    janela: janelaMovel(provas, JANELA, eTicket),
  };
}

const P = (x) => (x == null ? SEM : `${x} %`);
// `linhaDeBase`: a linha medida do projeto (dora.linha_de_base); sem ela não há citação nenhuma
export function renderSecao(m, { linhaDeBase = null } = {}) {
  const t = m.lead_time, mv = m.merge_verificado;
  const causas = Object.entries(mv.causas).map(([c, n]) => `${c}: ${n}`).join('; ') || (mv.provas ? 'nenhuma' : SEM);
  return [
    `<!-- dora:${m.lote} -->`, `## DORA: ${m.lote} (gerado por forge/motor/dora.mjs; ${m.tickets} tickets)`, '',
    ...(linhaDeBase ? [`> ${linhaDeBase}`, ''] : []),
    '### Desenvolvimento e integração', '',
    '| Métrica | Valor |', '|---|---|',
    `| Lead time lançado → no lote (mediana) | ${fmt(t.lancado_a_lote_mediana_ms)} |`,
    `| Lead time entregue → no lote (mediana) | ${fmt(t.entregue_a_lote_mediana_ms)} |`,
    `| Lead time lançado → na principal (mediana) | ${fmt(t.lancado_a_main_mediana_ms)} |`,
    `| Espera na fila de merge, entregue → início da junção (mediana) | ${fmt(m.fila_mediana_ms)} |`,
    `| Merge verificado: provas / recusadas (causas) | ${mv.provas} / ${mv.recusadas} (${causas}) |`,
    `| Duração do merge verificado (mediana) | ${fmt(mv.duracao_mediana_ms)} |`,
    `| Change fail rate dos merges | ${P(m.change_fail_rate_merges_pct)} |`,
    `| Tickets verdes que falham depois | ${P(m.change_fail_rate_depois_pct)} |`,
    `| Rework (tickets recusados ao menos 1×) | ${P(m.rework_pct)} |`,
    `| Failed recovery time (1.ª recusa → verde, mediana) | ${fmt(m.recuperacao_mediana_ms)} |`,
    `| Horas de agente parado | ${SEM} |`,
    `| CI: minutos de jobs (equivalente standard-2) / custo | ${m.ci.minutos_jobs ?? SEM} (${m.ci.minutos_equiv_standard2 ?? SEM}) / ${m.ci.custo_usd == null ? SEM : `US$ ${m.ci.custo_usd}`} |`,
    `| Janela móvel (últimas ${m.janela.janela} provas de ticket, todos os lotes) | ${m.janela.falhas} em ${m.janela.provas} = ${P(m.janela.taxa_falha_pct)} |`,
    '', '### Produção', '', '| Métrica | Valor |', '|---|---|',
    `| Frequência de entrega (últimos ${m.entregas?.janela_dias ?? JANELA_ENTREGAS} dias) | ${m.entregas?.entregas == null ? SEM : `${m.entregas.sucessos} (${String(m.entregas.por_semana).replace('.', ',')} por semana)`} |`,
    `| Entregas que falharam em produção | ${m.entregas?.entregas == null ? SEM : `${m.entregas.falhadas} em ${m.entregas.entregas} = ${P(m.entregas.change_fail_rate_pct)}`} |`,
    `| Recuperação de uma entrega falhada (mediana) | ${fmt(m.entregas?.recuperacao_mediana_ms ?? null)} |`,
    `| Falhas sem recuperação confirmada | ${m.entregas?.pendentes ?? SEM} |`, '',
    '«sem dados» = nenhuma fonte guarda a medida (o lançado é o 1.º commit do ramo; o floor-guard não deixa prova; a hora de início da junção só existe nas provas novas; o parado não tem fonte).',
    `<!-- /dora:${m.lote} -->`, '',
  ].join('\n');
}

// Idempotente: a secção do lote substitui a anterior entre os marcadores; sem anterior, acrescenta-se no fim.
export function aplicarSecao(texto, m, opcoes = {}) {
  const sec = renderSecao(m, opcoes), a = `<!-- dora:${m.lote} -->`, b = `<!-- /dora:${m.lote} -->\n`;
  const i = texto.indexOf(a), j = texto.indexOf(b);
  if (i >= 0 && j > i) return texto.slice(0, i) + sec + texto.slice(j + b.length);
  return `${texto.replace(/\s*$/, '')}\n\n${sec}`;
}

// A tabela dos tickets (a que tem as colunas «Ticket» e «Defeitos depois»): ticket (#N) → defeitos depois (o primeiro inteiro da coluna).
export function defeitosDaTabela(texto) {
  const r = new Map();
  let col = -1;
  for (const l of texto.split(/\r?\n/)) {
    const c = l.split('|').map((x) => x.trim());
    if (/^Ticket\b/.test(c[1] ?? '')) { col = c.findIndex((x) => /^Defeitos depois/i.test(x)); continue; }
    if (!l.startsWith('|')) { col = -1; continue; }
    const n = /#(\d+)/.exec(c[1] ?? ''), d = col > 0 ? /^(\d+)/.exec(c[col] ?? '') : null;
    if (n && d) r.set(n[1], Number(d[1]));
  }
  return r;
}

// ---- recolha (git e disco) ----
const git = (raiz, ...a) => spawnSync('git', ['-C', raiz, ...a], { encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true });
const gl = (raiz, ...a) => { const r = git(raiz, ...a); return r.status === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : []; };
const existe = (raiz, ref) => git(raiz, 'rev-parse', '--verify', '-q', ref).status === 0;

// Os tickets juntados no lote. Pelo git: os merges «merge-verificado: <ticket> em <lote>» (lançado = o 1.º commit do ramo, entregue = o último, no lote = o merge).
// Uma junção em fast-forward (o lote não tinha avançado desde que o ramo nasceu) não deixa esse commit: o ticket reconhece-se pela PROVA verde do merge verificado
// cujo commit verificado é a própria ponta do ticket (`commit_verificado === origem.sha`) e está no lote; no lote = a hora dessa prova, lançado e entregue = os commits
// `destino.sha..origem.sha`. Uma prova de ensaio (sem --aplicar) cujo commit não chegou ao lote não conta.
export function colherMerges(raiz, lote, ramos = RAMOS_PADRAO, provas = []) {
  const eTicket = eTicketDe(ramos);
  const ponta = ['origin/' + lote, lote].find((r) => existe(raiz, r));
  if (!ponta) return [];
  const emMain = [`origin/${ramos.principal}`, ramos.principal].find((r) => existe(raiz, r));
  const noPrimeiroPai = new Set(emMain ? gl(raiz, 'rev-list', '--first-parent', emMain) : []); // o histórico principal da principal: o merge do lote, não os que ele traz
  // o merge do lote na principal que traz `sha`: o 1.º merge do histórico principal da principal no caminho de `sha` até ela
  const naMain = (sha) => (emMain ? gl(raiz, 'log', '--merges', '--ancestry-path', '--reverse', '--format=%H%x09%cI', `${sha}..${emMain}`).map((x) => x.split('\t')).find(([h]) => noPrimeiroPai.has(h))?.[1] ?? null : null);
  const out = [];
  for (const l of gl(raiz, 'log', '--merges', '--format=%H%x09%cI%x09%s', ponta)) {
    const [sha, data, ...s] = l.split('\t'), mm = /^merge-verificado: (\S+) em (\S+)$/.exec(s.join('\t'));
    if (!mm || semRef(mm[2]) !== lote || !eTicket(mm[1])) continue;
    const datas = gl(raiz, 'log', '--format=%cI', `${sha}^1..${sha}^2`);
    out.push({ ticket: semRef(mm[1]), sha, lancado: datas[datas.length - 1] ?? null, entregue: datas[0] ?? null, noLote: data, emMain: naMain(sha) });
  }
  const vistos = new Set(out.map((m) => m.ticket));
  const ff = provas.filter((p) => p.codigo === 0 && semRef(p.destino) === lote && eTicket(p.origem) && p.origem_sha && p.destino_sha && p.commit_verificado === p.origem_sha)
    .sort((a, b) => (a.quando < b.quando ? 1 : -1)); // a mais recente primeiro
  for (const p of ff) {
    const ticket = semRef(p.origem);
    if (vistos.has(ticket) || git(raiz, 'merge-base', '--is-ancestor', p.origem_sha, ponta).status !== 0) continue;
    vistos.add(ticket);
    const datas = gl(raiz, 'log', '--format=%cI', `${p.destino_sha}..${p.origem_sha}`);
    out.push({ ticket, sha: p.origem_sha, lancado: datas[datas.length - 1] ?? null, entregue: datas[0] ?? null, noLote: p.quando, emMain: naMain(p.origem_sha), fast_forward: true });
  }
  return out.sort((a, b) => (a.noLote < b.noLote ? -1 : 1));
}

export function colherProvas(raiz, pastas = null) {
  const raizes = pastas ?? [raiz, ...gl(raiz, 'worktree', 'list', '--porcelain').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9))].map((p) => join(p, '.forge', 'merge-verificado'));
  const vistas = new Map();
  for (const pasta of new Set(raizes)) {
    if (!existsSync(pasta)) continue;
    for (const f of readdirSync(pasta).filter((x) => x.endsWith('.json'))) {
      try {
        const p = JSON.parse(readFileSync(join(pasta, f), 'utf8'));
        if (!p?.origem?.ref || !p?.destino?.ref || !p.quando) continue;
        vistas.set(`${f}@${p.quando}`, { origem: p.origem.ref, destino: p.destino.ref, origem_sha: p.origem.sha ?? null, destino_sha: p.destino.sha ?? null, commit_verificado: p.commit_verificado ?? null, quando: p.quando, inicio: p.inicio ?? null, codigo: p.codigo, falhas: p.falhas ?? [], conflitos: p.conflitos ?? [], intermitentes: p.intermitentes ?? [], ci: p.ci ?? [], entrada: p.entrada ?? null });
      } catch { /* prova ilegível: ignora-se */ }
    }
  }
  return [...vistas.values()];
}

// P20: os registos das entregas em produção (forge/entrega/entrega.mjs grava um por entrega em .forge/entregas/; na CI vão como artefacto, e o
// --entregas lê a pasta descarregada). Um ficheiro ilegível ou de outra forma ignora-se.
export function colherEntregas(pastas) {
  const r = [];
  for (const d of pastas) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).filter((x) => x.endsWith('.json')).sort()) {
      try {
        const e = JSON.parse(readFileSync(join(d, f), 'utf8'));
        if (e?.versao === 1 && ok(ms(e.inicio)) && ok(ms(e.quando)) && ['sucesso', 'revertido', 'falhou', 'abortado'].includes(e.resultado)) r.push(e);
      } catch { /* ilegível: ignora-se */ }
    }
  }
  return r.sort((a, b) => (a.inicio < b.inicio ? -1 : 1));
}

// Frequência (entregas com sucesso na janela e por semana), entregas que falharam em produção (revertido ou falhou; o «abortado» não chegou à
// produção e não conta) e a recuperação de cada uma: o revertido recupera no fim do próprio reverter; o falhou, no fim da entrega com sucesso
// seguinte (sem ela, fica por recuperar e não entra na mediana). Sem registos na janela: tudo null («sem dados»).
const JANELA_ENTREGAS = 30;
export function calcularEntregas(registos, { agora = Date.now(), dias = JANELA_ENTREGAS } = {}) {
  const na = registos.filter((e) => e.resultado !== 'abortado' && ms(e.quando) <= agora && ms(e.quando) > agora - dias * 86400000);
  if (!na.length) return { entregas: null, sucessos: null, falhadas: null, por_semana: null, change_fail_rate_pct: null, recuperacao_mediana_ms: null, pendentes: null, janela_dias: dias };
  const sucessos = na.filter((e) => e.resultado === 'sucesso'), falhadas = na.filter((e) => e.resultado !== 'sucesso');
  // Só um sucesso já concluído no instante do relatório pode demonstrar recuperação.
  sucessos.sort((a, b) => ms(a.quando) - ms(b.quando));
  const rec = falhadas.map(e => e.resultado === 'revertido' ? dif(e.inicio, e.quando) :
    dif(e.inicio, sucessos.find(s => ms(s.inicio) >= ms(e.quando) && (e.interface !== 'falhou' || s.interface === 'sucesso'))?.quando));
  return { entregas: na.length, sucessos: sucessos.length, falhadas: falhadas.length, por_semana: Math.round((sucessos.length / (dias / 7)) * 10) / 10,
    change_fail_rate_pct: pct(falhadas.length, na.length), recuperacao_mediana_ms: mediana(rec), pendentes: rec.filter(x => x == null).length, janela_dias: dias };
}

export class SemLotes extends Error {}

// Calcula e escreve as três saídas; devolve as métricas. `provas` e `config` injetáveis (os testes); sem `config`, a do forge.config.json da raiz.
export function correr(lote, { raiz, provas = null, pastas = null, precoMin = null, escrever = true, config = null, entregas = [], agora = Date.now() } = {}) {
  const c = config ?? lerConfig(raiz);
  if (c.modo === 'direto') throw new SemLotes('modo direto: não há lotes, nem métricas DORA por lote');
  const velo = join(raiz, c.dora.velocidade), pastaJson = join(raiz, c.dora.pasta);
  const texto = existsSync(velo) ? readFileSync(velo, 'utf8') : '';
  const defeitos = defeitosDaTabela(texto);
  const ps = provas ?? colherProvas(raiz, pastas);
  const merges = colherMerges(raiz, lote, c.ramos, ps);
  const porNumero = new Map();
  for (const m of merges) { const n = /(\d+)/.exec(m.ticket)?.[1]; if (n && defeitos.has(n)) porNumero.set(m.ticket, defeitos.get(n)); }
  const m = calcular({ lote, merges, provas: ps, defeitos: porNumero, precoMin: precoMin ?? c.dora.preco_min_usd, eTicket: eTicketDe(c.ramos) });
  m.entregas = calcularEntregas(colherEntregas([join(raiz, '.forge', 'entregas'), ...entregas]), { agora });
  if (escrever) {
    mkdirSync(dirname(velo), { recursive: true });
    writeFileSync(velo, aplicarSecao(texto, m, { linhaDeBase: c.dora.linha_de_base }));
    mkdirSync(pastaJson, { recursive: true });
    writeFileSync(join(pastaJson, `${lote}.json`), JSON.stringify(m, null, 1) + '\n');
    mkdirSync(join(raiz, '.forge'), { recursive: true });
    writeFileSync(join(raiz, '.forge', 'dora-janela.json'), JSON.stringify(m.janela, null, 1) + '\n');
  }
  return m;
}

function principal(argv) {
  const o = { pos: [], pastas: [], entregas: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--raiz') o.raiz = argv[++i]; else if (a === '--provas') o.pastas.push(argv[++i]); else if (a === '--entregas') o.entregas.push(resolve(argv[++i])); else if (a === '--preco-min') o.preco = Number(argv[++i]); else if (a === '--sem-escrever') o.sem = true; else o.pos.push(a);
  }
  if (o.pos.length !== 1) { console.error('uso: dora.mjs <lote> [--raiz <repo>] [--provas <pasta>]... [--preco-min <usd>] [--sem-escrever] [--entregas <pasta>]...'); return 2; }
  const raiz = resolve(o.raiz ?? git(process.cwd(), 'rev-parse', '--show-toplevel').stdout.trim());
  const config = lerConfig(raiz);
  let m;
  try { m = correr(semRef(o.pos[0]), { raiz, config, pastas: o.pastas.length ? o.pastas : null, precoMin: Number.isFinite(o.preco) ? o.preco : null, escrever: !o.sem, entregas: o.entregas }); }
  catch (e) { if (e instanceof SemLotes) { console.log(`dora: ${e.message}; nada escrito`); return 0; } throw e; }
  console.log(renderSecao(m, { linhaDeBase: config.dora.linha_de_base }));
  return 0;
}

if (ehPrincipal(import.meta.url)) {
  try { process.exitCode = principal(process.argv.slice(2)); } catch (e) { console.error(`dora: ${e.message}`); process.exitCode = 2; }
}
