#!/usr/bin/env node
// Limpeza do ambiente de testes de uma worktree (porta do projeto anterior #451, P14b): apaga os contentores e as redes do projeto compose
// `<prefixo>-teste-<worktree>`, NUNCA volumes. O prefixo é o `compose.prefixo` do forge.config.json (por omissão, o `projeto.nome`).
// Casos de origem (projeto anterior): 29/11 (rede órfã de um merge, removida à mão) e 01:58 de 30/11 (pool de redes do Docker esgotado, 13 contentores
// removidos à mão).
//
//   node forge/motor/limpar-testes.mjs --slug <slug>               # limpa o projeto <prefixo>-teste-<slug> (saída 1 se sobrar algo, 2 slug ou configuração inválidos)
//   node forge/motor/limpar-testes.mjs --fechar <dir-da-worktree>  # limpa e, só se nada sobrar, `git worktree remove <dir>` (sem --force; corra-o fora dessa worktree)
//   node forge/motor/limpar-testes.mjs --fechar-integradas [--base origin/main] [--sob <pasta>]  # o fecho do lote: fecha as worktrees já na base (sob <repo>-wt), lista as sujas
//   node forge/motor/limpar-testes.mjs --avisar [--max N]          # aviso se houver mais de N redes <prefixo>-teste-* sem worktree ativa (por omissão 5)
//   node forge/motor/limpar-testes.mjs --hook                      # o mesmo, como hook PreToolUse do Agent (contexto, nunca bloqueia, NUNCA remove nada)
//
// O que se apaga é decidido pelo rótulo exato do projeto compose E pelo padrão do nome: os contentores de outros projetos e das outras
// worktrees nunca entram. O compose do perfil de stack (`ambiente.compose` do perfil.json, se existir) desfaz primeiro o que criou; a varredura
// trata do resto. Este ficheiro só usa a biblioteca padrão e lê a configuração crua: a cópia do hook corre sozinha, fora do repositório.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
const MAX_PADRAO = 5;

// o slug que a suíte deriva do nome da pasta da worktree (oráculo: a tabela transcrita no teste); \ e / separam em todos os sistemas
// (um caminho do Windows lido no Linux, como o da lista do git, dá o mesmo slug)
export const slugDeWorktree = (dir) => String(dir).replace(/[\\/]+$/, '').split(/[\\/]/).pop().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '');

