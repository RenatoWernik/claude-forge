// Campo E2E obrigatório na entrega do implementador (P15; porta do entrega-e2e.mjs do projeto anterior, #591, #618, #632). Casos de origem do projeto anterior (06/12): três entregas
// seguidas sem E2E corrido (só scripts sem registo; uma página nova sem E2E; E2E de sucesso só com mocks), só descobertas na suíte completa.
// O implementador entrega com um registo `<entrega_e2e.pasta>/<ticket>.json` no diff do ticket (a pasta e os globs vêm do forge.config.json, secção `entrega_e2e`):
//   node forge/motor/prova-e2e.mjs 591 <suite> ...    gera o registo local (contagens escritas à mão não provam a execução)
//   { "ticket": 591, "e2e": { "corridos": [{ "spec": "e2e/x.spec.mjs", "passou": 3, "falhou": 0, "ci_run": 4784321 }] } }  o spec correu na CI (o testes-ci imprime o id do run)
//   { "ticket": 591, "e2e": { "nao_aplicavel": "motivo" } }                                                             o diff não toca em nada que o E2E exercita
// Os specs escrevem-se a partir de `relativo_a` (o cwd do runner E2E; com ou sem esse prefixo). O merge verificado (ticket → lote) chama `exige` antes de qualquer
// worktree (seam `entrega` de mv-seams.mjs) e recusa (saída 2) com os problemas. Os specs afetados saem do diff do ticket: os `specs` que ele toca e os specs que
// importam (transitivamente) um `apoio` que ele toca. Só biblioteca padrão.
import { spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import { validarConfig } from '../config.mjs';
import { runDeCi } from './mv-ci.mjs';
import { lerProva } from './prova-e2e.mjs';
import { cenariosNoDestino } from './risco.mjs';

// matchesGlob não tem `dot`: um segmento que começa por ponto passa a começar por outro carácter, igual no ficheiro e no glob (como no check-ticket)
const semPonto = (s) => s.replace(/(^|\/)\./g, '$1․');
const norm = (s) => (s ? posix.normalize(s.replaceAll('\\', '/')).replace(/^(?:\.\/)+/, '').replace(/\/+$/, '').toLowerCase() : '');
export const casa = (f, globs) => {
  const nf = norm(f);
  return globs.some((g) => {
    const p = norm(g);
    return nf === p || posix.matchesGlob(semPonto(nf), semPonto(p));
  });
};

// a forma a partir da secção `entrega_e2e` (validada, com os padrões); `cfg` é a secção
export function forma(cfg) {
  const pasta = cfg.pasta.replaceAll('\\', '/').replace(/\/+$/, '');
  const pastaNorm = norm(pasta);
  const relBase = norm(cfg.relativo_a);
  const eSpec = (f) => casa(f, cfg.specs);
  const eTs = (f) => eSpec(f) || casa(f, cfg.apoios);
  const mapeados = (f) => (cfg.cobertura ?? []).filter((x) => casa(f, x.caminhos)).map((x) => x.spec);
  const rel = (f) => {
    if (!relBase || !norm(f).startsWith(`${relBase}/`)) return f;
    return posix.normalize(String(f).replaceAll('\\', '/')).replace(/^(?:\.\/)+/, '').slice(relBase.length + 1);
  };
  return {
    cfg,
    pasta,
    eRegisto: (f) => norm(posix.dirname(String(f).replaceAll('\\', '/'))) === pastaNorm && norm(f).endsWith('.json'),
    eSpec,
    eTs,
    mapeados,
    exercita: (f) => eTs(f) || casa(f, cfg.exercita) || mapeados(f).length > 0,
    rel,
  };
}

// #632 no Forge: o run vem do runDeCi genérico ({ sha, conclusao, jobs: [{ nome: 'alvos-<dona>', conclusao, alvos: [caminhos a partir da raiz] | null }] });
// conta o JOB que correu o spec (um ficheiro só tem uma dona, por isso um só job o corre), nunca a conclusão do run inteiro
function problemasDoRun(F, spec, id, { ciRun, desdeRun }) {
  const rel = F.rel(spec), onde = `${rel}: ci_run ${id}`;
  if (!Number.isInteger(id) || id <= 0) return [`${rel}: "ci_run" tem de ser o id (inteiro) do run da CI, o que o testes-ci imprime`];
  if (!ciRun || !desdeRun) return [`${onde}: não consegui verificar o run (sem acesso à CI)`];
  const run = ciRun(id);
  if (!run) return [`${onde}: o run não existe (ou o gh não o devolveu)`];
  const specNorm = norm(spec);
  const jobs = run.jobs ?? [], job = jobs.find((j) => j.alvos?.some((a) => typeof a === 'string' && norm(a) === specNorm));
  if (!job) {
    const partes = jobs.flatMap((j) => j.alvos ?? []).filter((a) => typeof a === 'string' && norm(a).startsWith(`${specNorm}::`));
    if (partes.length) return [`${onde}: o run correu só parte do spec (${partes.map(F.rel).join(', ')}): o ci_run prova o spec inteiro, corra-o sem ::<id>`];
    const cegos = jobs.filter((j) => j.alvos === null).map((j) => j.nome);
    if (cegos.length) return [`${onde}: não consegui verificar o run (o log de ${cegos.join(', ')} não se leu)`];
    return [`${onde}: o run não correu o spec ${rel} (correu: ${jobs.flatMap((j) => j.alvos ?? []).map(F.rel).join(', ') || 'nenhum'})`];
  }
  if (job.conclusao !== 'success') return [`${onde}: o job ${job.nome} não passou (${job.conclusao ?? 'sem conclusão'})`];
  const alterados = desdeRun(run.sha);
  if (!alterados) return [`${onde}: o commit do run (${String(run.sha).slice(0, 7)}) não é antepassado da entrega: corra o testes-ci na ponta do ramo`];
  return alterados.length ? [`${onde}: o código do E2E mudou depois do run ${id} (${alterados.slice(0, 4).join(', ')}${alterados.length > 4 ? ', …' : ''}): corra o testes-ci de novo na ponta do ramo`] : [];
}
const IMPORTA = /(?:from|import)\s*\(?\s*['"](\.[^'"]*)['"]/g;
// P19a (ADR-0020): um import sem extensão resolve para o ficheiro com qualquer extensão (ou o index da pasta), sem uma lista de extensões de uma linguagem;
// por esta ordem: o próprio caminho, caminho.<ext>, caminho/index.<ext> (dentro de cada forma, por ordem alfabética, para ser determinístico)
const resolveCaminho = (base, ts) => [base, ...[...ts].filter((c) => c.startsWith(`${base}.`) && /^\.[\w-]+$/.test(c.slice(base.length))).sort(),
  ...[...ts].filter((c) => c.startsWith(`${base}/index.`) && /^\/index\.[\w-]+$/.test(c.slice(base.length))).sort()].find((c) => ts.has(c));

// `ficheiros`: o diff do ticket; `lista`: os ficheiros da árvore da ponta do ticket; `ler(f)`: o texto de um ficheiro dessa árvore, ou null.
export function especsAfetadas(ficheiros, { lista, ler, F }) {
  const tsPorNorm = new Map(lista.filter(F.eTs).map((f) => [norm(f), f]));
  const tsNorm = new Set(tsPorNorm.keys()), rev = new Map();
  const resolve = (de, rel) => { const base = norm(posix.join(posix.dirname(norm(de)), rel.replaceAll('\\', '/'))); return resolveCaminho(base, tsNorm); };
  for (const [k, f] of tsPorNorm) for (const m of (ler(f) ?? '').matchAll(IMPORTA)) { const alvo = resolve(f, m[1]); if (alvo) (rev.get(alvo) ?? rev.set(alvo, new Set()).get(alvo)).add(k); }
  const afetados = new Set(), fila = [];
  for (const f of ficheiros) { const k = norm(f); if (tsPorNorm.has(k) && !afetados.has(k)) { afetados.add(k); fila.push(k); } }
  while (fila.length) for (const i of rev.get(fila.pop()) ?? []) if (!afetados.has(i)) { afetados.add(i); fila.push(i); }
  return [...afetados].map((k) => tsPorNorm.get(k)).filter(F.eSpec).sort();
}

// A lista dos problemas da entrega (vazia = a entrega traz o campo E2E em ordem). `F` = forma(secção entrega_e2e).
// `ciRun(id)` → o run (runDeCi) ou null; `desdeRun(sha)` → os ficheiros alterados entre o commit do run e a ponta da entrega, ou null se esse commit não é antepassado.
// Um `ci_run` vale como prova do spec se o run existe, o job que correu o spec passou e nada do que o E2E exercita mudou depois dele.
// `cenariosDe(f)` → os cenários críticos da política de risco do destino que o ficheiro `f` toca ([] = nenhum; por omissão, nenhum ficheiro é
// crítico). T5a, critério V7 (caso de origem: revisão independente de 13/12, achado A1, e2e-repro E1-prova-forjada): a prova local é um JSON na pasta
// partilhada do git, com o nome igual ao resumo do próprio texto, e quem lá escreve fabrica um par válido sem correr spec nenhum. Protege contra
// engano, não contra falsificação. Por isso o spec que um ficheiro crítico do diff obriga a correr só se prova com um `ci_run` verificável; os
// outros specs da mesma entrega continuam a aceitar a prova local.
export function problemasDeEntrega(ficheiros, { lista, ler, F, ciRun = null, desdeRun = null, provaLocal = null, cenariosDe = () => [], suiteConfiavel = () => true }) {
  const registos = ficheiros.filter((f) => F.eRegisto(f) && ler(f) !== null);
  if (registos.length !== 1) {
    return [registos.length ? `há ${registos.length} registos de entrega no diff (${registos.join(', ')}): tem de haver um só`
      : `falta o registo de entrega ${F.pasta}/<ticket>.json com o campo "e2e" (specs afetados corridos, lista e contagens, ou "nao_aplicavel" com o motivo)`];
  }
  let e2e;
  try { e2e = JSON.parse(ler(registos[0])).e2e; } catch (e) { return [`${registos[0]} não é JSON legível: ${e.message}`]; }
  const afetados = especsAfetadas(ficheiros, { lista, ler, F }), exercitados = ficheiros.filter((f) => !F.eRegisto(f) && F.exercita(f)), p = [];
  if (!e2e || typeof e2e !== 'object') return [registos[0] + ': o campo "e2e" tem de trazer exatamente um de "corridos" (lista) ou "nao_aplicavel" (motivo)'];
  const ambos = 'corridos' in e2e && 'nao_aplicavel' in e2e, nenhum = !('corridos' in e2e) && !('nao_aplicavel' in e2e);
  if (ambos || nenhum) return [`${registos[0]}: o campo "e2e" tem de trazer exatamente um de "corridos" (lista) ou "nao_aplicavel" (motivo)`];
  if ('nao_aplicavel' in e2e) {
    if (typeof e2e.nao_aplicavel !== 'string' || e2e.nao_aplicavel.trim().length < 10) p.push(`${registos[0]}: "nao_aplicavel" precisa de um motivo escrito (10 caracteres, no mínimo)`);
    if (afetados.length) p.push(`"nao_aplicavel" recusado: o diff toca em specs do E2E que têm de ser corridos: ${afetados.map(F.rel).join(', ')}`);
    else if (exercitados.length) p.push(`"nao_aplicavel" recusado: o diff toca no que o E2E exercita (entrega_e2e.exercita: ${exercitados.slice(0, 4).join(', ')}${exercitados.length > 4 ? ', …' : ''}); corra o spec que o exerce e liste-o em "corridos"`);
    return p;
  }
  const c = e2e.corridos;
  if (!Array.isArray(c) || !c.length) return [`${registos[0]}: "corridos" tem de ser uma lista não vazia de { spec, passou, falhou }`];
  const listaPorNorm = new Map(lista.map((f) => [norm(f), f]));
  const nomes = new Set();
  // Sem mapa de uma alteração de produto, exigir a cobertura ampla. Uma dependência removida
  // também já não aparece no grafo da ponta. Um mapa nunca pode suprimir specs diretamente afetados.
  const exigidos = new Map();
  const exigeSpec = (s) => { const k = norm(s); if (!exigidos.has(k)) exigidos.set(k, listaPorNorm.get(k) ?? s); };
  for (const a of afetados) exigeSpec(a);
  // V7: spec → os cenários críticos dos ficheiros do diff que o exigem (pelos mesmos três caminhos por que um spec entra em `exigidos`)
  const emCritico = new Map();
  const marca = (spec, cs) => { const k = norm(spec); for (const c of cs) (emCritico.get(k) ?? emCritico.set(k, new Set()).get(k)).add(c); };
  const criticosDoGrafo = ficheiros.filter((f) => !F.eRegisto(f) && F.eTs(f) && cenariosDe(f).length);
  if (criticosDoGrafo.length) for (const a of especsAfetadas(criticosDoGrafo, { lista, ler, F })) marca(a, criticosDoGrafo.flatMap(cenariosDe));
  // F7: a árvore final não vê o spec removido. O diff --no-renames mantém o caminho
  // anterior também numa renomeação. Somente o destino pode autorizar o seu substituto.
  const substitutos = new Map();
  for (const anterior of exercitados.filter((f) => F.eSpec(f) && !listaPorNorm.has(norm(f)))) {
    const trocas = (F.cfg.substituicoes ?? []).filter((x) => norm(x.anterior) === norm(anterior));
    const novo = trocas[0]?.novo;
    const novoCanon = novo ? listaPorNorm.get(norm(novo)) : undefined;
    if (trocas.length !== 1 || !novoCanon || !F.eSpec(novoCanon)) {
      p.push('spec removido: ' + anterior + '. Configure no destino uma única substituição em entrega_e2e.substituicoes e prove o novo spec');
      continue;
    }
    substitutos.set(norm(anterior), novoCanon);
    exigeSpec(novoCanon);
    marca(novoCanon, cenariosDe(anterior));
  }
  for (const f of exercitados) {
    const m = F.mapeados(f), cs = cenariosDe(f);
    for (const a of m) {
      const alvo = substitutos.get(norm(a)) ?? listaPorNorm.get(norm(a)) ?? a;
      exigeSpec(alvo);
      marca(alvo, cs);
    }
    if (substitutos.has(norm(f))) continue;
    if (!m.length && (!F.eTs(f) || !listaPorNorm.has(norm(f)) || (!F.eSpec(f) && !especsAfetadas([f], { lista, ler, F }).length))) {
      for (const a of lista.filter(F.eSpec)) { exigeSpec(a); marca(a, cs); }
    }
  }
  // A única alteração permitida entre a prova e a ponta é o próprio registo de entrega.
  const regNorm = norm(registos[0]);
  const mudancas = desdeRun && ((sha) => desdeRun(sha)?.filter((f) => norm(f) !== regNorm) ?? null);
  const relBase = norm(F.cfg.relativo_a);
  for (const x of c) {
    const specBruto = typeof x?.spec === 'string' ? posix.normalize(x.spec.replaceAll('\\', '/')).replace(/^(?:\.\/)+/, '') : null;
    const candidato = specBruto === null || !specBruto || specBruto === '.'
      ? null
      : relBase && !norm(specBruto).startsWith(`${relBase}/`)
        ? `${relBase}/${specBruto}`
        : specBruto;
    const spec = candidato === null ? null : listaPorNorm.get(norm(candidato)) ?? null;
    if (!spec || !F.eSpec(spec)) { p.push(`spec corrido que não existe na árvore do ticket: ${JSON.stringify(x?.spec)}`); continue; }
    const specNorm = norm(spec);
    nomes.add(specNorm);
    if (!Number.isInteger(x.passou) || !Number.isInteger(x.falhou) || x.passou < 0 || x.falhou < 0) p.push(`${F.rel(spec)}: "passou" e "falhou" têm de ser inteiros`);
    else if (x.falhou > 0) p.push(`${F.rel(spec)}: ${x.falhou} teste(s) vermelho(s) na entrega`);
    else if (x.passou === 0) p.push(`${F.rel(spec)}: 0 testes passados (um spec que não correu não conta)`);
    else if (x.ci_run !== undefined) p.push(...problemasDoRun(F, spec, x.ci_run, { ciRun, desdeRun: mudancas }));
    else if (emCritico.has(specNorm)) {
      p.push(`${F.rel(spec)}: o diff toca num cenário crítico da política de risco do destino (${[...emCritico.get(specNorm)].join(', ')}) e este spec é a prova dele; `
        + 'aí a prova local não basta, porque fica na pasta do git, onde quem implementa também escreve. Indique o "ci_run" de um run da CI que correu o spec na ponta do ramo');
    } else {
      const local = provaLocal?.(x.prova_local);
      const casam = local && mudancas && mudancas(local.sha)?.length === 0
        ? (local.corridos ?? []).filter((v) =>
          typeof v?.spec === 'string' && norm(v.spec) === specNorm && v.passou === x.passou && v.falhou === x.falhou &&
          F.cfg.cobertura?.some((m) => norm(m.spec) === specNorm && m.suite === v.suite))
        : [];
      if (!casam.length) {
        p.push(F.rel(spec) + ': falta prova local válida para esta versão. Corra node forge/motor/prova-e2e.mjs <ticket> <suite> ou indique ci_run');
      } else if (!casam.some((v) => suiteConfiavel(v.suite))) {
        p.push(`${F.rel(spec)}: a suíte "${casam[0].suite}" em forge/suites.json foi alterada ou criada neste ticket: a prova local exige a definição do destino ou um ci_run verificado`);
      }
    }
  }
  for (const [k, a] of exigidos) if (!nomes.has(k)) p.push(`spec afetado pelo diff e não corrido: ${F.rel(a)}`);
  return p;
}

// O seam `entrega` do merge verificado (mv-seams.mjs): os problemas da entrega do ticket `o.origem` para `o.destino` (vazio = em ordem ou desligado). O merge
// verificado chama-o em ticket → lote ou ticket → principal no modo direto (exigeEntregaE2E). Liga-se com `entrega_e2e.ligado` na ponta do ticket OU na do destino
// (um lote anterior não o tem); a pasta e o relativo_a vêm do destino quando ele liga, e os globs juntam os dois lados. Um git que não lê é um problema, nunca
// «sem problemas» (falha fechada). `gh`: a função (args, cwd) do mv-ci, ou o nome/caminho do executável.
export function exige(raiz, o, { gh } = {}) {
  const git = (...a) => spawnSync('git', ['-C', raiz, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const mostra = (ref, f) => { const r = git('show', `${ref}:${f}`); return r.status === 0 ? r.stdout : null; };
  const secao = (ref) => {
    const texto = mostra(ref, 'forge.config.json');
    return texto === null ? null : validarConfig(JSON.parse(texto.replace(/^\uFEFF/, ''))).entrega_e2e;
  };
  let so, sd;
  try { so = secao(o.origem); sd = secao(o.destino); }
  catch (e) { return ['não consegui validar a configuração E2E: ' + e.message]; }
  if (!so?.ligado && !sd?.ligado) return [];
  // um ticket não afrouxa a própria checagem: com o destino ligado, pasta, relativo_a, apoios e substituicoes vêm dele (um ticket que esvazia
  // `specs` ou alarga `apoios` no seu forge.config.json não dispensa os specs amplos nem os afetados)
  const une = (k) => [...new Set([...(so?.[k] ?? []), ...(sd?.[k] ?? [])])];
  const F = forma({ ...(sd?.ligado ? sd : so), specs: une('specs'), apoios: sd?.ligado ? (sd.apoios ?? []) : (so?.apoios ?? []),
    exercita: une('exercita'), substituicoes: sd?.ligado ? sd.substituicoes : [] });
  const mb = git('merge-base', o.destino, o.origem), d = mb.status === 0 ? git('diff', '--name-only', '--no-renames', '-z', mb.stdout.trim(), o.origem) : mb;
  const l = git('ls-tree', '-r', '--name-only', '-z', o.origem);
  if (mb.status !== 0 || d.status !== 0 || l.status !== 0) return [`não consegui ler o diff do ticket ${o.origem}: ${(mb.stderr || d.stderr || l.stderr).trim() || 'git falhou'}`];
  const nomes = (r) => r.stdout.split('\0').filter(Boolean);
  // V7: a política de risco lê-se do destino (o ticket não escolhe o que é crítico). Sem forge.risco.json no destino nenhum ficheiro é crítico; uma
  // política que não se lê ou não é válida é um problema, nunca «sem política» (falha fechada).
  let cenariosDe;
  try { cenariosDe = cenariosNoDestino(raiz, o.destino) ?? (() => []); }
  catch (e) { return [`não consegui ler a política de risco do destino (forge.risco.json em ${o.destino}): ${String(e?.message ?? e).split('\n')[0]}`]; }
  const desdeRun = (sha) => { if (!/^[0-9a-f]{7,40}$/i.test(String(sha))) return null; const a = git('merge-base', '--is-ancestor', sha, o.origem), df = a.status === 0 ? git('diff', '--name-only', '--no-renames', '-z', sha, o.origem) : null; return df?.status === 0 ? nomes(df) : null; };
  const [cmd, pre] = typeof gh === 'string' && /\.[cm]?js$/.test(gh) ? [process.execPath, [gh]] : [gh ?? 'gh', []]; // um gh falso em .mjs corre com o node (como no portão)
  const ghF = typeof gh === 'function' ? gh : (args, cwd) => spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000, windowsHide: true });
  let suiteConfiavel = () => true;
  if (sd?.ligado) {
    const suitesDestText = mostra(o.destino, 'forge/suites.json');
    const suitesOrigText = mostra(o.origem, 'forge/suites.json');
    if (suitesDestText === null && suitesOrigText === null) {
      suiteConfiavel = () => true;
    } else if (suitesDestText === null || suitesOrigText === null) {
      suiteConfiavel = () => false;
    } else {
      let suitesDest = null, suitesOrig = null;
      try {
        suitesDest = JSON.parse(suitesDestText.replace(/^\uFEFF/, ''));
        suitesOrig = JSON.parse(suitesOrigText.replace(/^\uFEFF/, ''));
      } catch {
        suiteConfiavel = () => false;
      }
      if (suitesDest && suitesOrig) {
        suiteConfiavel = (nomeSuite) => {
          const defDest = Array.isArray(suitesDest.suites) ? suitesDest.suites.find((s) => s?.nome === nomeSuite) : undefined;
          const defOrig = Array.isArray(suitesOrig.suites) ? suitesOrig.suites.find((s) => s?.nome === nomeSuite) : undefined;
          return Boolean(nomeSuite && defDest && defOrig) && JSON.stringify(defDest) === JSON.stringify(defOrig);
        };
      } else {
        suiteConfiavel = () => false;
      }
    }
  }
  return problemasDeEntrega(nomes(d), { lista: nomes(l).filter(F.eTs), ler: (f) => mostra(o.origem, f), F, ciRun: (id) => runDeCi(raiz, id, { gh: ghF }), desdeRun, provaLocal: (id) => lerProva(raiz, id), cenariosDe, suiteConfiavel });
}
