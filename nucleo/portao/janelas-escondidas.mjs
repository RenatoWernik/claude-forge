#!/usr/bin/env node
// Checagem: nenhum processo filho abre uma janela de consola (#6). No Windows, um filho lançado sem esconder a janela, a partir de um processo
// destacado (o motor do executor, um hook), abre uma consola à frente de quem usa a máquina. Varre o código e falha em qualquer lançamento sem a opção.
// O núcleo conhece só o runtime do Forge (a exceção da ADR-0020): windowsHide: true em spawn/spawnSync/exec/execSync/execFile/execFileSync/fork
// (importados, por espaço de nomes, por require desestruturado ou direto, por import() dinâmico, e em promisify).
// O resto é da stack (ADR-0020): cada perfil instalado declara no campo `janelas` do perfil.json as pastas que a varredura salta (`ignorar`) e as
// linguagens que lançam processos (`linguagens`: ficheiros, comentário de linha, aspas triplas, as chamadas que aceitam a opção, as que nunca a
// aceitam, a prova da opção e a dica da mensagem). Sem perfil, só o runtime do Forge se varre.
// Os testes contam como código: lançam git, node e gh a partir do motor destacado e correm com `node --test <ficheiro>`, sem pré-carregamento.
// Os comentários, os textos e as regex não contam (um `-e` com código dentro de um texto vê-se à parte: escreva-o com a opção também).
// Desvio consciente: um comentário `janela-visivel-ok: <motivo>` na linha da chamada ou na de cima.
//   node forge/portao/janelas-escondidas.mjs [--raiz <dir>] [<pasta> ...]   (sem pastas: a raiz inteira)
// Saída: 0 nenhum achado; 1 achados (um por linha: ficheiro:linha  chamada); 2 uso errado ou dados de um perfil inválidos.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { janelasDoProjeto } from './fasquias.mjs';
import { ehPrincipal } from '../principal.mjs';

const FAMILIA = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
const OK = /janela-visivel-ok\s*:/;
const JS = { linha: '//', bloco: true, crase: true, regex: true, triplas: false };
const FICHEIROS_JS = /\.(?:mjs|cjs|js)$/;
const DICA_JS = 'windowsHide: true';
// Pastas que nenhuma stack varre: o repositório e o estado do Forge, e as saídas de build.
const IGNORA = ['.git', '.forge', 'dist', 'build'];

// Troca o interior de comentários, textos e regex por espaços (mesmo comprimento, quebras de linha mantidas). `lex`: o comentário de linha, e se a
// linguagem tem comentários de bloco /* */, textos entre crases, literais de regex e textos entre três aspas.
function mascarar(codigo, lex) {
  const o = codigo.split('');
  const apaga = (a, b) => { for (let k = a; k < b; k++) if (o[k] !== '\n') o[k] = ' '; };
  let i = 0, ultimo = '';
  while (i < codigo.length) {
    const c = codigo[i];
    if (codigo.startsWith(lex.linha, i)) { let j = codigo.indexOf('\n', i); if (j < 0) j = codigo.length; apaga(i, j); i = j; continue; }
    if (lex.bloco && c === '/' && codigo[i + 1] === '*') { let j = codigo.indexOf('*/', i + 2); j = j < 0 ? codigo.length : j + 2; apaga(i, j); i = j; continue; }
    if (c === '"' || c === "'" || (lex.crase && c === '`')) {
      const tri = lex.triplas && codigo.startsWith(c.repeat(3), i);
      const fecho = tri ? c.repeat(3) : c;
      let j = i + fecho.length;
      while (j < codigo.length && !codigo.startsWith(fecho, j)) {
        if (codigo[j] === '\\') j++;
        else if (!tri && codigo[j] === '\n' && c !== '`') break;
        j++;
      }
      apaga(i + fecho.length, Math.min(j, codigo.length)); i = j + fecho.length; ultimo = c; continue;
    }
    if (lex.regex && c === '/' && (ultimo === '' || '(,=:[!&|?{};+*%<>~^'.includes(ultimo))) { // literal de regex
      let j = i + 1, classe = false;
      while (j < codigo.length && codigo[j] !== '\n' && (classe || codigo[j] !== '/')) { if (codigo[j] === '\\') j++; else if (codigo[j] === '[') classe = true; else if (codigo[j] === ']') classe = false; j++; }
      if (codigo[j] === '/') { apaga(i + 1, j); i = j + 1; ultimo = '/'; continue; }
    }
    if (!/\s/.test(c)) ultimo = c;
    i++;
  }
  return o.join('');
}

