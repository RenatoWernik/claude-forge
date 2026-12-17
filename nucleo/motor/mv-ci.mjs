// O executor do merge verificado que corre as suítes na CI (pacote P13; porta do mv-ci.mjs do projeto anterior em versão anterior, #546): o workflow da suíte do projeto
// (forge.config.json → ci.workflow, por omissão .github/workflows/suite.yml), no runner da variável FORGE_RUNNER (ADR-0007), em vez do PC.
// Mesmo contrato do `executa` do executor.mjs: `executaCi(['--suites', a,b, '--raiz', w], { saida, … })` devolve o código de saída (0 verde, 1 vermelho, 2 e 4
// vindos do executor local) e deixa em w/.forge/resultados/ci-<run>.json o resultado no formato do executor (as unidades, com `tap` = o log do job em
// w/.forge/ci/<run>/), por isso o merge-verificado.mjs não muda a classificação (afetadas, pré-existentes, lista de falhas conhecidas): só QUEM corre as suítes.
// Como: empurra o HEAD de w para um ramo descartável `junta-…`, despacha o workflow só com as unidades pedidas, espera o run, lê os jobs e os logs pelo `gh`
// e apaga o ramo. O que a CI não corre (`so_local` no manifesto) e os jobs que nunca chegaram a correr o comando (quota, runner, preparação) vão para o
// executor local (híbrido); se a CI nem arranca (push, despacho, run sem jobs, tempo) tudo vai para o local, salvo `forcado` (sem fallback).
// (projeto anterior #548, fail-fast) com `vigia`, cada vez que jobs de unidade acabam vermelhos (e o complemento local já acabou: o isolado 3× do vigia usa o ambiente de
// testes do PC, que o complemento também usa) o vigia recebe as unidades vermelhas até agora; se disser `true` (NOVA confirmada) o run é cancelado e o
// resultado fica `completo: false, parado: true` só com as unidades que acabaram: as outras nunca correram (nada volta ao executor local) e o merge é
// REPROVADO, nunca verde. Só biblioteca padrão.
// (projeto anterior #632, `direto`, para o testes-ci, P13b) os alvos que um implementador escolhe correm no mesmo workflow sobre a PRÓPRIA branch dele, já empurrada: sem
// ramo `junta-`, com o input `alvos` e as unidades sintéticas `alvos-<dona>` (o `--alvos` do ci-matriz.mjs, P13b); o resto (espera, leitura dos jobs e dos
// logs, resultado no formato do executor) é este mesmo código.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { lerConfig } from '../config.mjs';
import { semDependencias } from './cache-deps.mjs';
import { NODE_TEST, PREFIXO_ALVOS, ficheirosDeGlobs, lerProjeto } from './ci-matriz.mjs';
import { contagens, estadoDe, flakiesDe, fotografaArvore, prepararManifesto } from './executor.mjs';
import { lerFormatos } from './formatos.mjs';

// os formatos do perfil da worktree (P19a); um perfil ilegível conta como nenhum (o executor recusa-o antes, com a correção)
const formatosDe = (w) => { try { return lerFormatos(w).formatos; } catch { return {}; } };

export class CiIndisponivel extends Error {}
// o workflow é «o do Forge» se corre no runner da variável FORGE_RUNNER (ADR-0007; no projeto anterior, #545: «corre na Ubicloud»). Um workflow antigo, sem ela, gastava
// os minutos do runner do GitHub, que o responsável pode não ter autorizado
export const MARCA_FLUXO = /vars\.FORGE_RUNNER/;
const MOTOR = 'forge/motor'; // onde o forge init instala o núcleo no projeto
const ghPadrao = (args, cwd) => spawnSync('gh', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000, windowsHide: true });
const git = (cwd, args, env = {}, input) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, ...env }, input, windowsHide: true });
const gitOk = (cwd, args, env, input) => { const r = git(cwd, args, env, input); if (r.status !== 0) throw new CiIndisponivel(`git ${args[0]}: ${(r.stderr || r.stdout || '').trim().split('\n')[0]}`); return r.stdout.trim(); };
const erro = (r) => (r.error?.message ?? (r.stderr || r.stdout || `saída ${r.status}`)).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4).join(' | ').slice(0, 500);
const fluxoDe = (w) => lerConfig(w).ci.workflow;

