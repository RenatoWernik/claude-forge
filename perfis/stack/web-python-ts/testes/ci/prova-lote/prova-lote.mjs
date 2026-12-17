#!/usr/bin/env node
// Prova P26a do Forge v2 (PLANO §P26a, decisões E1–E3 do orquestrador de 09/12): um projeto NOVO pelo `forge init --perfil web-python-ts` e um lote de
// 2 tickets pelo fluxo inteiro do AGENTS.md instalado (spec, tickets, um implementador por ticket, merge verificado, CI, fecho com achados.md, DORA).
// Corre só no job `prova-lote` do forge.yml (as suítes nunca correm no PC: regra 4). Os papéis de modelo (orquestrador, implementadores, revisor) são
// falsos com o texto e as edições de fixtures/ (E2); o GitHub é o gh-falso.mjs (E3); o origin é um repositório bare local, por isso as suítes correm
// no executor local DO RUNNER DA CI (E1). Tudo o resto são os scripts do Forge instalados no exemplo, a sério.
// Este condutor faz de harness: cada comando ou escrita de um agente passa primeiro pelo portão do projeto (forge/portao/portao-forge.mjs com o JSON do
// hook PreToolUse do Claude Code, que num job sem Claude Code não dispararia sozinho) e fica na evidência: $SAIDAS/passos.jsonl (papel, comando, cwd,
// veredito do portão, código, duração) e um ficheiro com a saída de cada um.
//   node prova-lote.mjs preparar|deps|spec|implementar|juntar-1|juntar-2|corrigir-2|juntar-2b|fecho|principal|prova
// Variáveis: PROVA (pasta da prova, por omissão <tmp>/prova-lote), SAIDAS (evidência, por omissão $PROVA/saidas). Saída: 0 o passo cumpriu; 1 não.
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verificaDora } from './oraculo.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const FORGE = resolve(AQUI, '..', '..', '..', '..', '..', '..');
const BASE = resolve(process.env.PROVA ?? join(tmpdir(), 'prova-lote'));
const REPO = join(BASE, 'exemplo'), WT = `${REPO}-wt`, ORIGEM = join(BASE, 'origin.git'), GHD = join(BASE, 'gh'), BIN = join(BASE, 'bin');
const ESTADO = join(BASE, 'estado.json'), TMP = join(BASE, 'tmp');
const SAIDAS = resolve(process.env.SAIDAS ?? join(BASE, 'saidas'));
const F = JSON.parse(readFileSync(join(AQUI, 'fixtures', 'falsos.json'), 'utf8'));
const LOTE = F.lote;

class Falhou extends Error {}
const env = () => ({ ...process.env, PATH: `${BIN}${delimiter}${process.env.PATH}`, FORGE_GH_FALSO: GHD,
  GIT_AUTHOR_NAME: 'forge-prova', GIT_AUTHOR_EMAIL: 'prova@forge.invalid', GIT_COMMITTER_NAME: 'forge-prova', GIT_COMMITTER_EMAIL: 'prova@forge.invalid' });
const lerEstado = () => (existsSync(ESTADO) ? JSON.parse(readFileSync(ESTADO, 'utf8')) : {});
const gravarEstado = (e) => writeFileSync(ESTADO, `${JSON.stringify(e, null, 1)}\n`);
const agora = () => new Date().toISOString();
const hhmm = (iso) => iso.slice(0, 16).replace('T', ' ');
const aspas = (a) => (/^[\w./:@=,+-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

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

// Um comando de um papel. `portao: false` só para o responsável e o ambiente do job (antes do forge init, ou fora do fluxo dos agentes).
// `barrado: true` = controlo negativo: o portão TEM de barrar, e o comando nunca corre. `repetir`: com a saída 3, repete (`'mesmo'`) ou acrescenta `--continuar`.
function corre(papel, rotulo, argv, { cwd = REPO, esperado = 0, portao: comPortao = true, barrado = false, ambiente = false, repetir = null, contem = null } = {}) {
  const full = typeof argv === 'string' ? null : ambiente ? ['node', 'forge/motor/suite.mjs', '--so-ambiente', '--', ...argv] : argv;
  const comando = full ? full.map(aspas).join(' ') : argv; // um texto só nos controlos negativos (nunca corre)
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
  } else r.portao = 'n/a (responsável ou ambiente do job)';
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
  const r = { papel, rotulo: `write-${ficheiro}`, comando: `Write ${relative(BASE, abs)}`, cwd, esperado: 'escrito', inicio: agora(), fim: agora(), portao: v.codigo === 0 ? 'deixa passar' : `barra (${v.codigo})`, stdout: conteudo };
  regista(r);
  if (v.codigo !== 0) throw new Falhou(`o portão barrou a escrita de ${abs}: ${v.msg}`);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, conteudo);
}

