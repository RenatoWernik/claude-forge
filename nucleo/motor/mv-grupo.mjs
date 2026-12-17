// Piloto de grupos do merge verificado (pacote P12; porta do mv-grupo.mjs do projeto anterior, #550 e #612). DESLIGADO por omissão (ADR-0015): só corre com `--grupo`, e a
// política abaixo corre um ticket por corrida enquanto o histórico das provas não chega para medir a taxa de falha.
//   node forge/motor/merge-verificado.mjs --grupo <t1,t2,...> <destino> [--aplicar] [...]      (a «origem» é a lista de tickets, 2 a 4)
// Mecanismo: um commit de grupo (refs/mv-grupo/*) é o destino + os tickets, um merge «merge-verificado: <ticket> em <destino>» por ticket; esse commit é a
// «origem» de uma corrida normal do merge verificado (a junção é um avanço direto do destino, por isso o veredito e a prova são os de sempre). Verde → entram
// todos. Vermelho → BISSEÇÃO determinística: a 1.ª metade e depois a 2.ª (sobre o destino já avançado), recursivamente, até cada culpado ser um ticket sozinho
// que reprova; nenhum ticket entra sem uma corrida verde que o inclua (nunca um VERDE que esconde um vermelho).
// REAPROVEITAMENTO: uma sub-corrida não repete as suítes que já passaram na corrida-mãe (correram, não falharam, não ficaram por correr) e que os ficheiros dos
// tickets retirados não afetam (afetadas.mjs, no merge-verificado.mjs); as outras correm. Um erro, um conflito ou um recusado à entrada (floor-guard, entrega
// E2E) tira só esse ticket do grupo.
// POLÍTICA: a taxa de falha da janela móvel das provas de ticket > LIMIAR_PCT → um ticket por corrida, sozinho, sem decisão manual; abaixo volta a agrupar; sem
// provas que cheguem (MINIMO_PROVAS), um a um. `colherProvas` e `janelaMovel` vêm do dora.mjs (P15).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { colherProvas, janelaMovel } from './dora.mjs';

export { colherProvas, janelaMovel };