// Texto entre os parênteses da chamada que abre em `abre` (índice do "(") no texto mascarado.
function argumentos(m, abre) {
  let n = 0;
  for (let k = abre; k < m.length; k++) {
    if (m[k] === '(') n++;
    else if (m[k] === ')' && --n === 0) return m.slice(abre + 1, k);
  }
  return m.slice(abre + 1);
}

function chamadasJs(codigo, m) {
  const nomes = new Set(); // nomes locais de uma função da família
  const espacos = new Set(); // nomes locais do módulo inteiro
  const MOD = "['\"](?:node:)?child_process['\"]";
  const DE = `(?:require\\(\\s*${MOD}\\s*\\)|(?:await\\s+)?import\\(\\s*${MOD}\\s*\\))`;
  const desestrutura = (lista, separador) => { for (const p of lista.split(',')) { const [a, b] = p.trim().split(separador); if (FAMILIA.includes(a)) nomes.add((b || a).trim()); } };
  for (const r of codigo.matchAll(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*${MOD}`, 'g'))) desestrutura(r[1], /\s+as\s+/);
  for (const r of codigo.matchAll(new RegExp(`import\\s+(?:\\*\\s+as\\s+)?(\\w+)\\s+from\\s*${MOD}`, 'g'))) espacos.add(r[1]);
  for (const r of codigo.matchAll(new RegExp(`(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*${DE}`, 'g'))) desestrutura(r[1], /\s*:\s*/);
  for (const r of codigo.matchAll(new RegExp(`(?:const|let|var)\\s+(\\w+)\\s*=\\s*${DE}`, 'g'))) espacos.add(r[1]);
  const achados = [];
  const ve = (re, nome, tipo) => { for (const r of m.matchAll(re)) achados.push({ indice: r.index, chamada: nome(r), abre: r.index + r[0].length - 1, tipo }); };
  for (const local of nomes) ve(new RegExp(`(?<![\\w$.])${local}\\s*\\(`, 'g'), () => local, 'chamada');
  for (const e of espacos) ve(new RegExp(`(?<![\\w$.])${e}\\.(${FAMILIA.join('|')})\\s*\\(`, 'g'), (r) => `${e}.${r[1]}`, 'chamada');
  // sem nome: require('child_process').spawnSync(...) e (await import('child_process')).spawnSync(...); o nome do módulo lê-se no código (mascarado, é só espaços)
  for (const r of m.matchAll(new RegExp(`(?:require|import)\\(\\s*['"][^'"\\n]*['"]\\s*\\)\\)?\\s*\\.(${FAMILIA.join('|')})\\s*\\(`, 'g'))) {
    if (new RegExp(MOD).test(codigo.slice(r.index, r.index + r[0].length))) achados.push({ indice: r.index, chamada: `child_process.${r[1]}`, abre: r.index + r[0].length - 1, tipo: 'chamada' });
  }
  for (const local of nomes) ve(new RegExp(`promisify\\s*\\(\\s*${local}\\s*\\)`, 'g'), () => `promisify(${local})`, 'promisify');
  for (const e of espacos) ve(new RegExp(`promisify\\s*\\(\\s*${e}\\.(?:${FAMILIA.join('|')})\\s*\\)`, 'g'), () => `promisify(${e}.…)`, 'promisify');
  return achados;
}

// Uma linguagem de um perfil (campo `janelas.linguagens[i]`) → { ficheiros, lex, chamadas, nunca, escondida, dica } com as expressões compiladas.
// Dados inválidos lançam com o perfil, a linguagem e o campo.
const compiladas = new Map();
export function compilaLinguagem(l, perfil = '?') {
  const k = JSON.stringify([perfil, l]);
  if (compiladas.has(k)) return compiladas.get(k);
  const onde = `perfil ${perfil}: janelas.linguagens «${l?.nome ?? '?'}»`;
  const texto = (campo, obrigatorio = true) => {
    const v = l?.[campo];
    if (v === undefined && !obrigatorio) return null;
    if (typeof v !== 'string' || !v) throw new Error(`${onde}: «${campo}» tem de ser um texto não vazio`);
    return v;
  };
  const re = (campo, flags, obrigatorio) => {
    const s = texto(campo, obrigatorio);
    if (s === null) return null;
    try { return new RegExp(s, flags); } catch (e) { throw new Error(`${onde}: «${campo}» não é uma expressão regular válida (${e.message})`); }
  };
  const r = {
    ficheiros: re('ficheiros', ''),
    lex: { linha: texto('comentario'), bloco: false, crase: false, regex: false, triplas: l.aspas_triplas === true },
    chamadas: re('chamadas', 'g'),
    nunca: re('nunca', 'g', false),
    escondida: re('escondida', ''),
    dica: texto('dica'),
  };
  compiladas.set(k, r);
  return r;
}

function chamadasDaLinguagem(m, l) {
  const achados = [];
  for (const [re, tipo] of [[l.chamadas, 'chamada'], [l.nunca, 'nunca']]) {
    if (!re) continue;
    for (const r of m.matchAll(re)) achados.push({ indice: r.index, chamada: r[1] ?? r[0].replace(/\s*\($/, ''), abre: r.index + r[0].length - 1, tipo });
  }
  return achados;
}

/** Lançamentos sem a janela escondida num trecho de código → [{ linha, chamada }]. `linguagem`: 'js' (o runtime do Forge) ou uma entrada de
 *  `janelas.linguagens` de um perfil (crua ou já compilada por compilaLinguagem). */
export function achados(codigo, linguagem = 'js') {
  const l = linguagem === 'js' ? null : linguagem.lex ? linguagem : compilaLinguagem(linguagem);
  const m = mascarar(codigo, l ? l.lex : JS);
  const linhas = codigo.split('\n');
  const fora = [];
  for (const c of l ? chamadasDaLinguagem(m, l) : chamadasJs(codigo, m)) {
    const linha = codigo.slice(0, c.indice).split('\n').length;
    if (OK.test(linhas[linha - 1] || '') || OK.test(linhas[linha - 2] || '')) continue;
    const args = c.tipo === 'chamada' ? argumentos(m, c.abre) : '';
    const escondida = c.tipo === 'chamada' && (l ? l.escondida.test(args) : /\bwindowsHide\b(?!\s*:\s*false)/.test(args));
    if (!escondida) fora.push({ linha, chamada: c.chamada });
  }
  return fora;
}

function* ficheiros(pasta, ignora, linguagens) {
  const s = statSync(pasta, { throwIfNoEntry: false });
  if (s?.isFile()) {
    const nome = pasta.split(sep).join('/');
    if (FICHEIROS_JS.test(nome)) yield { f: pasta, l: null };
    else { const l = linguagens.find((x) => x.ficheiros.test(nome)); if (l) yield { f: pasta, l }; }
    return;
  }
  let nomes;
  try { nomes = readdirSync(pasta); } catch { return; }
  for (const n of nomes.sort()) if (!ignora.has(n)) yield* ficheiros(join(pasta, n), ignora, linguagens);
}

/** Varre as pastas (relativas à raiz; por omissão a raiz inteira) → { ficheiros, achados: [{ ficheiro, linha, chamada, dica }] }.
 *  `janelas`: os dados dos perfis ([{ perfil, ignorar, linguagens }]); por omissão os dos perfis instalados no projeto (forge.config.json). */
export function varrer(raiz, pastas = ['.'], janelas = janelasDoProjeto(raiz)) {
  const ignora = new Set(IGNORA), linguagens = [];
  for (const j of janelas) {
    if (j.ignorar !== undefined && (!Array.isArray(j.ignorar) || j.ignorar.some((n) => typeof n !== 'string' || !n))) throw new Error(`perfil ${j.perfil ?? '?'}: janelas.ignorar tem de ser uma lista de nomes de pastas`);
    if (j.linguagens !== undefined && !Array.isArray(j.linguagens)) throw new Error(`perfil ${j.perfil ?? '?'}: janelas.linguagens tem de ser uma lista`);
    for (const n of j.ignorar ?? []) ignora.add(n);
    for (const l of j.linguagens ?? []) linguagens.push(compilaLinguagem(l, j.perfil));
  }
  const r = { ficheiros: 0, achados: [] };
  for (const p of pastas) for (const { f, l } of ficheiros(resolve(raiz, p), ignora, linguagens)) {
    r.ficheiros++;
    for (const a of achados(readFileSync(f, 'utf8'), l ?? 'js')) r.achados.push({ ficheiro: relative(raiz, f).split(sep).join('/'), ...a, dica: l ? l.dica : DICA_JS });
  }
  return r;
}

export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd();
  const pastas = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else if (argv[i].startsWith('-')) { erro(`uso: janelas-escondidas.mjs [--raiz <dir>] [<pasta> ...]\nargumento desconhecido: ${argv[i]}\n`); return 2; }
    else pastas.push(argv[i]);
  }
  let r;
  try { r = varrer(raiz, pastas.length ? pastas : ['.']); } catch (e) { erro(`janelas-escondidas: ${e.message}\n`); return 2; }
  for (const a of r.achados) escrever(`${a.ficheiro}:${a.linha}  ${a.chamada}  sem janela escondida: junte ${a.dica}\n`);
  escrever(`janelas-escondidas: ${r.ficheiros} ficheiros varridos, ${r.achados.length} achados\n`);
  return r.achados.length ? 1 : 0;
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
