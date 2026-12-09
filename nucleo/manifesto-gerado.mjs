// O manifesto das suítes e o mapa gerados pelo forge init a partir dos modelos dos perfis de stack (P19c-2, ADR-0020; decisões E2–E4 de 09/12).
// Cada entrada { perfil, pasta, variante } do perfil_stack dá as suítes do modelo do perfil (`suites` do perfil.json) com:
//   - os {comandos.<x>} resolvidos pela variante (comandos.<variante>.<x>): um valor que é só o marcador fica com o comando (texto, lista ou null);
//     { posix, windows } → posix (a CI é Linux, ADR-0007); null → `comando: null` + `por_preencher: true` (o executor sai 2 com a correção);
//   - o formato pela variante (`formato_por_variante`), depois pelo conteúdo de um ficheiro da pasta (`formato_por_conteudo`: [{ ficheiro, expressao,
//     formato }], o 1.º que bate), senão `formato` (dados do perfil; o núcleo não nomeia ferramentas);
//   - fora da raiz: nome `<pasta com / → ->-<suíte>`, grupo `<pasta com / → ->` (o «principal» do modelo) ou `<pasta>-<grupo>`, `pasta` = o cwd da suíte;
//     no mapa, os grupos com o mesmo nome novo e a raiz dentro da pasta.
// O `prepara` é o do modelo resolvido: na raiz, o comando; com pastas, uma lista [{ pasta, comando }] (as entradas sem instalar ficam de fora).
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

export class ErroGeracao extends Error {}

export const slugDaPasta = (p) => p.replace(/[\\/]+/g, '-');
// a variante de uma entrada: a configurada; senão a por omissão do detetor (a última das `variantes`) ou o nome do perfil sem variantes
export const varianteDe = (perfil, v) => v ?? (perfil.detecao?.variantes?.length ? perfil.detecao.variantes.at(-1).nome : perfil.nome);

const paraManifesto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v.posix ?? null : v);
const MARCADOR_SO = /^\{comandos\.([a-z_]+)\}$/;
const MARCADOR = /(?<!\$)\{comandos\.([a-z_]+)\}/g;

// os {comandos.x} de um valor do modelo → o valor com os comandos da variante
export function resolver(valor, comandos, onde) {
  if (typeof valor === 'string') {
    const so = MARCADOR_SO.exec(valor);
    if (so) {
      if (!(so[1] in comandos)) throw new ErroGeracao(`${onde}: {comandos.${so[1]}} sem esse comando na variante. Correção: declare-o no perfil (null = por preencher)`);
      return paraManifesto(comandos[so[1]]);
    }
    return valor.replace(MARCADOR, (_, k) => {
      const c = paraManifesto(comandos[k]);
      if (typeof c !== 'string') throw new ErroGeracao(`${onde}: {comandos.${k}} dentro de um texto maior tem de ser um comando em texto (é ${JSON.stringify(c)}). Correção: ponha o marcador sozinho no campo`);
      return c;
    });
  }
  if (Array.isArray(valor)) return valor.map((x, i) => resolver(x, comandos, `${onde}[${i}]`));
  if (valor && typeof valor === 'object') return Object.fromEntries(Object.entries(valor).map(([k, x]) => [k, resolver(x, comandos, `${onde}.${k}`)]));
  return valor;
}

function formatoDe(s, variante, lerDaPasta) {
  if (s.formato_por_variante?.[variante]) return s.formato_por_variante[variante];
  for (const r of s.formato_por_conteudo ?? []) {
    const t = lerDaPasta(r.ficheiro);
    if (t !== null && new RegExp(r.expressao, 'm').test(t)) return r.formato;
  }
  return s.formato;
}