// null se a CI pode correr aqui; senão o motivo (o `origin` tem de ser o GitHub e o `gh` tem de estar autenticado)
export function ciViavel(raiz, { gh = ghPadrao } = {}) {
  const url = git(raiz, ['remote', 'get-url', 'origin']).stdout?.trim() ?? '';
  if (!/github\.com[:/]/.test(url)) return `o origin (${url || 'nenhum'}) não é o GitHub`;
  const r = gh(['auth', 'status'], raiz);
  return r.status === 0 ? null : `o gh não responde (${erro(r)})`;
}

// (projeto anterior #570) o fluxo da CI por omissão quando a junção ou o destino não têm o workflow do Forge: o de `ref` (a origin/<principal>) se ESSE o tem; senão
// null (nada muda: --ci recusa, sem --ci vai ao executor local). Um --ci-fluxo explícito manda sobre isto (é o chamador, merge-verificado.mjs, que escolhe).
export function fluxoDaMain(raiz, ref = `origin/${lerConfig(raiz).ramos.principal}`) {
  const r = git(raiz, ['show', `${ref}:${fluxoDe(raiz)}`]);
  return r.status === 0 && MARCA_FLUXO.test(r.stdout) ? ref : null;
}

// um commit por cima de HEAD que troca só os ficheiros e os campos de CI do manifesto pelos de `fluxo` (para uma junção que ainda não tem o workflow do
// Forge); o HEAD de w nunca muda
function sobrepoe(w, fluxo) {
  const pasta = mkdtempSync(join(tmpdir(), 'mv-ci-idx-')), env = { GIT_INDEX_FILE: join(pasta, 'idx') }, c = lerConfig(w), man = c.manifesto.suites;
  try {
    gitOk(w, ['read-tree', 'HEAD'], env);
    for (const f of [c.ci.workflow, `${MOTOR}/ci-matriz.mjs`, `${MOTOR}/ci-resumo.mjs`]) {
      const b = git(w, ['rev-parse', '--verify', '-q', `${fluxo}:${f}`]); // o que o ref não tem fica como está na junção
      if (b.status === 0) gitOk(w, ['update-index', '--add', '--cacheinfo', `100644,${b.stdout.trim()},${f}`], env);
    }
    // os campos de CI do manifesto (ci_*, so_local) também vêm do ref: sem eles uma unidade antiga corre sem a preparação ou o runner que pede e reprova por
    // causa da CI, não do código; `ci_preparacoes` (no topo) vem com eles
    const doRef = git(w, ['show', `${fluxo}:${man}`]), atual = git(w, ['show', `HEAD:${man}`]);
    if (doRef.status === 0 && atual.status === 0) {
      const ref = JSON.parse(doRef.stdout), m = JSON.parse(atual.stdout), eCi = (k) => /^ci_/.test(k) || k === 'so_local';
      for (const su of m.suites) {
        for (const k of Object.keys(su).filter(eCi)) delete su[k];
        Object.assign(su, Object.fromEntries(Object.entries(ref.suites.find((x) => x.nome === su.nome) ?? {}).filter(([k]) => eCi(k))));
      }
      if (ref.ci_preparacoes) m.ci_preparacoes = ref.ci_preparacoes; else delete m.ci_preparacoes;
      const h = gitOk(w, ['hash-object', '-w', '--stdin'], {}, JSON.stringify(m, null, 2) + '\n');
      gitOk(w, ['update-index', '--add', '--cacheinfo', `100644,${h},${man}`], env);
    }
    const arvore = gitOk(w, ['write-tree'], env);
    return gitOk(w, ['-c', 'user.name=merge-verificado', '-c', 'user.email=merge-verificado@local', 'commit-tree', arvore, '-p', 'HEAD', '-m', `merge-verificado: fluxo da CI de ${fluxo} (descartável)`], env);
  } finally { rmSync(pasta, { recursive: true, force: true }); }
}

