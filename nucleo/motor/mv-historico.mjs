// Ordem das suítes do merge verificado pelo histórico (pacote P10b; porta do mv-historico.mjs do projeto anterior, #548 A2; já genérico).
// A ordem das suítes de uma junção vem do HISTÓRICO das provas (.forge/merge-verificado/<id>.json e <id>/juncao/.forge/resultados/*.json):
// taxa de NOVA FALHA desc (as que mais falharam correm primeiro, para o fail-fast apanhar o vermelho cedo), depois duração asc, depois o nome (desempate fixo).
// Funções puras sobre o que está em disco; a mesma pasta dá sempre a mesma ordem. Só biblioteca padrão.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITE_PADRAO_S } from './executor.mjs'; // a duração pior-caso de uma suíte sem limite_s nem medida: a do executor

const JANELA = 50; // últimas provas que contam para a taxa
const AMOSTRAS = 10; // últimas durações medidas por suíte (mediana)
const lerJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const mediana = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// por suíte, o que a junção (ou, com `onde: 'destino'`, a reprodução no destino) da prova `id` correu (os resultados do executor/CI guardados em <id>/juncao): { s: a soma das durações das unidades, passou: todas as unidades passaram }
export function unidadesDaJuncao(pasta, id, onde = 'juncao') {
  const res = join(pasta, id, onde, '.forge', 'resultados'), porSuite = new Map();
  for (const r of existsSync(res) ? readdirSync(res).filter((x) => x.endsWith('.json')) : []) {
    for (const u of lerJson(join(res, r))?.unidades ?? []) porSuite.set(u.suite, [...(porSuite.get(u.suite) ?? []), u]);
  }
  return new Map([...porSuite].map(([s, us]) => [s, { s: us.reduce((a, u) => a + (u.duracao_s >= 0 ? u.duracao_s : 0), 0), passou: us.every((u) => u.estado === 'pass' && u.duracao_s >= 0) }]));
}

// as provas da pasta, por (quando, id): { id, quando, ran: Set (as suítes que correram), nova: Set (as que tiveram NOVA FALHA), duracoes: Map (suíte → s, só as que passaram inteiras) }
export function lerHistorico(pasta) {
  if (!existsSync(pasta)) return [];
  const provas = [];
  for (const n of readdirSync(pasta).filter((x) => x.endsWith('.json'))) {
    const p = lerJson(join(pasta, n)), id = n.slice(0, -5);
    if (!p || !Array.isArray(p.suites) || !p.quando) continue;
    const nao = new Set(p.nao_corridas ?? []);
    const duracoes = new Map([...unidadesDaJuncao(pasta, id)].filter(([, d]) => d.passou).map(([s, d]) => [s, d.s]));
    provas.push({ id, quando: p.quando, ran: new Set(p.suites.filter((s) => !nao.has(s))), nova: new Set((p.falhas ?? []).filter((f) => f.classe === 'nova').map((f) => f.suite)), duracoes });
  }
  return provas.sort((a, b) => (a.quando < b.quando ? -1 : a.quando > b.quando ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// `suites`: os nomes a ordenar; `limites`: Map nome → limite_s (a duração pior-caso de uma suíte sem medida); devolve os mesmos nomes pela ordem a correr
export function ordemDeSuites(historico, suites, limites = new Map(), { janela = JANELA, amostras = AMOSTRAS } = {}) {
  const recentes = [...historico].sort((a, b) => (a.quando < b.quando ? -1 : a.quando > b.quando ? 1 : a.id < b.id ? -1 : 1)).slice(-janela);
  const chave = (s) => {
    const correu = recentes.filter((p) => p.ran.has(s)), novas = correu.filter((p) => p.nova.has(s)).length;
    const medidas = recentes.filter((p) => p.duracoes.has(s)).slice(-amostras).map((p) => p.duracoes.get(s));
    return { taxa: correu.length ? novas / correu.length : 0, dur: medidas.length ? mediana(medidas) : (limites.get(s) ?? LIMITE_PADRAO_S) };
  };
  const k = new Map([...new Set(suites)].map((s) => [s, chave(s)]));
  return [...k.keys()].sort((a, b) => k.get(b).taxa - k.get(a).taxa || k.get(a).dur - k.get(b).dur || (a < b ? -1 : a > b ? 1 : 0));
}
