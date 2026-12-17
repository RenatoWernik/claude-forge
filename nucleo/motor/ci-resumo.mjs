#!/usr/bin/env node
// Resumo da corrida da CI (pacote P13; porta do ci-resumo.mjs do projeto anterior em versão anterior, #509): uma linha por unidade (resultado e duração), mais as unidades fora do CI com o motivo.
// Lê os jobs da própria corrida pela API (GITHUB_TOKEN, permissão actions: read), escreve em $GITHUB_STEP_SUMMARY e sai 1 se alguma unidade não ficou verde.
//   GITHUB_TOKEN=… GITHUB_REPOSITORY=… GITHUB_RUN_ID=… FORA='[{"nome":…,"motivo":…}]' node forge/motor/ci-resumo.mjs
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { ehPrincipal } from '../principal.mjs';

const OK = new Set(['success']);

// jobs: o `jobs` da API; só contam os da matriz (os que têm o prefixo `unidade: `)
export function tabela(jobs, fora = []) {
  const unidades = jobs.filter((j) => /^(?:ci \/ )?unidade: /.test(j.name)).map((j) => {
    const seg = j.started_at && j.completed_at ? Math.max(0, Math.round((Date.parse(j.completed_at) - Date.parse(j.started_at)) / 1000)) : 0;
    return { nome: j.name.replace(/^(?:ci \/ )?unidade: /, ''), conclusao: j.conclusion ?? j.status, seg };
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt', { numeric: true }));
  const falhas = unidades.filter((u) => !OK.has(u.conclusao));
  const min = (s) => `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  const linhas = [
    `## Suíte na CI: ${falhas.length ? `${falhas.length} unidade(s) não verdes de ${unidades.length}` : `${unidades.length} unidades verdes`}`,
    '', '| Unidade | Resultado | Duração |', '|---|---|---|',
    ...unidades.map((u) => `| ${u.nome} | ${OK.has(u.conclusao) ? 'verde' : `**${u.conclusao}**`} | ${min(u.seg)} |`),
    '', `Minutos de runner somados (por unidade, sem arredondar): ${(unidades.reduce((a, u) => a + u.seg, 0) / 60).toFixed(1)}`,
  ];
  if (fora.length) linhas.push('', '### Fora da CI (só no PC)', '', '| Unidade | Motivo |', '|---|---|', ...fora.map((f) => `| ${f.nome} | ${f.motivo} |`));
  return { texto: linhas.join('\n') + '\n', falhas: falhas.length, total: unidades.length };
}

if (ehPrincipal(import.meta.url)) {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_STEP_SUMMARY } = process.env;
  const jobs = [];
  for (let p = 1; ; p++) {
    const r = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/jobs?per_page=100&page=${p}`, { headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } });
    if (!r.ok) { console.error(`ci-resumo: a API respondeu ${r.status}`); process.exit(2); }
    const j = await r.json();
    jobs.push(...j.jobs);
    if (j.jobs.length < 100) break;
  }
  const t = tabela(jobs, JSON.parse(process.env.FORA || '[]'));
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, t.texto); else console.log(t.texto);
  process.exit(t.falhas || !t.total ? 1 : 0);
}
