// Validador mínimo de JSON Schema (pacote P02), só com o subconjunto que os esquemas do Forge usam, para o núcleo não depender
// de dependências externas. Palavras suportadas: type (texto ou lista, com "null"), const, enum, required, properties,
// additionalProperties (só false), items, minItems, uniqueItems, minimum, maximum, minLength, pattern, default, e a extensão
// `x-correcao` (o texto da correção que a mensagem de erro mostra). Qualquer outra palavra num esquema é um erro do esquema,
// nunca ignorada em silêncio.
const SUPORTADAS = new Set([
  '$schema', '$id', 'title', 'description', 'x-correcao', 'type', 'const', 'enum', 'required', 'properties',
  'additionalProperties', 'items', 'minItems', 'uniqueItems', 'minimum', 'maximum', 'minLength', 'pattern', 'default',
]);

const tipoDe = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const encaixa = (tipo, v) => tipo === tipoDe(v) || (tipo === 'number' && typeof v === 'number');

// Devolve [{ campo, problema, correcao }]; lista vazia = válido.
export function validar(esquema, valor, campo = '(raiz)', correcaoHerdada = '') {
  for (const k of Object.keys(esquema)) if (!SUPORTADAS.has(k)) throw new Error(`esquema: palavra não suportada «${k}» em ${campo}`);
  const correcao = esquema['x-correcao'] ?? correcaoHerdada;
  const erro = (problema) => [{ campo, problema, correcao }];
  if (esquema.type) {
    const tipos = [].concat(esquema.type);
    if (!tipos.some((t) => encaixa(t, valor))) return erro(`devia ser ${tipos.join(' ou ')}, é ${tipoDe(valor)}`);
  }
  if ('const' in esquema && valor !== esquema.const) return erro(`devia ser ${JSON.stringify(esquema.const)}`);
  if (esquema.enum && !esquema.enum.includes(valor)) return erro(`devia ser um de ${esquema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
  const erros = [];
  if (typeof valor === 'string') {
    if (esquema.minLength !== undefined && valor.length < esquema.minLength) erros.push(...erro(`tem menos de ${esquema.minLength} caracteres`));
    if (esquema.pattern && !new RegExp(esquema.pattern, 'u').test(valor)) erros.push(...erro(`não segue o padrão ${esquema.pattern}`));
  }
  if (typeof valor === 'number') {
    if (esquema.minimum !== undefined && valor < esquema.minimum) erros.push(...erro(`é menor do que ${esquema.minimum}`));
    if (esquema.maximum !== undefined && valor > esquema.maximum) erros.push(...erro(`é maior do que ${esquema.maximum}`));
  }
  if (Array.isArray(valor)) {
    if (esquema.minItems !== undefined && valor.length < esquema.minItems) erros.push(...erro(`tem menos de ${esquema.minItems} elementos`));
    if (esquema.uniqueItems && new Set(valor.map((v) => JSON.stringify(v))).size !== valor.length) erros.push(...erro('tem elementos repetidos'));
    if (esquema.items) valor.forEach((v, i) => erros.push(...validar(esquema.items, v, `${campo}[${i}]`, correcao)));
  }
  if (tipoDe(valor) === 'object') {
    for (const r of esquema.required ?? []) {
      if (!(r in valor)) erros.push({ campo: campo === '(raiz)' ? r : `${campo}.${r}`, problema: 'em falta', correcao: esquema.properties?.[r]?.['x-correcao'] ?? correcao });
    }
    for (const [k, v] of Object.entries(valor)) {
      const filho = campo === '(raiz)' ? k : `${campo}.${k}`;
      if (esquema.properties?.[k]) erros.push(...validar(esquema.properties[k], v, filho, correcao));
      else if (esquema.additionalProperties === false) {
        erros.push({ campo: filho, problema: 'não é um campo conhecido', correcao: `campos válidos: ${Object.keys(esquema.properties ?? {}).join(', ')}` });
      }
    }
  }
  return erros;
}

// Preenche os `default` dos campos de objetos que faltam (recursivo); não muda o valor recebido.
export function comPadroes(esquema, valor) {
  if (tipoDe(valor) !== 'object' || !esquema.properties) return valor;
  const saida = { ...valor };
  for (const [k, sub] of Object.entries(esquema.properties)) {
    if (!(k in saida) && 'default' in sub) saida[k] = structuredClone(sub.default);
    if (k in saida) saida[k] = comPadroes(sub, saida[k]);
  }
  return saida;
}

export const formatarErros = (ficheiro, erros) =>
  erros.map((e) => `${ficheiro}: ${e.campo}: ${e.problema}.${e.correcao ? ` Correção: ${e.correcao}` : ''}`).join('\n');