// ---- COMPLEMENTO LOCAL OBRIGATÓRIO (projeto anterior, decisão de 05/12) ----
// A CI (Linux) não corre tudo o que o PC corre: os ficheiros de `ci_excluir` (testes que só existem em Windows) e os ficheiros de teste que saltam no Linux
// ficariam saltados na CI e dariam verde sem terem corrido. Por isso, com a CI, cada merge corre TAMBÉM no PC, em paralelo, uma unidade `<base>@windows` por
// cada um desses conjuntos, e só avança com a CI e o complemento verdes (o complemento reproduz-se no destino como qualquer vermelho; o merge verificado
// só o corre quando a união toca em código sensível ao Windows, mv-windows.mjs).
// (projeto anterior #564) as formas de salto por plataforma são da stack: o `salto_plataforma` do formato no perfil (P19a, ADR-0020) = { ficheiros (glob a partir da raiz
// do grupo), expressao (+ flags; QUALQUER forma de salto conta), alvos (o prefixo dos alvos no comando), tirar (prefixos de opções a tirar) }. O complemento
// corre o ficheiro inteiro no PC.
export const saltaNoLinux = (texto, salto) => (salto ? new RegExp(salto.expressao, salto.flags ?? 'im').test(texto) : false);
export const eComplemento = (nome) => nome.endsWith('@windows');
export const baseDe = (nome) => nome.replace(/@windows$/, '');
// `suites`: nomes do manifesto (ou já `…@windows`); devolve os complementos pedidos: [{ nome, base, comando, limite_s, suite, relativos?, lancador? }]
//  - `<unidade>@windows`: os ficheiros de `ci_excluir` (pelo nome) dos globs da unidade (`node-test`: `ficheiros`; `comando`: os elementos com `*`);
//  - `<grupo>@windows` (no projeto anterior, `backend@windows`): os ficheiros do `salto_plataforma.ficheiros` da raiz do grupo no mapa que saltam no Linux, com o comando do
//    1.º bloco desse grupo cujo formato tem `salto_plataforma` (os alvos são relativos à raiz do grupo: `relativos` e `lancador` dizem ao mv-windows.mjs de
//    onde vêm e qual é o script que os lança). Pede-se pelo próprio nome ou pelo `<unidade>@windows` de um bloco desses do grupo.
export function complementosLocais(w, suites) {
  const { manifesto: man, mapa } = lerProjeto(w), por = new Map(man.suites.map((x) => [x.nome, x])), formatos = formatosDe(w);
  const saltoDe = (s) => (Array.isArray(s.comando) ? formatos[s.formato]?.salto_plataforma ?? null : null), eComSalto = (s) => saltoDe(s) !== null;
  const bases = [...new Set(suites.map(baseDe))].map((n) => por.get(n)).filter(Boolean), saida = [];
  const pedidos = new Set([...suites, ...suites.filter(eComplemento).map((n) => por.get(baseDe(n))).filter((s) => s && eComSalto(s)).map((s) => `${s.grupo}@windows`)]);
  for (const b of bases) {
    if (!b.ci_excluir?.length) continue;
    const globs = b.tipo === 'node-test' ? b.ficheiros ?? [] : Array.isArray(b.comando) ? b.comando.filter((t) => t.includes('*')) : [];
    const ficheiros = ficheirosDeGlobs(w, globs).filter((f) => b.ci_excluir.includes(f.split('/').pop()));
    if (!ficheiros.length) continue;
    const cabeca = b.tipo === 'node-test' ? NODE_TEST : b.comando.filter((t) => !t.includes('*'));
    saida.push({ nome: `${b.nome}@windows`, base: b.nome, suite: b, limite_s: b.limite_s ?? 240, comando: [...cabeca, ...ficheiros] });
  }
  // os blocos com `salto_plataforma` de cada grupo: pedidos pelo nome do grupo (a reprodução no destino pede só `<grupo>@windows`) ou por um bloco desses
  const grupos = new Set([...bases.filter(eComSalto).map((b) => b.grupo), ...suites.filter(eComplemento).map(baseDe).filter((n) => !por.has(n))]);
  for (const g of grupos) {
    const bloco = bases.find((b) => eComSalto(b) && b.grupo === g) ?? man.suites.find((b) => eComSalto(b) && b.grupo === g), raiz = mapa.grupos?.[g]?.raiz;
    if (!bloco || !raiz) continue;
    const sp = saltoDe(bloco), alvos = sp.alvos, tirar = sp.tirar ?? [];
    const ficheiros = ficheirosDeGlobs(w, [`${raiz}/${sp.ficheiros}`]).filter((f) => saltaNoLinux(readFileSync(join(w, f), 'utf8'), sp)).map((f) => f.slice(raiz.length + 1));
    const k = bloco.comando.findIndex((t) => t.startsWith(alvos));
    if (ficheiros.length && k >= 0) saida.push({ nome: `${g}@windows`, base: bloco.nome, suite: bloco, limite_s: bloco.limite_s ?? 240, relativos: { [alvos]: `${raiz}/` }, lancador: k > 1 ? bloco.comando[k - 1] : undefined,
      comando: [...bloco.comando.slice(0, k), ...ficheiros, ...bloco.comando.slice(k).filter((t) => !t.startsWith(alvos) && !tirar.some((p) => t.startsWith(p)))] });
  }
  return saida.filter((c) => pedidos.has(c.nome));
}
// T6 (K11): a fotografia da árvore de antes da 1.ª corrida de um complemento fica ao lado do log dela; o repeteComplemento (merge-verificado.mjs) repõe a
// árvore a partir dessa fotografia antes de cada repetição
export const ficheiroDaArvore = (tap) => tap.replace(/\.log$/, '.arvore.json');
// corre um complemento no PC (assíncrono, para andar ao mesmo tempo que a CI); devolve a unidade no formato do executor. Na 1.ª corrida (`tentativa` 1)
// grava a fotografia da árvore: a `antes` que quem chama já tirou (vários complementos na mesma worktree partilham uma só), ou a que tira agora
export function correComplemento(w, c, { env = process.env, tentativa = 1, antes } = {}) {
  return new Promise((resolvido) => {
    const pasta = join('.forge', 'ci', 'local'), tap = join(pasta, `${c.nome.replace('@', '_')}${tentativa > 1 ? '.tentativa-' + tentativa : ''}.log`);
    const foto = tentativa === 1 ? (antes === undefined ? fotografaArvore(w) : antes) : undefined;
    mkdirSync(join(w, pasta), { recursive: true });
    if (tentativa === 1) writeFileSync(join(w, ficheiroDaArvore(tap)), JSON.stringify(foto));
    let out = '', fim = (status, extra = '') => { out += extra; writeFileSync(join(w, tap), out); const n = contagens(c.suite, out, status, formatosDe(w)); resolvido({ suite: c.nome, formato: c.suite.tipo === 'node-test' ? 'tap' : c.suite.formato, estado: status === 'limite' ? 'limite' : estadoDe(status, n), pass: n.pass, fail: n.fail, skip: n.skip ?? 0, todo: n.todo ?? 0, tap, ...flakiesDe(out) }); };
    const p = spawn(c.comando[0], c.comando.slice(1), { cwd: w, env, windowsHide: true, shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(c.comando[0]) });
    const t = setTimeout(() => { p.kill(); fim('limite', `\ncomplemento ${c.nome}: limite de ${c.limite_s} s\n`); fim = () => {}; }, c.limite_s * 1000);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('error', (e) => { clearTimeout(t); fim(1, `\n${e.message}\n`); });
    p.on('close', (code) => { clearTimeout(t); fim(code ?? 1); });
  });
}

