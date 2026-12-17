// Skills, plugins e MCP por camada (pacote P02; ADR-0005, ADR-0011).
//   (a) núcleo: nucleo/skills-nucleo.json, igual para todos os projetos;
//   (b) do responsável: skills_e_plugins.responsavel no perfil dele;
//   (c) domínios fora (skills_e_plugins.dominios_fora): nunca entram no Forge.
// Um item com acao «instalar-no-projeto» tem de ter versão fixada e licença conhecida: o Forge não escreve no repositório de um
// projeto nada cuja licença não saiba (regra testada aqui; o init do P21 aplica a lista).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig } from './config.mjs';
import { formatarErros, validar } from './esquema.mjs';
import { ESQUEMA_RESPONSAVEL } from './perfil.mjs';

export const ESQUEMA_ITEM = ESQUEMA_RESPONSAVEL.properties.skills_e_plugins.properties.responsavel.items;
export const ESQUEMA_SKILLS_NUCLEO = {
  type: 'object',
  additionalProperties: false,
  required: ['versao', 'itens'],
  properties: { versao: { const: 1 }, descricao: { type: 'string' }, itens: { type: 'array', minItems: 1, items: ESQUEMA_ITEM } },
};

const LICENCA_DESCONHECIDA = /por confirmar|desconhecida|não registad/i;

// Problemas de política (além do esquema): nomes repetidos; instalar sem versão ou com licença por confirmar.
export function problemasDaLista(itens, nome) {
  const problemas = [];
  const vistos = new Set();
  for (const [i, it] of itens.entries()) {
    if (vistos.has(it.nome)) problemas.push(`${nome}[${i}] (${it.nome}): nome repetido`);
    vistos.add(it.nome);
    if (it.acao === 'instalar-no-projeto' && (!it.versao || LICENCA_DESCONHECIDA.test(it.licenca))) {
      problemas.push(`${nome}[${i}] (${it.nome}): instalar-no-projeto exige versão fixada e licença conhecida. Correção: fixe a versão e confirme a licença, ou mude a ação para "conferir"`);
    }
  }
  return problemas;
}

export function lerSkillsNucleo(ficheiro = join(dirname(fileURLToPath(import.meta.url)), 'skills-nucleo.json')) {
  const lista = JSON.parse(readFileSync(ficheiro, 'utf8'));
  const erros = validar(ESQUEMA_SKILLS_NUCLEO, lista);
  if (erros.length) throw new ErroConfig(formatarErros('skills-nucleo.json', erros));
  const p = problemasDaLista(lista.itens, 'itens');
  if (p.length) throw new ErroConfig(p.map((l) => `skills-nucleo.json: ${l}`).join('\n'));
  return lista.itens;
}

// As duas camadas juntas, para o init: (a) e depois (b), sem repetir nomes; um item de (b) com um domínio de fora é um erro.
export function skillsDoProjeto(perfil, nucleo = lerSkillsNucleo()) {
  const { responsavel = [], dominios_fora = [] } = perfil.skills_e_plugins ?? {};
  const problemas = problemasDaLista(responsavel, 'skills_e_plugins.responsavel');
  for (const it of responsavel) {
    if (nucleo.some((n) => n.nome === it.nome)) problemas.push(`skills_e_plugins.responsavel (${it.nome}): já está na camada do núcleo`);
    for (const d of dominios_fora) if (it.nome.toLowerCase().includes(d.toLowerCase())) problemas.push(`skills_e_plugins.responsavel (${it.nome}): é do domínio «${d}», que fica fora do Forge`);
  }
  if (problemas.length) throw new ErroConfig(problemas.join('\n'));
  return [...nucleo.map((i) => ({ ...i, camada: 'nucleo' })), ...responsavel.map((i) => ({ ...i, camada: 'responsavel' }))];
}