export const LIMIAR_PCT = 10, JANELA_N = 20, MINIMO_PROVAS = 5, MAX_GRUPO = 4;
const IDENT = ['-c', 'user.name=merge-verificado', '-c', 'user.email=merge-verificado@local'];
const git = (raiz, ...a) => spawnSync('git', ['-C', raiz, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
const gitOk = (raiz, ...a) => { const r = git(raiz, ...a); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${(r.stderr || r.stdout).trim()}`); return r.stdout.trim(); };
const curto = (s) => s.slice(0, 7);

// `colherProvas` e `janelaMovel` são as do dora.mjs (P15): uma só implementação. A janela do grupo é a JANELA_N daqui e, sem `eTicket`, conta todas as provas.
export function politica(provas, { janela = JANELA_N, limiar = LIMIAR_PCT, minimo = MINIMO_PROVAS, eTicket = () => true } = {}) {
  const j = janelaMovel(provas, janela, eTicket);
  if (j.provas < minimo) return { modo: 'um', ...j, motivo: `só ${j.provas} prova(s) na janela (mínimo ${minimo}): a taxa de falha não se mede` };
  if (j.taxa_falha_pct > limiar) return { modo: 'um', ...j, motivo: `taxa de falha ${j.taxa_falha_pct} % (${j.falhas} em ${j.provas}) > ${limiar} %` };
  return { modo: 'grupo', ...j, motivo: `taxa de falha ${j.taxa_falha_pct} % (${j.falhas} em ${j.provas}) <= ${limiar} %` };
}

// Nº esperado de corridas com a bisseção (falha independente de cada ticket, taxa p), contra k corridas um a um. Um grupo vermelho corre as duas metades, sempre.
export const custoEsperado = (k, p) => (k <= 1 ? 1 : 1 + (1 - (1 - p) ** k) * (custoEsperado(Math.ceil(k / 2), p) + custoEsperado(Math.floor(k / 2), p)));

// o commit do grupo: o destino + cada ticket (merge-tree, sem worktree). Um ticket que já está no destino fica de fora; um conflito (com o destino ou com os anteriores) também.
export function montarGrupo(raiz, destino, tickets, nome) {
  let ponta = gitOk(raiz, 'rev-parse', '--verify', `${destino}^{commit}`);
  const incluidos = [], conflitos = [];
  for (const t of tickets) {
    const s = gitOk(raiz, 'rev-parse', '--verify', `${t}^{commit}`);
    if (git(raiz, 'merge-base', '--is-ancestor', s, ponta).status === 0) continue;
    const m = git(raiz, 'merge-tree', '--write-tree', '--no-messages', ponta, s);
    if (m.status === 1) { conflitos.push(t); continue; }
    if (m.status !== 0) throw new Error(`merge-tree ${t}: ${(m.stderr || m.stdout).trim()}`);
    ponta = gitOk(raiz, ...IDENT, 'commit-tree', m.stdout.split('\n')[0].trim(), '-p', ponta, '-p', s, '-m', `merge-verificado: ${t} em ${destino}`);
    incluidos.push(t);
  }
  const ref = `refs/mv-grupo/${nome}`;
  if (incluidos.length) gitOk(raiz, 'update-ref', ref, ponta);
  return { ref, sha: ponta, incluidos, conflitos };
}

// projeto anterior #612: as suítes verdes da corrida-mãe só se reaproveitam se o destino, desde que a mãe correu (em A), só ganhou o que a mãe viu: os commits dos tickets do
// grupo e os merges «merge-verificado: <ticket> em <destino>» deles (a 1.ª metade avançou o destino com --aplicar). Qualquer outro commit obriga a correr tudo.
export function destinoSoMexidoPeloGrupo(raiz, destino, A, tickets) {
  const lista = (r) => gitOk(raiz, 'rev-list', r).split('\n').filter(Boolean);
  const novos = lista(`${A}..${destino}`);
  if (!novos.length) return true;
  const vistos = new Set(tickets.flatMap((t) => lista(`${A}..${t}`)));
  return novos.every((c) => vistos.has(c) || tickets.some((t) => gitOk(raiz, 'log', '-1', '--format=%s', c) === `merge-verificado: ${t} em ${destino}`));
}

const ficheirosDe = (raiz, destino, ts) => [...new Set(ts.flatMap((t) => gitOk(raiz, 'diff', '--name-only', '--no-renames', '-z', gitOk(raiz, 'merge-base', destino, t), t).split('\0').filter(Boolean)))];
const nomesNova = (prova) => (prova?.falhas ?? []).filter((f) => f.classe === 'nova').map((f) => f.id);
// o que passou na corrida-mãe: correu (ou foi reaproveitada), nenhuma falha, não ficou por correr (fail-fast)
const verdesDe = (p) => new Set([...(p.suites ?? []), ...(p.reaproveitadas ?? [])].filter((s) => !(p.falhas ?? []).some((f) => f.suite === s) && !(p.nao_corridas ?? []).includes(s)));

// a: { raiz, destino, tickets, aplicar, eTicket? (o merge-verificado passa-o pelas regras do destino) }
// deps: { verificar(ref, extra?) → código, preChecks(ticket) → motivo|null, saida, provas?, lerProva(id), intermitencia({ ids, grupo }) }
export async function emGrupo({ raiz, destino, tickets, aplicar, eTicket }, { verificar, preChecks = () => null, saida, provas = colherProvas(raiz), lerProva, intermitencia = () => {} }) {
  const pol = politica(provas, { eTicket });
  if (pol.modo === 'um') {
    saida(`merge-verificado: GRUPO DESLIGADO (#550): ${pol.motivo}; ${tickets.length} tickets, um por corrida`);
    let codigo = 0;
    for (const t of tickets) { const c = await verificar(t); if (c > 1) return c; if (c) codigo = 1; }
    return codigo;
  }
  saida(`merge-verificado: GRUPO LIGADO (#550): ${pol.motivo}; ${tickets.length} tickets numa junção`);
  const r = { entraram: [], culpados: [], recusados: [], conflitos: [] }, refs = [];
  let corridas = 0, n = 0;
  const admitidos = [];
  for (const t of tickets) { const m = preChecks(t); if (m) { r.recusados.push(t); saida(`RECUSADO À ENTRADA ${t}: ${m.split('\n')[0]}`); } else admitidos.push(t); }
  async function entra(ts, pai) {
    const A = gitOk(raiz, 'rev-parse', '--verify', `${destino}^{commit}`), g = montarGrupo(raiz, destino, ts, `${curto(A)}-${++n}-${process.pid}`);
    for (const c of g.conflitos) { r.conflitos.push(c); saida(`CONFLITO ${c}: não junta com ${destino} nem com os tickets anteriores do grupo`); }
    if (!g.incluidos.length) return 0;
    refs.push(g.ref);
    const reusa = pai && destinoSoMexidoPeloGrupo(raiz, destino, pai.A, pai.tickets);
    if (pai && !reusa) saida(`merge-verificado: o destino ${destino} ganhou commits que a corrida-mãe não viu: esta sub-corrida corre todas as suítes (sem reaproveitamento)`);
    const extra = reusa ? { reaproveitar: { verdes: pai.verdes, retirados: ficheirosDe(raiz, destino, pai.tickets.filter((t) => !g.incluidos.includes(t))) } } : {};
    corridas++;
    saida(`merge-verificado: GRUPO ${g.incluidos.join(' + ')} (corrida ${corridas})`);
    const c = await verificar(g.ref, extra);
    if (c === 0) { r.entraram.push(...g.incluidos); return 0; }
    if (c !== 1) return c;
    let prova = null;
    try { prova = lerProva(`${curto(g.sha)}-${curto(A)}`); } catch { /* sem prova: a bisseção segue sem reaproveitar */ }
    if (g.incluidos.length === 1) { r.culpados.push({ ticket: g.incluidos[0], ids: nomesNova(prova) }); saida(`CULPADO ${g.incluidos[0]}: reprova sozinho${nomesNova(prova).length ? `; NOVA FALHA ${nomesNova(prova).join(', ')}` : ''}; volta ao implementador`); return 1; }
    const meio = Math.ceil(g.incluidos.length / 2), mae = { tickets: g.incluidos, verdes: prova ? verdesDe(prova) : new Set(), A };
    saida(`merge-verificado: grupo vermelho; bisseção: ${g.incluidos.slice(0, meio).join(' + ')} | ${g.incluidos.slice(meio).join(' + ')}`);
    const c1 = await entra(g.incluidos.slice(0, meio), mae);
    if (c1 > 1) return c1;
    const c2 = await entra(g.incluidos.slice(meio), mae);
    if (c2 > 1) return c2;
    if (c1 === 0 && c2 === 0) { // o grupo reprovou e as duas metades passam
      if (aplicar) intermitencia({ ids: nomesNova(prova), grupo: g.incluidos }); // #612: um vermelho que passa isolado é um flaky, nunca silêncio; no ensaio a 2.ª metade corre sem a 1.ª (pode ser uma interação real entre tickets: não se regista)
      saida(aplicar ? 'merge-verificado: o grupo reprovou mas as duas metades passam, a 2.ª sobre o destino já com a 1.ª (a mesma árvore): intermitência; entraram todos por corridas verdes' : 'merge-verificado: o grupo reprova e cada metade passa sozinha sobre o destino: interação entre tickets ou intermitência; sem --aplicar a 2.ª metade não vê a 1.ª, por isso fica REPROVADO');
      return aplicar ? 0 : 1;
    }
    return 1;
  }
  let c = 0;
  try {
    c = admitidos.length ? await entra(admitidos, null) : 0;
    if (c > 1) return c;
  } finally { for (const ref of refs) git(raiz, 'update-ref', '-d', ref); }
  saida(`merge-verificado: GRUPO (#550): ${aplicar ? 'entraram' : 'ensaio, passariam'} ${r.entraram.join(', ') || 'nenhum'}; culpados ${r.culpados.map((x) => x.ticket).join(', ') || 'nenhum'}; recusados ${r.recusados.join(', ') || 'nenhum'}; conflitos ${r.conflitos.join(', ') || 'nenhum'}; ${corridas} corrida(s) contra ${tickets.length} um a um`);
  return c === 1 || r.recusados.length || r.conflitos.length ? 1 : 0;
}

export const lerProvaDe = (pasta) => (id) => JSON.parse(readFileSync(join(pasta, `${id}.json`), 'utf8'));
