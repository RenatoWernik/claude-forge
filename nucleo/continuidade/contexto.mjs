#!/usr/bin/env node
// Hook de contexto (UserPromptSubmit e PostToolUse; P16, a partir do hook de contexto do Forge v1). Avisa UMA vez quando o contexto da sessão chega aos 85 %
// (prepara-te) e UMA vez quando chega aos 90 % (grava o checkpoint e faz o handoff), para o estado ficar guardado antes da compactação automática.
//   node forge/continuidade/contexto.mjs   (o JSON do evento no stdin; a ativação no .claude/settings.json é do instalador, P21)
// Mede só a sessão em que corre (caso de origem: a 08/12 um aviso «contexto 91 %» da sessão do orquestrador chegou a dois subagentes e fê-los parar sem razão;
// o hook que o deu media pelo session_id, que os subagentes partilham com o orquestrador):
//   sem agent_id   a sessão principal: o transcript_path, só as entradas que não são sidechain;
//   com agent_id   o subagente: só o transcrito DELE (agent_transcript_path, ou <transcrito principal sem .jsonl>/subagents/agent-<agent_id>.jsonl, a pasta
//                  documentada nos hooks), todas as entradas (num subagente são todas sidechain). Sem esse ficheiro fica calado. Nunca lê o transcript_path,
//                  que num subagente é o da sessão principal.
// Usados = input + cache_creation + cache_read da última entrada `assistant` medida que não é `<synthetic>`. Janela, por esta ordem: FORGE_CONTEXT_WINDOW (inteiro > 0);
// senão 1000000 quando o último anexo de modelo ({"type":"attachment","attachment":{"type":"model","identity":{"modelId":"…[1m]"}}}) acaba em [1m], 200000 quando não;
// senão 1000000 quando o message.model da última resposta acaba em [1m]; e sempre 1000000 quando os usados passam 200000.
// Leitura incremental: o estado (<tmpdir>/forge-contexto-<sha256(session_id[+agent_id]), 16 hex>.json) guarda o último nível avisado, o deslocamento já lido e o
// hash da cabeça do ficheiro, para a chamada seguinte ler só os bytes novos. Abaixo dos 85 % o nível volta a zero. Só avisa quando o nível SOBE.
// Nunca bloqueia e sai sempre com 0 (um transcrito em falta ou ilegível não imprime nada).
import { closeSync, fstatSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESQUEMA_CONFIG } from '../config.mjs';
import { comPadroes } from '../esquema.mjs';
import { arquivoPadrao } from './checkpoint.mjs';

export const AVISO = 85, CRITICO = 90;
const BLOCO = 1 << 20;
const sha = (b, n = 16) => createHash('sha256').update(b).digest('hex').slice(0, n);
const termina1m = (id) => typeof id === 'string' && id.endsWith('[1m]');
const texto = (x) => typeof x === 'string' && x.length > 0;

// O que se mede para esta entrada: { ficheiro, chave, agente, sidechain } ou null (nada a medir: fica calado).
export function alvo(entrada) {
  if (entrada === null || typeof entrada !== 'object' || !texto(entrada.session_id)) return null;
  if (entrada.agent_id !== undefined && entrada.agent_id !== null && entrada.agent_id !== '') {
    const id = String(entrada.agent_id);
    let ficheiro = texto(entrada.agent_transcript_path) ? entrada.agent_transcript_path : null;
    if (!ficheiro && texto(entrada.transcript_path) && /^[\w-]+$/.test(id)) ficheiro = join(dirname(entrada.transcript_path), basename(entrada.transcript_path, '.jsonl'), 'subagents', `agent-${id}.jsonl`);
    return ficheiro ? { ficheiro, chave: `${entrada.session_id}\0${id}`, agente: id, sidechain: true } : null;
  }
  return texto(entrada.transcript_path) ? { ficheiro: entrada.transcript_path, chave: entrada.session_id, agente: null, sidechain: false } : null;
}

// Lê o transcrito de est.offset ao fim, só linhas inteiras → o estado novo { offset, cabeca, anexo1m, modelo1m, usados }
export function ler(ficheiro, est, { sidechain = false } = {}) {
  const fd = openSync(ficheiro, 'r');
  try {
    const tam = fstatSync(fd).size, cabeca = (n) => { const b = Buffer.alloc(Math.min(n, 4096)); readSync(fd, b, 0, b.length, 0); return sha(b); };
    // um deslocamento que não cabe no ficheiro, ou uma cabeça diferente da vista (outro ficheiro no mesmo caminho): ler tudo de novo
    const igual = est.offset > 0 && est.offset <= tam && cabeca(est.offset) === est.cabeca;
    const s = igual ? { ...est } : { offset: 0, anexo1m: null, modelo1m: false, usados: null };
    let resto = Buffer.alloc(0);
    for (let pos = s.offset; pos < tam;) {
      const buf = Buffer.alloc(Math.min(BLOCO, tam - pos));
      const n = readSync(fd, buf, 0, buf.length, pos);
      if (n === 0) break;
      pos += n;
      let b = resto.length ? Buffer.concat([resto, buf.subarray(0, n)]) : buf.subarray(0, n), i;
      while ((i = b.indexOf(10)) >= 0) {
        linha(b.subarray(0, i), s, sidechain);
        s.offset += i + 1;
        b = b.subarray(i + 1);
      }
      resto = Buffer.from(b);
    }
    s.cabeca = cabeca(s.offset);
    return s;
  } finally { closeSync(fd); }
}

