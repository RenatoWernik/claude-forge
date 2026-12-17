// Prova de uma stack da matriz (P25b, ADR-0020 / PLANO §6.4). Uma fixture de exemplos/stacks/<stack>/ (um módulo, um teste, o lockfile;
// tickets/t1.patch, t2.patch e t3.patch; esperado.json) passa pelo fluxo do Forge como num projeto novo:
//   1. a fixture vai para um repositório git temporário (ramo main) com um origin nu local;
//   2. `forge init --nome prova --sim` (como o job instalacao do P25) dá a proposta do esperado.json (perfil, variante, pasta, avisos);
//   3. `forge doctor` sai 0 e as linhas AVISO são exatamente as do esperado.avisos (as da camada da máquina, «skills e plugins», só se mostram);
//   4. lote `lote-prova` a partir da main; cada ticket num ramo a partir do lote, com o patch aplicado; `merge-verificado <t> lote-prova --aplicar --local`
//      sai com a saída do esperado: t1 e t2 → 0, o lote avança ao commit verificado e as contagens do executor (por suíte) são EXATAMENTE as do esperado
//      (nunca verde com 0 passados); t3 → 1 (NOVA FALHA) e o lote não muda;
//   5. o fecho: `fecho-achados verificar lote-prova` sai 0 com um achados.md de fixture; o ensaio `merge-verificado lote-prova main --local` sai 0.
// Uma fixture com `"para": "doctor"` (a stack desconhecida) para depois do doctor e confirma que o executor sai 2 com a correção do esperado.
// Com --saidas <pasta>, guarda as saídas reais do executor (lote fechado = verde; o t3 juntado = vermelho) e as contagens, para o perfil (critério 4).
//
//   node evals/prova-stack.mjs <pasta da fixture> [--catalogo <pasta>] [--saidas <pasta>] [--gerar-lockfiles <pasta>] [--manter]
//   node evals/prova-stack.mjs <pasta da fixture> --preparacoes [--catalogo <pasta>]   (escreve os ci_preparacoes dos perfis da proposta, um por linha)
//   node evals/prova-stack.mjs <pasta da fixture> --acoes [--catalogo <pasta>]         (escreve <saída>=<with em JSON> por ação de ci_acoes, para o GITHUB_OUTPUT)
//
// Saída: 0 tudo passou; 1 um passo falhou (o passo e o porquê no stderr); 2 uso errado.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGO = join(RAIZ, 'perfis', 'stack');
const TICKETS = ['t1', 't2', 't3'];
const LOTE = 'lote-prova';
const FORA = new Set(['tickets', 'esperado.json']); // o que é da prova e não do projeto
class Falhou extends Error {}

const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
const texto = (x) => `${x.stdout ?? ''}${x.stderr ?? ''}`;

// Os pacotes do apt com a versão no nome (python3.12-venv, ruby3.2-dev, php8.3-cli, foo=1.2) que um passo instala. Só existem numa versão da
// distribuição: a CI passou na Ubicloud (24.04) e falhou no ubuntu-latest (26.04), run 48301086421 do export público. A stack instala-se por ci_acoes.
export function aptVersionados(passo) {
  const maus = [];
  for (const [, args] of String(passo).matchAll(/\bapt(?:-get)?\s+(?:-\S+\s+)*install\b([^;&|}\n]*)/g)) {
    maus.push(...args.trim().split(/\s+/).filter((t) => t && !t.startsWith('-') && /\d+\.\d+/.test(t)));
  }
  return maus;
}

// Os perfis da proposta esperada, pela ordem (um perfil repetido só uma vez); o catálogo do --catalogo primeiro.
function perfisDaProposta(pasta, { catalogo } = {}) {
  const vistos = new Set(), perfis = [];
  for (const { perfil } of lerJson(join(pasta, 'esperado.json')).proposta) {
    if (vistos.has(perfil)) continue;
    vistos.add(perfil);
    const f = [catalogo, CATALOGO].filter(Boolean).map((c) => join(c, perfil, 'perfil.json')).find(existsSync);
    if (!f) throw new Falhou(`perfil ${perfil} não está no catálogo`);
    perfis.push({ perfil, json: lerJson(f) });
  }
  return perfis;
}

