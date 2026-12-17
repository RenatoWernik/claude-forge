#!/usr/bin/env node
// Replay do fail-fast (pacote P11; porta do mv-replay.mjs do projeto anterior, #548 A2). SIMULAÇÃO do fail-fast sobre as provas guardadas de merges verificados (.forge/merge-verificado/<id>.json e <id>/{juncao,destino}/.forge/resultados/*.json).
// Para cada prova completa (sem `parado`): a ordem que o histórico ANTERIOR a ela teria dado, o tempo que o executor local (série, paralelo 1) levaria a chegar à 1.ª NOVA FALHA confirmada
// (durações gravadas das suítes + a reprodução no destino dessa suíte; o isolado 3× não está gravado e conta 0) e o veredito. Não corre testes. Oráculo, por prova:
//   - o veredito não muda (REPROVADO continua REPROVADO; VERDE nunca muda: sem NOVA nada pára);
//   - os ids NOVA do replay são um SUBCONJUNTO não vazio dos da corrida completa (a paragem no 1.º confirmado vê só os da suíte que parou).
//   node forge/motor/mv-replay.mjs [--pasta <dir de provas>]     (por omissão <raiz>/.forge/merge-verificado); sai 1 se o oráculo falha em alguma prova
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerHistorico, ordemDeSuites, unidadesDaJuncao } from './mv-historico.mjs';
import { ehPrincipal } from '../principal.mjs';

const lerJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const soma = (m) => [...m.values()].reduce((a, d) => a + d.s, 0);

export function replay(pasta, { limites = new Map() } = {}) {
  const historico = lerHistorico(pasta), linhas = [];
  historico.forEach((h, i) => {
    const p = lerJson(join(pasta, `${h.id}.json`));
    if (!p || p.parado || p.conflitos?.length) return;
    const un = unidadesDaJuncao(pasta, h.id), destino = unidadesDaJuncao(pasta, h.id, 'destino'), suites = p.suites.filter((s) => un.has(s));
    if (!suites.length) return;
    const novas = (p.falhas ?? []).filter((f) => f.classe === 'nova'), antesIds = novas.map((f) => f.id);
    const ordem = ordemDeSuites(historico.slice(0, i), suites, limites); // só o que se sabia antes desta prova
    const total = soma(un) + soma(destino);
    let t = 0, parou = null;
    for (const s of ordem) {
      t += un.get(s).s;
      if (novas.some((f) => f.suite === s && !f.id.startsWith('unidade:'))) { t += destino.get(s)?.s ?? 0; parou = s; break; } // `unidade:` nunca se confirma: não pára
    }
    const depoisIds = parou ? novas.filter((f) => f.suite === parou && !f.id.startsWith('unidade:')).map((f) => f.id) : antesIds;
    const antes = novas.length ? 'REPROVADO' : p.codigo === 0 ? 'VERDE' : 'REPROVADO', depois = parou || novas.length ? 'REPROVADO' : antes;
    linhas.push({ id: h.id, quando: h.quando, antes, depois, idsAntes: antesIds.length, idsDepois: depoisIds.length, parouEm: parou, minAntes: Math.round(total / 6) / 10, minDepois: Math.round((parou ? t : total) / 6) / 10,
      ordem, ok: antes === depois && depoisIds.every((x) => antesIds.includes(x)) && (!antesIds.length || depoisIds.length > 0) });
  });
  return linhas;
}

export function formata(linhas) {
  const falhados = linhas.filter((l) => l.antes === 'REPROVADO'), verdes = linhas.filter((l) => l.antes === 'VERDE');
  const soma1 = (xs, k) => Math.round(xs.reduce((a, l) => a + l[k], 0) * 10) / 10;
  return [
    '| prova | veredito antes → depois | ids NOVA antes → depois | parou em | min antes → depois | oráculo |', '|---|---|---|---|---|---|',
    ...linhas.map((l) => `| ${l.id} | ${l.antes} → ${l.depois} | ${l.idsAntes} → ${l.idsDepois} | ${l.parouEm ?? '-'} | ${l.minAntes} → ${l.minDepois} | ${l.ok ? 'ok' : 'FALHA'} |`),
    `merges falhados: ${falhados.length}, ${soma1(falhados, 'minAntes')} → ${soma1(falhados, 'minDepois')} min (simulação em série a partir das durações gravadas; o isolado 3× conta 0); verdes: ${verdes.length}, mudanças de veredito: ${verdes.filter((l) => l.antes !== l.depois).length}`,
  ].join('\n');
}

if (ehPrincipal(import.meta.url)) {
  const i = process.argv.indexOf('--pasta'), pasta = i >= 0 ? resolve(process.argv[i + 1]) : resolve('.forge', 'merge-verificado');
  if (!existsSync(pasta)) { console.error(`mv-replay: ${pasta} não existe`); process.exit(2); }
  const linhas = replay(pasta);
  console.log(linhas.length ? formata(linhas) : 'mv-replay: nenhuma prova completa com resultados da junção');
  process.exit(linhas.some((l) => !l.ok) ? 1 : 0);
}