// As edições de um commit dos implementadores falsos: ficheiro novo (`conteudo`) ou troca exata (`troca: [antes, depois]`, uma vez só).
export function aplicaEdicao(raiz, e) {
  const abs = join(raiz, e.ficheiro);
  if ('conteudo' in e) return e.conteudo;
  const atual = readFileSync(abs, 'utf8'), crlf = atual.includes('\r\n');
  const [antes, depois] = e.troca.map((s) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s));
  const i = atual.indexOf(antes);
  if (i < 0 || atual.indexOf(antes, i + 1) >= 0) throw new Falhou(`${e.ficheiro}: o texto a trocar não aparece exatamente uma vez`);
  return atual.slice(0, i) + depois + atual.slice(i + antes.length);
}

const ticket = (chave) => { const t = F.tickets.find((x) => x.chave === chave), e = lerEstado().tickets?.[chave]; return { ...t, ...e }; };
const marca = (chave, campo) => { const e = lerEstado(); e.tickets[chave][campo] = agora(); gravarEstado(e); };
const ckpt = (texto) => corre('orquestrador', 'checkpoint', ['node', 'forge/continuidade/checkpoint.mjs', texto]);
const subst = (s, t) => s.replaceAll('{{N}}', String(t.numero));

// Um implementador novo (ou o mesmo, numa ronda seguinte): os commits da ronda, a ponta do lote no seu ramo, a cache de dependências, a Ronda 0 e o push.
function implementa(chave, ronda) {
  const t = ticket(chave), w = join(WT, t.ramo);
  if (ronda === 0) {
    corre('orquestrador', `lanca-${chave}`, ['git', 'worktree', 'add', w, '-b', t.ramo, LOTE]);
    marca(chave, 'lancado');
    ckpt(`lançado o implementador do #${t.numero} (${t.ramo}) em ${relative(BASE, w)}, sobre ${LOTE}`);
    corre(`implementador-${chave}`, 'cache-deps', ['node', 'forge/motor/cache-deps.mjs', '--raiz', '.'], { cwd: w });
  } else corre(`implementador-${chave}`, 'ponta-do-lote', ['git', 'merge', '--no-edit', LOTE], { cwd: w });
  for (const c of t.rondas[ronda]) {
    for (const e of c.edicoes) escreve(`implementador-${chave}`, w, e.ficheiro, aplicaEdicao(w, e));
    corre(`implementador-${chave}`, 'add', ['git', 'add', ...new Set(c.edicoes.map((e) => e.ficheiro))], { cwd: w });
    corre(`implementador-${chave}`, 'commit', ['git', 'commit', '-q', '-m', subst(c.mensagem, t)], { cwd: w });
  }
  corre(`implementador-${chave}`, 'ponta-do-lote', ['git', 'merge', '--no-edit', LOTE], { cwd: w });
  corre(`implementador-${chave}`, 'ronda-0', ['node', 'forge/motor/check-ticket.mjs', '--ambito', ...t.ambito, '--base', LOTE], { cwd: w, ambiente: true, repetir: '--continuar' });
  corre(`implementador-${chave}`, 'push', ['git', 'push', '-q', '-u', 'origin', t.ramo], { cwd: w });
  marca(chave, 'entregue');
  ckpt(`#${t.numero} entregue pelo implementador (ronda ${ronda + 1}; Ronda 0 verde; ${t.ramo} empurrado)`);
}

// O subagente de merge: o merge verificado ticket → lote (no ambiente de testes do checkout), e o push do lote.
function junta(chave, { esperado = 0, lotePronto = false } = {}) {
  const t = ticket(chave);
  const r = corre('merge', `mv-${chave}`, ['node', 'forge/motor/merge-verificado.mjs', t.ramo, LOTE, '--aplicar', '--local', ...(lotePronto ? ['--lote-pronto'] : [])],
    { ambiente: true, esperado, repetir: 'mesmo', contem: esperado === 0 ? /VERDE/ : /NOVA FALHA/ });
  if (esperado !== 0) return r;
  corre('merge', 'push-lote', ['git', 'push', '-q', 'origin', LOTE]);
  marca(chave, 'na_integracao');
  return r;
}

