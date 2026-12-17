#!/usr/bin/env node
// O batimento do orquestrador (P16; o despertar vem do acordar do Forge v1, a chamada ao vigia é a regra «o vigia corre em cada batimento» do projeto anterior #552).
//   node forge/continuidade/batimento.mjs [--raiz R] [--arquivo F] [--agora ISO] [--registo f.json] [--log f]... [--janela-h 48]
//       corre o vigia-parados, imprime a tabela e acrescenta UMA linha ao checkpoint do orquestrador (checkpoint.mjs: hora do relógio, só append), p. ex.
//       «batimento: 2 ok, 1 PARADO (fix-x: checkpoint há 45 min), 0 MORTO». Sem --arquivo, o checkpoint é .checkpoints/<orquestrador.nome>.md da cópia principal.
//       Saída: o código do vigia (0 ok, 1 há PARADO, 2 há MORTO, 3 erro de uso); se a linha não se gravou, o aviso vai para o stderr e a saída 0 passa a 3
//       (um 1 ou um 2 do vigia nunca se esconde).
//   node forge/continuidade/batimento.mjs acordar --at <hora> [--cron | --sleep]
//       o despertar depois do limite de uso: <hora> é o «resets <hora>» da resposta (HH:MM em 24 h, ou H am|pm, Ham|pm, H:MMam|pm, H:MM am|pm, sem distinguir
//       maiúsculas), no fuso local. O despertar é essa hora + 2 min, hoje se ainda estiver à frente, senão amanhã. Imprime «acordar: AAAA-MM-DD HH:MM local (<ISO>)»;
//       --cron imprime a linha cron de 5 campos (M H DiaMês Mês *) para o CronCreate; --sleep espera e imprime «acordar: agora». O relógio é FORGE_NOW_MS quando
//       definido. Uma hora desconhecida sai com 1 e «hora de reposição desconhecida: <hora>».
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { acrescentar, arquivoPadrao } from './checkpoint.mjs';
import { vigia } from './vigia-parados.mjs';
import { ehPrincipal } from '../principal.mjs';

const MIN = 60000;
const p2 = (n) => String(n).padStart(2, '0');
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${p2(Math.round((s % 3600) / 60))}` : `${Math.round(s / 60)} min`);

// ---- o batimento ----
export function linhaDoBatimento(linhas) {
  const conta = (e) => linhas.filter((l) => l.estado === e);
  const parte = (e) => { const ls = conta(e); return ls.length ? `${ls.length} ${e} (${ls.map((l) => `${l.id}: ${l.ultimo.fonte} há ${dur(l.idade_s)}`).join('; ')})` : `0 ${e}`; };
  const term = conta('terminado').length;
  return `batimento: ${conta('ok').length} ok, ${parte('PARADO')}, ${parte('MORTO')}${term ? `, ${term} terminado${term === 1 ? '' : 's'}` : ''}`;
}

export function batimento({ arquivo, ...opcoes }) {
  const r = vigia(opcoes);
  const linha = linhaDoBatimento(r.linhas);
  let erro = null;
  try { acrescentar(arquivo ?? arquivoPadrao(opcoes.raiz), linha); } catch (e) { erro = e.message; }
  return { ...r, linha, erro, codigo: erro && r.codigo === 0 ? 3 : r.codigo };
}

// ---- o despertar (acordar do v1) ----
const FORMATOS = [/^(\d{2}):(\d{2})$/, /^(\d{1,2})(?::(\d{2}))?\s?(am|pm)$/i]; // 24 h, depois 12 h

// "18:58" / "6pm" / "7:30 PM" → [hora, minuto] do dia, ou null
export function hora(t) {
  const [, h, m = '0', ap] = t.trim().match(FORMATOS[0]) ?? t.trim().match(FORMATOS[1]) ?? [];
  if (h === undefined) return null;
  let hh = Number(h);
  if (ap === undefined ? hh > 23 : hh < 1 || hh > 12) return null;
  if (Number(m) > 59) return null;
  if (ap !== undefined) hh = (hh % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0);
  return [hh, Number(m)];
}

// o primeiro instante depois de `agora` que fica 2 min depois da hora local h:m (o setDate mantém a hora local numa mudança de hora)
export function despertar(agora, [h, m]) {
  const t = new Date(agora);
  t.setHours(h, m, 0, 0);
  if (t.getTime() + 2 * MIN <= agora) t.setDate(t.getDate() + 1);
  return t.getTime() + 2 * MIN;
}

async function acordar(args) {
  let o;
  try { o = parseArgs({ args, options: { at: { type: 'string' }, cron: { type: 'boolean' }, sleep: { type: 'boolean' } } }).values; } catch { o = {}; }
  if (o.at === undefined || (o.cron && o.sleep)) { console.error('uso: node forge/continuidade/batimento.mjs acordar --at <hora> [--cron | --sleep]'); return 1; }
  const hm = hora(o.at);
  if (!hm) { console.error(`hora de reposição desconhecida: ${o.at}`); return 1; }
  const injetado = Number(process.env.FORGE_NOW_MS);
  const t0 = injetado > 0 ? injetado : Date.now(), real0 = Date.now(); // NaN e 0 não são relógios
  const w = despertar(t0, hm), d = new Date(w);
  if (o.cron) console.log(`${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`);
  else if (o.sleep) {
    // o tempo real que passa, contado a partir do «agora» injetado; relido às fatias para uma máquina que dormiu não dormir de mais
    for (let falta = w - t0; falta > 0; falta = w - (t0 + Date.now() - real0)) await new Promise((r) => setTimeout(r, Math.min(falta, 30000)));
    console.log('acordar: agora');
  } else console.log(`acordar: ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())} local (${d.toISOString()})`);
  return 0;
}

if (ehPrincipal(import.meta.url)) {
  const a = process.argv.slice(2);
  if (a[0] === 'acordar') process.exitCode = await acordar(a.slice(1));
  else {
    try {
      const o = { logs: [] };
      for (let i = 0; i < a.length; i++) {
        const v = () => { if (a[i + 1] === undefined) throw new Error(`${a[i]} pede um valor`); return a[++i]; };
        if (a[i] === '--raiz') o.raiz = resolve(v()); else if (a[i] === '--arquivo') o.arquivo = resolve(v()); else if (a[i] === '--agora') o.agora = v();
        else if (a[i] === '--registo') o.registo = resolve(v()); else if (a[i] === '--log') o.logs.push(v()); else if (a[i] === '--janela-h') o.janelaH = Number(v());
        else throw new Error(`opção desconhecida: ${a[i]}`);
      }
      o.raiz ??= process.cwd();
      const r = batimento(o);
      console.log(r.texto);
      if (r.erro) console.error(`batimento: a linha não se gravou no checkpoint (${r.erro})`);
      else console.log(r.linha);
      process.exitCode = r.codigo;
    } catch (e) { console.error(`batimento: ${e.message.split('\n')[0]}`); process.exitCode = 3; }
  }
}
