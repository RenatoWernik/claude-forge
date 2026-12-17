#!/usr/bin/env node
// Configuração do Forge num projeto (pacote P02): lê e valida <raiz>/forge.config.json e o perfil.json do perfil de stack.
// Os outros scripts do núcleo leem os caminhos, prefixos e nomes daqui, nunca os escrevem no código (ADR-0002, ADR-0014).
//
//   node forge/config.mjs [--raiz <dir>]                              # 0 válido (imprime a configuração com os padrões);
//                                                                     # 1 inválido (campo, problema, correção); 2 uso errado
//   node forge/config.mjs --modelo-para <papel> <rota> [--raiz <dir>] # imprime o modelo efetivo (ou vazio se null) e sai 0
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { comPadroes, formatarErros, validar } from './esquema.mjs';
import { exigirGanchos } from './ganchos.mjs';
import { compilarFormato } from './motor/formatos.mjs';
import { ehPrincipal } from './principal.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const lerEsquema = (nome) => JSON.parse(readFileSync(join(AQUI, 'esquemas', nome), 'utf8'));
export const ESQUEMA_CONFIG = lerEsquema('forge.config.schema.json');
export const ESQUEMA_PERFIL_STACK = lerEsquema('perfil-stack.schema.json');

export class ErroConfig extends Error {}

export function lerJson(ficheiro, nome) {
  if (!existsSync(ficheiro)) throw new ErroConfig(`${nome}: em falta (${ficheiro}).`);
  const texto = readFileSync(ficheiro, 'utf8').replace(/^﻿/, '');
  try {
    return JSON.parse(texto);
  } catch (e) {
    throw new ErroConfig(`${nome}: não é JSON válido (${e.message}). Correção: corrija a sintaxe (aspas duplas, sem vírgula no fim).`);
  }
}

// Valida e devolve a configuração com os padrões preenchidos; erro = ErroConfig com uma linha por campo.
export function validarConfig(config) {
  const erros = validar(ESQUEMA_CONFIG, config);
  if (erros.length) throw new ErroConfig(formatarErros('forge.config.json', erros));
  const p = problemasDaLista(config.perfil_stack);
  if (p.length) throw new ErroConfig(p.map((x) => `forge.config.json: perfil_stack: ${x}`).join('\n'));
  const c = comPadroes(ESQUEMA_CONFIG, config);
  c.compose.prefixo ??= c.projeto.nome;
  const n = problemasDasNumeracoes(c.pre_entrega.numeracoes);
  if (n.length) throw new ErroConfig(n.map((x) => `forge.config.json: pre_entrega.numeracoes${x}`).join('\n'));
  const e2e = problemasDaEntregaE2E(c.entrega_e2e);
  if (e2e.length) throw new ErroConfig(e2e.map((x) => `forge.config.json: entrega_e2e.${x}`).join('\n'));
  return c;
}

const globE2EValido = (g) =>
  typeof g === 'string' &&
  g.trim().length > 0 &&
  g.trim() === g &&
  !/[\\\x00-\x1f\x7f]/.test(g) &&
  !/^[A-Za-z]:/.test(g) &&
  g.split('/').every((parte) => parte !== '' && parte !== '.' && parte !== '..');

const caminhoExatoE2EValido = (f) => globE2EValido(f) && !/[*?\[\]:]/.test(f);

// T14#1: rejeita globs e caminhos mal formados em entrega_e2e na validação da configuração.
function problemasDaEntregaE2E(e2e) {
  if (!e2e) return [];
  const r = [];
  const checaGlob = (campo, valor) => {
    if (!globE2EValido(valor)) {
      r.push(`${campo}: caminho ou glob inválido (${JSON.stringify(valor)}). Correção: use um caminho relativo com /, sem espaços nas pontas, letra de drive, «\\», «//», «.» ou «..» nem barra no início ou no fim`);
    }
  };
  const checaExato = (campo, valor) => {
    if (!caminhoExatoE2EValido(valor)) {
      r.push(`${campo}: caminho exato inválido (${JSON.stringify(valor)}). Correção: use um caminho relativo de ficheiro com /, sem curingas (*, ?, []), «:», espaços nas pontas, «\\», «//», «.» ou «..» nem barra no início ou no fim`);
    }
  };
  for (const campo of ['specs', 'apoios', 'exercita']) {
    (e2e[campo] ?? []).forEach((g, i) => checaGlob(`${campo}[${i}]`, g));
  }
  (e2e.cobertura ?? []).forEach((item, i) => {
    (item.caminhos ?? []).forEach((g, j) => checaGlob(`cobertura[${i}].caminhos[${j}]`, g));
    checaExato(`cobertura[${i}].spec`, item.spec);
  });
  (e2e.substituicoes ?? []).forEach((item, i) => {
    checaExato(`substituicoes[${i}].anterior`, item.anterior);
    checaExato(`substituicoes[${i}].novo`, item.novo);
  });
  return r;
}

