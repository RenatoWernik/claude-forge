// Detetor de stack (P19c, ADR-0020 decisão 4). Genérico: o conhecimento é o bloco `detecao` dos perfis do catálogo; aqui não há nomes de
// nenhuma stack. Síncrono e sem `await` no topo (o seam do forge init carrega-o por require).
//
//   detetar(raiz, { catalogos?, lerFicheiro? }) → [{ perfil, variante, pasta, evidencias, avisos }], ordenadas pela pasta e pelo perfil.
//
// - A árvore: `git ls-files --cached --others --exclude-standard` (respeita o .gitignore); fora de um repositório git, ou se o git falhar,
//   percorre o disco, com um aviso. Pastas até 4 níveis abaixo da raiz; `.git` e os `ignorar` dos perfis nunca entram.
// - Em cada pasta, os perfis cujos marcadores batem (globs relativos à pasta): `marcadores` (basta um), `todos` (têm de bater todos),
//   `contem` (um ficheiro cujo texto bate na expressão). A variante: a primeira, pela ordem do perfil, cujos marcadores ou `contem` batem
//   (várias → a primeira, com aviso); nenhuma → a última (a por omissão), com aviso quando ela declara marcadores. Sem `variantes`, a
//   variante é o nome do perfil.
// - No mesmo perfil ganha a pasta mais perto da raiz (workspaces). Entre perfis: por especificidade (n.º de marcadores que batem),
//   profundidade e nome; cai um candidato cujas evidências um aceite já reclamou. Sem nenhuma proposta, o `generico`.
// - Nunca lança nem escreve: um ficheiro ilegível, uma expressão inválida ou um perfil do catálogo inválido viram avisos.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CATALOGO_PADRAO = join(dirname(fileURLToPath(import.meta.url)), '..', 'perfis', 'stack');
export const PROFUNDIDADE = 4;
const MAX_LER = 1 << 20;
export const AVISO_GENERICO = 'o detetor não reconheceu nenhuma stack: perfil generico (comandos por preencher)';
export const AVISO_SEM_GIT = 'a pasta não é um repositório git (ou o git falhou): percorri o disco sem o .gitignore';