// (projeto anterior #632; o P15 lê-o no registo de entrega) um run da CI pelo `gh`: o commit, a conclusão do run e, por cada job de alvos (`unidade: alvos-<dona>`), a
// conclusão e os ficheiros que correram, a partir da raiz (a linha `forge-alvos:` que o workflow imprime; nunca o eco do comando, onde o lançador e o
// `relativo_a` os confundiriam). `alvos: null` = o log do job não se leu. null se o run não se lê.
//   → { sha, conclusao, jobs: [{ nome: 'alvos-<dona>', conclusao, alvos: [..] | null }] }
export function runDeCi(raiz, id, { gh = ghPadrao } = {}) {
  const v = gh(['run', 'view', String(id), '--json', 'headSha,conclusion,jobs'], raiz);
  if (v.status !== 0) return null;
  let r; try { r = JSON.parse(v.stdout); } catch { return null; }
  const jobs = (r.jobs ?? []).filter((j) => j.name?.startsWith(`unidade: ${PREFIXO_ALVOS}`)).map((j) => {
    const l = gh(['api', `repos/{owner}/{repo}/actions/jobs/${j.databaseId}/logs`], raiz);
    const linha = l.status === 0 ? /^forge-alvos: (.*)$/m.exec(semHora(l.stdout))?.[1] ?? '' : null;
    return { nome: j.name.slice('unidade: '.length), conclusao: j.conclusion ?? null, alvos: linha === null ? null : linha.split(/\s+/).filter(Boolean) };
  });
  return { sha: r.headSha, conclusao: r.conclusion ?? null, jobs };
}

