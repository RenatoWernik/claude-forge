// Motor do portão do Forge (P07; porte de projeto-anterior e do kit portao-global.mjs; ADR-0013). Hook PreToolUse (Bash, PowerShell,
// Edit, Write, MultiEdit, Agent) que o lançador portao-forge.mjs carrega no mesmo processo. decide() devolve a mensagem que barra (o lançador sai com 2 e a
// escreve em stderr) ou null (sai com 0).
// Ordem das regras: a do decide do projeto anterior, com as ranhuras dos pacotes que ainda não chegaram no sítio onde o projeto anterior as corria. Uma ranhura vazia não faz
// nada; os testes metem-lhe um falso (opções.ranhuras). Um erro interno de uma regra deixa passar (nunca prende o trabalho), salvo nas marcadas
// `bloqueiaEmErro` (no projeto anterior: o floor-guard e o #611, «ilegível = barrado»).
// Autónomo: só importa da própria pasta, porque a cópia em uso fica sozinha em .forge/hooks/portao/.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { eGitPush, segmentos } from './comandos.mjs';
import { createRequire } from 'node:module';
import { abrePrazo, dentroDeRepositorio, git, ramoDe, ramoEstrito } from './git.mjs';
import { REGRAS as N } from './regras/nucleo.mjs';
import { compilaPortaoDados, lerDadosDosPerfis, nomesDosPerfis } from './fasquias.mjs';

// O código do P08 (floor-guard.mjs, regras/achados.mjs) só se carrega quando é preciso: no git push, ou quando um script chama uma das exportações
// abaixo. Um `require` de um .mjs é síncrono (Node ≥ 22.12, sem top-level await nesses módulos): num `ls` o portão não paga o import deles (ADR-0019:
// custo próprio ≤ 25 ms; com o import estático o mínimo subia ~7 ms).
const exige = createRequire(import.meta.url);
const fg = () => exige('./floor-guard.mjs'), ac = () => exige('./regras/achados.mjs'), st = () => exige('./regras/segredos-de-teste.mjs'), rp = () => exige('./regras/risco-push.mjs');
const aPedido = (mod, chave) => ({ testaTudo: (cmd, ctx) => mod()[chave].testaTudo(cmd, ctx), msg: (det, ctx) => mod()[chave].msg(det, ctx) });

// As exportações estáveis do portão para os scripts que importam dele (emenda 2 do P07; P08), com os mesmos nomes.
export const avaliaFloorGuard = (...a) => fg().avaliaFloorGuard(...a), commitsDe = (...a) => fg().commitsDe(...a);
export const relatorioFloorGuard = (...a) => fg().relatorioFloorGuard(...a), classificaVerificacao = (...a) => fg().classificaVerificacao(...a);
export const issuesVirarChecagem = (...a) => ac().issuesVirarChecagem(...a), problemasDeFecho = (...a) => ac().problemasDeFecho(...a);
export const achadosDoLote = (...a) => ac().achadosDoLote(...a), lerTabela = (...a) => ac().lerTabela(...a), validaTabela = (...a) => ac().validaTabela(...a);
export const segredosDeTeste = (...a) => st().segredosDeTeste(...a); // P09: o segredos-no-commit importa-o da regra; o nome fica para os scripts

