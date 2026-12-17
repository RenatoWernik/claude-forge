#!/usr/bin/env node
// Medida de uma heurística contra um corpus de VALIDAÇÃO que o implementador não vê (pacote P11; porta do medir-heuristica.mjs do projeto anterior, #592; caso de origem:
// a entrada da fila foi afinada olhando para o caso que depois contou como «apanhado»). O corpus vive fora do repositório, na pasta `pastas.validacao` do perfil
// do responsável (ou `--dir`), com o seu próprio git local (nunca enviado); só este script o lê, e o teste medir-heuristica.test.mjs garante que nenhum outro
// script, teste ou hook o nomeia. Um ficheiro por heurística: <dir>/<heuristica>/casos.json = { versao: 1, casos: [...] }, cada caso com `id` e `estado`:
// `afinar` (já foi visto ao afinar) ou `validacao` (nunca foi). Um caso de validação que se use para afinar passa a `afinar` no corpus (o git do corpus guarda a mudança).
//   floor-guard    { sha | (mensagem, diff), esperado: { barrado } }                    o portão barra (ou não) o commit
//   vigia-parados  { tipo, historico: [[ISO...]], efeitos: [{ t, fonte }], agora, esperado: 'PARADO'|'ok'|... }   o limite sai do histórico do caso
//   entrada-fila   { origem, destino (shas), falha: { id, ficheiro } }                  a seleção da entrada (sem correr testes) contém o ficheiro do teste que falhou
//   fail-fast      { prova }   (provas copiadas para <dir>/fail-fast/provas)            o mv-replay dessa prova: veredito igual e, se falhou, parou antes do fim
//   patch-id       { prova }   (provas em <dir>/fail-fast/provas)   com um veredito verde em cache, a reverificação por patch-id não perde vermelhos (P12)
//   grupo-merge    { destino, tickets: [...], culpados: [...] }   (provas em <dir>/fail-fast/provas)   a bisseção de grupos acha exatamente os culpados (P12)
//   node forge/motor/medir-heuristica.mjs <heuristica> [--dir D] [--raiz R] [--velocidade <ficheiro .md>]
// Imprime (e, com --velocidade, escreve no bloco da heurística) só agregados: os ids dos casos de validação que falham nunca saem (senão afinava-se por eles).
// Saída: 0 medido; 2 uso (ou sem pasta do corpus); 3 não correu (corpus, commit, prova ou módulo do P12 em falta: nunca vira 0/0); 4 sem nenhum caso de
// validação (só se mede o que se afinou: nada se escreve).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { barradosFloorGuard, commitsDe } from '../portao/floor-guard.mjs';
import { fasquiasDoProjeto } from '../portao/fasquias.mjs';
import { avaliar, lacunas, limiteDoTipo } from '../continuidade/vigia-parados.mjs';
import { ensaio, lerEntrada } from './entrada-fila.mjs';
import { replay } from './mv-replay.mjs';
import { ehPrincipal } from '../principal.mjs';

export class NaoCorreu extends Error {}
// os módulos do P12 carregam-se a pedido: em falta, a heurística «não correu» (nunca 0/0)
const doP12 = async (modulo) => { try { return await import(`./${modulo}`); } catch (e) { if (e?.code === 'ERR_MODULE_NOT_FOUND') throw new NaoCorreu(`${modulo} não está instalado (entregue no P12)`); throw e; } };

// as provas do corpus (fail-fast, patch-id, grupo-merge): uma pasta em falta «não correu», nunca um erro de uso
const provasDe = (dir) => { const p = join(dir, 'fail-fast', 'provas'); if (!existsSync(p)) throw new NaoCorreu('o corpus não tem a pasta fail-fast/provas'); return p; };

const MEDIDORES = {
  'floor-guard': (c, { raiz }) => {
    let commit;
    try { commit = c.sha ? commitsDe(raiz, '-1', c.sha)[0] : { sha: c.id, mensagem: c.mensagem ?? '', diff: c.diff }; } catch (e) { throw new NaoCorreu(e.message); }
    if (!commit) throw new NaoCorreu(`${c.id}: o commit ${c.sha} não existe (ou é um merge)`);
    return (barradosFloorGuard([commit], { fasquias: fasquiasDoProjeto(raiz) }).length > 0) === c.esperado.barrado; // P19b: os marcadores da stack vêm dos perfis do projeto
  },
  'vigia-parados': (c) => {
    const ms = (x) => Date.parse(x), lim = limiteDoTipo(c.tipo, lacunas(c.historico.map((s) => s.map(ms))));
    return avaliar({ efeitos: c.efeitos.map((e) => ({ ...e, t: ms(e.t) })), terminado: c.terminado, morto: c.morto }, ms(c.agora), lim.limite_s).estado === c.esperado;
  },
  'entrada-fila': async (c, { raiz }) => {
    const entrada = await lerEntrada(raiz);
    if (!entrada) throw new NaoCorreu(`o perfil de stack de ${raiz} não declara entrada_fila`);
    const escolhidos = [], correr = async ({ alvos }) => { escolhidos.push(...alvos); return { codigo: 0, texto: '1 passed in 0.1s\nok 1 - x\n' }; };
    const r = await ensaio(raiz, c.origem, c.destino, () => {}, { correr, entrada, tolerarAusentes: true });
    if (r.motivo) throw new NaoCorreu(`${c.id}: ${r.motivo}`);
    return escolhidos.some((a) => a === c.falha.ficheiro || a.endsWith(`/${c.falha.ficheiro}`));
  },
  'fail-fast': (c, { dir }) => {
    const l = replay(provasDe(dir)).find((x) => x.id === c.prova);
    if (!l) throw new NaoCorreu(`${c.id}: a prova ${c.prova} não está no corpus (ou está incompleta)`);
    return l.ok && (l.antes === 'VERDE' ? l.minDepois === l.minAntes : l.parouEm != null);
  },
  'patch-id': async (c, { dir, raiz }) => {
    const { carregaProvas, seguraComTeto } = await doP12('mv-patchid.mjs');
    const p = carregaProvas([provasDe(dir)], raiz).find((x) => x.id === c.prova);
    if (!p) throw new NaoCorreu(`${c.id}: a prova ${c.prova} não está no corpus (ou está incompleta)`);
    return seguraComTeto(p, raiz);
  },
  'grupo-merge': async (c, { dir }) => {
    const { membrosDe, simula } = await doP12('mv-grupo-replay.mjs');
    const todos = membrosDe(provasDe(dir)).get(c.destino) ?? [], ms = c.tickets.map((t) => todos.find((m) => m.ticket === t));
    if (ms.some((m) => !m)) throw new NaoCorreu(`${c.id}: um ticket do grupo não tem prova em ${c.destino}`);
    const r = simula(ms);
    return JSON.stringify([...r.culpados].sort()) === JSON.stringify([...c.culpados].sort()) && r.entraram.length + r.culpados.length === ms.length;
  },
};
export const HEURISTICAS = Object.keys(MEDIDORES);

