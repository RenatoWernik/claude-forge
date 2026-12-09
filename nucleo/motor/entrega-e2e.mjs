// Campo E2E obrigatório na entrega do implementador (P15; porta do entrega-e2e.mjs do ADS, #591, #618, #632). Casos de origem do ADS (06/12): três entregas
// seguidas sem E2E corrido (só scripts sem registo; uma página nova sem E2E; E2E de sucesso só com mocks), só descobertas na suíte completa.
// O implementador entrega com um registo `<entrega_e2e.pasta>/<ticket>.json` no diff do ticket (a pasta e os globs vêm do forge.config.json, secção `entrega_e2e`):
//   { "ticket": 591, "e2e": { "corridos": [{ "spec": "e2e/x.spec.mjs", "passou": 3, "falhou": 0 }] } }               os specs afetados, corridos (lista + contagens)
//   { "ticket": 591, "e2e": { "corridos": [{ "spec": "e2e/x.spec.mjs", "passou": 3, "falhou": 0, "ci_run": 4784321 }] } }  o spec correu na CI (o testes-ci imprime o id do run)
//   { "ticket": 591, "e2e": { "nao_aplicavel": "motivo" } }                                                             o diff não toca em nada que o E2E exercita
// Os specs escrevem-se a partir de `relativo_a` (o cwd do runner E2E; com ou sem esse prefixo). O merge verificado (ticket → lote) chama `exige` antes de qualquer
// worktree (seam `entrega` de mv-seams.mjs) e recusa (saída 2) com os problemas. Os specs afetados saem do diff do ticket: os `specs` que ele toca e os specs que
// importam (transitivamente) um `apoio` que ele toca. Só biblioteca padrão.
import { spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import { validarConfig } from '../config.mjs';
import { runDeCi } from './mv-ci.mjs';

// matchesGlob não tem `dot`: um segmento que começa por ponto passa a começar por outro carácter, igual no ficheiro e no glob (como no check-ticket)
const semPonto = (s) => s.replace(/(^|\/)\./g, '$1․');
export const casa = (f, globs) => globs.some((g) => { const p = g.replaceAll('\\', '/').replace(/^\.\//, ''); return f === p || posix.matchesGlob(semPonto(f), semPonto(p)); });

// a forma a partir da secção `entrega_e2e` (validada, com os padrões); `cfg` é a secção
export function forma(cfg) {
  const pasta = cfg.pasta.replaceAll('\\', '/').replace(/\/+$/, '');
  const eSpec = (f) => casa(f, cfg.specs);
  const eTs = (f) => eSpec(f) || casa(f, cfg.apoios);
  return { cfg, pasta, eRegisto: (f) => posix.dirname(f) === pasta && f.endsWith('.json'), eSpec, eTs, exercita: (f) => eTs(f) || casa(f, cfg.exercita), rel: (f) => (cfg.relativo_a && f.startsWith(cfg.relativo_a) ? f.slice(cfg.relativo_a.length) : f) };
}

// #632 no Forge: o run vem do runDeCi genérico ({ sha, conclusao, jobs: [{ nome: 'alvos-<dona>', conclusao, alvos: [caminhos a partir da raiz] | null }] });
// conta o JOB que correu o spec (um ficheiro só tem uma dona, por isso um só job o corre), nunca a conclusão do run inteiro
function problemasDoRun(F, spec, id, { ciRun, desdeRun }) {
  const rel = F.rel(spec), onde = `${rel}: ci_run ${id}`;
  if (!Number.isInteger(id) || id <= 0) return [`${rel}: "ci_run" tem de ser o id (inteiro) do run da CI, o que o testes-ci imprime`];
  if (!ciRun || !desdeRun) return [`${onde}: não consegui verificar o run (sem acesso à CI)`];
  const run = ciRun(id);
  if (!run) return [`${onde}: o run não existe (ou o gh não o devolveu)`];
  const jobs = run.jobs ?? [], job = jobs.find((j) => j.alvos?.includes(spec));
  if (!job) {
    const partes = jobs.flatMap((j) => j.alvos ?? []).filter((a) => a.startsWith(`${spec}::`));
    if (partes.length) return [`${onde}: o run correu só parte do spec (${partes.map(F.rel).join(', ')}): o ci_run prova o spec inteiro, corra-o sem ::<id>`];
    const cegos = jobs.filter((j) => j.alvos === null).map((j) => j.nome);
    if (cegos.length) return [`${onde}: não consegui verificar o run (o log de ${cegos.join(', ')} não se leu)`];
    return [`${onde}: o run não correu o spec ${rel} (correu: ${jobs.flatMap((j) => j.alvos ?? []).map(F.rel).join(', ') || 'nenhum'})`];
  }
  if (job.conclusao !== 'success') return [`${onde}: o job ${job.nome} não passou (${job.conclusao ?? 'sem conclusão'})`];
  const alterados = desdeRun(run.sha);
  if (!alterados) return [`${onde}: o commit do run (${String(run.sha).slice(0, 7)}) não é antepassado da entrega: corra o testes-ci na ponta do ramo`];
  const mexeu = alterados.filter(F.exercita);
  return mexeu.length ? [`${onde}: o código do E2E mudou depois do run ${id} (${mexeu.slice(0, 4).join(', ')}${mexeu.length > 4 ? ', …' : ''}): corra o testes-ci de novo na ponta do ramo`] : [];
}
const IMPORTA = /(?:from|import)\s*\(?\s*['"](\.[^'"]*)['"]/g;
// P19a (ADR-0020): um import sem extensão resolve para o ficheiro com qualquer extensão (ou o index da pasta), sem uma lista de extensões de uma linguagem;
// por esta ordem: o próprio caminho, caminho.<ext>, caminho/index.<ext> (dentro de cada forma, por ordem alfabética, para ser determinístico)
const resolveCaminho = (base, ts) => [base, ...[...ts].filter((c) => c.startsWith(`${base}.`) && /^\.[\w-]+$/.test(c.slice(base.length))).sort(),
  ...[...ts].filter((c) => c.startsWith(`${base}/index.`) && /^\/index\.[\w-]+$/.test(c.slice(base.length))).sort()].find((c) => ts.has(c));

// `ficheiros`: o diff do ticket; `lista`: os ficheiros da árvore da ponta do ticket; `ler(f)`: o texto de um ficheiro dessa árvore, ou null.
export function especsAfetadas(ficheiros, { lista, ler, F }) {
  const ts = new Set(lista.filter(F.eTs)), rev = new Map();
  const resolve = (de, rel) => { const base = posix.normalize(posix.join(posix.dirname(de), rel)); return resolveCaminho(base, ts); };
  for (const f of ts) for (const m of (ler(f) ?? '').matchAll(IMPORTA)) { const alvo = resolve(f, m[1]); if (alvo) (rev.get(alvo) ?? rev.set(alvo, new Set()).get(alvo)).add(f); }
  const afetados = new Set(), fila = ficheiros.filter((f) => ts.has(f));
  for (const f of fila) afetados.add(f);
  while (fila.length) for (const i of rev.get(fila.pop()) ?? []) if (!afetados.has(i)) { afetados.add(i); fila.push(i); }
  return [...afetados].filter(F.eSpec).sort();
}

// A lista dos problemas da entrega (vazia = a entrega traz o campo E2E em ordem). `F` = forma(secção entrega_e2e).
// `ciRun(id)` → o run (runDeCi) ou null; `desdeRun(sha)` → os ficheiros alterados entre o commit do run e a ponta da entrega, ou null se esse commit não é antepassado.
// Um `ci_run` vale como prova do spec se o run existe, o job que correu o spec passou e nada do que o E2E exercita mudou depois dele.
export function problemasDeEntrega(ficheiros, { lista, ler, F, ciRun = null, desdeRun = null }) {
  const registos = ficheiros.filter((f) => F.eRegisto(f) && ler(f) !== null);
  if (registos.length !== 1) {
    return [registos.length ? `há ${registos.length} registos de entrega no diff (${registos.join(', ')}): tem de haver um só`
      : `falta o registo de entrega ${F.pasta}/<ticket>.json com o campo "e2e" (specs afetados corridos, lista e contagens, ou "nao_aplicavel" com o motivo)`];
  }
  let e2e;
  try { e2e = JSON.parse(ler(registos[0])).e2e; } catch (e) { return [`${registos[0]} não é JSON legível: ${e.message}`]; }
  const afetados = especsAfetadas(ficheiros, { lista, ler, F }), exercitados = ficheiros.filter((f) => !F.eRegisto(f) && F.exercita(f)), p = [];
  const ambos = e2e && 'corridos' in e2e && 'nao_aplicavel' in e2e, nenhum = !e2e || (!('corridos' in e2e) && !('nao_aplicavel' in e2e));
  if (ambos || nenhum) return [`${registos[0]}: o campo "e2e" tem de trazer exatamente um de "corridos" (lista) ou "nao_aplicavel" (motivo)`];
  if ('nao_aplicavel' in e2e) {
    if (typeof e2e.nao_aplicavel !== 'string' || e2e.nao_aplicavel.trim().length < 10) p.push(`${registos[0]}: "nao_aplicavel" precisa de um motivo escrito (10 caracteres, no mínimo)`);
    if (afetados.length) p.push(`"nao_aplicavel" recusado: o diff toca em specs do E2E que têm de ser corridos: ${afetados.map(F.rel).join(', ')}`);
    else if (exercitados.length) p.push(`"nao_aplicavel" recusado: o diff toca no que o E2E exercita (entrega_e2e.exercita: ${exercitados.slice(0, 4).join(', ')}${exercitados.length > 4 ? ', …' : ''}); corra o spec que o exerce e liste-o em "corridos"`);
    return p;
  }
  const c = e2e.corridos;
  if (!Array.isArray(c) || !c.length) return [`${registos[0]}: "corridos" tem de ser uma lista não vazia de { spec, passou, falhou }`];
  const nomes = new Set();
  for (const x of c) {
    const norm = typeof x?.spec === 'string' ? posix.normalize(x.spec.replaceAll('\\', '/')) : null;
    const spec = norm === null ? null : F.cfg.relativo_a && !norm.startsWith(F.cfg.relativo_a) ? `${F.cfg.relativo_a}${norm}` : norm;
    if (!spec || !F.eSpec(spec) || !lista.includes(spec)) { p.push(`spec corrido que não existe na árvore do ticket: ${JSON.stringify(x?.spec)}`); continue; }
    nomes.add(spec);
    if (!Number.isInteger(x.passou) || !Number.isInteger(x.falhou) || x.passou < 0 || x.falhou < 0) p.push(`${F.rel(spec)}: "passou" e "falhou" têm de ser inteiros`);
    else if (x.falhou > 0) p.push(`${F.rel(spec)}: ${x.falhou} teste(s) vermelho(s) na entrega`);
    else if (x.passou === 0) p.push(`${F.rel(spec)}: 0 testes passados (um spec que não correu não conta)`);
    if (x.ci_run !== undefined) p.push(...problemasDoRun(F, spec, x.ci_run, { ciRun, desdeRun }));
  }
  for (const a of afetados) if (!nomes.has(a)) p.push(`spec afetado pelo diff e não corrido: ${F.rel(a)}`);
  return p;
}

// O seam `entrega` do merge verificado (mv-seams.mjs): os problemas da entrega do ticket `o.origem` para `o.destino` (vazio = em ordem ou desligado). O merge
// verificado só o chama em ticket → lote fora de uma junção da principal (exigeEntregaE2E). Liga-se com `entrega_e2e.ligado` na ponta do ticket OU na do destino
// (um lote anterior não o tem); a pasta e o relativo_a vêm do destino quando ele liga, e os globs juntam os dois lados. Um git que não lê é um problema, nunca
// «sem problemas» (falha fechada). `gh`: a função (args, cwd) do mv-ci, ou o nome/caminho do executável.
export function exige(raiz, o, { gh } = {}) {
  const git = (...a) => spawnSync('git', ['-C', raiz, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const mostra = (ref, f) => { const r = git('show', `${ref}:${f}`); return r.status === 0 ? r.stdout : null; };
  const secao = (ref) => { try { return validarConfig(JSON.parse((mostra(ref, 'forge.config.json') ?? 'null').replace(/^﻿/, ''))).entrega_e2e; } catch { return null; } };
  const so = secao(o.origem), sd = secao(o.destino);
  if (!so?.ligado && !sd?.ligado) return [];
  // um ticket não afrouxa a própria checagem: com o destino ligado, a pasta e o relativo_a são os dele, e os globs juntam os dois lados (um ticket que esvazia
  // `specs` no seu forge.config.json continua a ter de correr o spec que toca)
  const une = (k) => [...new Set([...(so?.[k] ?? []), ...(sd?.[k] ?? [])])];
  const F = forma({ ...(sd?.ligado ? sd : so), specs: une('specs'), apoios: une('apoios'), exercita: une('exercita') });
  const mb = git('merge-base', o.destino, o.origem), d = mb.status === 0 ? git('diff', '--name-only', '--no-renames', '-z', mb.stdout.trim(), o.origem) : mb;
  const l = git('ls-tree', '-r', '--name-only', '-z', o.origem);
  if (mb.status !== 0 || d.status !== 0 || l.status !== 0) return [`não consegui ler o diff do ticket ${o.origem}: ${(mb.stderr || d.stderr || l.stderr).trim() || 'git falhou'}`];
  const nomes = (r) => r.stdout.split('\0').filter(Boolean);
  const desdeRun = (sha) => { if (!/^[0-9a-f]{7,40}$/i.test(String(sha))) return null; const a = git('merge-base', '--is-ancestor', sha, o.origem), df = a.status === 0 ? git('diff', '--name-only', '--no-renames', '-z', sha, o.origem) : null; return df?.status === 0 ? nomes(df) : null; };
  const [cmd, pre] = typeof gh === 'string' && /\.[cm]?js$/.test(gh) ? [process.execPath, [gh]] : [gh ?? 'gh', []]; // um gh falso em .mjs corre com o node (como no portão)
  const ghF = typeof gh === 'function' ? gh : (args, cwd) => spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000, windowsHide: true });
  return problemasDeEntrega(nomes(d), { lista: nomes(l).filter(F.eTs), ler: (f) => mostra(o.origem, f), F, ciRun: (id) => runDeCi(raiz, id, { gh: ghF }), desdeRun });
}
