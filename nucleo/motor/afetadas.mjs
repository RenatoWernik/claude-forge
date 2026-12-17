#!/usr/bin/env node
// Suítes afetadas por um diff (pacote P05; porta do afetadas.mjs do projeto anterior em versão anterior, generalizada pela ADR-0004). Só biblioteca padrão.
//   const ctx = await preparar(raiz); afetadas(ficheiros, ctx) → { suites, porque }
// O manifesto (suites.json) e o mapa (mapa-suites.json) vêm dos caminhos do forge.config.json. `ficheiros` são os do `git diff --name-only`.
// O desenho é conservador: um mapa fino falha em silêncio, um largo só custa tempo. O núcleo só conhece grupos, «sempre», catálogos,
// documentos e pastas neutras; o que é de uma linguagem (que bloco corre um teste, quem o importa) é do SELETOR do perfil de stack
// (`seletor` no mapa, um gancho do perfil). Regras, por esta ordem, para cada ficheiro do diff:
//   0. as suítes sem `grupo` e as do `sempre` entram em todas as seleções; um diff vazio dá só essas;
//   1. um ficheiro de CATÁLOGO (`catalogos` do mapa) dá ainda as suítes dos testes que o leem, de qualquer grupo (projeto anterior #448);
//   2. o seletor do perfil, quando conhece o ficheiro, dá as suítes finas (ex.: o bloco de testes do ficheiro e os dos testes que o importam);
//   3. senão, um ficheiro dentro da `raiz` de um grupo dá todas as suítes desse grupo;
//   4. um ficheiro de uma pasta `neutros` (ex.: forge/) só dá as suítes sem grupo; o registo de entrega do implementador (`<entrega_e2e.pasta>/<ticket>.json`
//      do forge.config.json, com `entrega_e2e.ligado`) também: é obrigatório em todo o ticket e não é código do projeto (projeto anterior #744: só ele ligava TODAS
//      as suítes; 5 corridas de um diff só de scripts + o registo, ~1 300 min de CI). Outro ficheiro nessa pasta (aninhado, não .json) segue as regras;
//   5. um DOCUMENTO (`documentos`: pastas e ficheiros) dá as suítes dos ficheiros que o nomeiam (projeto anterior #478);
//   6. qualquer outro ficheiro dá TODAS as suítes.
//   node forge/motor/afetadas.mjs --base <ref> [--raiz <dir>]          diff contra `git merge-base HEAD <ref>`
//   node forge/motor/afetadas.mjs --ficheiros <a,b,...> [--raiz <dir>]  uma lista de ficheiros
// Imprime, por suíte, a regra e o ficheiro que a trouxeram. Saída: 0; 2 uso ou erro de leitura.
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lerConfig } from '../config.mjs';
import { exigirGanchos } from '../ganchos.mjs';
import { perfisDoProjeto, uniao } from '../perfis-stack.mjs';
import { ehPrincipal } from '../principal.mjs';

const json = (raiz, rel) => JSON.parse(readFileSync(join(raiz, rel), 'utf8'));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PADRAO_DOCS = { pastas: ['specs', 'docs'], ficheiros: ['GLOSSARY.md'] };