// junta uma linha ao estado: um anexo de modelo dá a janela, uma resposta dá os usados (na sessão principal, as sidechain não contam)
function linha(b, s, sidechain) {
  const modelo = b.includes('"attachment"') && b.includes('"modelId"'), resposta = !modelo && b.includes('"assistant"');
  if (!modelo && !resposta) return;
  let e;
  try { e = JSON.parse(b.toString('utf8')); } catch { return; }
  if (!sidechain && e?.isSidechain === true) return;
  if (modelo && e.type === 'attachment' && e.attachment?.type === 'model' && typeof e.attachment.identity?.modelId === 'string') s.anexo1m = termina1m(e.attachment.identity.modelId);
  // uma resposta «<synthetic>» (sem chamada ao modelo) traz uso zero e repunha o nível: salta-se
  else if (resposta && e.type === 'assistant' && e.message?.model !== '<synthetic>') {
    const u = e.message?.usage;
    s.modelo1m = termina1m(e.message?.model);
    s.usados = u !== null && typeof u === 'object' ? ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((t, k) => t + (Number(u[k]) || 0), 0) : null;
  }
}

export function percentagem(s, janelaEnv = process.env.FORGE_CONTEXT_WINDOW) {
  if (typeof s.usados !== 'number') return null;
  const janela = /^\d+$/.test(janelaEnv ?? '') && Number(janelaEnv) > 0 ? Number(janelaEnv) : (s.anexo1m ?? s.modelo1m) || s.usados > 200000 ? 1000000 : 200000;
  return Math.floor((s.usados * 100) / janela);
}
export const nivelDe = (pct) => (pct === null ? null : pct >= CRITICO ? 2 : pct >= AVISO ? 1 : 0);

// o checkpoint do orquestrador (.checkpoints/<orquestrador.nome>.md da cópia principal); só se resolve quando há um aviso a dar
function checkpointDoOrquestrador(cwd) {
  try { return arquivoPadrao(cwd); } catch { return join('.checkpoints', `${comPadroes(ESQUEMA_CONFIG, {}).orquestrador.nome}.md`); }
}

export function mensagem(nivel, pct, { agente, cwd }) {
  if (agente) {
    return nivel === 2
      ? `forge contexto: ${pct} % do contexto DESTE subagente (${agente}) usado (crítico, ${CRITICO} %). Grava já o teu checkpoint em .checkpoints/ com o estado e o próximo passo exato e continua o trabalho; o handoff é do orquestrador.`
      : `forge contexto: ${pct} % do contexto DESTE subagente (${agente}) usado (aviso dos ${AVISO} %). Prepara o teu checkpoint: aos ${CRITICO} % grava-o com o próximo passo exato.`;
  }
  const cp = checkpointDoOrquestrador(cwd);
  return nivel === 2
    ? `forge contexto: ${pct} % do contexto desta sessão usado (crítico, ${CRITICO} %). Grava já o checkpoint ${cp} (node forge/continuidade/checkpoint.mjs "<estado e próximo passo>") e chama memory_handoff_begin com o resumo e os next_steps; depois continua o trabalho: a compactação automática vem a seguir. Nunca peças ao utilizador uma sessão nova.`
    : `forge contexto: ${pct} % do contexto desta sessão usado (aviso dos ${AVISO} %). Prepara-te: fecha o passo em curso e tem o estado pronto; aos ${CRITICO} % grava o checkpoint ${cp} e faz o handoff (memory_handoff_begin).`;
}

// entrada do hook → o texto a injetar, ou null. Lê e grava o estado da sessão medida em `pasta` (o tmpdir por omissão).
export function avaliar(entrada, { pasta = tmpdir(), janelaEnv = process.env.FORGE_CONTEXT_WINDOW } = {}) {
  const a = alvo(entrada);
  if (!a) return null;
  const arquivo = join(pasta, `forge-contexto-${sha(a.chave)}.json`);
  let antes = {};
  try { antes = JSON.parse(readFileSync(arquivo, 'utf8')) ?? {}; } catch { /* 1.ª chamada desta sessão */ }
  const s = ler(a.ficheiro, { offset: Number(antes.offset) || 0, cabeca: antes.cabeca, anexo1m: antes.anexo1m ?? null, modelo1m: antes.modelo1m === true, usados: antes.usados ?? null }, { sidechain: a.sidechain });
  const pct = percentagem(s, janelaEnv), nivel = nivelDe(pct);
  const antesNivel = Number(antes.nivel) || 0;
  // entre 85 e 89 depois de um crítico o nível fica crítico; um transcrito sem uso mantém o nível que tinha
  const novo = nivel === null ? antesNivel : nivel === 0 ? 0 : Math.max(antesNivel, nivel);
  const depois = { nivel: novo, offset: s.offset, cabeca: s.cabeca, anexo1m: s.anexo1m, modelo1m: s.modelo1m, usados: s.usados };
  if (JSON.stringify(depois) !== JSON.stringify({ ...antes })) {
    const temp = `${arquivo}.${process.pid}.tmp`;
    try { writeFileSync(temp, JSON.stringify(depois)); renameSync(temp, arquivo); } catch { try { unlinkSync(temp); } catch { /* nada a remover */ } }
  }
  return nivel !== null && nivel > antesNivel ? mensagem(nivel, pct, { agente: a.agente, cwd: texto(entrada.cwd) ? entrada.cwd : process.cwd() }) : null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const entrada = JSON.parse(readFileSync(0, 'utf8'));
    const t = avaliar(entrada);
    if (t) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: texto(entrada.hook_event_name) ? entrada.hook_event_name : 'UserPromptSubmit', additionalContext: t } }));
  } catch { /* falha a abrir ou a ler: sem aviso */ }
}