// Os ci_preparacoes dos perfis da proposta, pela ordem. Um pacote do apt versionado falha alto, com o perfil e o pacote.
export function preparacoes(pasta, opcoes = {}) {
  const passos = [];
  for (const { perfil, json } of perfisDaProposta(pasta, opcoes)) {
    for (const p of json.ci_preparacoes ?? []) {
      const maus = aptVersionados(p);
      if (maus.length) throw new Falhou(`perfil ${perfil}: ci_preparacoes instala ${maus.join(', ')} pelo apt (só existe numa versão da distribuição); declare a instalação em ci_acoes`);
      passos.push(p);
    }
  }
  return passos;
}

// O nome de saída do passo de uma ação (actions/setup-x → actions-setup-x), o mesmo que o workflow lê em steps.acoes.outputs['<nome>'].
export const saidaDaAcao = (uses) => uses.replace(/[^A-Za-z0-9_-]/g, '-');

// Os ci_acoes dos perfis da proposta: { <uses>: <with> }. A mesma ação em dois perfis com entradas diferentes falha alto.
export function acoes(pasta, opcoes = {}) {
  const out = {};
  for (const { perfil, json } of perfisDaProposta(pasta, opcoes)) {
    for (const a of json.ci_acoes ?? []) {
      if (out[a.uses] && JSON.stringify(out[a.uses]) !== JSON.stringify(a.with)) throw new Falhou(`perfil ${perfil}: ${a.uses} com entradas diferentes das de outro perfil da proposta`);
      out[a.uses] = a.with;
    }
  }
  return out;
}

// As linhas «perfil de stack: <p> (variante <v>) em <pasta>» e os «aviso:» de cada uma, da saída do init.
export function lerProposta(saida) {
  const perfis = [];
  for (const l of String(saida).split(/\r?\n/)) {
    const m = l.match(/^ {2}perfil de stack: (\S+)(?: \(variante (\S+)\))? em (\S+)/);
    if (m) { perfis.push({ perfil: m[1], ...(m[2] ? { variante: m[2] } : {}), pasta: m[3], avisos: [] }); continue; }
    const a = l.match(/^ {4}aviso: (.*)$/);
    if (a && perfis.length) perfis.at(-1).avisos.push(a[1]);
  }
  return perfis;
}