// Os caminhos de documentação que um texto nomeia, nas duas formas de os escrever: `"a" / "b"` (operador de caminhos) e `'a', 'b'` (join do node).
// Um nome nu (`"specs"`) só conta entre aspas (`ls-files", "specs"`); em prosa («os outros specs») não. Cada referência é um ficheiro
// ou uma pasta; quem a lê lê tudo o que está por baixo.
export function referenciasDeDocs(texto, documentos = PADRAO_DOCS) {
  const p = documentos.pastas.map(esc).join('|');
  const f = documentos.ficheiros.map(esc).join('|');
  const REF = new RegExp(`(?<![\\w.-])(?:(?:${p})(?:\\/[\\w.-]+)+\\/?|(?:${p})\\/${f ? `|${f}` : ''})`, 'g');
  // não conta quando outro pedaço de caminho vem a seguir (`join(RAIZ, 'specs', '031-z')`); uma opção (`"specs", "-z"`) não é um pedaço
  const NU = new RegExp(`["'](${p})["'](?!\\s*,\\s*["'][^-"'\\s])`, 'g');
  const refs = new Set();
  const comBarras = texto.replace(/(["'])\s*\/\s*(["'])/g, '/');
  for (const t of [comBarras, texto.replace(/(["'])\s*,\s*(["'])/g, '/')]) for (const m of t.matchAll(REF)) refs.add(m[0].replace(/\/$/, ''));
  for (const m of comBarras.matchAll(NU)) refs.add(m[1]); // o nome nu só onde as barras já juntaram os pedaços
  return refs;
}

// os sufixos de um caminho em fronteiras de pasta: «a/docs/x.md» → a/docs/x.md, docs/x.md, x.md
const sufixos = (f) => f.split('/').map((_, i, partes) => partes.slice(i).join('/'));

export function lerMapa(raiz, caminho) {
  const m = json(raiz, caminho);
  const erro = (t) => new Error(`${caminho}: ${t}`);
  if (m.versao !== 2) throw erro('versao 2 esperada');
  if (m.sempre !== undefined && !(m.sempre && typeof m.sempre === 'object' && !Array.isArray(m.sempre))) throw erro('sempre é { suíte: motivo }');
  if (!m.grupos || typeof m.grupos !== 'object' || Object.values(m.grupos).some((g) => typeof g?.raiz !== 'string' || !g.raiz)) throw erro('grupos é { grupo: { raiz: "pasta" } }');
  if (m.neutros !== undefined && !(Array.isArray(m.neutros) && m.neutros.every((n) => typeof n === 'string'))) throw erro('neutros é uma lista de pastas');
  const d = m.documentos ?? PADRAO_DOCS;
  if (!Array.isArray(d.pastas) || !Array.isArray(d.ficheiros)) throw erro('documentos é { pastas: [...], ficheiros: [...] }');
  for (const c of m.catalogos ?? []) {
    if (![c?.ficheiros, c?.leitores].every((l) => Array.isArray(l) && l.length && l.every((x) => typeof x === 'string'))) throw erro('catalogos é [{ ficheiros: [...], leitores: [...] }]');
  }
  if (m.seletor !== undefined && typeof m.seletor !== 'string') throw erro('seletor é o caminho de um módulo .mjs');
  exigirGanchos(m, 'mapa', caminho); // P19c: a lista fechada dos ganchos (ADR-0020)
  return { ...m, sempre: m.sempre ?? {}, neutros: m.neutros ?? [], documentos: d, catalogos: m.catalogos ?? [] };
}

// Lê a configuração, o manifesto, o mapa e o seletor do perfil (uma vez por corrida); o resultado vai para afetadas().
export async function preparar(raiz) {
  const config = lerConfig(raiz);
  const suites = json(raiz, config.manifesto.suites).suites;
  const mapa = lerMapa(raiz, config.manifesto.mapa);
  const nomes = new Set(suites.map((s) => s.nome));
  const desconhecidas = Object.keys(mapa.sempre).filter((n) => !nomes.has(n));
  if (desconhecidas.length) throw new Error(`mapa: sempre com suítes que não estão no manifesto: ${desconhecidas.join(', ')}`);
  const grupos = new Set(Object.keys(mapa.grupos));
  const semGrupoNoMapa = [...new Set(suites.map((s) => s.grupo).filter((g) => g && !grupos.has(g)))];
  if (semGrupoNoMapa.length) throw new Error(`mapa: grupos do manifesto sem raiz no mapa: ${semGrupoNoMapa.join(', ')}`);
  let seletor = null;
  if (mapa.seletor) {
    const mod = await import(pathToFileURL(resolve(raiz, mapa.seletor)).href);
    seletor = mod.criarSeletor({ raiz, suites, mapa });
    for (const c of mapa.catalogos) for (const t of c.leitores) seletor.validarLeitor?.(t);
  }
  const ignorar = new Set(['.git', '.forge', ...uniao(perfisDoProjeto(raiz, { config, validar: false }), (p) => p.detecao?.ignorar)]);
  return { raiz, suites, mapa, seletor, ignorar, registoEntrega: eRegistoDeEntrega(config.entrega_e2e) };
}

// projeto anterior #744: o registo de entrega (`<pasta>/<ticket>.json`, diretamente na pasta; a mesma forma do entrega-e2e.mjs) → (f) => bool; desligado, nenhum
export function eRegistoDeEntrega(cfg) {
  if (!cfg?.ligado) return () => false;
  const pasta = cfg.pasta.replaceAll('\\', '/').replace(/\/+$/, '');
  return (f) => posix.dirname(f) === pasta && f.endsWith('.json');
}

export function afetadas(ficheiros, { raiz, suites, mapa, seletor, ignorar = new Set(['.git', '.forge']), registoEntrega = () => false }) {
  const nomes = suites.map((s) => s.nome);
  const porque = {};
  const junta = (s, regra, ficheiro) => (porque[s.nome ?? s] ??= []).push({ regra, ficheiro });
  const doGrupo = (g) => suites.filter((s) => s.grupo === g);
  const grupoDe = (f) => Object.entries(mapa.grupos).find(([, g]) => f.startsWith(`${g.raiz.replace(/\/$/, '')}/`))?.[0];
  const eNeutro = (f) => mapa.neutros.some((n) => f.startsWith(n.endsWith('/') ? n : `${n}/`));
  const { pastas, ficheiros: docsSoltos } = mapa.documentos;
  const eDoc = (f) => sufixos(f).some((s) => docsSoltos.includes(s) || pastas.some((p) => s.startsWith(`${p}/`)));
  const alvo = ficheiros[0] ?? '(diff vazio)';
  for (const s of suites) if (!s.grupo) junta(s, 'sem grupo: corre sempre', alvo);
  for (const n of Object.keys(mapa.sempre)) junta(n, 'sempre', alvo);
  // as suítes de um ficheiro que LÊ outro: as que o seletor conhece, senão o grupo inteiro dele, senão (fora dos grupos) todas
  const doLeitor = (t) => seletor?.suitesDoLeitor(t) ?? (grupoDe(t) ? doGrupo(grupoDe(t)) : suites);
  // os ficheiros que nomeiam o documento `f`; a árvore lê-se uma vez, e só se o diff tiver documentação
  const eFicheiro = (rel) => {
    if (rel.split('/').some((seg) => ignorar.has(seg))) return false;
    try { return statSync(join(raiz, rel)).isFile(); } catch { return false; }
  };
  let refs;
  const leitoresDe = (f) => {
    const globs = seletor?.globsLeitores ?? Object.values(mapa.grupos).flatMap((g) => ['py', 'ts', 'tsx', 'mjs', 'js'].map((x) => `${g.raiz.replace(/\/$/, '')}/**/*.${x}`));
    refs ??= [...new Set(globs.flatMap((g) => globSync(g, { cwd: raiz }).map((x) => x.replaceAll('\\', '/'))))]
      .filter(eFicheiro)
      .sort()
      .map((rel) => [rel, referenciasDeDocs(readFileSync(join(raiz, rel), 'utf8'), mapa.documentos)])
      .filter(([, r]) => r.size);
    return refs.filter(([, r]) => sufixos(f).some((s) => [...r].some((x) => s === x || s.startsWith(`${x}/`)))).map(([rel]) => rel);
  };
  for (const f of ficheiros) for (const c of mapa.catalogos) if (c.ficheiros.includes(f)) for (const t of c.leitores) for (const s of doLeitor(t)) junta(s, `catálogo: lido por ${t}`, f);
  for (const f of ficheiros) {
    if (registoEntrega(f)) continue; // antes dos grupos: o registo é o mesmo dentro da raiz de um grupo
    const fino = seletor?.suitesDoFicheiro(f);
    const g = grupoDe(f);
    if (fino) for (const x of fino) junta(x.suite, x.regra, x.ficheiro);
    else if (g) for (const s of doGrupo(g)) junta(s, `grupo ${g}`, f);
    else if (eNeutro(f)) continue;
    else if (eDoc(f)) for (const l of leitoresDe(f)) for (const s of doLeitor(l)) junta(s, `documento: lido por ${l}`, f);
    else {
      for (const s of suites) junta(s, 'fora dos grupos, das pastas neutras e dos documentos', f);
      break;
    }
  }
  return { suites: nomes.filter((n) => porque[n]), porque };
}

// o diff contra `git merge-base HEAD <base>` e as suítes que ele afeta
export function diffDesde(base, raiz) {
  const g = (...a) => spawnSync('git', a, { cwd: raiz, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const mb = g('merge-base', 'HEAD', base);
  if (mb.status !== 0) throw new Error(`git merge-base HEAD ${base} falhou: ${mb.stderr.trim()}`);
  const d = g('diff', '--name-only', '--no-renames', '-z', mb.stdout.trim(), 'HEAD');
  if (d.status !== 0) throw new Error(`git diff falhou: ${d.stderr.trim()}`);
  return { base: mb.stdout.trim(), ficheiros: d.stdout.split('\0').filter(Boolean) };
}

// uma linha por suíte: a primeira razão e quantas mais há
export function linhas({ suites, porque }) {
  return suites.map((s) => {
    const [r, ...mais] = porque[s];
    return `${s}  ${r.regra}  ${r.ficheiro}${mais.length ? `  (+${mais.length})` : ''}`;
  });
}

export async function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd();
  let base = null;
  let lista = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else if (argv[i] === '--base' && argv[i + 1] && !argv[i + 1].startsWith('--')) base = argv[++i];
    else if (argv[i] === '--ficheiros' && argv[i + 1] !== undefined) lista = argv[++i].split(',').filter(Boolean);
    else {
      erro('uso: afetadas.mjs (--base <ref> | --ficheiros <a,b,...>) [--raiz <dir>]\n');
      return 2;
    }
  }
  if ((base === null) === (lista === null)) {
    erro('uso: afetadas.mjs (--base <ref> | --ficheiros <a,b,...>) [--raiz <dir>]\n');
    return 2;
  }
  try {
    const ctx = await preparar(raiz);
    const d = base !== null ? diffDesde(base, raiz) : { base: null, ficheiros: lista };
    const r = afetadas(d.ficheiros, ctx);
    for (const l of linhas(r)) escrever(l + '\n');
    escrever(`afetadas: ${r.suites.length} suítes, ${d.ficheiros.length} ficheiros${d.base ? ` no diff contra ${d.base.slice(0, 7)}` : ''}\n`);
    return 0;
  } catch (e) {
    erro(`afetadas: ${e.message.split('\n')[0]}\n`);
    return 2;
  }
}

if (ehPrincipal(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