// As ranhuras: o que o portão do projeto anterior ainda faz e chega noutro pacote. As regras do perfil de stack (P19: o `docker run` do banco, o `docker rm` de
// um contentor de teste sem -v, as fronteiras de importação no push) entram pelo campo `portao` do perfil.json, na ranhura «perfil».
export const RANHURAS = {
  perfil: { pacote: 'P19' },
  achados: { pacote: 'P08', push: true, bloqueiaEmErro: true },              // regra 9 do projeto anterior: push de um lote para a main sem a tabela de achados
  'fasquias-dos-lotes': { pacote: 'P08', push: true, bloqueiaEmErro: true }, // #611: o floor-guard sobre tudo o que um lote leva para a main
  'risco-push': { pacote: 'B2', push: true, bloqueiaEmErro: true },          // B2: verificação da política de risco no push para a principal
  'segredos-de-teste': { pacote: 'P09', push: true },                       // regra 6: segredos do ambiente de testes nos commits por enviar
  'floor-guard': { pacote: 'P08', push: true, bloqueiaEmErro: true },       // regra 10: commits que baixam uma fasquia
};
// O código real de cada ranhura já entregue; opcoes.ranhuras[nome] sobrepõe-no (os testes metem lá um falso).
const LIGADAS = { achados: aPedido(ac, 'REGRA_ACHADOS'), 'fasquias-dos-lotes': aPedido(ac, 'REGRA_FASQUIAS'), 'risco-push': aPedido(rp, 'REGRA_RISCO_PUSH'), 'segredos-de-teste': aPedido(st, 'REGRA'), 'floor-guard': aPedido(fg, 'REGRA') };
const ORDEM = [N.checkpointAMao, 'perfil', N.apagarDados, N.pruneRedes, N.matarPeloNome, N.gitSemHooks, N.deitarForaTrabalho, N.mergeEmLote,
  N.principalSoOrquestrador, N.raizDeConfianca, N.fraseConsumidoresImplementador, 'achados', 'fasquias-dos-lotes', 'risco-push', 'segredos-de-teste', N.fixSemChecagem, 'floor-guard'];

// A configuração que o portão usa, lida crua do forge.config.json (sem o validador do núcleo, para a cópia em uso ficar sozinha); sem ficheiro, os padrões.
export function lerConfig(raiz) {
  let c = {};
  try { c = JSON.parse(readFileSync(join(raiz, 'forge.config.json'), 'utf8').replace(/^﻿/, '')); } catch { /* sem configuração: padrões */ }
  return {
    prefixoLote: c.ramos?.prefixo_lote ?? 'lote-', principal: c.ramos?.principal ?? 'main', orquestrador: c.orquestrador?.nome ?? 'orquestrador', perfil: c.perfil_stack ?? null,
    prompts: Array.isArray(c.prompts) ? c.prompts : [], achados: { pasta: c.achados?.pasta ?? '.forge/fechos', rotulo: c.achados?.rotulo ?? 'virar-checagem' },
  };
}

// As regras do perfil de stack: o módulo do campo `portao` de <raiz>/forge/perfis/<perfil_stack>/perfil.json exporta REGRAS (o formato do núcleo, com
// `push: true` nas que só correm no git push). Sem perfil ou sem o campo: nenhuma. Um módulo declarado que não carrega lança (o lançador sai com 2).
// P19c-2: com o perfil_stack em lista, as REGRAS de cada perfil instalado, pela ordem da configuração (nomesDosPerfis: a cópia autónoma do carregador).
export async function carregaPerfil(raiz, config = lerConfig(raiz)) {
  const todas = [];
  for (const nome of config.perfil ? nomesDosPerfis(config.perfil) : []) {
    const pasta = join(raiz, 'forge', 'perfis', nome), f = join(pasta, 'perfil.json');
    if (!existsSync(f)) continue;
    const { portao } = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
    if (portao === undefined) continue;
    if (typeof portao !== 'string' || !/\.mjs$/.test(portao) || isAbsolute(portao) || portao.split(/[\\/]/).includes('..')) throw new Error(`perfil ${nome}: «portao» tem de ser um .mjs relativo à pasta do perfil`);
    const { REGRAS } = await import(pathToFileURL(join(pasta, portao)).href);
    if (!Array.isArray(REGRAS) || REGRAS.some((r) => !r?.nome || !(r.testa || r.testaTudo || r.testaFicheiro) || !r.msg)) throw new Error(`perfil ${nome}: ${portao} não exporta REGRAS no formato { nome, testa|testaTudo|testaFicheiro, msg }`);
    todas.push(...REGRAS);
  }
  return todas;
}


// A worktree descartável do merge verificado (seam do P10a): <tmpdir>/mv-XXXXXX (o mkdtemp do projeto anterior, merge-verificado.mjs:155) com um `.git` ficheiro
// (uma worktree, não um clone). Sem spawn: só o caminho e um stat.
export function eDescartavel(dir, base = tmpdir()) {
  try {
    const r = relative(realpathSync.native(base), realpathSync.native(dir));
    const [primeira] = r.split(/[\\/]/);
    return !!r && !r.startsWith('..') && !isAbsolute(r) && /^mv-[A-Za-z0-9]{6}$/.test(primeira) && statSync(join(realpathSync.native(base), primeira, '.git')).isFile();
  } catch { return false; }
}