// Os AVISOs do doctor que a stack e o projeto decidem. Os da camada da máquina (item «skills e plugins (…)»: as ferramentas do responsável, como o
// specify-cli, que o runner da CI não tem e o PC tem) ficam fora da comparação e só se mostram (1.ª corrida da CI, 09/12).
const DA_MAQUINA = /^AVISO skills e plugins \(/;
export const avisosDoDoctor = (saida) => String(saida).split(/\r?\n/).filter((l) => l.startsWith('AVISO ') && !DA_MAQUINA.test(l));
export const avisosDaMaquina = (saida) => String(saida).split(/\r?\n/).filter((l) => DA_MAQUINA.test(l));

// As contagens por suíte dos resultados do executor (uma pasta .forge/resultados): { <suíte>: { pass, fail, skip } }.
export function contagensDe(pastaResultados) {
  const out = {};
  if (!existsSync(pastaResultados)) return out;
  for (const n of readdirSync(pastaResultados).filter((x) => x.endsWith('.json')).sort()) {
    for (const [s, c] of Object.entries(lerJson(join(pastaResultados, n)).suites ?? {})) out[s] = { pass: c.pass, fail: c.fail, skip: c.skip };
  }
  return out;
}

const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function provar(pasta, { catalogo, saidas, gerarLockfiles, manter = false, env = process.env, escrever = (t) => process.stdout.write(t) } = {}) {
  pasta = resolve(pasta);
  const esperado = lerJson(join(pasta, 'esperado.json'));
  const nome = basename(pasta);
  const base = mkdtempSync(join(tmpdir(), `forge-stack-${nome}-`));
  const repo = join(base, 'repo'), origin = join(base, 'origin.git'), home = join(base, 'home');
  mkdirSync(home);
  const envF = { ...env, HOME: home, USERPROFILE: home, FORGE_VAGAS_DIR: join(base, 'vagas') };
  for (const k of ['FORGE_RESPONSAVEL', 'NODE_TEST_CONTEXT', 'GIT_DIR', 'GIT_WORK_TREE']) delete envF[k];
  const ok = (rotulo, x, codigo = 0) => {
    if (x.error || x.status !== codigo) throw new Falhou(`${rotulo}: saiu com ${x.error ? x.error.message : x.status} (esperado ${codigo})\n${texto(x).trim()}`);
    escrever(`ok ${rotulo} (saída ${codigo})\n`);
    return x;
  };
  const corre = (cmd, args, cwd = repo, extra = {}) => spawnSync(cmd, args, { cwd, env: { ...envF, ...extra }, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const g = (...a) => corre('git', ['-c', 'user.name=prova', '-c', 'user.email=prova@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a]);
  const gOk = (...a) => { const x = g(...a); if (x.status !== 0) throw new Falhou(`git ${a.join(' ')}: ${texto(x).trim()}`); return x.stdout.trim(); };
  const forge = (...a) => corre(process.execPath, [join(RAIZ, 'bin', 'forge.mjs'), ...a]);
  const motor = (script, ...a) => corre(process.execPath, [join(repo, 'forge', 'motor', script), ...a]);
  // o merge verificado, repetido enquanto sai 3 (incompleto)
  // o executor inteiro numa raiz, com a instalação, repetido com --continuar enquanto sai 3
  const executor = (raiz) => { let x; for (let i = 0; i < 20; i++) { x = motor('executor.mjs', '--todas', '--preparar', '--raiz', raiz, ...(i ? ['--continuar'] : [])); if (x.status !== 3) break; } return x; };
  const mv = (...a) => { let x; for (let i = 0; i < 20; i++) { x = motor('merge-verificado.mjs', ...a, '--local', '--raiz', repo); if (x.status !== 3) break; } escrever(texto(x).split(/\r?\n/).filter((l) => /^(merge-verificado: (VERDE|REPROVADO)|NOVA FALHA|PRÉ-EXISTENTE)/.test(l)).map((l) => `  ${l}\n`).join('')); return x; };
  try {
    // 1. a fixture num repositório novo, com um origin nu local
    cpSync(pasta, repo, { recursive: true, filter: (f) => !FORA.has(f.slice(pasta.length + 1).split(/[\\/]/)[0]) });
    gOk('init', '-q', '-b', 'main');
    gOk('add', '-A');
    gOk('commit', '-q', '-m', 'fixture');
    ok('git init --bare (origin)', corre('git', ['init', '-q', '--bare', origin], base));
    gOk('remote', 'add', 'origin', origin);

    // 2. forge init --sim: a proposta do detetor tem de ser a do esperado
    const init = ok('forge init --sim', forge('init', repo, '--nome', 'prova', '--sim', ...(catalogo ? ['--catalogo', catalogo] : [])));
    const prop = lerProposta(init.stdout);
    const esperada = esperado.proposta.map((p) => ({ perfil: p.perfil, ...(p.variante ? { variante: p.variante } : {}), pasta: p.pasta, avisos: p.avisos ?? [] }));
    if (!igual(prop, esperada)) throw new Falhou(`proposta do init diferente da do esperado.json\n  lida:     ${JSON.stringify(prop)}\n  esperada: ${JSON.stringify(esperada)}`);
    escrever(`ok proposta = esperado (${prop.map((p) => `${p.perfil}${p.variante ? `/${p.variante}` : ''}@${p.pasta}`).join(', ')})\n`);

    // 3. forge doctor: saída 0 e os avisos exatos
    const doc = ok('forge doctor', forge('doctor', repo));
    const avisos = avisosDoDoctor(doc.stdout);
    if (!igual(avisos, esperado.avisos ?? [])) throw new Falhou(`avisos do doctor diferentes do esperado.json\n  lidos:\n${avisos.map((a) => `    ${a}`).join('\n')}\n  esperados:\n${(esperado.avisos ?? []).map((a) => `    ${a}`).join('\n')}`);
    escrever(`ok avisos do doctor = esperado (${avisos.length})\n${avisosDaMaquina(doc.stdout).map((l) => `  (da máquina, fora da comparação) ${l}\n`).join('')}`);

    gOk('add', '-A');
    gOk('commit', '-q', '--no-verify', '-m', 'chore: forge init');
    gOk('push', '-q', '--no-verify', 'origin', 'main');

    // 3b. a main verde antes do lote: o executor (com a instalação do perfil) na main, contagens exatas; a instalação e os testes não mudam nada versionado
    // (um lockfile que a instalação cria ou reescreve invalidava cada junção). --gerar-lockfiles <pasta>: só para criar uma fixture nova, os ficheiros
    // NOVOS que a instalação cria vão para essa pasta e para um commit na main, e a main corre outra vez.
    if (esperado.para !== 'doctor') {
      const sujos = () => g('status', '--porcelain', '--untracked-files=all').stdout.split(/\r?\n/).filter((l) => l && !l.slice(3).startsWith('.forge/'));
      const naMain = () => { rmSync(join(repo, '.forge', 'resultados'), { recursive: true, force: true }); return executor(repo); };
      let x = naMain(), s = sujos();
      if (s.length && gerarLockfiles && s.every((l) => l.startsWith('?? '))) {
        for (const l of s) { const f = l.slice(3); mkdirSync(dirname(join(gerarLockfiles, nome, f)), { recursive: true }); cpSync(join(repo, f), join(gerarLockfiles, nome, f)); }
        gOk('add', '-A');
        gOk('commit', '-q', '--no-verify', '-m', 'chore: lockfiles gerados pela instalação');
        gOk('push', '-q', '--no-verify', 'origin', 'main');
        escrever(`AVISO lockfiles gerados (--gerar-lockfiles; versione-os na fixture): ${s.map((l) => l.slice(3)).join(', ')}\n`);
        x = naMain(); s = sujos();
      }
      if (s.length) throw new Falhou(`a instalação ou os testes mudaram a árvore versionada na main (cada junção ficava inválida):\n${s.map((l) => `  ${l}`).join('\n')}\nCorreção: versione o lockfile que a instalação cria e ponha o que ela gera no .gitignore da fixture`);
      ok('executor na main (--todas --preparar)', x);
      const c = contagensDe(join(repo, '.forge', 'resultados'));
      if (!igual(ordenado(c), ordenado(esperado.main))) throw new Falhou(`main: contagens do executor diferentes do esperado.json\n  lidas:     ${JSON.stringify(ordenado(c))}\n  esperadas: ${JSON.stringify(ordenado(esperado.main))}`);
      escrever(`ok main: contagens = esperado (${Object.entries(c).map(([n, k]) => `${n} ${k.pass}/${k.fail}/${k.skip}`).join(', ')})\n`);
    }

    if (esperado.para === 'doctor') {
      // a stack desconhecida: o executor recusa a suíte por preencher com a correção
      const x = ok('executor (suíte por preencher)', motor('executor.mjs', '--todas', '--raiz', repo), esperado.executor.saida);
      if (!texto(x).includes(esperado.executor.correcao)) throw new Falhou(`o executor não deu a correção esperada («${esperado.executor.correcao}»)\n${texto(x).trim()}`);
      escrever('ok correção do executor = esperado\n');
      return 0;
    }

    // 4. o lote e os tickets
    gOk('branch', LOTE, 'main');
    for (const t of TICKETS) {
      const e = esperado.tickets?.[t];
      if (!e) throw new Falhou(`esperado.json sem tickets.${t}`);
      gOk('checkout', '-q', '-b', t, LOTE);
      gOk('apply', '--whitespace=nowarn', join(pasta, 'tickets', `${t}.patch`));
      gOk('add', '-A');
      gOk('commit', '-q', '--no-verify', '-m', `feat: ${t}`);
      gOk('checkout', '-q', 'main');
      const antes = gOk('rev-parse', LOTE);
      const x = ok(`merge-verificado ${t} ${LOTE} --aplicar`, mv(t, LOTE, '--aplicar'), e.saida);
      const depois = gOk('rev-parse', LOTE);
      if (e.saida !== 0) {
        if (!/^NOVA FALHA /m.test(texto(x))) throw new Falhou(`${t}: saiu ${e.saida} sem NOVA FALHA\n${texto(x).trim()}`);
        if (depois !== antes) throw new Falhou(`${t}: o ${LOTE} avançou (${antes.slice(0, 7)} → ${depois.slice(0, 7)}) com uma NOVA FALHA`);
        escrever(`ok ${t}: NOVA FALHA e ${LOTE} não mudou\n`);
        continue;
      }
      const prova = ultimaProva(repo);
      if (prova.codigo !== 0 || prova.commit_verificado !== depois) throw new Falhou(`${t}: ${LOTE} está em ${depois.slice(0, 7)}, a prova verificou ${String(prova.commit_verificado).slice(0, 7)} (código ${prova.codigo})`);
      const c = contagensDe(join(repo, '.forge', 'merge-verificado', prova.id, 'juncao', '.forge', 'resultados'));
      const passados = Object.values(c).reduce((s, x) => s + (x.pass ?? 0), 0);
      if (!passados) throw new Falhou(`${t}: verde com 0 passados lidos (${JSON.stringify(c)})`);
      if (!igual(ordenado(c), ordenado(e.suites))) throw new Falhou(`${t}: contagens do executor diferentes do esperado.json\n  lidas:     ${JSON.stringify(ordenado(c))}\n  esperadas: ${JSON.stringify(ordenado(e.suites))}`);
      escrever(`ok ${t}: ${LOTE} → ${depois.slice(0, 7)}; contagens = esperado (${Object.entries(c).map(([s, n]) => `${s} ${n.pass}/${n.fail}/${n.skip}`).join(', ')})\n`);
    }

    // 5. o fecho do lote
    const config = lerJson(join(repo, 'forge.config.json'));
    const fechos = join(repo, config.achados?.pasta ?? join('.forge', 'fechos'), `fecho-${LOTE}`);
    mkdirSync(fechos, { recursive: true });
    writeFileSync(join(fechos, 'achados.md'), `| Achado | Uma checagem existente o apanharia? | Issue ${config.achados?.rotulo ?? 'virar-checagem'} |\n|---|---|---|\n| R1 o t3 trazia um teste vermelho | sim: \`merge-verificado t3 ${LOTE}\` (NOVA FALHA) | — |\n`);
    ok(`fecho-achados verificar ${LOTE}`, motor('fecho-achados.mjs', 'verificar', LOTE));
    ok(`merge-verificado ${LOTE} main (ensaio)`, mv(LOTE, 'main'));

    if (saidas) guardarSaidas(repo, { saidas, g: gOk, executor, escrever });
    return 0;
  } finally {
    if (!manter) rmSync(base, { recursive: true, force: true });
    else escrever(`mantido: ${base}\n`);
  }
}

const ordenado = (o) => Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, { pass: v.pass, fail: v.fail, skip: v.skip }]));

// a prova mais recente do merge verificado (.forge/merge-verificado/<id>.json), com o id
function ultimaProva(repo) {
  const d = join(repo, '.forge', 'merge-verificado');
  const fs = readdirSync(d).filter((n) => n.endsWith('.json') && statSync(join(d, n)).isFile() && existsSync(join(d, n.slice(0, -5))));
  if (!fs.length) throw new Falhou('o merge verificado não deixou prova em .forge/merge-verificado/');
  const n = fs.sort((a, b) => statSync(join(d, a)).mtimeMs - statSync(join(d, b)).mtimeMs).at(-1);
  return { ...lerJson(join(d, n)), id: n.slice(0, -5) };
}

// As saídas reais do executor: o lote fechado (verde) e o lote com o t3 juntado (vermelho), numa worktree cada; as saídas de cada unidade e as contagens.
// contagens.json: { <suíte>: { formato, verde: { ficheiro, pass, fail, skip }, vermelho: { … } } } (o formato como o manifesto gerado o resolveu).
function guardarSaidas(repo, { saidas, g, executor, escrever }) {
  mkdirSync(saidas, { recursive: true });
  const config = lerJson(join(repo, 'forge.config.json'));
  const formatos = Object.fromEntries(lerJson(join(repo, config.manifesto?.suites ?? join('forge', 'suites.json'))).suites.map((s) => [s.nome, s.formato]));
  const out = {};
  for (const [rotulo, ref, saida] of [['verde', LOTE, 0], ['vermelho', 't3', 1]]) {
    const w = join(dirname(repo), `saidas-${rotulo}`);
    g('worktree', 'add', '-q', '--detach', w, ref);
    const x = executor(w); // o t3 parte da ponta do lote: o lote fechado + o teste vermelho
    if (x.status !== saida) throw new Falhou(`saídas ${rotulo}: o executor saiu ${x.status} (esperado ${saida})\n${texto(x).trim()}`);
    const pastaR = join(w, '.forge', 'resultados'), c = contagensDe(pastaR);
    for (const n of readdirSync(pastaR).filter((f) => f.endsWith('.json'))) {
      for (const u of lerJson(join(pastaR, n)).unidades ?? []) {
        if (!u.tap || !existsSync(join(w, u.tap))) throw new Falhou(`saídas ${rotulo}: a unidade ${u.suite} não deixou a saída (${u.tap})`);
        const ficheiro = `${u.suite}-${rotulo}.txt`;
        writeFileSync(join(saidas, ficheiro), readFileSync(join(w, u.tap), 'utf8'));
        (out[u.suite] ??= { formato: formatos[u.suite] })[rotulo] = { ficheiro, ...c[u.suite] };
      }
    }
    escrever(`ok saídas ${rotulo} (executor saiu ${x.status}): ${JSON.stringify(c)}\n`);
  }
  writeFileSync(join(saidas, 'contagens.json'), JSON.stringify(out, null, 1) + '\n');
}

export function main(argv, { erro = (t) => process.stderr.write(t), ...opcoes } = {}) {
  const o = {};
  let pasta = null, soPreparacoes = false, soAcoes = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--catalogo' && argv[i + 1]) o.catalogo = resolve(argv[++i]);
    else if (argv[i] === '--saidas' && argv[i + 1]) o.saidas = resolve(argv[++i]);
    else if (argv[i] === '--gerar-lockfiles' && argv[i + 1]) o.gerarLockfiles = resolve(argv[++i]);
    else if (argv[i] === '--manter') o.manter = true;
    else if (argv[i] === '--preparacoes') soPreparacoes = true;
    else if (argv[i] === '--acoes') soAcoes = true;
    else if (!pasta && !argv[i].startsWith('--')) pasta = argv[i];
    else pasta = null, i = argv.length;
  }
  if (!pasta || !existsSync(join(pasta, 'esperado.json'))) {
    erro('uso: node evals/prova-stack.mjs <pasta da fixture com esperado.json> [--catalogo <pasta>] [--saidas <pasta>] [--manter] | <pasta> --preparacoes | <pasta> --acoes\n');
    return 2;
  }
  try {
    const escrever = opcoes.escrever ?? ((t) => process.stdout.write(t));
    if (soPreparacoes) { escrever(preparacoes(pasta, o).map((p) => `${p}\n`).join('')); return 0; }
    if (soAcoes) { escrever(Object.entries(acoes(pasta, o)).map(([u, w]) => `${saidaDaAcao(u)}=${JSON.stringify(w)}\n`).join('')); return 0; }
    return provar(pasta, { ...o, ...opcoes });
  } catch (e) {
    if (!(e instanceof Falhou)) throw e;
    erro(`FALHOU ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