const PASSOS = {
  preparar() {
    rmSync(BASE, { recursive: true, force: true });
    mkdirSync(TMP, { recursive: true });
    cpSync(join(FORGE, 'exemplos', 'projeto-minimo-web'), REPO, { recursive: true });
    const R = { portao: false };
    corre('responsavel', 'git-init', ['git', 'init', '-q', '-b', 'main'], R);
    corre('responsavel', 'add', ['git', 'add', '-A'], R);
    corre('responsavel', 'commit', ['git', 'commit', '-q', '-m', 'projeto de exemplo'], R);
    corre('responsavel', 'forge-init', ['node', join(FORGE, 'bin', 'forge.mjs'), 'init', REPO, '--nome', 'prova-lote', '--perfil', 'web-python-ts', '--sim'], R);
    corre('responsavel', 'forge-doctor', ['node', join(FORGE, 'bin', 'forge.mjs'), 'doctor', REPO], R);
    corre('responsavel', 'add', ['git', 'add', '-A'], R);
    corre('responsavel', 'commit', ['git', 'commit', '-q', '-m', 'forge init --perfil web-python-ts'], R);
    corre('responsavel', 'origin', ['git', 'init', '-q', '--bare', '-b', 'main', ORIGEM], { ...R, cwd: BASE });
    corre('responsavel', 'remote', ['git', 'remote', 'add', 'origin', ORIGEM], R);
    corre('responsavel', 'push', ['git', 'push', '-q', '-u', 'origin', 'main'], R);
    mkdirSync(BIN, { recursive: true });
    writeFileSync(join(BIN, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${join(AQUI, 'gh-falso.mjs')}" "$@"\n`);
    chmodSync(join(BIN, 'gh'), 0o755);
    gravarEstado({ tickets: {} });
  },
  deps() { // o ambiente do job: a cache das dependências e o browser do Playwright (a suíte completa do fecho corre o E2E)
    corre('ambiente', 'cache-deps', ['node', 'forge/motor/cache-deps.mjs', '--raiz', '.'], { portao: false });
    corre('ambiente', 'playwright', ['npx', 'playwright', 'install', '--with-deps', 'chromium'], { portao: false, cwd: join(REPO, 'frontend') });
  },
  spec() { // orquestrador: spec em main antes dos implementadores, as issues (to-tickets) e o ramo do lote
    const pasta = join(AQUI, 'fixtures', 'specs', '001-pesquisa-de-itens');
    for (const f of readdirSync(pasta)) escreve('orquestrador', REPO, `${F.spec}/${f}`, readFileSync(join(pasta, f), 'utf8'));
    corre('orquestrador', 'add-spec', ['git', 'add', F.spec]);
    corre('orquestrador', 'commit-spec', ['git', 'commit', '-q', '-m', 'spec(001): pesquisa de itens (spec, plan, tasks)']);
    corre('orquestrador', 'push-main', ['git', 'push', '-q', 'origin', 'main']);
    ckpt('spec 001 (pesquisa de itens) em main');
    corre('orquestrador', 'rotulo', ['gh', 'label', 'create', 'ready-for-agent']);
    const e = lerEstado();
    for (const t of F.tickets) {
      const corpo = join(TMP, `${t.chave}.md`);
      writeFileSync(corpo, t.corpo);
      const r = corre('orquestrador', `issue-${t.chave}`, ['gh', 'issue', 'create', '--title', t.titulo, '--body-file', corpo, '--label', 'ready-for-agent']);
      const numero = Number(/\/issues\/(\d+)/.exec(r.stdout)?.[1]);
      if (!numero) throw new Falhou(`o gh não devolveu o número da issue de ${t.chave}`);
      e.tickets[t.chave] = { numero, ramo: `${numero}-${t.slug}` }; // o ramo começa pelo número da issue: a DORA lê os defeitos por ele
    }
    gravarEstado(e);
    corre('orquestrador', 'lote', ['git', 'branch', LOTE, 'main']);
    corre('orquestrador', 'push-lote', ['git', 'push', '-q', '-u', 'origin', LOTE]);
    ckpt(`issues #${e.tickets.t1.numero} e #${e.tickets.t2.numero} (sem bloqueio entre elas); ${LOTE} criado a partir de main`);
  },
  implementar() { // os dois da fronteira, lançados sobre a MESMA ponta do lote e entregues antes de qualquer junção (grafo, não fila)
    implementa('t2', 0);
    implementa('t1', 0);
  },
  'juntar-1'() {
    // controlo negativo: um `git merge` direto no ramo do lote é barrado pelo portão (projeto anterior #448); o comando nunca corre
    corre('merge', 'merge-direto-no-lote', `git checkout ${LOTE} && git merge ${ticket('t1').ramo}`, { barrado: true });
    junta('t1');
    const t = ticket('t1');
    corre('orquestrador', 'draft-pr', ['gh', 'pr', 'create', '--draft', '--base', 'main', '--head', LOTE, '--title', `${LOTE}: spec 001`, '--body', `Spec 001; tickets #${t.numero} e #${ticket('t2').numero}.`]);
    ckpt(`#${t.numero} no ${LOTE} pelo merge verificado (verde); draft PR para main`);
  },
  'juntar-2'() { // a entrega do #2 foi feita antes de o #1 entrar: a união reprova (NOVA FALHA real de integração)
    junta('t2', { esperado: 1 });
    ckpt(`#${ticket('t2').numero} recusado pelo merge verificado (NOVA FALHA na união com o #${ticket('t1').numero}); volta ao mesmo implementador`);
  },
  'corrigir-2'() { implementa('t2', 1); },
  'juntar-2b'() {
    junta('t2', { lotePronto: true });
    ckpt(`#${ticket('t2').numero} no ${LOTE} (verde); último ticket: ${LOTE} pronto`);
  },
  fecho() {
    // controlo negativo (#461): o ensaio lote → principal recusa um lote sem a tabela do fecho
    corre('orquestrador', 'ensaio-sem-fecho', ['node', 'forge/motor/merge-verificado.mjs', LOTE, 'main', '--local'], { ambiente: true, esperado: 2, contem: /tabela/ });
    const t1 = ticket('t1'), t2 = ticket('t2');
    const corpo = join(TMP, 'achado.md');
    writeFileSync(corpo, F.achado.corpo);
    corre('revisor', 'rotulo', ['gh', 'label', 'create', 'virar-checagem']);
    const r = corre('revisor', 'issue-achado', ['gh', 'issue', 'create', '--title', F.achado.titulo, '--body-file', corpo, '--label', 'virar-checagem']);
    const issue = /\/issues\/(\d+)/.exec(r.stdout)?.[1];
    const achados = readFileSync(join(AQUI, 'fixtures', 'achados.md'), 'utf8').replaceAll('{{T1}}', t1.numero).replaceAll('{{T2}}', t2.numero).replaceAll('{{R2}}', t2.ramo).replaceAll('{{ISSUE}}', issue);
    const pasta = configDoExemplo().achados.pasta;
    escreve('revisor', REPO, `${pasta}/fecho-${LOTE}/achados.md`, achados);
    const c = corre('orquestrador', 'contador', ['node', 'forge/motor/fecho-achados.mjs', 'contador', LOTE]);
    ckpt(c.stdout.trim());
    corre('orquestrador', 'verificar-achados', ['node', 'forge/motor/fecho-achados.mjs', 'verificar', LOTE], { contem: /tabela válida/ });
    corre('orquestrador', 'sequencia', ['node', 'forge/motor/fecho-achados.mjs', 'sequencia']);
    // a suíte completa 1×, no ramo de integração, só pelo suite.mjs
    const w = join(WT, LOTE);
    corre('orquestrador', 'worktree-lote', ['git', 'worktree', 'add', w, LOTE]);
    corre('orquestrador', 'cache-deps-lote', ['node', 'forge/motor/cache-deps.mjs', '--raiz', '.'], { cwd: w });
    corre('orquestrador', 'suite-completa', ['node', 'forge/motor/suite.mjs'], { cwd: w, repetir: '--continuar' });
    const e = lerEstado(); e.fim_do_lote = agora(); gravarEstado(e);
    ckpt(`fecho de ${LOTE}: revisão, achados e suíte completa verde`);
  },
  principal() {
    const cfg = configDoExemplo(), e = lerEstado(), velo = cfg.dora.velocidade;
    // o orquestrador regista a velocidade de cada ticket («na principal» fica para o momento do merge)
    const linhas = F.tickets.map((t) => { const x = e.tickets[t.chave]; return `| #${x.numero} | ${LOTE} | ${hhmm(x.lancado)} | ${hhmm(x.entregue)} | ${hhmm(x.na_integracao)} | ${hhmm(e.fim_do_lote)} | {{NA_PRINCIPAL}} | ${t.rondas.length} | 0 |`; });
    escreve('orquestrador', REPO, velo, `${readFileSync(join(REPO, velo), 'utf8').replace(/\s*$/, '')}\n${linhas.join('\n')}\n`);
    corre('orquestrador', 'ensaio-lote-main', ['node', 'forge/motor/merge-verificado.mjs', LOTE, 'main', '--local'], { ambiente: true, repetir: 'mesmo', contem: /VERDE[\s\S]*DORA de lote-pesquisa escritas/ });
    corre('orquestrador', 'pr-ready', ['gh', 'pr', 'ready', LOTE]);
    corre('orquestrador', 'merge-main', ['git', 'merge', '--no-ff', '--no-commit', LOTE]);
    escreve('orquestrador', REPO, velo, readFileSync(join(REPO, velo), 'utf8').replaceAll('{{NA_PRINCIPAL}}', hhmm(agora())));
    corre('orquestrador', 'add', ['git', 'add', velo, `${cfg.dora.pasta}/${LOTE}.json`]);
    corre('orquestrador', 'commit-merge', ['git', 'commit', '-q', '-m', `merge: ${LOTE} (spec 001; #${e.tickets.t1.numero} e #${e.tickets.t2.numero}) com as métricas DORA do lote`]);
    corre('orquestrador', 'push-main', ['git', 'push', '-q', 'origin', 'main']);
    for (const t of F.tickets) corre('orquestrador', `fecha-${t.chave}`, ['gh', 'issue', 'close', String(e.tickets[t.chave].numero)]);
    ckpt(`${LOTE} em main (merge --no-ff); tickets fechados`);
    for (const t of F.tickets) corre('orquestrador', `limpa-${t.chave}`, ['node', 'forge/motor/limpar-testes.mjs', '--fechar', join(WT, e.tickets[t.chave].ramo)]);
    corre('orquestrador', 'limpa-integradas', ['node', 'forge/motor/limpar-testes.mjs', '--fechar-integradas']);
  },
  prova() { // os dois comandos do critério, e o oráculo fechado sobre a saída da DORA
    const d = corre('orquestrador', 'dora', ['node', 'forge/motor/dora.mjs', LOTE, '--sem-escrever']);
    corre('orquestrador', 'verificar-achados', ['node', 'forge/motor/fecho-achados.mjs', 'verificar', LOTE]);
    const problemas = verificaDora(d.stdout, LOTE);
    const g = spawnSync('git', ['log', '--graph', '--format=%h %cI %s', '--all'], { cwd: REPO, encoding: 'utf8', windowsHide: true });
    writeFileSync(join(SAIDAS, 'git-log.txt'), g.stdout);
    for (const f of ['issues.json', 'prs.json', 'chamadas.jsonl']) if (existsSync(join(GHD, f))) cpSync(join(GHD, f), join(SAIDAS, `gh-${f}`));
    const cfg = configDoExemplo();
    cpSync(join(REPO, cfg.dora.velocidade), join(SAIDAS, 'velocidade.md'));
    cpSync(join(REPO, '.checkpoints', `${cfg.orquestrador.nome}.md`), join(SAIDAS, 'checkpoint-orquestrador.md'));
    writeFileSync(join(SAIDAS, 'oraculo-dora.txt'), problemas.length ? problemas.join('\n') : 'oráculo DORA: todas as linhas da lista fechada conferem');
    if (problemas.length) throw new Falhou(`o oráculo da DORA falhou:\n  ${problemas.join('\n  ')}`);
    console.log('prova P26a: dora.mjs e fecho-achados verificar verdes; oráculo DORA confere');
  },
};

let cfgCache;
function configDoExemplo() { return (cfgCache ??= JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', `import { lerConfig } from ${JSON.stringify(pathToFileURL(join(REPO, 'forge', 'config.mjs')).href)}; console.log(JSON.stringify(lerConfig(${JSON.stringify(REPO)})))`], { encoding: 'utf8', windowsHide: true }).stdout)); }

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (!PASSOS[passo]) { console.error(`uso: prova-lote.mjs ${Object.keys(PASSOS).join('|')}`); process.exit(2); }
  try { PASSOS[passo](); } catch (e) { console.error(`prova-lote ${passo}: ${e instanceof Falhou ? e.message : e.stack}`); process.exitCode = 1; }
}