// A configuração do projeto, crua (sem o validador do núcleo): o prefixo dos projetos compose, o compose do perfil e as ligações às caches.
const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
export function configDe(raiz = RAIZ) {
  const f = join(raiz, 'forge.config.json');
  if (!existsSync(f)) return null;
  const c = lerJson(f);
  const nome = c.compose?.prefixo ?? c.projeto?.nome;
  if (!nome || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(nome)) throw new Error(`forge.config.json: sem compose.prefixo nem projeto.nome válidos em ${raiz}`);
  // P19c-2: o perfil_stack em texto ou lista [{ perfil, pasta }] (a mesma leitura do nucleo/perfis-stack.mjs, copiada: esta cópia corre sozinha);
  // as ligações de cada entrada relativas à pasta dela; os compose de todos os perfis (`compose` = o 1.º)
  const entradas = typeof c.perfil_stack === 'string' ? [{ perfil: c.perfil_stack, pasta: '.' }] : Array.isArray(c.perfil_stack) ? c.perfil_stack : [];
  const perfis = new Map();
  for (const e of entradas) {
    const dir = join(raiz, 'forge', 'perfis', e.perfil);
    if (!perfis.has(e.perfil)) perfis.set(e.perfil, { dir, perfil: existsSync(join(dir, 'perfil.json')) ? lerJson(join(dir, 'perfil.json')) : {} });
  }
  const composes = [...perfis.values()].filter((p) => p.perfil.ambiente?.compose).map((p) => join(p.dir, p.perfil.ambiente.compose));
  const ligacoes = entradas.flatMap((e) => (perfis.get(e.perfil).perfil.dependencias ?? []).map((d) => d.ligacao).filter(Boolean)
    .map((l) => ((e.pasta ?? '.') === '.' ? l : `${e.pasta}/${l}`)));
  if (composes.length > 1) servicosRepetidos(composes);
  return { prefixo: `${nome}-teste-`, compose: composes.length > 1 ? composes : composes[0] ?? null, ligacoes };
}
// P19c-2 (E5): os nomes dos serviços de um compose, por um leitor mínimo do bloco `services:` no estilo de blocos (sem parser de YAML). Uma forma que
// ele não lê (fluxo `{…}`, tabulações, sem o bloco) lança: nunca se dá por verificada uma junção que não se leu.
export function servicosDoCompose(texto, nome = 'compose') {
  const ls = texto.replace(/\r\n/g, '\n').split('\n');
  const i = ls.findIndex((l) => /^services:\s*(?:#.*)?$/.test(l));
  if (i < 0 || ls.some((l) => /^\t/.test(l))) throw new Error(`${nome}: não consigo ler o bloco services: (só o estilo de blocos, com espaços). Correção: escreva-o em blocos ou junte os compose à mão num só perfil`);
  const r = [];
  let recuo = null;
  for (const l of ls.slice(i + 1)) {
    if (!l.trim() || /^\s*#/.test(l)) continue;
    if (!/^ /.test(l)) break; // a chave seguinte do nível de topo
    const n = /^ */.exec(l)[0].length;
    recuo ??= n;
    if (n !== recuo) continue;
    const m = /^ +(["']?)([A-Za-z0-9._-]+)\1:(?:\s|$)/.exec(l);
    if (!m) throw new Error(`${nome}: não consigo ler a linha «${l.trim()}» do bloco services:. Correção: escreva-o em blocos`);
    r.push(m[2]);
  }
  return r;
}
// dois compose de perfis com o mesmo serviço → erro com a correção (o docker compose juntava-os em silêncio, e o 2.º sobrepunha o 1.º)
function servicosRepetidos(composes) {
  const dono = new Map();
  for (const f of composes) {
    if (!existsSync(f)) continue;
    for (const s of servicosDoCompose(readFileSync(f, 'utf8'), f)) {
      if (dono.has(s)) throw new Error(`os compose ${dono.get(s)} e ${f} declaram ambos o serviço «${s}». Correção: dê-lhe outro nome num dos perfis`);
      dono.set(s, f);
    }
  }
}
const exigeConfig = (raiz = RAIZ) => {
  const c = configDe(raiz);
  if (!c) throw new Error(`forge.config.json em falta em ${raiz}: o prefixo dos projetos de teste vem dele`);
  return c;
};

const dockerReal = (args) => { const r = spawnSync('docker', args, { encoding: 'utf8', windowsHide: true }); return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }; };
// `-C RAIZ`: o `worktree remove` corre no repositório deste script (de outra worktree que não a que se fecha; senão o git recusa)
const gitReal = (args) => { const r = spawnSync('git', ['-C', RAIZ, ...args], { encoding: 'utf8', windowsHide: true }); return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }; };
const linhas = (r) => (r.status === 0 ? r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : []);

export function limpar(slug, { docker = dockerReal, prefixo, compose } = {}) {
  if (!SLUG.test(slug ?? '')) throw new Error(`slug inválido: ${JSON.stringify(slug)} (esperado [a-z0-9-], como o que a suíte deriva da worktree)`);
  if (prefixo === undefined) { const c = exigeConfig(); prefixo = c.prefixo; compose ??= c.compose; }
  const projeto = prefixo + slug;
  const dk = docker;
  const rotulo = `label=com.docker.compose.project=${projeto}`;
  // uma listagem que falha (daemon parado) nunca pode parecer «não sobra nada»: lança, e o `fechar` não remove a worktree
  const lista = (args) => { const r = dk(args); if (r.status !== 0) throw new Error(`docker ${args.slice(0, 2).join(' ')} falhou: ${(r.stderr ?? '').trim() || `saída ${r.status}`}`); return linhas(r); };
  const contentores = () => lista(['ps', '-a', '--filter', rotulo, '--format', '{{.Names}}']);
  const redes = () => lista(['network', 'ls', '--filter', rotulo, '--format', '{{.Name}}']);
  const doProjeto = (n) => n === projeto || n.startsWith(`${projeto}-`);
  const daRede = (n) => n.startsWith(`${projeto}_`);

  // 1. o compose do perfil desfaz o que criou (sem -v); se falhar (sem ficheiro, sem env), a varredura trata de tudo
  if (compose) dk(['compose', '-p', projeto, ...[].concat(compose).flatMap((f) => ['-f', f]), 'down', '--remove-orphans']); // P19c-2: vários -f
  // 2. varredura por rótulo exato + padrão do nome (a rede órfã do caso de origem não vem do compose down)
  const cs = contentores().filter(doProjeto);
  // projeto anterior #483: o -v apaga só os volumes ANÓNIMOS do contentor removido (sem ele ficaram 224 órfãos, 22,3 GB); nunca toca em volumes com nome
  if (cs.length) dk(['rm', '-f', '-v', ...cs]);
  const rs = redes().filter(daRede);
  if (rs.length) dk(['network', 'rm', ...rs]);
  // 3. o que sobra: tudo o que ainda tem o rótulo do projeto (mesmo com nome fora do padrão, que não se apaga) ou o nome exato do contentor
  const sobras = {
    contentores: [...new Set([...contentores(), ...lista(['ps', '-a', '--filter', `name=^${projeto}$`, '--format', '{{.Names}}'])])],
    redes: [...new Set(redes())],
  };
  return { projeto, removidos: { contentores: cs, redes: rs }, sobras };
}

// projeto anterior #482 (01/12): as dependências de cada worktree podem ser ligações (junction/symlink) para a cache partilhada (cache-deps.mjs); apagar a
// worktree por um caminho que siga links esvaziava a cache e deixava a marca `.pronto` sobre uma pasta vazia. Antes do `git worktree remove`
// desfazem-se as ligações (rmdir de uma junction remove só o link) e, se o git recusar, repõem-se (uma worktree suja fica como estava).
// As ligações são as `dependencias[].ligacao` do perfil de stack.
export function desfazLigacoes(dir, ligacoes) {
  const feitas = [];
  for (const rel of ligacoes) {
    const p = join(dir, rel);
    try {
      if (!lstatSync(p).isSymbolicLink()) continue;
      const alvo = readlinkSync(p);
      try { rmdirSync(p); } catch { unlinkSync(p); }
      feitas.push({ p, alvo });
    } catch { /* não existe */ }
  }
  return feitas;
}
const refazLigacoes = (feitas) => { for (const { p, alvo } of feitas) { try { symlinkSync(alvo, p, 'junction'); } catch { /* fica por repor: o cache-deps volta a ligar */ } } };

export function fechar(dir, { docker, git = gitReal, prefixo, compose, ligacoes } = {}) {
  const slug = slugDeWorktree(dir);
  let r;
  try {
    if (prefixo === undefined) { const c = exigeConfig(); prefixo = c.prefixo; ligacoes ??= c.ligacoes; compose ??= c.compose; }
    r = limpar(slug, { docker, prefixo, compose });
  } catch (e) { return { ok: false, motivo: e.message }; }
  const { contentores, redes } = r.sobras;
  if (contentores.length || redes.length) return { ok: false, motivo: `sobram recursos de ${r.projeto}: contentores [${contentores.join(', ')}], redes [${redes.join(', ')}]; a worktree não foi removida` };
  const feitas = desfazLigacoes(dir, ligacoes ?? []);
  const g = git(['worktree', 'remove', dir]); // nunca --force
  if (g.status !== 0) refazLigacoes(feitas);
  if (g.status !== 0) return { ok: false, motivo: `git worktree remove ${dir} falhou: ${(g.stderr || g.stdout).trim()}` };
  return { ok: true, removidos: r.removidos };
}

// projeto anterior #482: o fecho do lote fecha as worktrees dos tickets já integrados em `base` (por omissão origin/main), só as que ficam sob `sob`
// (por omissão `<repo>-wt`). Fica por fechar, e listada: a suja, a ainda por integrar e a sem commits próprios (HEAD = ponta da base: pode
// ser uma recém-criada). Nunca --force.
const norm = (p) => String(p).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
export function fecharIntegradas({ git = gitReal, docker, base = 'origin/main', sob, cwd = process.cwd(), prefixo, compose, ligacoes } = {}) {
  const lista = git(['worktree', 'list', '--porcelain']);
  const topo = git(['rev-parse', base]);
  if (lista.status !== 0 || topo.status !== 0) throw new Error(`não consegui ler as worktrees ou ${base}: ${(lista.stderr || topo.stderr || '').trim()}`);
  const ponta = topo.stdout.trim(), primeira = /^worktree (.+)$/m.exec(lista.stdout)?.[1]; // por omissão, a pasta irmã da worktree principal: <repo>-wt
  const prefixoDir = `${norm(sob ?? `${primeira}-wt`)}/`;
  const r = { fechadas: [], sujas: [], porIntegrar: [], falhas: [] };
  for (const b of lista.stdout.split(/\r?\n\r?\n/).filter((x) => x.trim() && !/^prunable\b/m.test(x))) {
    const dir = /^worktree (.+)$/m.exec(b)?.[1], head = /^HEAD (\w+)/m.exec(b)?.[1];
    if (!dir || !head || !`${norm(dir)}/`.startsWith(prefixoDir)) continue;
    if (`${norm(cwd)}/`.startsWith(`${norm(dir)}/`)) continue; // a worktree onde se corre não se fecha
    // uma worktree recém-criada de uma base antiga também é «ancestral» da base: só conta como integrada a que tem um commit feito nela (o reflog do HEAD)
    const rl = git(['-C', dir, 'reflog', '--format=%gs']);
    if (head === ponta || rl.status !== 0 || !/^commit/m.test(rl.stdout)) { r.porIntegrar.push({ dir, motivo: 'sem commits próprios (recém-criada?)' }); continue; }
    if (git(['merge-base', '--is-ancestor', head, base]).status !== 0) { r.porIntegrar.push({ dir, motivo: `ainda não está em ${base}` }); continue; }
    const st = git(['-C', dir, 'status', '--porcelain']), ls = st.stdout.trim().split(/\r?\n/).filter(Boolean);
    if (st.status !== 0 || ls.length) { r.sujas.push({ dir, motivo: st.status !== 0 ? 'git status falhou' : `${ls.length} alteração(ões) por commitar`, linhas: ls.slice(0, 5) }); continue; }
    const f = fechar(dir, { docker, git, prefixo, compose, ligacoes });
    if (f.ok) r.fechadas.push(dir); else r.falhas.push({ dir, motivo: f.motivo });
  }
  return r;
}

// redes `<prefixo><slug>_*` cujo slug não corresponde a nenhuma worktree ativa
const escapa = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function avisoOrfaos({ redes, worktrees, maximo = MAX_PADRAO, prefixo }) {
  const ativos = new Set(worktrees.map(slugDeWorktree));
  const re = new RegExp(`^${escapa(prefixo)}([a-z0-9-]+)_`);
  const orfas = redes.filter((n) => { const m = re.exec(n); return m && !ativos.has(m[1]); });
  if (orfas.length <= maximo) return null;
  const slugs = [...new Set(orfas.map((n) => re.exec(n)[1]))];
  return `Aviso: ${orfas.length} redes ${prefixo}* sem worktree ativa (o pool de redes do Docker esgota-se; limite do aviso: ${maximo}). Projetos: ${slugs.map((s) => prefixo + s).join(', ')}. `
    + `Limpe cada um com: node forge/motor/limpar-testes.mjs --slug ${slugs[0]}${slugs.length > 1 ? ' (e os restantes)' : ''}.`;
}

// o hook PreToolUse do Agent: o aviso vai como contexto, nunca como bloqueio
export function avisoHook(entrada) {
  const m = avisoOrfaos(entrada);
  return m ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: m } }) : '';
}

