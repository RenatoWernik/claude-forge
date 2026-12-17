// Os dados de stack que o portão lê dos perfis instalados (P19b, ADR-0020): o floor-guard e as regras do núcleo só conhecem uma base neutra; os
// marcadores de cada stack vêm dos campos `fasquias` e `portao_dados` de <raiz>/forge/perfis/<perfil>/perfil.json (um perfil por entrada do
// `perfil_stack` do forge.config.json: texto, ou lista de { perfil, pasta, variante }). Cada campo é uma lista de expressões regulares em texto;
// as opções (i, …) são as do núcleo para esse campo, nunca do perfil. A base e os perfis juntam-se por alternância, pela ordem dos perfis.
// Uma expressão que não compila lança (as regras que a usam barram: «não correu conta como falha»).
// Autónomo: só importa de node: (a cópia em uso do portão fica sozinha em .forge/hooks/portao/).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// A base neutra, sem nome de ferramenta. Ficheiros de código: os do Node (a exceção da ADR-0020); testes pelas pastas e pelos sufixos .test/.spec.
export const BASE_FASQUIAS = {
  codigo: [String.raw`\.[cm]?js$`],
  teste: [String.raw`(?:^|\/)(?:tests?|testes|e2e)\/`, String.raw`\.(?:test|spec)\.[cm]?js$`],
  config_teste: [String.raw`(?:^|\/)suites\.json$`, String.raw`^\.github\/workflows\/[^/]+\.ya?ml$`],
  supressao: [],
  supressao_de_estilo: [],
  salto: [String.raw`\b(?:test|it|describe|suite|t)(?:\.\w+)*\.(?:skip|only)\s*\(`, String.raw`\bx(?:it|describe|test)\s*\(`, String.raw`\bskip\s*:\s*(?!false\b|\d)\S`],
  salto_permitido: [],
  salto_config: [],
  avaliacao_prompt: [],
};
export const OPCOES_FASQUIAS = { codigo: 'i', teste: '', config_teste: '', supressao: '', supressao_de_estilo: '', salto: '', salto_permitido: '', salto_config: '', avaliacao_prompt: '' };
export const BASE_PORTAO_DADOS = { apagar_dados: [], ficheiros_teste: [] };
export const OPCOES_PORTAO_DADOS = { apagar_dados: 'i', ficheiros_teste: '' };

const NUNCA = '(?!)';
const cache = new Map();
// [{ perfil, ...campos }] → { campo: RegExp } (base + perfis); lança com o perfil e o campo de uma expressão inválida
export function compila(dosPerfis = [], base = BASE_FASQUIAS, opcoes = OPCOES_FASQUIAS, nome = 'fasquias') {
  const k = `${nome}\0${JSON.stringify(dosPerfis)}`;
  if (cache.has(k)) return cache.get(k);
  const r = {};
  for (const campo of Object.keys(opcoes)) {
    const fontes = [...base[campo]];
    for (const p of dosPerfis) {
      const v = p?.[campo];
      if (v === undefined) continue;
      if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) throw new Error(`perfil ${p.perfil ?? '?'}: ${nome}.${campo} tem de ser uma lista de expressões regulares em texto`);
      v.forEach((s, i) => { try { new RegExp(s, opcoes[campo]); } catch (e) { throw new Error(`perfil ${p.perfil ?? '?'}: ${nome}.${campo}[${i}] não é uma expressão regular válida (${e.message})`); } });
      fontes.push(...v);
    }
    r[campo] = new RegExp(fontes.length ? fontes.map((s) => `(?:${s})`).join('|') : NUNCA, opcoes[campo]);
  }
  cache.set(k, r);
  return r;
}
export const compilaPortaoDados = (dosPerfis = []) => compila(dosPerfis, BASE_PORTAO_DADOS, OPCOES_PORTAO_DADOS, 'portao_dados');

// Os nomes dos perfis do `perfil_stack` (texto ou lista), sem repetidos (P19c-2: um perfil em duas pastas conta uma vez); um nome que não é o de uma
// pasta de perfil fica de fora.
export const nomesDosPerfis = (perfilStack) => [...new Set((Array.isArray(perfilStack) ? perfilStack.map((x) => (typeof x === 'string' ? x : x?.perfil)) : [perfilStack])
  .filter((n) => typeof n === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(n)))];

// → { perfis: [nomes lidos], fasquias: [{ perfil, ... }], portao_dados: [{ perfil, ... }], janelas: [{ perfil, ... }] }. Sem ficheiro: o perfil
// não está instalado (fica de fora). Um perfil.json que não é JSON lança.
export function lerDadosDosPerfis(raiz, perfilStack) {
  const r = { perfis: [], fasquias: [], portao_dados: [], janelas: [] };
  for (const nome of nomesDosPerfis(perfilStack)) {
    const f = join(raiz, 'forge', 'perfis', nome, 'perfil.json');
    if (!existsSync(f)) continue;
    let j;
    try { j = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new Error(`perfil ${nome}: perfil.json não é JSON (${e.message})`); }
    r.perfis.push(nome);
    if (j?.fasquias !== undefined) r.fasquias.push({ ...j.fasquias, perfil: nome });
    if (j?.portao_dados !== undefined) r.portao_dados.push({ ...j.portao_dados, perfil: nome });
    if (j?.janelas !== undefined) r.janelas.push({ ...j.janelas, perfil: nome });
  }
  return r;
}

// Um campo dos perfis instalados num projeto, pelo `perfil_stack` do forge.config.json lido cru (sem config: nenhum perfil).
function doProjeto(raiz, perfilStack, campo) {
  if (perfilStack === undefined) {
    try { perfilStack = JSON.parse(readFileSync(join(raiz, 'forge.config.json'), 'utf8').replace(/^﻿/, '')).perfil_stack; } catch { return []; }
  }
  return lerDadosDosPerfis(raiz, perfilStack)[campo];
}
// O que o floor-guard recebe de um projeto: as `fasquias` dos perfis instalados.
export const fasquiasDoProjeto = (raiz, perfilStack) => doProjeto(raiz, perfilStack, 'fasquias');
// O que a checagem das janelas escondidas recebe de um projeto: as `janelas` dos perfis instalados (#6).
export const janelasDoProjeto = (raiz, perfilStack) => doProjeto(raiz, perfilStack, 'janelas');