// → [{ nome, msg }] das regras que barram. opções: raiz, config, perfil (as regras já carregadas), ranhuras ({ nome: regra }), ramo(dir), descartavel(dir), git, gh (o executável do gh, P08), issues (um falso da listagem das issues do rótulo, P08).
export function avalia(entrada, opcoes = {}) {
  abrePrazo(); // P08-ajustes: todos os spawns desta avaliação cabem em 50 s, abaixo dos 60 s do hook (ver git.mjs)
  try { return avaliaNoPrazo(entrada, opcoes); } finally { abrePrazo(Infinity); } // o prazo só vale dentro da avaliação (um script que chama avalia continua sem ele)
}
function avaliaNoPrazo(entrada, opcoes) {
  const ferramenta = entrada?.tool_name, inp = entrada?.tool_input ?? {};
  const raiz = opcoes.raiz ?? process.cwd(), config = opcoes.config ?? lerConfig(raiz);
  // P19b: os dados de stack das regras do núcleo (`portao_dados` dos perfis instalados), lidos só quando uma regra os pede; opcoes.dados sobrepõe-nos
  let pd;
  const portaoDados = () => (pd ??= compilaPortaoDados(opcoes.dados?.portao_dados ?? lerDadosDosPerfis(raiz, config.perfil).portao_dados));
  const ctx = { cwd: resolve(entrada?.cwd || process.cwd()), raiz, config, portaoDados, ramo: opcoes.ramo ?? ramoDe, descartavel: opcoes.descartavel ?? eDescartavel, git: opcoes.git ?? git, gh: opcoes.gh, issues: opcoes.issues };
  // #18: dentro de um subagente ou teammate a entrada do hook traz `agent_id` (o `agent_type` sozinho também vem numa sessão principal com --agent)
  ctx.agente = entrada?.agent_id ? { id: String(entrada.agent_id), tipo: entrada.agent_type ?? null } : null;
  // o ramo que barra em erro: fora de um repositório '' (não se aplica); um git que falha num repositório lança
  ctx.ramoEstrito = opcoes.ramo ?? ((d) => (dentroDeRepositorio(d) ? ramoEstrito(d, ctx.git) : ''));
  const ficheiro = ['Edit', 'Write', 'MultiEdit'].includes(ferramenta) ? String(inp.file_path ?? '') : null;
  const cmd = ['Bash', 'PowerShell'].includes(ferramenta) ? String(inp.command ?? '') : '';
  const agente = ferramenta === 'Agent';
  if (ficheiro === null && !cmd && !agente) return [];
  let segs, push;
  const regras = ORDEM.flatMap((r) => {
    if (typeof r !== 'string') return [r];
    if (r === 'perfil') return opcoes.perfil ?? [];
    const x = opcoes.ranhuras?.[r] ?? LIGADAS[r];
    return x ? [{ ...RANHURAS[r], ...x, nome: x.nome ?? r }] : [];
  });
  const fora = [];
  for (const r of regras) {
    let det;
    try {
      if (agente) det = r.testaAgente?.(inp, ctx);
      else if (ficheiro !== null) det = r.testaFicheiro?.(ficheiro, ctx);
      else if (r.testa || r.testaTudo) {
        if (r.push && !(push ??= eGitPush(cmd))) continue;
        det = (r.testa && (segs ??= segmentos(cmd)).some((s) => r.testa(s, ctx))) || r.testaTudo?.(cmd, ctx);
      }
      if (det) fora.push({ nome: r.nome, msg: typeof r.msg === 'function' ? r.msg(det, ctx) : r.msg });
    } catch (e) {
      if (r.bloqueiaEmErro) fora.push({ nome: r.nome, msg: `portão: a regra ${r.nome} não correu (${String(e?.message ?? e).split('\n')[0]}); esta regra barra quando não consegue ler, porque não correu conta como falha.` });
    }
  }
  return fora;
}

export function decide(entrada, opcoes) {
  const fora = avalia(entrada, opcoes);
  return fora.length ? fora.map((x) => x.msg).join('\n\n') : null;
}