// entradas: [{ perfil, pasta, variante }]; perfilDe(nome) → { dir, perfil } (a pasta do perfil no catálogo ou instalado); raiz: o projeto (os ficheiros
// do `formato_por_conteudo`). → { suites, mapa } (os objetos JSON a escrever).
export function gerarManifesto(entradas, perfilDe, { raiz } = {}) {
  // um perfil sem o modelo (fora do catálogo: o validarPerfilBase exige-o lá) não dá suítes nem grupos; um modelo que não é JSON é erro
  const ler = (f, nome) => {
    if (!existsSync(f)) return {};
    try { return JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new ErroGeracao(`${nome}: não é JSON (${e.message})`); }
  };
  let topo = null;
  const suites = [], grupos = {}, sempre = {}, prepara = [], nomes = new Set();
  for (const e of entradas) {
    const { dir, perfil } = perfilDe(e.perfil);
    const variante = varianteDe(perfil, e.variante), comandos = perfil.comandos?.[variante] ?? {};
    const raizE = (e.pasta ?? '.') === '.', slug = slugDaPasta(e.pasta ?? '.');
    const modelo = ler(join(dir, perfil.suites), `forge/perfis/${perfil.nome}/${perfil.suites}`), mapa = ler(join(dir, perfil.mapa), `forge/perfis/${perfil.nome}/${perfil.mapa}`);
    const grupo = (g) => (g === undefined || raizE ? g : g === 'principal' ? slug : `${slug}-${g}`);
    const nome = (n) => (raizE ? n : `${slug}-${n}`);
    const lerDaPasta = (f) => { try { return readFileSync(join(raiz ?? '.', e.pasta ?? '.', f), 'utf8'); } catch { return null; } };
    // os campos de topo de todos os modelos juntos: números → o maior; objetos (env, ci_preparacoes) → as chaves de todos; listas → a união; o mesmo
    // campo com outro valor em dois perfis (um gancho, uma chave de env) é erro com a correção, nunca um que se perde em silêncio
    topo ??= {};
    for (const [k, v] of Object.entries(modelo)) {
      if (['suites', 'prepara'].includes(k)) continue;
      const a = topo[k], conflito = () => new ErroGeracao(`${k} dos modelos de suítes de dois perfis com valores diferentes (o último: ${perfil.nome}). Correção: deixe-o igual nos dois ou só num`);
      if (a === undefined) topo[k] = structuredClone(v);
      else if (typeof a === 'number' && typeof v === 'number') topo[k] = Math.max(a, v);
      else if (Array.isArray(a) && Array.isArray(v)) topo[k] = [...new Set([...a, ...v].map((x) => JSON.stringify(x)))].map((x) => JSON.parse(x));
      else if (a && v && typeof a === 'object' && typeof v === 'object') {
        for (const [kk, vv] of Object.entries(v)) {
          if (a[kk] !== undefined && JSON.stringify(a[kk]) !== JSON.stringify(vv)) throw conflito();
          a[kk] = vv;
        }
      } else if (JSON.stringify(a) !== JSON.stringify(v)) throw conflito();
    }
    if (modelo.prepara !== undefined) {
      const c = resolver(modelo.prepara, comandos, `${perfil.nome}: prepara`);
      if (c !== null && c !== '' && !(Array.isArray(c) && !c.length)) prepara.push({ pasta: e.pasta ?? '.', comando: c });
    }
    for (const s0 of modelo.suites ?? []) {
      const { formato_por_variante: _v, formato_por_conteudo: _c, ...s } = s0;
      // fora da raiz só se gera a suíte `comando` (corre com cwd = a pasta); os globs (ficheiros, ci_alvos, …) são da raiz e não se re-enraízam
      const globais = ['ficheiros', 'sensivel_ao_tempo', 'exclusiva', 'ci_alvos'].filter((k) => s0[k] !== undefined);
      if (!raizE && (s0.tipo !== 'comando' || globais.length)) {
        throw new ErroGeracao(`${perfil.nome}: suite ${s0.nome} (${s0.tipo !== 'comando' ? `tipo ${s0.tipo}` : globais.join(', ')}) não se gera numa subpasta (${e.pasta}): os globs são relativos à raiz. Correção: ponha o perfil na raiz ou escreva essa suíte à mão no manifesto`);
      }
      const formato = formatoDe(s0, variante, lerDaPasta);
      const r = { ...resolver(s, comandos, `${perfil.nome}: suite ${s0.nome}`), nome: nome(s0.nome), ...(formato !== undefined && { formato }) };
      if (s0.grupo !== undefined) r.grupo = grupo(s0.grupo);
      if (!raizE) r.pasta = e.pasta;
      if (r.comando === null) r.por_preencher = true;
      if (nomes.has(r.nome)) throw new ErroGeracao(`suite ${r.nome} repetida (duas entradas da configuração dão o mesmo nome). Correção: use pastas diferentes`);
      nomes.add(r.nome);
      suites.push(r);
    }
    for (const [g, d] of Object.entries(mapa.grupos ?? {})) grupos[grupo(g)] = { ...d, raiz: raizE ? d.raiz : posix.join(e.pasta, d.raiz) };
    for (const [n, motivo] of Object.entries(mapa.sempre ?? {})) sempre[nome(n)] = motivo;
  }
  const preparaFinal = prepara.length === 0 ? undefined : prepara.length === 1 && prepara[0].pasta === '.' ? prepara[0].comando : prepara;
  return {
    suites: { ...topo, ...(preparaFinal !== undefined && { prepara: preparaFinal }), suites },
    mapa: { versao: 2, grupos, sempre },
  };
}
