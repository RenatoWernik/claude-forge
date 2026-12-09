#!/usr/bin/env node
// Prova P26b do Forge v2 (PLANO §P26b, emenda §6.4): o `forge aterrar` num repositório que JÁ EXISTE, de uma stack que não é Python nem TypeScript
// (Go: repo-go/, com história própria de 5 commits, um deles desfeito, uma CI e um .gitignore). Corre no job `prova-aterrar` do forge.yml (a suíte
// e o `go` só correm na CI: regra 4). Passos, cada um com o seu oráculo:
//   preparar  o repositório com a história, o origin (bare local) e a linha de base: os comandos da CI do próprio repositório (go vet/go test) saem 0
//   mapa      `forge aterrar` sem --aplicar: o hash da árvore inteira, com o .git, é o mesmo antes e depois, salvo o mapa; o mapa confere com a lista
//             fechada de `oraculoDoMapa` (perfil go, o comando de teste, o ficheiro de teste, a CI, nenhum conflito, a proposta de regra, o desfeito)
//   aplicar   `forge aterrar --aplicar --sim`: os ficheiros do projeto ficam byte a byte (o .gitignore só cresce no fim), `forge doctor` sai 0 e os
//             comandos de teste originais continuam a sair 0; o responsável faz o commit e o push
//   ticket    um ticket pelo fluxo instalado: lote, worktree, commits, Ronda 0 (check-ticket), merge verificado ticket → lote (VERDE), e os testes
//             originais verdes no lote. Cada comando ou escrita de um agente passa antes pelo portão do projeto (com o JSON do hook PreToolUse),
//             e um controlo negativo: o `git merge` direto no lote é barrado.
//   node evals/prova-aterrar/prova-aterrar.mjs preparar|mapa|aplicar|ticket
// Variáveis: PROVA (pasta da prova, por omissão <tmp>/prova-aterrar), SAIDAS (evidência: passos.jsonl, um .txt por comando, o mapa, as diferenças).
// Saída: 0 o passo cumpriu; 1 não.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const FORGE = resolve(AQUI, '..', '..');
const FIXTURE = join(AQUI, 'repo-go');
export const MAPA = 'docs/agents/mapa-de-verificacao.md';
export const LOTE = 'lote-prova';
const TICKET = { ramo: '1-dobro', ficheiros: ['calc/dobro.go', 'calc/dobro_test.go'], mensagem: 'calc: Dobro (#1)' };
// os comandos da CI do próprio repositório (o «comando de teste original» do critério)
export const ORIGINAIS = [['go', 'vet', './...'], ['go', 'test', './...']];

// A história do repositório de exemplo: cada commit põe estes ficheiros de repo-go/ (ou desfaz o anterior).
export const HISTORIA = [
  { ficheiros: ['go.mod', 'calc/calc.go', 'calc/calc_test.go', '.gitignore'], mensagem: 'calc: Soma com testes' },
  { ficheiros: ['.github/workflows/ci.yml'], mensagem: 'ci: go vet e go test em cada push' },
  { ficheiros: ['LEIAME.md'], mensagem: 'LEIAME: como correr os testes', corpo: 'Antes deste LEIAME, `git clean -fdx` na raiz apagava o go.work local de quem desenvolve, e um `git stash drop` perdeu alterações.' },
  { ficheiros: ['calc/rascunho.go'], mensagem: 'calc: rascunho da Multiplica' },
  { reverter: true },
];

export const IDENTIDADE = { GIT_AUTHOR_NAME: 'forge-prova', GIT_AUTHOR_EMAIL: 'prova@forge.invalid', GIT_COMMITTER_NAME: 'forge-prova', GIT_COMMITTER_EMAIL: 'prova@forge.invalid' };
const git = (cwd, args, env = process.env) => spawnSync('git', args, { cwd, env: { ...env, ...IDENTIDADE }, encoding: 'utf8', windowsHide: true });