// v2.1.0 (pre-entrega): cada regra tem exatamente um de pasta/ficheiro e uma expressão que compila, com um grupo de captura (o número)
function problemasDasNumeracoes(regras) {
  const r = [];
  regras.forEach((x, i) => {
    if (('pasta' in x) === ('ficheiro' in x)) r.push(`[${i}]: tem de ter exatamente um de "pasta" ou "ficheiro". Correção: "pasta" para os nomes dos ficheiros dela, "ficheiro" para as linhas dele`);
    try { if (!/\((?!\?)|\(\?<[A-Za-z]/.test(x.expressao)) throw new Error('sem grupo de captura'); new RegExp(x.expressao, 'm'); } catch (e) { r.push(`[${i}].expressao: ${e.message}. Correção: uma expressão regular com um grupo de captura à volta do número`); }
  });
  return r;
}

// P19c-2: uma pasta por entrada; o mesmo perfil não se repete numa pasta dentro de outra (o workspace tem a raiz na raiz: ADR-0020, decisão 4)
function problemasDaLista(ps) {
  if (!Array.isArray(ps)) return [];
  const r = [];
  const vistas = new Map();
  for (const e of ps) vistas.set(e.pasta, (vistas.get(e.pasta) ?? 0) + 1);
  for (const [pasta, n] of vistas) if (n > 1) r.push(`a pasta «${pasta}» aparece ${n} vezes. Correção: um perfil por pasta`);
  const dentro = (a, b) => a !== b && (a === '.' || b.startsWith(`${a}/`));
  for (const e of ps) {
    const pai = ps.find((o) => o.perfil === e.perfil && dentro(o.pasta, e.pasta));
    if (pai) r.push(`o perfil «${e.perfil}» em «${e.pasta}» está dentro de «${pai.pasta}», do mesmo perfil. Correção: deixe só a pasta de fora (o workspace corre a partir dela)`);
  }
  return r;
}

export function lerConfig(raiz) {
  const ficheiro = join(raiz, 'forge.config.json');
  if (!existsSync(ficheiro)) throw new ErroConfig(`forge.config.json: em falta em ${raiz}. Correção: corra forge init nesta pasta.`);
  return validarConfig(lerJson(ficheiro, 'forge.config.json'));
}

export function validarPerfilStack(perfil) {
  const erros = validar(ESQUEMA_PERFIL_STACK, perfil);
  if (erros.length) throw new ErroConfig(formatarErros('perfil.json', erros));
  try {
    exigirGanchos(perfil, 'perfil', 'perfil.json');
  } catch (e) {
    throw new ErroConfig(e.message);
  }
  const p = problemasDosComandos(perfil);
  if (p.length) throw new ErroConfig(p.map((x) => `perfil.json: ${x}`).join('\n'));
  return perfil;
}

// P19c (ADR-0020): o que o validador mínimo não exprime (chaves livres): comandos por variante e env
export const COMANDOS = ['instalar', 'testar', 'lint', 'build', 'e2e'];
export const variantesDoPerfil = (perfil) => (perfil.detecao?.variantes?.length ? perfil.detecao.variantes.map((v) => v.nome) : [perfil.nome]);
const textoOuLista = (v) => (typeof v === 'string' && v.trim() !== '') || (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x !== ''));
function problemasDosComandos(perfil) {
  const r = [];
  const variantes = variantesDoPerfil(perfil);
  for (const [variante, cmds] of Object.entries(perfil.comandos ?? {})) {
    if (!variantes.includes(variante)) r.push(`comandos.${variante}: não é uma variante do perfil. Correção: use uma de ${variantes.join(', ')} (detecao.variantes, ou o nome do perfil sem variantes)`);
    if (!cmds || typeof cmds !== 'object' || Array.isArray(cmds)) { r.push(`comandos.${variante}: devia ser um objeto { ${COMANDOS.join(', ')} }`); continue; }
    for (const [k, v] of Object.entries(cmds)) {
      const c = `comandos.${variante}.${k}`;
      if (!COMANDOS.includes(k)) r.push(`${c}: não é um comando conhecido. Correção: use ${COMANDOS.join(', ')}`);
      else if (!(v === null || textoOuLista(v) || (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length && Object.entries(v).every(([so, x]) => ['posix', 'windows'].includes(so) && textoOuLista(x))))) {
        r.push(`${c}: devia ser texto, lista de textos, { posix, windows } ou null (por preencher)`);
      }
    }
  }
  for (const [k, v] of Object.entries(perfil.env ?? {})) if (typeof v !== 'string') r.push(`env.${k}: devia ser texto`);
  return r;
}

// Os marcadores `{…}` de um texto (fora de `${…}` do shell): → ['comandos.testar', …]
export const marcadoresDe = (texto) => [...texto.matchAll(/(?<!\$)\{([A-Za-z_][\w.-]*)\}/g)].map((m) => m[1]);

// P19c: um perfil base do catálogo inteiro (a pasta): o esquema, os ganchos, os comandos, os formatos que compilam, o suites.json e o
// mapa-suites.json presentes e JSON, e cada marcador num deles = {comandos.<comando>} declarado (mesmo null) em todas as variantes.
// → o perfil; erro = ErroConfig com uma linha por problema.
export function validarPerfilBase(pasta) {
  const perfil = validarPerfilStack(lerJson(join(pasta, 'perfil.json'), 'perfil.json'));
  const r = [];
  for (const [nome, d] of Object.entries(perfil.formatos ?? {})) {
    try {
      compilarFormato(nome, d);
    } catch (e) {
      r.push(`formatos.${nome}: ${e.message.split('\n')[0]}`);
    }
  }
  const variantes = variantesDoPerfil(perfil);
  for (const campo of ['suites', 'mapa']) {
    let texto;
    try {
      texto = readFileSync(join(pasta, perfil[campo]), 'utf8');
      JSON.parse(texto);
    } catch (e) {
      r.push(`${perfil[campo]}: ${existsSync(join(pasta, perfil[campo])) ? `não é JSON (${e.message})` : 'em falta'}`);
      continue;
    }
    // P19c-2 (E4): o formato de cada suíte do modelo (também os por variante e por conteúdo) é do núcleo ou declarado no perfil
    const fmt = (f, onde) => { if (f !== undefined && !['codigo', 'tap'].includes(f) && !Object.hasOwn(perfil.formatos ?? {}, f)) r.push(`${perfil[campo]}: ${onde}: o formato «${f}» não é codigo nem tap nem está em formatos do perfil`); };
    for (const s of campo === 'suites' ? JSON.parse(texto).suites ?? [] : []) {
      fmt(s.formato, `suite ${s.nome}`);
      for (const [v, f] of Object.entries(s.formato_por_variante ?? {})) {
        if (!variantes.includes(v)) r.push(`${perfil[campo]}: suite ${s.nome}: formato_por_variante.${v} não é uma variante do perfil (${variantes.join(', ')})`);
        fmt(f, `suite ${s.nome}: formato_por_variante.${v}`);
      }
      for (const [i, x] of (s.formato_por_conteudo ?? []).entries()) {
        try { if (typeof x?.ficheiro !== 'string' || !x.ficheiro) throw new Error('sem ficheiro'); new RegExp(x.expressao, 'm'); } catch (e) { r.push(`${perfil[campo]}: suite ${s.nome}: formato_por_conteudo[${i}]: ${e.message} (é { ficheiro, expressao, formato })`); }
        fmt(x?.formato, `suite ${s.nome}: formato_por_conteudo[${i}]`);
      }
    }
    for (const m of new Set(marcadoresDe(texto))) {
      const [prefixo, cmd, ...resto] = m.split('.');
      if (prefixo !== 'comandos' || !COMANDOS.includes(cmd) || resto.length) r.push(`${perfil[campo]}: marcador {${m}} desconhecido. Correção: use {comandos.<${COMANDOS.join('|')}>}`);
      else for (const v of variantes) if (!(cmd in (perfil.comandos?.[v] ?? {}))) r.push(`${perfil[campo]}: {${m}} sem comandos.${v}.${cmd} no perfil. Correção: declare-o (null = por preencher)`);
    }
  }
  if (r.length) throw new ErroConfig(r.map((x) => `${perfil.nome}: ${x}`).join('\n'));
  return perfil;
}

export const PAPEIS_MODELO = Object.freeze(Object.keys(ESQUEMA_CONFIG.properties.modelos.properties));
export const ROTAS_MODELO = Object.freeze(Object.keys(ESQUEMA_CONFIG.properties.modelos_por_rota.properties.implementador.properties));

// Devolve o modelo configurado em modelos_por_rota.<papel>.<rota> com fallback para modelos.<papel> (ou null).
export function modeloParaRota(config, papel, rota) {
  if (typeof papel !== 'string' || !PAPEIS_MODELO.includes(papel)) {
    throw new ErroConfig(`modelos_por_rota: papel inválido «${String(papel)}». Correção: use um de ${PAPEIS_MODELO.join(', ')}.`);
  }
  if (typeof rota !== 'string' || !ROTAS_MODELO.includes(rota)) {
    throw new ErroConfig(`modelos_por_rota: rota inválida «${String(rota)}». Correção: use uma de ${ROTAS_MODELO.join(', ')}.`);
  }
  return config?.modelos_por_rota?.[papel]?.[rota] ?? config?.modelos?.[papel] ?? null;
}

export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd();
  let modeloPara = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else if (
      argv[i] === '--modelo-para' &&
      argv[i + 1] !== undefined &&
      argv[i + 2] !== undefined &&
      !argv[i + 1].startsWith('--') &&
      !argv[i + 2].startsWith('--')
    ) {
      modeloPara = [argv[++i], argv[++i]];
    } else {
      erro(`uso: config.mjs [--raiz <dir>] [--modelo-para <papel> <rota>]\nargumento desconhecido ou sem valor: ${argv[i]}\n`);
      return 2;
    }
  }
  try {
    const config = lerConfig(raiz);
    if (modeloPara) {
      const modelo = modeloParaRota(config, modeloPara[0], modeloPara[1]);
      escrever((modelo ?? '') + '\n');
    } else {
      escrever(JSON.stringify(config, null, 2) + '\n');
    }
    return 0;
  } catch (e) {
    if (!(e instanceof ErroConfig)) throw e;
    erro(e.message + '\n');
    return 1;
  }
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
