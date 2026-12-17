#!/usr/bin/env node
// Hook SubagentStop do Claude Code (projeto anterior #508, método da Lauren Tan: cada correção vira uma checagem).
// Barra o fim da vez de um subagente que ainda tem uma corrida em segundo plano viva.
//   Origem 03/12: um implementador parou a dizer «aguardo a notificação da corrida em segundo plano»; os avisos de conclusão não chegam a subagentes.
//   Origem 05/12: mensagens enviadas a agentes parados só lhes chegaram 30 a 60 min depois (00:33, 00:49 e 01:04 → 01:31): um agente sem chamadas de
//   ferramenta não recebe mensagens. Obrigá-lo a ler o log, dormir e ler de novo mantém-no em chamadas, e é aí que as mensagens chegam.
// A frase «não espere avisos» estava em todos os briefs e não bastou; aqui a vez não acaba enquanto a corrida corre.
// Quais corridas são do subagente: os `background_tasks` do hook são da sessão inteira (incluem as do orquestrador e dos outros agentes), por isso
// só contam as cujo id o transcrito do próprio subagente registou ao arrancá-las (`backgroundTaskId`, «running in background with ID: …»).
// Saída: 0 sempre; para barrar escreve `{"decision":"block","reason":…}` em stdout. Qualquer erro deixa terminar (nunca prende o trabalho);
// o limite de 8 continuações seguidas do Claude Code impede um ciclo infinito. A ativação no .claude/settings.json é do instalador (P21).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehPrincipal } from '../principal.mjs';

const ACABADA = /complet|finish|fail|error|kill|stop|exit|cancel|done/i;

// Id da corrida → caminho do log, de tudo o que o transcrito (JSONL) registou ao arrancar corridas.
function corridasDoTranscrito(texto) {
  const logs = new Map();
  for (const linha of texto.split(/\r?\n/)) {
    let e; try { e = JSON.parse(linha); } catch { continue; }
    const blocos = Array.isArray(e?.message?.content) ? e.message.content : [];
    for (const b of blocos) {
      const partes = Array.isArray(b?.content) ? b.content.map((p) => p?.text ?? '') : [b?.content];
      const m = /running in background with ID: (\w+)\. Output is being written to: (.*?)\. You will/.exec(partes.filter((p) => typeof p === 'string').join('\n'));
      if (m) logs.set(m[1], m[2]);
    }
    const id = e?.toolUseResult?.backgroundTaskId;
    if (id && !logs.has(id)) logs.set(id, '');
  }
  return logs;
}

export function decide(entrada, ler = (f) => readFileSync(f, 'utf8')) {
  const tarefas = (entrada?.background_tasks ?? []).filter((t) => t?.type === 'shell' && !ACABADA.test(String(t.status ?? '')));
  if (!tarefas.length || !entrada.agent_transcript_path) return null;
  let propria;
  try { const logs = corridasDoTranscrito(ler(entrada.agent_transcript_path)); propria = tarefas.filter((t) => logs.has(t.id)).map((t) => ({ ...t, log: logs.get(t.id) })); }
  catch { return null; }
  if (!propria.length) return null;
  const lista = propria.map((t) => `- ${t.id}${t.log ? ` (log: ${t.log})` : ''}${t.command ? `: ${String(t.command).slice(0, 120)}` : ''}`).join('\n');
  return {
    decision: 'block',
    reason: `espera-corrida: ainda tem corrida(s) em segundo plano viva(s), sua(s):\n${lista}\n`
      + 'Os avisos de conclusão não chegam a subagentes e as mensagens só chegam entre chamadas de ferramenta: terminar a vez à espera deixa-o parado '
      + 'e surdo (03/12 e 05/12). Não termine. Leia o log (tail) e, se ainda corre, espere com um laço até-condição, nunca com «dormir e reler» (o harness bloqueia um Start-Sleep seguido de outro comando, prova real de 06/12, #566): '
      + 'no PowerShell `while (-not (Select-String -Path <log> -Pattern <fim> -Quiet)) { Start-Sleep -Seconds 5 }`, onde <fim> é a linha que marca o fim da corrida no log, ou a ferramenta Monitor com um until-loop. Depois use o resultado. '
      + 'Se já não precisa da corrida, pare-a e diga porquê. Só então responda.',
  };
}

if (ehPrincipal(import.meta.url)) {
  try {
    const r = decide(JSON.parse(readFileSync(0, 'utf8') || '{}'));
    if (r) process.stdout.write(JSON.stringify(r) + '\n');
  } catch { /* deixa terminar */ }
}
