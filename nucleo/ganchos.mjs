// A lista fechada dos ganchos (P19c, ADR-0020 decisão 2): um perfil é dados; um módulo só entra por um destes campos. Os três leitores
// aplicam-na: o esquema do perfil (config.mjs), a validação do manifesto no executor e a do mapa nas afetadas. Um «campo de módulo» é um
// valor de texto que é um caminho de um módulo (sem espaços nem caracteres de glob, acabado em .mjs, .cjs ou .js) num campo de um objeto;
// os elementos de texto das listas são argumentos ou globs, nunca ganchos. `*` num caminho da lista vale por um segmento qualquer.
export const GANCHOS = Object.freeze({
  perfil: Object.freeze(['instalador_deps', 'preflight', 'ambiente.gancho', 'portao', 'entrada_fila', 'check_ticket', 'e2e.servidor', 'formatos.*.isolar']),
  manifesto: Object.freeze(['repetidor', 'flaky']),
  mapa: Object.freeze(['seletor']),
});

const MODULO = /^[^\s*?{}[\]]+\.(?:mjs|cjs|js)$/i;
const bate = (caminho, padrao) => {
  const a = caminho.split('.'), b = padrao.split('.');
  return a.length === b.length && b.every((s, i) => s === '*' || s === a[i]);
};

// → os caminhos (a.b.0.c) dos campos de módulo fora da lista, ordenados
export function modulosForaDosGanchos(obj, tipo) {
  const lista = GANCHOS[tipo];
  if (!lista) throw new Error(`ganchos: tipo desconhecido «${tipo}» (perfil, manifesto ou mapa)`);
  const fora = [];
  const andar = (v, caminho) => {
    if (Array.isArray(v)) v.forEach((x, i) => x && typeof x === 'object' && andar(x, [...caminho, String(i)]));
    else if (v && typeof v === 'object') for (const [c, x] of Object.entries(v)) {
      const p = [...caminho, c];
      if (typeof x === 'string') { if (MODULO.test(x.trim()) && !lista.some((g) => bate(p.join('.'), g))) fora.push(p.join('.')); }
      else andar(x, p);
    }
  };
  andar(obj, []);
  return fora.sort();
}

// lança Error(«<nome>: <campo> aponta para um módulo fora da lista…») no primeiro campo; os leitores embrulham-no no erro deles
export function exigirGanchos(obj, tipo, nome) {
  const fora = modulosForaDosGanchos(obj, tipo);
  if (fora.length) {
    throw new Error(`${nome}: ${fora.join(', ')} aponta para um módulo fora da lista fechada dos ganchos (${GANCHOS[tipo].join(', ')}). Correção: declare o comando em dados (comandos, formatos) ou use um dos ganchos da lista (nucleo/ganchos.mjs, ADR-0020)`);
  }
}
