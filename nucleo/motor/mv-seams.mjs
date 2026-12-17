// Os pacotes que o merge verificado chama e que chegam depois dele (PLANO 6.1 «Seams», emendas 1 e 2 do P10a). Cada um é um módulo irmão
// em motor/, carregado a pedido com import() (nunca estático: o mv-ci do P13 importa o envIsolado de volta e um import estático fazia ciclo).
// Em falta → null («não instalado»): a opção que o pede sai com 2 antes de qualquer worktree, e o que corria sozinho (retoma, ordem, entrada,
// entrega E2E, DORA) não corre e a saída di-lo numa linha. Os testes injetam falsos pela mesma forma: mergeVerificado(argv, { seams: { ci: {...} } }).
// O que cada módulo tem de exportar (os nomes do ficheiro de origem):
//   ci        mv-ci.mjs          P13   CiIndisponivel, ciViavel, complementosLocais, executaCi, fluxoDaMain
//   entrada   entrada-fila.mjs   P11   entradaFila, blocosComNode
//   grupo     mv-grupo.mjs       P12   MAX_GRUPO, emGrupo({ raiz, destino, tickets, aplicar, eTicket }, deps), lerProvaDe
//   lotes     lotes-prontos.mjs  P10b  lerEstado, marcaPronto
//   retoma    mv-retoma.mjs      P10b  chaveDeRetoma, espelha, limpaAntigas, semeia
//   historico mv-historico.mjs   P10b  lerHistorico, ordemDeSuites
//   destacado mv-destacado.mjs   P10b  lancaDestacado(argv sem --destacado, { raiz, script }) → { pid, log, registo } (o filho leva --execucao <registo>)
//                                     registaFim(argv, codigo) (o ponto de entrada fecha o registo do filho em todas as saídas)
//   entrega   entrega-e2e.mjs    P15   exige(raiz, o, { main, gh }) → [problemas]
//   dora      dora.mjs           P15   correr(lote, { raiz }) → { lote }
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MODULOS = {
  ci: ['mv-ci.mjs', 'P13'],
  entrada: ['entrada-fila.mjs', 'P11'],
  grupo: ['mv-grupo.mjs', 'P12'],
  lotes: ['lotes-prontos.mjs', 'P10b'],
  retoma: ['mv-retoma.mjs', 'P10b'],
  historico: ['mv-historico.mjs', 'P10b'],
  destacado: ['mv-destacado.mjs', 'P10b'],
  entrega: ['entrega-e2e.mjs', 'P15'],
  dora: ['dora.mjs', 'P15'],
};
export const PACOTE = Object.fromEntries(Object.entries(MODULOS).map(([k, [, p]]) => [k, p]));

export async function carregaSeams(injetados = {}) {
  const s = {};
  for (const [k, [f]] of Object.entries(MODULOS)) {
    if (k in injetados) s[k] = injetados[k];
    else {
      const url = new URL(`./${f}`, import.meta.url);
      s[k] = existsSync(fileURLToPath(url)) ? await import(url.href) : null;
    }
  }
  return s;
}