// as worktrees ativas a partir do `git worktree list --porcelain`: as `prunable` (pasta já apagada) não contam
export function worktreesAtivas(porcelain) {
  return porcelain.split(/\r?\n\r?\n/).filter((b) => !/^prunable\b/m.test(b)).map((b) => /^worktree (.+)$/m.exec(b)?.[1]).filter(Boolean);
}

// A cópia do hook pode viver fora do repositório (ADR-0013), onde a RAIZ derivada de import.meta.url não é um repositório e o `--hook` ficaria
// sempre calado. No hook: a RAIZ se for um repositório git; senão o CLAUDE_PROJECT_DIR (o Claude Code define-o para os hooks), senão o cwd;
// sem nenhum, null (sem aviso).
const eRepo = (d) => !!d && spawnSync('git', ['-C', d, 'rev-parse', '--git-dir'], { windowsHide: true, stdio: 'ignore' }).status === 0;
export const raizDoHook = (raiz = RAIZ, env = process.env, cwd = process.cwd()) => [raiz, env.CLAUDE_PROJECT_DIR, cwd].find(eRepo) ?? null;

function lerAmbiente(raiz = RAIZ) {
  const redes = linhas(spawnSync('docker', ['network', 'ls', '--format', '{{.Name}}'], { encoding: 'utf8', windowsHide: true, timeout: 20000 }));
  const wt = spawnSync('git', ['-C', raiz, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  const worktrees = wt.status === 0 ? worktreesAtivas(wt.stdout) : [];
  if (!worktrees.length) throw new Error('não consegui listar as worktrees'); // sem a lista, todas as redes pareceriam órfãs
  return { redes, worktrees };
}

export function main(argv, { escrever = (t) => console.log(t) } = {}) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const maximo = Number(arg('--max') ?? process.env.FORGE_REDES_ORFAS_MAX ?? MAX_PADRAO);
  if (argv.includes('--hook')) { // fail-open: um erro aqui nunca pode impedir o lançamento de um agente
    try {
      const raiz = raizDoHook(); if (!raiz) return 0;
      const c = configDe(raiz); if (!c) return 0; // sem forge.config.json não há prefixo: nada a avaliar
      const s = avisoHook({ ...lerAmbiente(raiz), maximo, prefixo: c.prefixo }); if (s) process.stdout.write(`${s}\n`);
    } catch { /* sem aviso */ }
    return 0;
  }
  if (argv.includes('--avisar')) {
    try { const m = avisoOrfaos({ ...lerAmbiente(), maximo, prefixo: exigeConfig().prefixo }); if (m) escrever(m); return 0; } catch (e) { escrever(`limpar-testes: ${e.message}`); return 1; }
  }
  if (argv.includes('--fechar')) {
    const r = fechar(arg('--fechar'));
    escrever(r.ok ? `limpar-testes: worktree fechada (contentores ${r.removidos.contentores.length}, redes ${r.removidos.redes.length} removidos; volumes intactos)` : `limpar-testes: FALHOU: ${r.motivo}`);
    return r.ok ? 0 : 1;
  }
  if (argv.includes('--fechar-integradas')) {
    let r;
    try { r = fecharIntegradas({ base: arg('--base') ?? 'origin/main', ...(arg('--sob') ? { sob: arg('--sob') } : {}) }); } catch (e) { escrever(`limpar-testes: ${e.message}`); return 2; }
    for (const d of r.fechadas) escrever(`limpar-testes: fechada ${d}`);
    for (const s of r.sujas) escrever(`limpar-testes: SUJA, por fechar à mão (nunca --force) ${s.dir}: ${s.motivo}${s.linhas.length ? `\n    ${s.linhas.join('\n    ')}` : ''}`);
    for (const p of r.porIntegrar) escrever(`limpar-testes: por fechar ${p.dir}: ${p.motivo}`);
    for (const f of r.falhas) escrever(`limpar-testes: FALHOU ${f.dir}: ${f.motivo}`);
    escrever(`limpar-testes: ${r.fechadas.length} fechadas, ${r.sujas.length} sujas, ${r.porIntegrar.length} por integrar, ${r.falhas.length} falhas`);
    return r.falhas.length ? 1 : 0;
  }
  if (argv.includes('--slug')) {
    let r;
    try { r = limpar(arg('--slug')); } catch (e) { escrever(`limpar-testes: ${e.message}`); return 2; }
    escrever(`limpar-testes: ${r.projeto}: contentores removidos [${r.removidos.contentores.join(', ')}], redes removidas [${r.removidos.redes.join(', ')}]; volumes intactos`);
    if (r.sobras.contentores.length || r.sobras.redes.length) { escrever(`limpar-testes: SOBRAM contentores [${r.sobras.contentores.join(', ')}], redes [${r.sobras.redes.join(', ')}]`); return 1; }
    return 0;
  }
  escrever('uso: limpar-testes.mjs --slug <slug> | --fechar <dir-da-worktree> | --fechar-integradas [--base <ref>] [--sob <pasta>] | --avisar [--max N] | --hook');
  return 2;
}

const ehPrincipal = (u, a = process.argv[1]) => { if (!a) return false; const m = fileURLToPath(u), t = resolve(a); if (m === t) return true; try { return realpathSync.native(m) === realpathSync.native(t); } catch { return false; } };
if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