// (projeto anterior #632, #636) dois pedidos de alvos no mesmo HEAD despacham o mesmo workflow na mesma branch e o `gh run list` não diz de qual pedido é cada run. O
// trinco serializa só o intervalo «fotografia dos runs → despacho → run novo encontrado» (segundos): dentro dele o único run novo da branch é o do próprio
// despacho. Um trinco com mais de `velhoMs` é de um processo que morreu. Solta-se uma vez só, e só o trinco que é seu.
export async function tomaTrinco(ficheiro, dorme, { esperaMs = 300000, velhoMs = 300000 } = {}) {
  mkdirSync(dirname(ficheiro), { recursive: true });
  for (const t0 = Date.now(); ;) {
    try {
      const marca = `${process.pid}-${randomUUID()}`, fd = openSync(ficheiro, 'wx'); writeSync(fd, marca); closeSync(fd);
      let solto = false;
      return () => { if (solto) return; solto = true; try { if (readFileSync(ficheiro, 'utf8') === marca) unlinkSync(ficheiro); } catch { /* já não existe */ } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let idade = 0; try { idade = Date.now() - statSync(ficheiro).mtimeMs; } catch { continue; } // desapareceu entre o open e o stat: tenta de novo
      if (idade > velhoMs) { try { unlinkSync(ficheiro); } catch { /* outro processo limpou-o */ } continue; }
      if (Date.now() - t0 > esperaMs) throw new CiIndisponivel(`o trinco de despacho ${ficheiro} está ocupado há ${Math.round(esperaMs / 1000)} s (outro pedido de alvos neste diretório)`);
      await dorme(500);
    }
  }
}

const semHora = (t) => t.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, '');
// do log do job fica o que vem a partir do eco `+ <comando>` do passo da unidade (a preparação não entra nos ids dos testes)
const doComando = (t) => { const i = t.search(/^\+ /m); return i < 0 ? t : t.slice(i); };
const segundos = (j) => (j.startedAt && j.completedAt ? Math.max(0, Math.round((Date.parse(j.completedAt) - Date.parse(j.startedAt)) / 1000)) : 0);
const PIOR = ['fail', 'limite', 'erro', 'pass'];
const arg = (argv, n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };

