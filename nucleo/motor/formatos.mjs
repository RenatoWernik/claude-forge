// Formatos de resultado (P19a, ADR-0020 decisão 3). O núcleo conhece `codigo` (só o código de saída), `tap` e `resumo`; cada formato `resumo` declara-se
// no campo `formatos` do perfil de stack instalado (forge/perfis/<perfil_stack>/perfil.json), por nome:
//   { "tipo": "resumo", "modo": "ultima" | "soma" | "ocorrencias", "expressoes": ["…(?<passados>\\d+)…", …], "linha"?: "<regex das linhas candidatas>",
//     "falha_id"?: { "expressao": "…(?<id>…)…", "limpar"?: ["<regex>", …] }, "isolar"?: "<gancho .mjs>", "repetivel"?: bool, "relatorio"?: bool, "id_alvo"?: bool (o id de um vermelho é um alvo que corre sozinho),
//     "salto_plataforma"?: { … }, "verificado"?: bool }
// Grupos: passados, falhados, erros, saltados, total (passados = total − falhados − erros − saltados quando falta). Modos: `ultima` = a última linha que
// bate (ou a última das `linha`), `soma` = todas as que batem, `ocorrencias` = linhas contadas por classe (o grupo que participou).
// Regra contra o verde falso: uma saída que nenhuma expressão lê dá «contagens: não lidas» (pass, fail e skip a null → «erro» no executor), nunca «0 saltados».
// Só biblioteca padrão.
import { perfisDoProjeto, uniao } from '../perfis-stack.mjs';

export const NATIVOS = ['codigo', 'tap'];
export const GRUPOS = ['passados', 'falhados', 'erros', 'saltados', 'total'];
export const MODOS = ['ultima', 'soma', 'ocorrencias'];
export const NAO_LIDAS = 'contagens: não lidas';
export class ErroFormato extends Error {}