// O repositório de exemplo com a história acima, em `dir` (nova). → o número de commits.
export function criaRepositorio(dir, env = process.env) {
  mkdirSync(dir, { recursive: true });
  const ok = (r, o) => { if (r.status !== 0) throw new Error(`git ${o}: ${r.stderr}`); };
  ok(git(dir, ['init', '-q', '-b', 'main'], env), 'init');
  // sem manutenção automática em segundo plano: um maintenance.lock que aparece e some no .git a meio do hash da árvore é um falso vermelho
  // (visto no aterrar.test, run 48262903253)
  for (const [k, v] of [['core.autocrlf', 'false'], ['gc.auto', '0'], ['maintenance.auto', 'false']]) ok(git(dir, ['config', k, v], env), 'config');
  for (const c of HISTORIA) {
    if (c.reverter) { ok(git(dir, ['revert', '--no-edit', 'HEAD'], env), 'revert'); continue; }
    for (const f of c.ficheiros) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(join(FIXTURE, f), join(dir, f)); }
    ok(git(dir, ['add', ...c.ficheiros], env), 'add');
    ok(git(dir, ['commit', '-q', '-m', c.mensagem, ...(c.corpo ? ['-m', c.corpo] : [])], env), 'commit');
  }
  return HISTORIA.length;
}

// A árvore inteira, com o .git (config, hooks, índice, refs, objetos): { caminho: sha256 } (a mesma definição do aterrar.test).
export function arvore(dir) {
  const out = {};
  const andar = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) andar(p);
      else out[relative(dir, p).split('\\').join('/')] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  andar(dir);
  return out;
}
// → [linhas] «+ novo», «~ mudou», «- saiu» de a para b
export function diferencas(a, b) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in a)) out.push(`+ ${k}`);
    else if (!(k in b)) out.push(`- ${k}`);
    else if (a[k] !== b[k]) out.push(`~ ${k}`);
  }
  return out.sort();
}

