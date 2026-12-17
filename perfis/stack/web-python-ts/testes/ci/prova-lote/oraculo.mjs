// O oráculo da prova P26a (lista fechada do checkpoint p26a.md, aprovada pelo orquestrador a 09/12): a secção que
// `node forge/motor/dora.mjs <lote> --sem-escrever` imprime, linha a linha. Cada métrica da lista tem de vir preenchida a partir das fontes reais
// do fluxo (o git do exemplo, as provas do merge verificado, a tabela do velocidade.md); as exatas têm o valor que o fluxo da prova produz
// (3 provas de ticket, 1 recusada por NOVA FALHA, 2 tickets, 1 com rework, 0 defeitos depois). Só as linhas de SEM_DADOS_ACEITE podem dizer «sem dados».
export const SEM = 'sem dados';

export const PREENCHIDAS = [
  'Lead time lançado → no lote (mediana)',
  'Lead time entregue → no lote (mediana)',
  'Lead time lançado → na principal (mediana)',
  'Duração do merge verificado (mediana)',
  'Failed recovery time (1.ª recusa → verde, mediana)',
];
export const EXATAS = {
  'Merge verificado: provas / recusadas (causas)': '3 / 1 (NOVA FALHA: 1)',
  'Change fail rate dos merges': '33.3 %',
  'Tickets verdes que falham depois': '0 %',
  'Rework (tickets recusados ao menos 1×)': '50 %',
  'Janela móvel (últimas 10 provas de ticket, todos os lotes)': '1 em 3 = 33.3 %',
};
// com o motivo de cada uma (PLANO, decisões do P26a)
export const SEM_DADOS_ACEITE = {
  'Espera na fila de merge, entregue → início da junção (mediana)': 'o «entregue» do ticket recusado é o último commit, posterior ao início da 1.ª prova',
  'Horas de agente parado': 'sem fonte (sempre)',
  'CI: minutos de jobs (equivalente standard-2) / custo': 'E1: o origin do exemplo é um bare local; as provas não têm `ci`',
  'Frequência de entrega (últimos 30 dias)': 'fora: deploy real',
  'Entregas que falharam em produção': 'fora: deploy real',
  'Recuperação de uma entrega falhada (mediana)': 'fora: deploy real',
  'Falhas sem recuperação confirmada': 'fora: deploy real',
};

// As linhas «| métrica | valor |» da secção do lote.
export function linhasDaSecao(texto, lote) {
  const ini = texto.indexOf(`<!-- dora:${lote} -->`), fim = texto.indexOf(`<!-- /dora:${lote} -->`);
  if (ini < 0 || fim < ini) return null;
  const m = new Map();
  for (const l of texto.slice(ini, fim).split(/\r?\n/)) {
    const c = /^\|\s*(.+?)\s*\|\s*(.*?)\s*\|$/.exec(l);
    if (c && c[1] !== 'Métrica' && !/^-+$/.test(c[1])) m.set(c[1], c[2]);
  }
  return m;
}

// Os problemas (vazio = a DORA do lote passa o oráculo).
export function verificaDora(texto, lote, tickets = 2) {
  const m = linhasDaSecao(texto, lote);
  if (!m) return [`a saída não tem a secção <!-- dora:${lote} -->`];
  const p = [];
  if (!texto.includes(`## DORA: ${lote} (gerado por forge/motor/dora.mjs; ${tickets} tickets)`)) p.push(`o cabeçalho não diz ${tickets} tickets`);
  for (const k of PREENCHIDAS) if (!m.has(k)) p.push(`falta a linha «${k}»`); else if (m.get(k).includes(SEM)) p.push(`«${k}» está «${m.get(k)}»`);
  for (const [k, v] of Object.entries(EXATAS)) if (m.get(k) !== v) p.push(`«${k}»: esperado «${v}», está «${m.get(k) ?? '(sem linha)'}»`);
  for (const k of Object.keys(SEM_DADOS_ACEITE)) if (!m.has(k)) p.push(`falta a linha «${k}»`);
  const conhecidas = new Set([...PREENCHIDAS, ...Object.keys(EXATAS), ...Object.keys(SEM_DADOS_ACEITE)]);
  for (const [k, v] of m) {
    if (!conhecidas.has(k)) p.push(`linha nova fora da lista fechada: «${k}» = «${v}»`);
    else if (v.includes(SEM) && !(k in SEM_DADOS_ACEITE) && !PREENCHIDAS.includes(k)) p.push(`«${k}» está «${v}»`);
  }
  return p;
}
