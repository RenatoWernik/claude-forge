#!/usr/bin/env node
// Retoma sem perguntar (hook SessionStart, matchers compact, resume e startup; P16, a partir dos hooks de retoma do Forge v1).
//   node forge/continuidade/retoma.mjs [--raiz R]   (como hook: o JSON do evento no stdin, com cwd e source; a ativação no .claude/settings.json é do P21)
// Imprime primeiro a ordem de retomar (do handoff do ai-memory e do checkpoint do orquestrador, sem perguntar ao utilizador nem pedir sessão nova), depois a
// idade do checkpoint do orquestrador (.checkpoints/<orquestrador.nome>.md da cópia principal) e as linhas PARADO/MORTO do vigia-parados (quem acordar ou relançar).
// O relógio é FORGE_VIGIA_NOW_MS (ms desde a época) quando definido. Nunca bloqueia e sai sempre com 0: uma falha do vigia vira uma linha, nunca um erro.
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arquivoPadrao } from './checkpoint.mjs';
import { vigia } from './vigia-parados.mjs';

const MIN = 60000;
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}` : `${Math.round(s / 60)} min`);
const ACAO = { PARADO: 'acorda-o (SendMessage) ou substitui-o a partir do checkpoint dele', MORTO: 'relança-o a partir do checkpoint dele' };

// → as linhas do relatório. `correVigia` injeta-se nos testes.
export function relatorio({ raiz = process.cwd(), agora = Date.now(), fonte, correVigia = vigia } = {}) {
  let cp = null, idade = null;
  try { cp = arquivoPadrao(raiz); idade = Math.floor(Math.max(0, agora - statSync(cp).mtimeMs) / MIN); } catch { /* fora de um repositório, sem configuração ou sem checkpoint */ }
  const nomeCp = cp ?? '.checkpoints/<orquestrador>.md';
  const out = [
    `forge: sessão retomada${fonte ? ` (${fonte})` : ''}. Retoma sem perguntar: o handoff do ai-memory (o bloco «pending handoff» já no contexto, ou memory_handoff_list → memory_handoff_accept) e o checkpoint ${nomeCp}; depois continua o trabalho. Nunca perguntes ao utilizador se deve continuar nem peças uma sessão nova.`,
    cp === null ? 'checkpoint do orquestrador: não encontrado (corre forge init ou passa pelo checkpoint.mjs --arquivo)' : idade === null ? `checkpoint do orquestrador: ${cp} em falta` : `checkpoint do orquestrador: ${cp} gravado há ${idade} min`,
  ];
  try {
    const r = correVigia({ raiz, agora });
    const parados = r.linhas.filter((l) => l.estado === 'PARADO' || l.estado === 'MORTO');
    out.push(...parados.map((l) => `${l.estado}: ${l.id} (${l.tipo}), último efeito ${l.ultimo.fonte} há ${dur(l.idade_s)}, limite ${dur(l.limite_s)}: ${ACAO[l.estado]}`));
    if (!parados.length) out.push(`vigia: nenhum agente parado (${r.linhas.length} vigiado${r.linhas.length === 1 ? '' : 's'})`);
  } catch (e) { out.push(`vigia: não correu (${String(e.message).split('\n')[0]})`); }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  let entrada = {};
  try { if (!process.stdin.isTTY) entrada = JSON.parse(readFileSync(0, 'utf8') || '{}') ?? {}; } catch { /* sem stdin legível: corre com o cwd */ }
  const a = process.argv.slice(2), i = a.indexOf('--raiz');
  const raiz = resolve(i >= 0 && a[i + 1] ? a[i + 1] : typeof entrada.cwd === 'string' && entrada.cwd ? entrada.cwd : process.cwd());
  const injetado = Number(process.env.FORGE_VIGIA_NOW_MS);
  try { console.log(relatorio({ raiz, agora: injetado > 0 ? injetado : Date.now(), fonte: typeof entrada.source === 'string' ? entrada.source : undefined }).join('\n')); }
  catch { console.log('forge: sessão retomada. Retoma sem perguntar: o handoff do ai-memory e o checkpoint do orquestrador; depois continua o trabalho.'); }
  process.exitCode = 0;
}