const CORRECAO = 'Correção: declare-o no campo `formatos` do perfil de stack como { "tipo": "resumo", "modo": "ultima|soma|ocorrencias", "expressoes": ["…(?<passados>\\\\d+)…"] }, ou use codigo ou tap';
const RELATIVO = /^(?![\\/])(?![A-Za-z]:)(?!(?:.*[\\/])?\.\.(?:[\\/]|$)).+\.mjs$/;
const gruposDe = (fonte) => [...fonte.matchAll(/\(\?<([A-Za-z_$][\w$]*)>/g)].map((m) => m[1]);

function regex(nome, campo, fonte, flags = '') {
  if (typeof fonte !== 'string' || !fonte) throw new ErroFormato(`formato ${nome}: ${campo} tem de ser uma expressão regular (texto). ${CORRECAO}`);
  try { return new RegExp(fonte, flags); } catch (e) { throw new ErroFormato(`formato ${nome}: ${campo} não é uma expressão regular válida (${e.message}). ${CORRECAO}`); }
}

// valida e compila uma declaração; o resultado guarda as expressões já compiladas e os atributos dos ganchos como booleanos
export function compilarFormato(nome, d) {
  const mau = (campo, problema) => new ErroFormato(`formato ${nome}: ${campo} ${problema}. ${CORRECAO}`);
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw mau('', 'tem de ser um objeto');
  if (d.tipo !== 'resumo') throw mau('tipo', `devia ser "resumo" (é ${JSON.stringify(d.tipo)}; codigo e tap são do núcleo e não se declaram)`);
  if (!MODOS.includes(d.modo)) throw mau('modo', `devia ser um de ${MODOS.join(', ')} (é ${JSON.stringify(d.modo)})`);
  if (!Array.isArray(d.expressoes) || !d.expressoes.length) throw mau('expressoes', 'tem de ser uma lista com pelo menos uma expressão');
  const expressoes = d.expressoes.map((x, i) => {
    const re = regex(nome, `expressoes[${i}]`, x), grupos = gruposDe(x);
    const fora = grupos.filter((g) => !GRUPOS.includes(g));
    if (fora.length) throw mau(`expressoes[${i}]`, `tem o grupo ${fora.join(', ')}, que não é um de ${GRUPOS.join(', ')}`);
    if (!grupos.length) throw mau(`expressoes[${i}]`, `não tem nenhum grupo nomeado (${GRUPOS.join(', ')})`);
    return re;
  });
  const linha = d.linha === undefined ? null : regex(nome, 'linha', d.linha);
  let falha = null;
  if (d.falha_id !== undefined) {
    const f = d.falha_id;
    if (!f || typeof f !== 'object' || !gruposDe(String(f.expressao ?? '')).includes('id')) throw mau('falha_id', 'tem de ser { "expressao": "…(?<id>…)…", "limpar"?: […] } com o grupo id');
    falha = { expressao: regex(nome, 'falha_id.expressao', f.expressao, 'gm'), linha: regex(nome, 'falha_id.expressao', f.expressao),
      limpar: (f.limpar ?? []).map((x, i) => regex(nome, `falha_id.limpar[${i}]`, x)) };
  }
  if (d.isolar !== undefined && !(typeof d.isolar === 'string' && RELATIVO.test(d.isolar))) throw mau('isolar', 'tem de ser o caminho de um .mjs relativo à pasta do perfil');
  const sp = d.salto_plataforma;
  if (sp !== undefined) { // sem `ficheiros` ou `alvos` o complemento Windows não acharia nada e um teste saltado no Linux contaria como verde
    if (!sp || typeof sp !== 'object' || ![sp.ficheiros, sp.alvos].every((x) => typeof x === 'string' && x) || !(sp.tirar ?? []).every?.((x) => typeof x === 'string' && x))
      throw mau('salto_plataforma', 'tem de ser { "ficheiros": "<glob a partir da raiz do grupo>", "expressao": "<regex>", "flags"?: "im", "alvos": "<prefixo dos alvos>", "tirar"?: ["<prefixo>"] }');
    regex(nome, 'salto_plataforma.expressao', sp.expressao, sp.flags ?? 'im');
  }
  for (const k of ['repetivel', 'relatorio', 'verificado', 'id_alvo']) if (d[k] !== undefined && typeof d[k] !== 'boolean') throw mau(k, 'tem de ser true ou false');
  return Object.freeze({ nome, tipo: 'resumo', modo: d.modo, expressoes, linha, falha_id: falha, isolar: d.isolar ?? null, repetivel: d.repetivel === true,
    relatorio: d.relatorio === true, verificado: d.verificado === true, id_alvo: d.id_alvo === true, salto_plataforma: d.salto_plataforma ?? null });
}

// { nome: declaração compilada } do campo `formatos` de um perfil (um perfil não redefine codigo nem tap)
export function formatosDoPerfil(perfil) {
  const saida = {};
  for (const [nome, d] of Object.entries(perfil?.formatos ?? {})) {
    if (NATIVOS.includes(nome)) throw new ErroFormato(`formato ${nome}: é do núcleo e não se declara no perfil. Correção: dê outro nome ao formato do perfil`);
    saida[nome] = compilarFormato(nome, d);
  }
  return saida;
}

// os perfis de stack instalados (o carregador único, P19c-2) e os seus formatos juntos; sem perfil instalado, nenhum. Com vários perfis: o mesmo
// nome declarado de outra forma em dois perfis é erro; `perfil` é a vista junta (partilhados e windows_sensivel de todos); cada formato leva a
// pasta do seu perfil em `dir` (o gancho `isolar` é relativo a ela).
export function lerFormatos(raiz) {
  const perfis = perfisDoProjeto(raiz, { validar: false });
  const formatos = {}, declarado = {};
  for (const p of perfis) {
    for (const [nome, d] of Object.entries(formatosDoPerfil(p.perfil))) {
      if (declarado[nome] && JSON.stringify(declarado[nome].d) !== JSON.stringify(p.perfil.formatos[nome])) {
        throw new ErroFormato(`formato ${nome}: declarado de forma diferente nos perfis ${declarado[nome].perfil} e ${p.nome}. Correção: dê-lhe outro nome num deles`);
      }
      declarado[nome] ??= { perfil: p.nome, d: p.perfil.formatos[nome] };
      formatos[nome] ??= Object.freeze({ ...d, dir: p.pasta });
    }
  }
  if (perfis.length <= 1) {
    const p = perfis[0];
    return { nome: p?.nome ?? null, pasta: p?.pasta ?? null, perfil: p?.perfil ?? null, formatos };
  }
  const perfil = { partilhados: uniao(perfis, (x) => x.partilhados), windows_sensivel: uniao(perfis, (x) => x.windows_sensivel) };
  return { nome: perfis.map((p) => p.nome).join(','), pasta: perfis[0].pasta, perfil, formatos };
}

// o formato de uma suíte pelo nome: codigo e tap do núcleo; qualquer outro, a declaração do perfil
export function resolverFormato(nome, formatos = {}) {
  if (NATIVOS.includes(nome)) return { nome, tipo: nome };
  if (Object.hasOwn(formatos, nome)) return formatos[nome];
  const declarados = Object.keys(formatos);
  throw new ErroFormato(`formato ${nome}: não é codigo nem tap e o perfil não o declara (formatos do perfil: ${declarados.length ? declarados.join(', ') : 'nenhum'}). ${CORRECAO}`);
}

// Remove sequências de escape ANSI/VT (cores e formatação de terminal) antes de casar resumos e ids de falha.
export const semAnsi = (texto) => String(texto).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');

// as contagens de uma saída num formato `resumo`, na forma do executor ({ pass, fail, skip, todo, skips, duracoes[, motivo] })
export function contagensResumo(d, out) {
  const ls = semAnsi(out).split(/\r?\n/), n = Object.fromEntries(GRUPOS.map((g) => [g, 0])), visto = new Set();
  const bate = (l) => d.expressoes.some((re) => re.test(l));
  const aplica = (l) => {
    let leu = false;
    for (const re of d.expressoes) {
      const ms = d.modo === 'ocorrencias' ? [re.exec(l)].filter(Boolean) : [...l.matchAll(new RegExp(re.source, `${re.flags}g`))];
      for (const m of ms) for (const g of GRUPOS) {
        if (m.groups?.[g] === undefined) continue;
        const v = d.modo === 'ocorrencias' ? 1 : Number.parseInt(m.groups[g], 10);
        if (Number.isNaN(v)) continue; // um grupo que apanhou texto não é uma contagem
        n[g] += v; visto.add(g); leu = true;
      }
    }
    return leu;
  };
  const candidatas = ls.filter((l) => (d.linha ? d.linha.test(l) : bate(l)));
  const lidas = d.modo === 'ultima' ? (candidatas.length ? aplica(candidatas.at(-1)) : false) : candidatas.map(aplica).some(Boolean);
  if (!lidas) return { pass: null, fail: null, skip: null, todo: 0, skips: [], duracoes: {}, motivo: NAO_LIDAS };
  const pass = visto.has('passados') ? n.passados : visto.has('total') ? Math.max(0, n.total - n.falhados - n.erros - n.saltados) : 0;
  return { pass, fail: n.falhados + n.erros, skip: n.saltados, todo: 0, skips: [], duracoes: {} };
}

// os ids dos testes vermelhos de uma saída (o grupo `id` do falha_id, depois do `limpar`), sem repetidos; sem falha_id, nenhum
export function idsDeFalha(d, texto) {
  if (!d?.falha_id) return [];
  const limpa = (id) => d.falha_id.limpar.reduce((x, re) => x.replace(re, ''), id).trim();
  return [...new Set([...semAnsi(texto).matchAll(d.falha_id.expressao)].map((m) => limpa(m.groups.id)).filter(Boolean))];
}

// o nome de um teste vermelho numa linha de um log, como a ferramenta o escreve (o grupo `id`, sem o `limpar`), ou null
export const nomesDeFalha = (d, linha) => (d?.falha_id ? d.falha_id.linha.exec(semAnsi(linha))?.groups.id ?? null : null);
