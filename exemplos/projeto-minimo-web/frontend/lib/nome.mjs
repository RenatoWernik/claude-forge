// A validação do nome de um item, partilhada pelo ecrã (app/lista-de-itens.tsx) e pelos testes unitários (node --test, só a biblioteca padrão).
export const MAX = 80;

/** @param {unknown} nome @returns {string} o motivo da recusa, ou '' quando o nome serve */
export function nomeValido(nome) {
  const n = String(nome ?? '').trim();
  if (!n) return 'Escreva um nome.';
  if (n.length > MAX) return `No máximo ${MAX} caracteres.`;
  return '';
}