const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }).stdout?.trim() || 'sem git';

export async function medir(heuristica, { dir, raiz }) {
  if (!MEDIDORES[heuristica]) throw new Error(`heurística desconhecida: ${heuristica} (${HEURISTICAS.join(', ')})`);
  const f = join(dir, heuristica, 'casos.json');
  if (!existsSync(f)) throw new NaoCorreu(`o corpus de ${heuristica} não existe na pasta do corpus`);
  const { casos } = JSON.parse(readFileSync(f, 'utf8'));
  const r = { heuristica, afinar: { n: 0, ok: 0 }, validacao: null, falhas_afinar: [], codigo: git(raiz, 'rev-parse', '--short', 'HEAD'), corpus: git(dir, 'rev-parse', '--short', 'HEAD'), quando: new Date().toISOString().slice(0, 10) };
  for (const c of casos) {
    if (c.estado !== 'afinar' && c.estado !== 'validacao') throw new Error(`${c.id}: estado «${c.estado}» (afinar ou validacao)`);
    const ok = await MEDIDORES[heuristica](c, { raiz, dir });
    const alvo = c.estado === 'afinar' ? r.afinar : (r.validacao ??= { n: 0, ok: 0 });
    alvo.n++; if (ok) alvo.ok++; else if (c.estado === 'afinar') r.falhas_afinar.push(c.id);
  }
  return r;
}

// um bloco por heurística no ficheiro de medidas, reescrito no lugar; sem casos de validação não se escreve nada
export function escreveVelocidade(md, r) {
  if (!r.validacao) return md;
  const a = `<!-- medir-heuristica:${r.heuristica} -->`, z = `<!-- /medir-heuristica:${r.heuristica} -->`;
  const bloco = `${a}\n- ${r.heuristica} (${r.quando}): afinar ${r.afinar.ok}/${r.afinar.n}; validação ${r.validacao.ok}/${r.validacao.n}; código ${r.codigo}, corpus ${r.corpus}\n${z}`;
  const i = md.indexOf(a), j = md.indexOf(z);
  if (i >= 0 && j > i) return md.slice(0, i) + bloco + md.slice(j + z.length);
  const cab = '## Medidas de validação das heurísticas';
  return `${md.trimEnd()}\n${md.includes(cab) ? '' : `\n${cab}\n\nCorpus fora do repositório (\`forge/motor/medir-heuristica.mjs\`): «afinar» = casos já vistos ao afinar; «validação» = nunca vistos. Só agregados.\n`}\n${bloco}\n`;
}

// a pasta do corpus: --dir, senão `pastas.validacao` do perfil do responsável; nunca fixa no código
export async function pastaDoCorpus(argDir, { perfil } = {}) {
  if (argDir) return resolve(argDir);
  const p = perfil ?? (await import('../perfil.mjs')).lerPerfil().perfil;
  return p?.pastas?.validacao ? resolve(p.pastas.validacao) : null;
}

export async function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t), perfil } = {}) {
  const v = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const raiz = v('--raiz') ? resolve(v('--raiz')) : git(process.cwd(), 'rev-parse', '--show-toplevel'), vel = v('--velocidade') ? resolve(v('--velocidade')) : null;
  try {
    if (!argv[0] || argv[0].startsWith('--')) throw new Error(`uso: medir-heuristica.mjs <${HEURISTICAS.join('|')}> [--dir D] [--raiz R] [--velocidade <ficheiro .md>]`);
    const dir = await pastaDoCorpus(v('--dir'), { perfil });
    if (!dir) throw new Error('diga a pasta do corpus de validação (--dir <pasta> ou `pastas.validacao` no perfil do responsável)');
    const r = await medir(argv[0], { dir, raiz });
    escrever(`${r.heuristica}: afinar ${r.afinar.ok}/${r.afinar.n}${r.falhas_afinar.length ? ` (falham: ${r.falhas_afinar.join(', ')})` : ''}; validação ${r.validacao ? `${r.validacao.ok}/${r.validacao.n}` : 'sem casos'}; código ${r.codigo}, corpus ${r.corpus}\n`);
    if (!r.validacao) return 4;
    if (vel) writeFileSync(vel, escreveVelocidade(existsSync(vel) ? readFileSync(vel, 'utf8') : '', r));
    return 0;
  } catch (e) { erro(`medir-heuristica: ${e.message}\n`); return e instanceof NaoCorreu ? 3 : 2; }
}

if (ehPrincipal(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