// O oráculo fechado do mapa do repositório de exemplo: → [problemas] (vazio = confere). Nada depende de hashes nem de datas.
export function oraculoDoMapa(texto) {
  const seccao = (titulo) => { const m = texto.split(/^## /m).find((s) => s.startsWith(titulo)); return m ?? ''; };
  const sub = (titulo) => { const m = texto.split(/^### /m).find((s) => s.startsWith(titulo)); return (m ?? '').split(/^## /m)[0]; };
  const esperado = [
    ['o perfil go na raiz', sub('Stack'), /^- `\.`: perfil `go`/m],
    ['o comando de teste do perfil go', sub('Stack'), /comando de teste do perfil: `go test -v \.\/\.\.\.`/],
    ['o ficheiro de teste do projeto (só o que estava na história)', sub('Stack'), /ficheiros de teste: 1 \(calc\/calc_test\.go\)/],
    ['as linhas run da CI do projeto', sub('CI'), /`\.github\/workflows\/ci\.yml`: `go vet \.\/\.\.\.`; `go test \.\/\.\.\.`/],
    ['nenhum hook', sub('Hooks'), /^- nenhum$/m],
    ['o Forge por instalar', sub('Forge'), /^- não instalado$/m],
    ['nenhum conflito', seccao('Conflitos'), /^- nenhum$/m],
    ['o git clean já barrado pelo núcleo (do corpo de um commit)', sub('Já barrados pelo núcleo'), /^- `git clean -fdx` — núcleo: \S+ \(git log\)$/m],
    ['a proposta de regra do git stash drop (do mesmo commit)', sub('Propostas de regra'), /^- `git stash drop` — proposta: git stash drop\/clear \(git log\)$/m],
    ['o commit desfeito', sub('Commits desfeitos'), /^- [0-9a-f]{7,} Revert "calc: rascunho da Multiplica"$/m],
    ['a história lida (5 commits)', sub('Fontes lidas'), /git log: 5 commit\(s\)/],
  ];
  const problemas = esperado.filter(([, s, re]) => !re.test(s)).map(([nome, , re]) => `o mapa não tem ${nome} (${re})`);
  if (seccao('Falta').includes('o comando de teste do perfil')) problemas.push('o mapa diz que falta o comando de teste do perfil go');
  return problemas;
}

// --- o condutor (só na CI) ---
const BASE = resolve(process.env.PROVA ?? join(tmpdir(), 'prova-aterrar'));
const REPO = join(BASE, 'calc'), WT = `${REPO}-wt`, ORIGEM = join(BASE, 'origin.git');
const SAIDAS = resolve(process.env.SAIDAS ?? join(BASE, 'saidas'));
const FORGE_CLI = join(FORGE, 'bin', 'forge.mjs');
const env = () => ({ ...process.env, ...IDENTIDADE });
const agora = () => new Date().toISOString();
const aspas = (a) => (/^[\w./:@=,+-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
class Falhou extends Error {}

let n = 0;
const passo = process.argv[2] ?? '';
function regista(r) {
  mkdirSync(SAIDAS, { recursive: true });
  const nome = `${passo}-${String(++n).padStart(2, '0')}-${r.papel}-${r.rotulo}`.replace(/[^\w.-]+/g, '_');
  writeFileSync(join(SAIDAS, `${nome}.txt`), [`$ ${r.comando}`, `cwd: ${r.cwd}`, `papel: ${r.papel}`, `portão: ${r.portao}`, `código: ${r.codigo ?? '—'} (esperado ${r.esperado})`,
    `início: ${r.inicio}  fim: ${r.fim}`, '--- stdout', r.stdout ?? '', '--- stderr', r.stderr ?? ''].join('\n'));
  const { stdout, stderr, ...linha } = r;
  appendFileSync(join(SAIDAS, 'passos.jsonl'), `${JSON.stringify({ passo, ficheiro: `${nome}.txt`, ...linha })}\n`);
  console.log(`[${r.papel}] ${r.comando}\n  → portão ${r.portao}; código ${r.codigo ?? '—'} (esperado ${r.esperado})`);
}

// O portão do checkout onde o agente trabalha (cada worktree tem o seu forge/), com o JSON do hook PreToolUse.
function portao(cwd, evento) {
  const r = spawnSync(process.execPath, [join(cwd, 'forge', 'portao', 'portao-forge.mjs')], { cwd, env: env(), input: JSON.stringify({ ...evento, cwd }), encoding: 'utf8', windowsHide: true, timeout: 90000 });
  return { codigo: r.status, msg: (r.stderr || '').trim() };
}

// Um comando de um papel. `portao: false` só para o responsável (antes do aterrar, ou fora do fluxo dos agentes). `barrado: true` = controlo negativo:
// o portão TEM de barrar e o comando nunca corre. `ambiente`: corre dentro do `suite.mjs --so-ambiente`. `repetir`: com a saída 3, de novo
// (`'mesmo'`) ou com `--continuar`.
function corre(papel, rotulo, argv, { cwd = REPO, esperado = 0, portao: comPortao = true, barrado = false, ambiente = false, repetir = null, contem = null } = {}) {
  const full = typeof argv === 'string' ? null : ambiente ? ['node', 'forge/motor/suite.mjs', '--so-ambiente', '--', ...argv] : argv;
  const comando = full ? full.map(aspas).join(' ') : argv;
  if (!full && !barrado) throw new Falhou('um comando em texto só serve para um controlo negativo do portão');
  const r = { papel, rotulo, comando, cwd, esperado: barrado ? 'barrado pelo portão' : esperado, inicio: agora() };
  if (comPortao) {
    const v = portao(cwd, { tool_name: 'Bash', tool_input: { command: comando } });
    r.portao = v.codigo === 0 ? 'deixa passar' : `barra (${v.codigo}): ${v.msg.split('\n')[0]}`;
    if (barrado || v.codigo !== 0) {
      r.fim = agora(); r.stderr = v.msg; regista(r);
      if (barrado && v.codigo === 2) return r;
      throw new Falhou(barrado ? `o portão devia barrar «${comando}» e deixou passar` : `o portão barrou «${comando}»: ${v.msg}`);
    }
  } else r.portao = 'n/a (responsável)';
  let x, extra = [];
  for (let volta = 0; ; volta++) {
    const a = [...full, ...extra];
    x = spawnSync(a[0] === 'node' ? process.execPath : a[0], a.slice(1), { cwd, env: env(), encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
    if (x.status !== 3 || !repetir || volta >= 20) break;
    if (repetir === '--continuar') extra = ['--continuar'];
    r.stdout = `${r.stdout ?? ''}${x.stdout}\n--- (saída 3: de novo${extra.length ? ' com --continuar' : ''})\n`;
  }
  Object.assign(r, { codigo: x.status, stdout: `${r.stdout ?? ''}${x.stdout ?? ''}`, stderr: `${x.stderr ?? ''}${x.error ? `\n${x.error.message}` : ''}`, fim: agora() });
  regista(r);
  const ok = [].concat(esperado).includes(x.status) && (!contem || contem.test(r.stdout + r.stderr));
  if (!ok) throw new Falhou(`«${comando}» saiu ${x.status} (esperado ${esperado}${contem ? `, com ${contem}` : ''}); ver ${SAIDAS}`);
  return r;
}

// Uma escrita de um agente (a ferramenta Write do Claude Code): passa pelo portão e grava.
function escreve(papel, cwd, ficheiro, conteudo) {
  const abs = join(cwd, ficheiro);
  const v = portao(cwd, { tool_name: 'Write', tool_input: { file_path: abs, content: conteudo } });
  regista({ papel, rotulo: `write-${ficheiro}`, comando: `Write ${relative(BASE, abs)}`, cwd, esperado: 'escrito', inicio: agora(), fim: agora(), portao: v.codigo === 0 ? 'deixa passar' : `barra (${v.codigo})`, stdout: conteudo });
  if (v.codigo !== 0) throw new Falhou(`o portão barrou a escrita de ${abs}: ${v.msg}`);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, conteudo);
}

const R = { portao: false };
const originais = (cwd, papel = 'responsavel') => ORIGINAIS.forEach((c) => corre(papel, c.join('-').replace(/\W+/g, '-'), c, { cwd, ...(papel === 'responsavel' ? R : {}) }));
const PASSOS = {
  preparar() {
    rmSync(BASE, { recursive: true, force: true });
    mkdirSync(BASE, { recursive: true });
    criaRepositorio(REPO, env());
    corre('responsavel', 'origin', ['git', 'init', '-q', '--bare', '-b', 'main', ORIGEM], { ...R, cwd: BASE });
    corre('responsavel', 'remote', ['git', 'remote', 'add', 'origin', ORIGEM], R);
    corre('responsavel', 'push', ['git', 'push', '-q', '-u', 'origin', 'main'], R);
    corre('responsavel', 'historia', ['git', 'log', '--format=%h %s'], { ...R, contem: /Revert "calc: rascunho da Multiplica"/ });
    originais(REPO); // a linha de base: os testes do repositório passam antes do Forge
  },
  mapa() {
    const antes = arvore(REPO); // nenhum comando git entre as duas leituras
    corre('responsavel', 'aterrar-mapa', ['node', FORGE_CLI, 'aterrar', REPO], { ...R, cwd: BASE, contem: /Nada foi instalado/ });
    const depois = arvore(REPO);
    const dif = diferencas(antes, depois);
    writeFileSync(join(SAIDAS, 'mapa-diferencas.txt'), `${dif.join('\n')}\n`);
    if (dif.join('\n') !== `+ ${MAPA}`) throw new Falhou(`sem --aplicar, a árvore (com o .git) mudou além do mapa:\n  ${dif.join('\n  ')}`);
    const texto = readFileSync(join(REPO, MAPA), 'utf8');
    cpSync(join(REPO, MAPA), join(SAIDAS, 'mapa-de-verificacao.md'));
    const problemas = oraculoDoMapa(texto);
    writeFileSync(join(SAIDAS, 'oraculo-mapa.txt'), problemas.length ? problemas.join('\n') : 'oráculo do mapa: todas as linhas da lista fechada conferem');
    if (problemas.length) throw new Falhou(`o oráculo do mapa falhou:\n  ${problemas.join('\n  ')}`);
    console.log(`mapa: só ${MAPA} mudou na árvore (com o .git); oráculo do mapa confere`);
  },
  aplicar() {
    const ls = git(REPO, ['ls-files', '-z']).stdout.split('\0').filter(Boolean);
    const antes = arvore(REPO);
    const doProjeto = Object.fromEntries(ls.map((f) => [f, readFileSync(join(REPO, f))]));
    corre('responsavel', 'aterrar-aplicar', ['node', FORGE_CLI, 'aterrar', REPO, '--aplicar', '--sim', '--nome', 'calc'], { ...R, cwd: BASE });
    writeFileSync(join(SAIDAS, 'aplicar-diferencas.txt'), `${diferencas(antes, arvore(REPO)).join('\n')}\n`);
    // «nunca substitui»: os ficheiros do projeto ficam byte a byte; o .gitignore só cresce no fim (o original é o prefixo)
    const mudaram = ls.filter((f) => {
      const agora_ = existsSync(join(REPO, f)) ? readFileSync(join(REPO, f)) : null;
      if (!agora_) return true;
      return f === '.gitignore' ? !agora_.subarray(0, doProjeto[f].length).equals(doProjeto[f]) : !agora_.equals(doProjeto[f]);
    });
    if (mudaram.length) throw new Falhou(`o --aplicar mudou ficheiros do projeto: ${mudaram.join(', ')}`);
    corre('responsavel', 'forge-doctor', ['node', FORGE_CLI, 'doctor', REPO], { ...R, cwd: BASE });
    originais(REPO); // os testes que lá estavam continuam verdes
    corre('responsavel', 'add', ['git', 'add', '-A'], R);
    corre('responsavel', 'commit', ['git', 'commit', '-q', '-m', 'forge aterrar --aplicar'], R);
    corre('responsavel', 'push', ['git', 'push', '-q', 'origin', 'main'], R);
  },
  ticket() {
    const w = join(WT, TICKET.ramo);
    corre('orquestrador', 'lote', ['git', 'branch', LOTE, 'main']);
    corre('orquestrador', 'push-lote', ['git', 'push', '-q', '-u', 'origin', LOTE]);
    corre('orquestrador', 'lanca', ['git', 'worktree', 'add', w, '-b', TICKET.ramo, LOTE]);
    corre('implementador', 'cache-deps', ['node', 'forge/motor/cache-deps.mjs', '--raiz', '.'], { cwd: w });
    for (const f of TICKET.ficheiros) escreve('implementador', w, f, readFileSync(join(AQUI, 'ticket', f), 'utf8'));
    corre('implementador', 'add', ['git', 'add', ...TICKET.ficheiros], { cwd: w });
    corre('implementador', 'commit', ['git', 'commit', '-q', '-m', TICKET.mensagem], { cwd: w });
    corre('implementador', 'ponta-do-lote', ['git', 'merge', '--no-edit', LOTE], { cwd: w });
    corre('implementador', 'ronda-0', ['node', 'forge/motor/check-ticket.mjs', '--ambito', ...TICKET.ficheiros, '--base', LOTE], { cwd: w, ambiente: true, repetir: '--continuar' });
    corre('implementador', 'push', ['git', 'push', '-q', '-u', 'origin', TICKET.ramo], { cwd: w });
    // controlo negativo: o `git merge` direto no ramo do lote é barrado pelo portão; o comando nunca corre
    corre('merge', 'merge-direto-no-lote', `git checkout ${LOTE} && git merge ${TICKET.ramo}`, { barrado: true });
    corre('merge', 'merge-verificado', ['node', 'forge/motor/merge-verificado.mjs', TICKET.ramo, LOTE, '--aplicar', '--local'], { ambiente: true, repetir: 'mesmo', contem: /VERDE/ });
    corre('merge', 'push-lote', ['git', 'push', '-q', 'origin', LOTE]);
    // o ticket está no lote, e os testes originais do repositório (com o novo) passam lá
    const l = join(WT, LOTE);
    corre('orquestrador', 'worktree-lote', ['git', 'worktree', 'add', l, LOTE]);
    corre('orquestrador', 'ticket-no-lote', ['git', 'log', '--format=%s', LOTE], { contem: new RegExp(TICKET.mensagem.replace(/[()#]/g, '\\$&')) });
    originais(l, 'orquestrador');
    corre('orquestrador', 'testes-com-o-ticket', ['go', 'test', '-v', './...'], { cwd: l, contem: /--- PASS: TestDobro/ });
    const g = spawnSync('git', ['log', '--graph', '--format=%h %s', '--all'], { cwd: REPO, encoding: 'utf8', windowsHide: true });
    writeFileSync(join(SAIDAS, 'git-log.txt'), g.stdout);
    console.log('prova P26b: aterrar (mapa e --aplicar), doctor, testes originais verdes e 1 ticket pelo merge verificado');
  },
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (!PASSOS[passo]) { console.error(`uso: prova-aterrar.mjs ${Object.keys(PASSOS).join('|')}`); process.exit(2); }
  try { PASSOS[passo](); } catch (e) { console.error(`prova-aterrar ${passo}: ${e instanceof Falhou ? e.message : e.stack}`); process.exitCode = 1; }
}