// glob relativo → expressão regular: `**/` = zero ou mais pastas, `*` e `?` sem atravessar `/`
export function globParaRegex(glob) {
  let s = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { s += '(?:.*/)?'; i += 2; } else { s += '.*'; i += 1; }
    } else if (c === '*') s += '[^/]*';
    else if (c === '?') s += '[^/]';
    else s += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${s}$`);
}

const ordem = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // por ponto de código: o mesmo em todas as máquinas
const pai = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
const juntar = (pasta, f) => (pasta === '.' ? f : `${pasta}/${f}`);
const dentroDe = (pasta, f) => pasta === '.' || f.startsWith(`${pasta}/`);
const antepassado = (a, b) => a !== b && (a === '.' || b.startsWith(`${a}/`));

function lerCatalogo(catalogos, avisos) {
  const perfis = new Map();
  for (const c of catalogos) {
    let nomes = [];
    try { nomes = existsSync(c) ? readdirSync(c).sort(ordem) : []; } catch { nomes = []; }
    for (const n of nomes) {
      const f = join(c, n, 'perfil.json');
      if (perfis.has(n) || !existsSync(f)) continue;
      try {
        const p = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
        if (p?.detecao && typeof p.detecao !== 'object') throw new Error('detecao não é um objeto');
        perfis.set(n, p);
      } catch (e) {
        avisos.push(`perfil ${n} do catálogo ilegível ou inválido (${e.message.split('\n')[0]}): não entrou na deteção`);
      }
    }
  }
  return perfis;
}

// sem nenhum `.git` na pasta nem acima dela, o git falharia: poupa o processo
function talvezGit(raiz) {
  for (let d = resolve(raiz); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return true;
    if (dirname(d) === d) return false;
  }
}

function listar(raiz, ignorar, avisos) {
  const r = talvezGit(raiz) ? spawnSync('git', ['-C', raiz, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true }) : null;
  let fs;
  if (r?.status === 0 && typeof r.stdout === 'string') fs = r.stdout.split('\0').filter(Boolean);
  else {
    avisos.push(AVISO_SEM_GIT);
    fs = [];
    const andar = (abs, rel, nivel) => {
      let es = [];
      try { es = readdirSync(abs, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const rr = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { if (nivel < PROFUNDIDADE && e.name !== '.git' && !ignorar.has(e.name)) andar(join(abs, e.name), rr, nivel + 1); }
        else if (e.isFile()) fs.push(rr);
      }
    };
    andar(raiz, '', 0);
  }
  return fs.filter((f) => {
    const partes = f.split('/');
    return partes.length <= PROFUNDIDADE + 1 && !partes.slice(0, -1).some((s) => s === '.git' || ignorar.has(s));
  });
}

// as pastas que os perfis mandam ignorar (dependências e saídas de build): as do catálogo do Forge e as dos perfis instalados em <repo>/forge/perfis/
export function pastasIgnoradas(repo) {
  const catalogos = [CATALOGO_PADRAO, ...(repo ? [join(repo, 'forge', 'perfis')] : [])];
  return new Set([...lerCatalogo(catalogos, []).values()].flatMap((p) => (Array.isArray(p.detecao?.ignorar) ? p.detecao.ignorar : [])));
}

export function detetar(raiz, opcoes = {}) {
  try {
    return detetarOuLancar(raiz, opcoes);
  } catch (e) {
    return [{ perfil: 'generico', variante: 'generico', pasta: '.', evidencias: [], avisos: [`o detetor falhou (${String(e?.message ?? e).split('\n')[0]})`, AVISO_GENERICO] }];
  }
}

function detetarOuLancar(raiz, { catalogos = [CATALOGO_PADRAO], lerFicheiro } = {}) {
  const globais = [];
  const perfis = lerCatalogo(catalogos, globais);
  const ignorar = new Set([...perfis.values()].flatMap((p) => (Array.isArray(p.detecao?.ignorar) ? p.detecao.ignorar : [])));
  const ficheiros = existsSync(raiz) ? listar(raiz, ignorar, globais) : [];
  const ler = lerFicheiro ?? ((f) => {
    const abs = join(raiz, f);
    if (statSync(abs).size > MAX_LER) throw new Error('maior do que 1 MB');
    return readFileSync(abs, 'utf8');
  });
  const pastas = new Set(['.']);
  for (const f of ficheiros) for (let p = pai(f); p !== '.'; p = pai(p)) pastas.add(p);
  const rel = (pasta) => ficheiros.filter((f) => dentroDe(pasta, f)).map((f) => (pasta === '.' ? f : f.slice(pasta.length + 1)));
  const regexes = new Map();
  const re = (g) => regexes.get(g) ?? regexes.set(g, globParaRegex(g)).get(g);
  const lidos = new Map();
  const avisosPorPasta = new Map();
  const avisa = (pasta, a) => { const l = avisosPorPasta.get(pasta) ?? []; if (!l.includes(a)) l.push(a); avisosPorPasta.set(pasta, l); };
  const conteudo = (f, pasta) => {
    if (!lidos.has(f)) {
      try { lidos.set(f, ler(f)); } catch { lidos.set(f, null); avisa(pasta, `ficheiro ilegível: ${f}`); }
    }
    return lidos.get(f);
  };
  // → os ficheiros (relativos à raiz) que batem num glob, na pasta
  const bate = (pasta, todosRel, g) => todosRel.filter((f) => re(g).test(f)).map((f) => juntar(pasta, f));
  const contemBate = (pasta, todosRel, lista, perfil) => {
    const ev = [];
    for (const c of lista ?? []) {
      let rx;
      try { rx = new RegExp(c.expressao, 'm'); } catch (e) { avisa(pasta, `expressão inválida no perfil ${perfil} (${c.expressao}): ${e.message}`); return null; }
      const hit = bate(pasta, todosRel, c.ficheiro).find((f) => { const t = conteudo(f, pasta); return t !== null && rx.test(t); });
      if (!hit) return null;
      ev.push(hit);
    }
    return ev;
  };

  const candidatos = [];
  for (const pasta of [...pastas].sort(ordem)) {
    const todosRel = rel(pasta);
    for (const [nome, p] of perfis) {
      const d = p.detecao;
      if (!d || typeof d !== 'object') continue;
      const marc = (d.marcadores ?? []).map((g) => bate(pasta, todosRel, g));
      const todos = (d.todos ?? []).map((g) => bate(pasta, todosRel, g));
      if (!marc.length && !todos.length) continue;
      if (marc.length && !marc.some((x) => x.length)) continue;
      if (todos.some((x) => !x.length)) continue;
      const evC = d.contem?.length ? contemBate(pasta, todosRel, d.contem, nome) : [];
      if (evC === null) continue;
      candidatos.push({ nome, p, pasta, especificidade: marc.filter((x) => x.length).length + todos.length, evidencias: [...new Set([...marc.flat(), ...todos.flat(), ...evC])], todosRel });
    }
  }
  // no mesmo perfil, a pasta mais perto da raiz
  const semFilhos = candidatos.filter((c) => !candidatos.some((o) => o.nome === c.nome && antepassado(o.pasta, c.pasta)));
  const prof = (p) => (p === '.' ? 0 : p.split('/').length);
  semFilhos.sort((a, b) => b.especificidade - a.especificidade || prof(a.pasta) - prof(b.pasta) || ordem(a.pasta, b.pasta) || ordem(a.nome, b.nome));
  const reclamados = new Set();
  const aceites = [];
  for (const c of semFilhos) {
    if (c.evidencias.some((e) => reclamados.has(e))) continue;
    c.evidencias.forEach((e) => reclamados.add(e));
    aceites.push(c);
  }

  const propostas = aceites.map((c) => {
    const vs = Array.isArray(c.p.detecao.variantes) ? c.p.detecao.variantes : [];
    let variante = c.nome;
    let evV = [];
    if (vs.length) {
      const batem = [];
      for (const v of vs) {
        const evM = (v.marcadores ?? []).flatMap((g) => bate(c.pasta, c.todosRel, g));
        const evC = v.contem?.length ? contemBate(c.pasta, c.todosRel, v.contem, c.nome) : null;
        if (evM.length || evC?.length) batem.push({ nome: v.nome, ev: [...new Set([...evM, ...(evC ?? [])])] });
      }
      if (batem.length) {
        variante = batem[0].nome;
        evV = batem[0].ev;
        if (batem.length > 1) {
          const rel1 = (e) => (c.pasta === '.' ? e : e.slice(c.pasta.length + 1));
          avisa(c.pasta, `os marcadores de várias variantes batem em ${c.pasta} (${batem.map((b) => `${b.nome}: ${b.ev.map(rel1).join(', ')}`).join('; ')}): escolhi ${variante}`);
        }
      } else {
        const omissao = vs.at(-1);
        variante = omissao.nome;
        if (omissao.marcadores?.length) avisa(c.pasta, `nenhum marcador de variante em ${c.pasta} (${omissao.marcadores.join(', ')}): variante ${variante} por omissão`);
      }
    }
    return { perfil: c.nome, variante, pasta: c.pasta, evidencias: [...new Set([...c.evidencias, ...evV])].sort(ordem), avisos: [] };
  });
  for (const x of propostas) x.avisos = [...globais, ...(avisosPorPasta.get(x.pasta) ?? [])];
  propostas.sort((a, b) => ordem(a.pasta, b.pasta) || ordem(a.perfil, b.perfil));
  if (!propostas.length) return [{ perfil: 'generico', variante: 'generico', pasta: '.', evidencias: [], avisos: [...globais, AVISO_GENERICO] }];
  return propostas;
}