export async function executaCi(argv, { direto = null, vigia = null, saida = console.log, gh = ghPadrao, executaLocal, preparaLocal = () => {}, preparaManifesto = prepararManifesto, complementoEnv = () => process.env, repeteComplemento = null, fluxo = null, forcado = false, dorme = (ms) => new Promise((r) => setTimeout(r, ms)), sondaMs = 30000, arranqueMs = 180000, maxMs = 3 * 3600000 } = {}) {
  const w = arg(argv, '--raiz'), pedidas = arg(argv, '--suites').split(',').filter(Boolean);
  const FLUXO = fluxoDe(w), nomeFluxo = basename(FLUXO), man = lerConfig(w).manifesto.suites;
  const porNome = new Map(lerProjeto(w).manifesto.suites.map((s) => [s.nome, s])), formatos = formatosDe(w);
  for (const [nome, formato] of Object.entries(direto?.sinteticas ?? {})) porNome.set(nome, { nome, tipo: 'comando', formato }); // as unidades dos alvos não vêm do manifesto
  const compl = complementosLocais(w, pedidas), emCi = pedidas.filter((n) => !eComplemento(n) && !porNome.get(n)?.so_local);
  const precisaPreparar = semDependencias(w);
  let preparouManifesto = false;
  if (compl.length) {
    await preparaLocal(w, [...new Set(compl.map((c) => c.base))]); // o PC precisa das dependências e do ambiente de testes para o complemento
    if (precisaPreparar) {
      const pr = await preparaManifesto(w, { saida });
      if (!pr?.ok) {
        saida(`merge-verificado: prepara do manifesto falhou (${pr?.motivo ?? 'erro desconhecido'})`);
        return 1;
      }
      preparouManifesto = true;
    }
  }
  let complementosAcabaram = !compl.length;
  // em paralelo com a CI; (v2.1.0, L4) um complemento vermelho repete o conjunto original (`repeteComplemento`, do merge-verificado) antes de contar.
  // T6 (K11): cada repetição repõe a árvore de antes da 1.ª corrida, por isso há uma só fotografia, tirada antes de qualquer complemento correr, e as
  // repetições vêm depois de TODOS acabarem a 1.ª corrida, uma de cada vez (repor a árvore com outro complemento a correr tirava-lhe os ficheiros)
  const antes = !compl.length ? undefined : repeteComplemento ? fotografaArvore(w) : null; // sem repetição ninguém lê a fotografia: não se tira
  const complementos = Promise.all(compl.map((c) => correComplemento(w, c, { env: complementoEnv(w, c.suite), antes })))
    .then(async (us) => { if (!repeteComplemento) return us; const fim = []; for (const [i, u] of us.entries()) fim.push(await repeteComplemento(w, compl[i], u)); return fim; })
    .finally(() => { complementosAcabaram = true; });
  const corridas = new Map(); // suite → unidade com o resultado da CI
  let ci = null;

  if (emCi.length) {
    try { ci = await correNoCi(); } catch (e) {
      if (!(e instanceof CiIndisponivel) || forcado) throw e;
      saida(`merge-verificado: CI indisponível (${e.message}); ${emCi.length} suíte(s) no executor local`);
    }
  }
  const feitosCompl = await complementos, parado = !!ci?.parado, locais = parado ? [] : pedidas.filter((n) => !corridas.has(n) && !eComplemento(n));
  let local = [];
  // (P13b) com alvos nada corre no PC: um job que não chegou a correr o comando sai com 4 já, sem dependências, sem preflight e sem o executor local
  if (direto && locais.length) {
    saida(`merge-verificado: CI: ${locais.join(', ')} não correu(eram) o comando no run ${ci?.run ?? '?'} (quota, runner ou preparação); com alvos nada corre no PC: saída 4`);
    return 4;
  }
  if (locais.length) {
    await preparaLocal(w, locais);
    let codigo = 3;
    const prep = precisaPreparar && !preparouManifesto ? ['--preparar'] : [];
    for (let i = 0; i < 1000 && codigo === 3; i++) codigo = await executaLocal(['--suites', locais.join(','), '--raiz', w, ...prep, ...(i ? ['--continuar'] : [])], { saida });
    if (!corridas.size && !feitosCompl.length) return codigo; // nada correu na CI nem em complementos: o resultado é o do executor local, tal e qual
    if (codigo !== 0 && codigo !== 1) return codigo;
    const pasta = join(w, '.forge', 'resultados'), novo = readdirSync(pasta).filter((n) => n.endsWith('.json') && !n.startsWith('ci-')).map((n) => join(pasta, n)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
    local = JSON.parse(readFileSync(novo, 'utf8')).unidades ?? [];
  }
  const unidades = pedidas.map((n) => corridas.get(n) ?? local.find((u) => u.suite === n) ?? feitosCompl.find((u) => u.suite === n)).filter(Boolean);
  mkdirSync(join(w, '.forge', 'resultados'), { recursive: true });
  writeFileSync(join(w, '.forge', 'resultados', `ci-${ci?.run ?? 'local'}.json`), JSON.stringify({ versao: 1, completo: !parado, ...(parado ? { parado: true } : {}), ci, unidades }, null, 1));
  return unidades.every((u) => u.estado === 'pass') && !parado ? 0 : 1;

  async function correNoCi() {
    const yml = existsSync(join(w, FLUXO)) ? readFileSync(join(w, FLUXO), 'utf8') : ''; // as junções antigas nem têm o workflow
    if (!fluxo && !MARCA_FLUXO.test(yml)) throw new CiIndisponivel(`o ${FLUXO} desta junção não é o workflow do Forge (não corre no runner de vars.FORGE_RUNNER, ADR-0007); use --ci-fluxo <ref> com um ref que o tenha (a origin/<principal> também não o tem)`);
    if (direto && !/^\s+alvos:/m.test(yml)) throw new CiIndisponivel(`o ${FLUXO} desta branch não tem o input \`alvos\` (projeto anterior #632): junte a principal à branch e empurre-a (ou reinstale o workflow do Forge)`);
    const sobrepor = !direto && fluxo && !MARCA_FLUXO.test(yml);
    if (sobrepor) saida(`merge-verificado: CI: o ${FLUXO} desta junção não é o do Forge; usa o fluxo da CI de ${fluxo} (projeto anterior #570)`);
    const commit = direto ? direto.commit : sobrepor ? sobrepoe(w, fluxo) : gitOk(w, ['rev-parse', 'HEAD']);
    const ramo = direto ? direto.ramo : `junta-${commit.slice(0, 7)}-${Date.now().toString(36)}`, t0 = Date.now();
    if (!direto) {
      let p = git(w, ['push', '-q', 'origin', `${commit}:refs/heads/${ramo}`]);
      for (let i = 0; i < 2 && p.status !== 0; i++) { await dorme(5000); p = git(w, ['push', '-q', 'origin', `${commit}:refs/heads/${ramo}`]); } // um push falhou de vez em quando com 3 em simultâneo (projeto anterior, replay 499)
      if (p.status !== 0) throw new CiIndisponivel(`push de ${ramo}: ${erro(p)}`);
    }
    const listaRuns = () => gh(['run', 'list', '--workflow', nomeFluxo, '--branch', ramo, '--event', 'workflow_dispatch', '--json', 'databaseId,headSha', '--limit', '20'], w);
    const solta = direto ? await tomaTrinco(join(w, '.forge', 'ci-suite', 'despacho.trinco'), dorme) : () => {};
    let run = null;
    try {
      // na branch do implementador há runs antigos do mesmo HEAD (e de outros pedidos): só conta o que este despacho criar. Sem a fotografia (projeto anterior #636: o gh
      // falhou) não se sabe qual é o novo: nada se despacha
      let jaExistiam = new Set();
      if (direto) {
        const foto = listaRuns();
        try { if (foto.status !== 0) throw new Error(erro(foto)); jaExistiam = new Set(JSON.parse(foto.stdout || '[]').map((x) => x.databaseId)); } catch (e) { throw new CiIndisponivel(`não consegui listar os runs de ${ramo} antes de despachar (${e.message}): sem essa fotografia não sei qual run é o deste pedido`); }
      }
      const reais = emCi.filter((n) => !direto?.sinteticas?.[n]);
      const d = gh(['workflow', 'run', nomeFluxo, '--ref', ramo, ...(direto && !reais.length ? [] : ['-f', `unidades=${reais.join(',')}`]), ...(direto?.entradas ?? []).flatMap((e) => ['-f', e])], w);
      if (d.status !== 0) throw new CiIndisponivel(`o despacho do workflow falhou: ${erro(d)}`);
      for (let achou = Date.now(); !run; await dorme(sondaMs)) {
        const l = listaRuns();
        run = l.status === 0 ? JSON.parse(l.stdout || '[]').find((x) => x.headSha === commit && !jaExistiam.has(x.databaseId))?.databaseId ?? null : null;
        if (!run && Date.now() - achou > arranqueMs) throw new CiIndisponivel(`o run de ${ramo} não apareceu em ${Math.round(arranqueMs / 1000)} s`);
      }
      solta(); // o run foi encontrado: o próximo pedido pode despachar
      saida(`merge-verificado: CI: run ${run} (${commit.slice(0, 7)} em ${ramo}), ${emCi.length} unidade(s)`);
      let v = null, vistas = -1, parou = false;
      const concluidos = (x) => ({ ...x, jobs: x.jobs.filter((j) => j.status === 'completed' && ['success', 'failure'].includes(j.conclusion)) }), jaVistos = new Set();
      for (;;) {
        const r = gh(['run', 'view', String(run), '--json', 'status,conclusion,url,createdAt,updatedAt,jobs'], w);
        if (r.status === 0) {
          v = JSON.parse(r.stdout);
          const feitas = v.jobs.filter((j) => j.status === 'completed').length;
          if (feitas !== vistas) { vistas = feitas; saida(`  [CI] ${feitas}/${v.jobs.length} jobs acabados (${Math.round((Date.now() - t0) / 1000)} s)`); }
          if (v.status === 'completed') break;
          // (projeto anterior #548) jobs de unidade que acabaram vermelhos desde a última volta → o vigia confirma-os; NOVA → cancela o run
          const novos = vigia && complementosAcabaram ? v.jobs.filter((j) => j.status === 'completed' && j.conclusion === 'failure' && j.name.startsWith('unidade: ') && !jaVistos.has(j.databaseId)) : [];
          if (novos.length) {
            for (const j of novos) jaVistos.add(j.databaseId);
            recolhe(run, concluidos(v), commit, 0, true);
            if (await vigia([...corridas.values()].filter((u) => u.estado !== 'pass'))) {
              const c = gh(['run', 'cancel', String(run)], w);
              saida(`merge-verificado: CI: NOVA FALHA confirmada; run ${run} ${c.status === 0 ? 'cancelado' : `não consegui cancelá-lo (${erro(c)})`} (fail-fast, projeto anterior #548)`);
              parou = true;
              break;
            }
          }
        }
        if (Date.now() - t0 > maxMs) { gh(['run', 'cancel', String(run)], w); throw new CiIndisponivel(`o run ${run} não acabou em ${Math.round(maxMs / 60000)} min (cancelado)`); }
        await dorme(sondaMs);
      }
      if (parou) return { ...recolhe(run, concluidos(v), commit, Math.round((Date.now() - t0) / 1000), true), parado: true };
      if (!v.jobs.some((j) => j.name.startsWith('unidade: '))) throw new CiIndisponivel(`o run ${run} terminou (${v.conclusion}) sem nenhum job de unidade`);
      return recolhe(run, v, commit, Math.round((Date.parse(v.updatedAt) - Date.parse(v.createdAt)) / 1000) || Math.round((Date.now() - t0) / 1000));
    } finally {
      solta();
      const a = direto ? { status: 0 } : git(w, ['push', '-q', 'origin', '--delete', ramo]); // a branch do implementador nunca se apaga
      if (a.status !== 0) saida(`merge-verificado: não consegui apagar o ramo ${ramo} da origem (${erro(a)}); apague-o à mão`);
    }
  }

  // jobs → unidades no formato do executor; só ficam em `corridas` as que o comando chegou a correr (as outras voltam ao executor local)
  // `parcial` (projeto anterior #548): só os jobs que acabaram; uma unidade sem job acabado fica de fora sem ir para o executor local e nada é erro
  function recolhe(run, v, commit, paredeS, parcial = false) {
    const pasta = join('.forge', 'ci', String(run));
    mkdirSync(join(w, pasta), { recursive: true });
    const semComando = [];
    for (const nome of emCi) {
      const s = porNome.get(nome), js = v.jobs.filter((j) => j.name === `unidade: ${nome}` || new RegExp(`^unidade: ${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\d+$`).test(j.name));
      const correu = js.length > 0 && js.every((j) => ['success', 'failure'].includes(j.steps?.find((x) => x.name === j.name.slice(9))?.conclusion));
      const partes = correu ? js.map((j) => {
        const l = gh(['api', `repos/{owner}/{repo}/actions/jobs/${j.databaseId}/logs`], w);
        return l.status === 0 ? { j, log: doComando(semHora(l.stdout)) } : null;
      }) : [];
      if (!correu || partes.includes(null)) { if (!parcial) semComando.push(nome); continue; }
      const log = partes.map((x) => x.log).join('\n'), cs = partes.map((x) => contagens(s, x.log, x.j.conclusion === 'success' ? 0 : 1, formatos));
      const soma = (k) => (cs.some((c) => c[k] === null) ? null : cs.reduce((a, c) => a + (c[k] ?? 0), 0));
      const estados = partes.map((x, i) => estadoDe(x.j.conclusion === 'success' ? 0 : 1, cs[i]));
      writeFileSync(join(w, pasta, `${nome}.log`), log);
      corridas.set(nome, { suite: nome, estado: PIOR.find((e) => estados.includes(e)) ?? 'erro', pass: soma('pass'), fail: soma('fail'), skip: soma('skip') ?? 0, todo: soma('todo') ?? 0, tap: join(pasta, `${nome}.log`), ...flakiesDe(log), duracao_s: Math.max(...js.map(segundos)) });
    }
    if (semComando.length) saida(`merge-verificado: CI: ${semComando.join(', ')} não chegou(aram) a correr o comando (quota, runner ou preparação); ${direto ? 'com alvos não volta(m) ao PC' : 'volta(m) ao executor local'}`);
    // o runner de cada unidade é o `ci_runner` do manifesto que a CI recebeu (o do commit despachado, que pode trazer os campos de CI de outro ref);
    // o equivalente em minutos de um runner `…-standard-N` (Ubicloud) conta N/2 por minuto (o padrão é o de 2 vCPU)
    const doCommit = new Map(JSON.parse(gitOk(w, ['show', `${commit}:${man}`])).suites.map((x) => [x.nome, x]));
    const mult = (j) => { const nome = j.name.slice(9).replace(/\.\d+$/, ''); const s = doCommit.get(nome) ?? (nome.startsWith(PREFIXO_ALVOS) ? doCommit.get(nome.slice(PREFIXO_ALVOS.length)) : null); const n = /standard-(\d+)/.exec(s?.ci_runner ?? '')?.[1]; return n ? +n / 2 : 1; }; // um job de alvos usa o runner da dona
    const minutos = v.jobs.reduce((a, j) => a + Math.ceil(segundos(j) / 60), 0), equiv = v.jobs.reduce((a, j) => a + Math.ceil(segundos(j) / 60) * (j.name.startsWith('unidade: ') ? mult(j) : 1), 0);
    if (!parcial) saida(`merge-verificado: CI: run ${run} ${v.conclusion}; ${paredeS} s de parede; ${minutos} min de jobs (${equiv} min equivalentes a 2 vCPU); ${v.url}`);
    if (!corridas.size && !parcial) throw new CiIndisponivel(`o run ${run} não correu o comando de nenhuma unidade`);
    return { run, url: v.url, parede_s: paredeS, minutos_jobs: minutos, minutos_equiv_standard2: equiv, jobs: Object.fromEntries(v.jobs.map((j) => [j.name, segundos(j)])) };
  }
}
