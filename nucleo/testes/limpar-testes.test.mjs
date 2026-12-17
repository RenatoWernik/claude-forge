// Oráculo do limpar-testes (porta do projeto anterior #451/#482/#483, P14b; critério 1): o fecho de um ticket apaga os contentores e as redes
// `<prefixo>-teste-<worktree>`, nunca volumes, nunca o que não é desse projeto, desfaz as ligações às caches antes de remover a worktree e nunca usa
// --force. Casos de origem (projeto anterior): 29/11 (rede órfã de um merge, removida à mão), 01:58 de 30/11 (pool de redes do Docker esgotado, 13 contentores
// removidos à mão), 01/12 (apagar worktrees esvaziou a cache partilhada do venv).
// O oráculo é o registo de chamadas ao docker e ao git falsos (nunca o Docker da máquina): nenhuma chamada tem `volume`, `prune` ou `--force`.
// Fora daqui, com o motivo: o teste real com Docker passou a nucleo/testes/limpar-testes-real.mjs (Docker só na CI, PLANO 6.1); o do
// `suite-completa.ps1 -Limpar` é do suite.mjs (P14a, opção --limpar; o teste está em suite.test.mjs); a equivalência com o slug do .ps1 passou à tabela transcrita abaixo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avisoOrfaos, avisoHook, configDe, fechar, fecharIntegradas, limpar, raizDoHook, slugDeWorktree, worktreesAtivas } from '../motor/limpar-testes.mjs';
import { dockerNoPath } from './apoio/docker-falso.mjs';

const ROTULO = 'com.docker.compose.project=';
const P = 'proj-teste-';
const SCRIPT = fileURLToPath(new URL('../motor/limpar-testes.mjs', import.meta.url));
const base = (p) => mkdtempSync(join(tmpdir(), p));

// docker falso: contentores e redes em memória com o rótulo do projeto compose; regista todas as chamadas.
// `recusaRede` = redes que o `network rm` não consegue apagar (ligação ativa); `composeFalha` = o compose down falha (sem ficheiro, sem env).
function dockerFalso({ contentores = [], redes = [], composeFalha = false, recusaRede = [], composeDeixaRede = false } = {}) {
  const e = { contentores: contentores.map((c) => ({ ...c })), redes: redes.map((r) => ({ ...r })), chamadas: [] };
  const filtro = (args) => args.find((a) => a.startsWith(`label=${ROTULO}`))?.slice(`label=${ROTULO}`.length);
  const nomeExato = (args) => args.find((a) => a.startsWith('name=^'))?.slice('name=^'.length).replace(/\$$/, '');
  const run = (args) => {
    e.chamadas.push(args);
    const [a, b] = args;
    if (a === 'ps') {
      const p = filtro(args); const n = nomeExato(args);
      const lista = e.contentores.filter((c) => (p === undefined || c.projeto === p) && (n === undefined || c.nome === n));
      return { status: 0, stdout: lista.map((c) => c.nome).join('\n') };
    }
    if (a === 'rm') { const nomes = args.filter((x) => !x.startsWith('-') && x !== 'rm'); e.contentores = e.contentores.filter((c) => !nomes.includes(c.nome)); return { status: 0, stdout: '' }; }
    if (a === 'network' && b === 'ls') { const p = filtro(args); return { status: 0, stdout: e.redes.filter((r) => p === undefined || r.projeto === p).map((r) => r.nome).join('\n') }; }
    if (a === 'network' && b === 'rm') {
      const nomes = args.slice(2).filter((x) => !x.startsWith('-'));
      const bloqueadas = nomes.filter((n) => recusaRede.includes(n));
      e.redes = e.redes.filter((r) => !nomes.includes(r.nome) || recusaRede.includes(r.nome));
      return bloqueadas.length ? { status: 1, stdout: '', stderr: 'active endpoints' } : { status: 0, stdout: '' };
    }
    if (a === 'compose') {
      if (composeFalha) return { status: 1, stdout: '', stderr: 'no configuration file provided' };
      const p = args[args.indexOf('-p') + 1];
      e.contentores = e.contentores.filter((c) => c.projeto !== p || !c.nome.startsWith(p)); // o compose só desfaz o que criou, com os nomes dele
      if (!composeDeixaRede) e.redes = e.redes.filter((r) => r.projeto !== p || recusaRede.includes(r.nome));
      return { status: 0, stdout: '' };
    }
    return { status: 1, stdout: '', stderr: `docker falso: comando não previsto ${args.join(' ')}` };
  };
  run.estado = e; run.chamadas = e.chamadas;
  return run;
}
const cont = (nome, projeto) => ({ nome, projeto });
const rede = (nome, projeto) => ({ nome, projeto });
// o projeto de outra aplicação (o banco da preview) e o de outro cliente nunca podem ser tocados
const cenario = () => ({
  contentores: [cont('proj-teste-alfa', 'proj-teste-alfa'), cont('proj-teste-beta', 'proj-teste-beta'), cont('proj-postgres', 'proj'), cont('outro-cliente-db', 'outro-cliente')],
  redes: [rede('proj-teste-alfa_default', 'proj-teste-alfa'), rede('proj-teste-beta_default', 'proj-teste-beta'), rede('proj_default', 'proj')],
});
// o `docker rm -f -v` (projeto anterior #483) é o único uso permitido do -v: apaga só os volumes anónimos do contentor removido, nunca os com nome
const proibidos = (chamadas) => chamadas.filter((c) => c[0] !== 'rm' && (c.includes('volume') || c.includes('prune') || c.includes('-v') || c.includes('--volumes') || c.includes('-fv')));
const opc = (extra = {}) => ({ prefixo: P, ligacoes: [], ...extra });

test('projeto anterior #483: a varredura remove os contentores com `docker rm -f -v` (sem -v ficam volumes anónimos órfãos: 224, 22,3 GB) e nunca chama volume/prune', () => {
  const d = dockerFalso({ contentores: [cont('proj-teste-alfa-x', 'proj-teste-alfa')], redes: [], composeFalha: true });
  limpar('alfa', { docker: d, prefixo: P, compose: 'x/compose.yml' });
  const rm = d.chamadas.filter((c) => c[0] === 'rm');
  assert.equal(rm.length, 1);
  assert.ok(rm[0].includes('-v') && rm[0].includes('-f'), `rm sem -v: ${rm[0]}`);
  assert.ok(rm.every((c) => c.every((a) => !a.startsWith('proj-postgres'))), 'só contentores do projeto');
  assert.deepEqual(proibidos(d.chamadas), []);
});

test('o slug da worktree: a tabela transcrita da regra do suite-completa.ps1 do projeto anterior (minúsculas, [^a-z0-9-] → -, hífenes das pontas fora)', () => {
  // oráculo: a saída de `($_.ToLower() -replace '[^a-z0-9-]', '-').Trim('-')` para cada nome, corrida no PowerShell a 08/12
  const tabela = [['proc-451', 'proc-451'], ['Fix_439 Ambiente', 'fix-439-ambiente'], ['ABC.def', 'abc-def'], ['--x--', 'x'], ['Meu_Repo', 'meu-repo']];
  for (const [nome, slug] of tabela) assert.equal(slugDeWorktree(`/x/${nome}`), slug, nome);
  assert.equal(slugDeWorktree('repo-wt\\proc-451\\'), 'proc-451');
  assert.equal(slugDeWorktree('/repo-wt/Fix_439 Ambiente/'), 'fix-439-ambiente');
});

test('critério 1: limpar apaga o contentor e a rede do projeto, e só esses; o compose down do perfil vai sem -v', () => {
  const d = dockerFalso(cenario());
  const r = limpar('alfa', { docker: d, prefixo: P, compose: 'x/compose.yml' });
  assert.deepEqual(r.sobras, { contentores: [], redes: [] });
  assert.deepEqual(d.estado.contentores.map((c) => c.nome).sort(), ['outro-cliente-db', 'proj-postgres', 'proj-teste-beta']);
  assert.deepEqual(d.estado.redes.map((x) => x.nome).sort(), ['proj-teste-beta_default', 'proj_default']);
  const down = d.chamadas.find((c) => c[0] === 'compose');
  assert.ok(down.includes('down') && down.includes('-p') && down.includes('proj-teste-alfa') && down.includes('x/compose.yml'));
  assert.deepEqual(proibidos(d.chamadas), []);
});

test('sem compose no perfil não há compose down: só a varredura, que apaga tudo o que é do projeto', () => {
  const d = dockerFalso(cenario());
  const r = limpar('alfa', { docker: d, prefixo: P });
  assert.deepEqual(r.sobras, { contentores: [], redes: [] });
  assert.equal(d.chamadas.some((c) => c[0] === 'compose'), false);
  assert.ok(!d.estado.contentores.some((c) => c.nome === 'proj-teste-alfa') && !d.estado.redes.some((x) => x.nome === 'proj-teste-alfa_default'));
});

test('a rede que o compose down deixa para trás (a rede órfã de 29/11) é apagada pela varredura', () => {
  const d = dockerFalso({ ...cenario(), composeDeixaRede: true });
  const r = limpar('alfa', { docker: d, prefixo: P, compose: 'c.yml' });
  assert.deepEqual(r.sobras.redes, []);
  assert.ok(!d.estado.redes.some((x) => x.nome === 'proj-teste-alfa_default'));
});

test('o compose down a falhar (sem ficheiro, sem env) não impede a varredura', () => {
  const d = dockerFalso({ ...cenario(), composeFalha: true });
  const r = limpar('alfa', { docker: d, prefixo: P, compose: 'c.yml' });
  assert.deepEqual(r.sobras, { contentores: [], redes: [] });
  assert.ok(!d.estado.contentores.some((c) => c.nome === 'proj-teste-alfa'));
});

test('nunca toca no que não é do projeto: outros projetos, outras worktrees, e nomes fora do padrão com o mesmo rótulo', () => {
  const c = cenario();
  c.contentores.push(cont('proj-postgres-intruso', 'proj-teste-alfa'), cont('proj-teste-alfa-2', 'proj-teste-alfa-2'));
  const d = dockerFalso(c);
  const r = limpar('alfa', { docker: d, prefixo: P });
  for (const nome of ['proj-postgres', 'outro-cliente-db', 'proj-teste-beta', 'proj-teste-alfa-2']) assert.ok(d.estado.contentores.some((x) => x.nome === nome), nome);
  assert.deepEqual(r.sobras.contentores, ['proj-postgres-intruso'], 'o que tem o rótulo mas não o padrão fica por apagar e é denunciado');
  for (const ch of d.chamadas.filter((x) => x[0] === 'rm' || (x[0] === 'network' && x[1] === 'rm'))) assert.ok(ch.every((a) => a.startsWith('-') || ['rm', 'network'].includes(a) || a.startsWith('proj-teste-alfa')), ch.join(' '));
});

test('um slug que não é do padrão é recusado antes de qualquer chamada ao docker (e antes de ler a configuração)', () => {
  for (const s of ['', '../x', 'a b', 'Alfa', 'a;rm', '-x', 'outro_x', '*', undefined]) {
    const d = dockerFalso(cenario());
    assert.throws(() => limpar(s, { docker: d }), /slug/, JSON.stringify(s));
    assert.equal(d.chamadas.length, 0);
  }
});

test('uma rede que não se deixa apagar fica nas sobras (não finge sucesso)', () => {
  const d = dockerFalso({ ...cenario(), recusaRede: ['proj-teste-alfa_default'] });
  const r = limpar('alfa', { docker: d, prefixo: P });
  assert.deepEqual(r.sobras.redes, ['proj-teste-alfa_default']);
});

test('critério 1 (--fechar): remove a worktree só depois de limpar, e falha (sem remover) se sobrar um contentor ou uma rede', () => {
  const git = (chamadas) => (args) => { chamadas.push(args); return { status: 0, stdout: '' }; };
  const gc = []; const d = dockerFalso(cenario());
  const ok = fechar('/repo-wt/alfa', { docker: d, git: git(gc), ...opc() });
  assert.equal(ok.ok, true);
  assert.deepEqual(gc, [['worktree', 'remove', '/repo-wt/alfa']], 'sem --force');
  assert.deepEqual(d.estado.contentores.filter((c) => /^proj-teste-alfa/.test(c.nome)), []);

  for (const falha of [{ recusaRede: ['proj-teste-alfa_default'] }, { contentores: [...cenario().contentores, cont('proj-postgres-x', 'proj-teste-alfa')], redes: cenario().redes }]) {
    const g2 = []; const d2 = dockerFalso({ ...cenario(), ...falha });
    const r = fechar('/repo-wt/alfa', { docker: d2, git: git(g2), ...opc() });
    assert.equal(r.ok, false);
    assert.match(r.motivo, /sobr/);
    assert.deepEqual(g2, [], 'a worktree não se remove com recursos por apagar');
  }
});

test('--fechar: se o git recusar remover (alterações por commitar), falha com a mensagem do git e nunca tenta --force', () => {
  const g = [];
  const r = fechar('/repo-wt/alfa', { docker: dockerFalso(cenario()), git: (a) => { g.push(a); return { status: 128, stdout: '', stderr: 'contains modified or untracked files' }; }, ...opc() });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /modified or untracked/);
  assert.ok(g.every((a) => !a.includes('--force') && !a.includes('-f')));
});

test('com o docker parado (listagens a falhar) o fecho falha e a worktree não é removida: nunca «não sobra nada» por engano', () => {
  const g = [];
  const parado = () => ({ status: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon' });
  const r = fechar('/repo-wt/alfa', { docker: parado, git: (a) => { g.push(a); return { status: 0, stdout: '' }; }, ...opc() });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /Docker daemon/);
  assert.deepEqual(g, []);
  assert.throws(() => limpar('alfa', { docker: parado, prefixo: P }), /falhou/);
});

// ---------- as ligações às caches (projeto anterior #482, critério 4 do proc-482-disco-cache) ----------
const dockerLimpo = () => () => ({ status: 0, stdout: '', stderr: '' });
const LIGACAO = 'servico/.venv';
function worktreeComLigacao() {
  const b = base('fv2-limpar-lig-');
  const cache = join(b, 'cache', 'venv'); mkdirSync(join(cache, 'bin'), { recursive: true });
  writeFileSync(join(cache, 'bin', 'python'), 'py');
  const wt = join(b, 'wt-alfa'); mkdirSync(join(wt, 'servico'), { recursive: true });
  const link = join(wt, LIGACAO);
  symlinkSync(cache, link, 'junction');
  return { b, cache, wt, link };
}

test('critério 1 (junctions): o fecho desfaz a ligação à cache ANTES do git worktree remove, e a cache partilhada sobrevive', () => {
  const { b, cache, wt, link } = worktreeComLigacao();
  try {
    const git = (args) => {
      if (args[0] === 'worktree' && args[1] === 'remove') { // o git real, num caso mau, entra pelas ligações: simula-se
        assert.equal(existsSync(link), false, 'a ligação ainda existia quando o git removeu a worktree');
        if (existsSync(link)) rmSync(join(link, 'bin'), { recursive: true });
      }
      return { status: 0, stdout: '' };
    };
    const r = fechar(wt, { docker: dockerLimpo(), git, prefixo: P, ligacoes: [LIGACAO] });
    assert.equal(r.ok, true, r.motivo);
    assert.ok(existsSync(join(cache, 'bin', 'python')), 'a cache partilhada perdeu o conteúdo');
    assert.equal(existsSync(link), false);
  } finally { rmSync(b, { recursive: true, force: true }); }
});

test('critério 1 (junctions): se o git recusar (worktree suja), as ligações voltam e a worktree fica como estava', () => {
  const { b, cache, wt, link } = worktreeComLigacao();
  try {
    const r = fechar(wt, { docker: dockerLimpo(), git: () => ({ status: 128, stdout: '', stderr: 'contains modified or untracked files' }), prefixo: P, ligacoes: [LIGACAO] });
    assert.equal(r.ok, false);
    assert.ok(lstatSync(link).isSymbolicLink(), 'a ligação não foi reposta');
    assert.ok(existsSync(join(cache, 'bin', 'python')));
  } finally { rmSync(b, { recursive: true, force: true }); }
});

test('critério 1 (--fechar-integradas): fecha só as worktrees já na base, lista as sujas e as por integrar, e nunca usa --force nem toca a que está sem commits próprios', () => {
  const sob = '/repo-wt';
  const bloco = (nome, head) => `worktree ${sob}/${nome}\nHEAD ${head}\nbranch refs/heads/${nome}\n`;
  const porcelain = ['worktree /repo\nHEAD ' + 'a'.repeat(40) + '\nbranch refs/heads/main\n', bloco('integrada', 'b'.repeat(40)), bloco('suja', 'c'.repeat(40)), bloco('aberta', 'd'.repeat(40)), bloco('fresca', 'e'.repeat(40)), bloco('recem', 'f'.repeat(40)),
    'worktree /outro/sitio\nHEAD ' + 'b'.repeat(40) + '\nbranch refs/heads/x\n'].join('\n');
  const topo = 'e'.repeat(40);
  const chamadas = [];
  const git = (args) => {
    chamadas.push(args);
    if (args[0] === 'worktree' && args[1] === 'list') return { status: 0, stdout: porcelain };
    if (args[0] === '-C' && args[2] === 'reflog') return { status: 0, stdout: args[1].endsWith('/recem') ? 'reset: moving to HEAD' : 'commit: feito' };
    if (args[0] === 'rev-parse') return { status: 0, stdout: `${topo}\n` };
    if (args[0] === 'merge-base') return { status: args[2] === 'd'.repeat(40) ? 1 : 0, stdout: '' }; // a «aberta» não está na base
    if (args[0] === '-C' && args[2] === 'status') return { status: 0, stdout: args[1].endsWith('/suja') ? ' M ficheiro.ts\n' : '' };
    if (args[0] === 'worktree' && args[1] === 'remove') return { status: 0, stdout: '' };
    return { status: 1, stdout: '', stderr: `inesperado ${args}` };
  };
  const d = dockerFalso(cenario());
  const r = fecharIntegradas({ git, docker: d, sob, base: 'origin/main', cwd: '/fora', ...opc() });
  assert.deepEqual(r.fechadas.map((x) => x.replace(/^.*\//, '')), ['integrada']);
  assert.deepEqual(r.sujas.map((x) => x.dir.replace(/^.*\//, '')), ['suja']);
  assert.deepEqual(r.porIntegrar.map((x) => x.dir.replace(/^.*\//, '')).sort(), ['aberta', 'fresca', 'recem']);
  const removidas = chamadas.filter((a) => a[0] === 'worktree' && a[1] === 'remove');
  assert.deepEqual(removidas.map((a) => a.at(-1)), [`${sob}/integrada`]);
  assert.ok(chamadas.every((a) => !a.includes('--force') && !a.includes('-f')));
  assert.deepEqual(proibidos(d.chamadas), []);
});

// ---------- o aviso e o hook ----------
test('critério 1 (--avisar): o aviso nomeia as redes sem worktree viva só quando passam do limite', () => {
  const redes = ['proj-teste-a_default', 'proj-teste-b_default', 'proj-teste-c_default', 'proj-teste-viva_default', 'proj_default', 'bridge', 'outro-teste-z_default'];
  const worktrees = ['/repo-wt/viva', '/repo'];
  assert.equal(avisoOrfaos({ redes, worktrees, maximo: 3, prefixo: P }), null, '3 órfãs não passam de 3');
  const m = avisoOrfaos({ redes, worktrees, maximo: 2, prefixo: P });
  assert.match(m, /3 redes proj-teste-\*/);
  for (const s of ['proj-teste-a', 'proj-teste-b', 'proj-teste-c']) assert.match(m, new RegExp(s));
  assert.doesNotMatch(m, /viva|proj_default|bridge|outro-teste/);
  assert.match(m, /node forge\/motor\/limpar-testes\.mjs --slug a\b/);
  assert.equal(avisoOrfaos({ redes: ['proj-teste-viva_default'], worktrees, maximo: 0, prefixo: P }), null, 'redes de worktrees vivas nunca contam');
  assert.equal(avisoOrfaos({ redes: [], worktrees, maximo: 0, prefixo: P }), null);
});

test('critério 1 (--hook): devolve o aviso como contexto e nunca bloqueia', () => {
  const redes = Array.from({ length: 4 }, (_, i) => `proj-teste-o${i}_default`);
  const saida = avisoHook({ redes, worktrees: ['/repo'], maximo: 1, prefixo: P });
  const j = JSON.parse(saida);
  assert.equal(j.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.match(j.hookSpecificOutput.additionalContext, /4 redes/);
  assert.equal(j.decision, undefined);
  assert.equal(avisoHook({ redes: [], worktrees: [], maximo: 1, prefixo: P }), '');
});

test('as worktrees prunable (pasta apagada à mão) não contam como ativas', () => {
  const p = ['worktree /repo', 'HEAD aaa', 'branch refs/heads/main', '',
    'worktree /repo-wt/morta', 'HEAD bbb', 'detached', 'prunable gitdir file points to non-existent location', '',
    'worktree /repo-wt/viva', 'HEAD ccc', 'branch refs/heads/viva', ''].join('\n');
  assert.deepEqual(worktreesAtivas(p), ['/repo', '/repo-wt/viva']);
  assert.deepEqual(worktreesAtivas(p.replace(/\n/g, '\r\n')), ['/repo', '/repo-wt/viva']);
  assert.match(avisoOrfaos({ redes: ['proj-teste-morta_default'], worktrees: worktreesAtivas(p), maximo: 0, prefixo: P }), /proj-teste-morta/);
});

test('o limpar-testes.mjs nunca emite uma chamada de volumes, prune ou --force (varredura do código) e não importa nada do repositório', () => {
  const src = readFileSync(SCRIPT, 'utf8').split(/\r?\n/).filter((l) => !l.trimStart().startsWith('//')).join('\n');
  // projeto anterior #483: a única exceção é o `docker rm -f -v <contentores>` da varredura (só volumes anónimos do contentor)
  assert.doesNotMatch(src.replace("['rm', '-f', '-v', ...cs]", ''), /'volume'|'prune'|'--volumes'|'-v'|'-fv'|'--force'/);
  assert.deepEqual([...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]).filter((m) => !m.startsWith('node:')), [], 'a cópia do hook corre sozinha');
});

test('a configuração: o prefixo vem do compose.prefixo (ou do projeto.nome); o compose e as ligações, do perfil de stack instalado em forge/perfis/', () => {
  const b = base('fv2-limpar-cfg-');
  try {
    assert.equal(configDe(b), null, 'sem forge.config.json não há prefixo');
    writeFileSync(join(b, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'loja' }, perfil_stack: 'pilha' }));
    assert.deepEqual(configDe(b), { prefixo: 'loja-teste-', compose: null, ligacoes: [] });
    mkdirSync(join(b, 'forge', 'perfis', 'pilha'), { recursive: true });
    writeFileSync(join(b, 'forge', 'perfis', 'pilha', 'perfil.json'), JSON.stringify({ ambiente: { compose: 'compose.yml' }, dependencias: [{ tipo: 'a', lock: 'x.lock', ligacao: 'web/node_modules' }, { tipo: 'b', lock: 'y.lock', ligacao: 'api/.venv' }] }));
    writeFileSync(join(b, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'loja' }, perfil_stack: 'pilha', compose: { prefixo: 'lj' } }));
    assert.deepEqual(configDe(b), { prefixo: 'lj-teste-', compose: join(b, 'forge', 'perfis', 'pilha', 'compose.yml'), ligacoes: ['web/node_modules', 'api/.venv'] });
  } finally { rmSync(b, { recursive: true, force: true }); }
});

// --- a cópia do script que o hook usa vive fora do repositório (ADR-0013): a RAIZ derivada de import.meta.url não é um repositório ---
function hookForaDoRepo({ repo = true, env = {}, cwdNoRepo = false, cwdRepo = false } = {}) {
  const b = base('fv2-hook-copia-');
  try {
    const copia = join(b, 'hooks'), repoDir = join(b, 'repo-sintetico'), semGit = join(b, 'sem-git');
    for (const d of [copia, repoDir, semGit]) mkdirSync(d);
    copyFileSync(SCRIPT, join(copia, 'limpar-testes.mjs')); // fora do repositório: a pasta-pai da cópia não é um repo git
    spawnSync('git', ['-C', repoDir, 'init', '-q', '-b', 'main'], { windowsHide: true });
    writeFileSync(join(repoDir, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'proj' }, perfil_stack: 'x' }));
    spawnSync('git', ['-C', repoDir, '-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', 'commit', '-q', '--allow-empty', '-m', 'x'], { windowsHide: true });
    const orfas = Array.from({ length: 7 }, (_, i) => `proj-teste-orfa${i}_default`).concat(['bridge', 'host', 'none']);
    const dk = dockerNoPath(b, { redes: orfas });
    const e = { ...dk.env };
    delete e.CLAUDE_PROJECT_DIR;
    if (repo) e.CLAUDE_PROJECT_DIR = repoDir;
    Object.assign(e, env);
    const r = spawnSync(process.execPath, [join(copia, 'limpar-testes.mjs'), '--hook'], { encoding: 'utf8', cwd: cwdRepo ? repoDir : cwdNoRepo ? semGit : b, env: e, timeout: 60000, windowsHide: true });
    return { r, chamadas: dk.chamadas(), limpa: () => rmSync(b, { recursive: true, force: true }) };
  } catch (e) { rmSync(b, { recursive: true, force: true }); throw e; } // um erro na montagem não deixa a pasta temporária
}

test('--hook numa cópia fora do repositório usa o CLAUDE_PROJECT_DIR e o prefixo do forge.config.json de lá: avisa das redes órfãs e nunca remove nada (só `docker network ls`)', () => {
  const h = hookForaDoRepo();
  try {
    assert.equal(h.r.status, 0, h.r.stderr);
    const j = JSON.parse(h.r.stdout);
    assert.equal(j.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.match(j.hookSpecificOutput.additionalContext, /Aviso: 7 redes proj-teste-\* sem worktree ativa/);
    assert.match(j.hookSpecificOutput.additionalContext, /limpar-testes\.mjs --slug orfa0/);
    assert.ok(h.chamadas.length > 0 && h.chamadas.every((c) => c.startsWith('network ls ')), `só listagens: ${h.chamadas.join(' | ')}`);
    assert.ok(!h.chamadas.some((c) => /\b(?:rm|prune|down|kill|stop)\b/.test(c)), 'o --hook nunca remove');
  } finally { h.limpa(); }
});

test('--hook sem CLAUDE_PROJECT_DIR usa o cwd (se for um repositório); sem nenhum repositório sai com 0, sem aviso e sem tocar no docker', () => {
  const sem = hookForaDoRepo({ repo: false, cwdNoRepo: true });
  try {
    assert.equal(sem.r.status, 0, sem.r.stderr);
    assert.equal(sem.r.stdout.trim(), '');
    assert.deepEqual(sem.chamadas, [], 'sem repositório não há nada a avaliar: o docker nem é chamado');
  } finally { sem.limpa(); }
  const cwd = hookForaDoRepo({ repo: false, cwdRepo: true }); // sem CLAUDE_PROJECT_DIR: o cwd é o repositório
  try { assert.match(JSON.parse(cwd.r.stdout).hookSpecificOutput.additionalContext, /Aviso: 7 redes/); } finally { cwd.limpa(); }
  const lixo = hookForaDoRepo({ repo: false, cwdNoRepo: true, env: { CLAUDE_PROJECT_DIR: join(tmpdir(), 'nao-existe-hook-fv2') } });
  try { assert.equal(lixo.r.status, 0); assert.equal(lixo.r.stdout.trim(), ''); } finally { lixo.limpa(); }
});

test('raizDoHook: a RAIZ ganha se for um repositório; senão o CLAUDE_PROJECT_DIR; senão o cwd; sem nenhum, null', () => {
  const b = base('fv2-raiz-hook-');
  try {
    const repo = (n) => { const d = join(b, n); mkdirSync(d); spawnSync('git', ['-C', d, 'init', '-q', '-b', 'main'], { windowsHide: true }); return d; };
    const [a, r, c, nada] = [repo('a'), repo('b'), repo('c'), join(b, 'sem-git')];
    mkdirSync(nada);
    assert.equal(raizDoHook(a, { CLAUDE_PROJECT_DIR: r }, c), a, 'a RAIZ é um repositório: vale ela');
    assert.equal(raizDoHook(nada, { CLAUDE_PROJECT_DIR: r }, c), r, 'a RAIZ não é: o CLAUDE_PROJECT_DIR');
    assert.equal(raizDoHook(nada, { CLAUDE_PROJECT_DIR: nada }, c), c, 'o CLAUDE_PROJECT_DIR também não: o cwd');
    assert.equal(raizDoHook(nada, {}, c), c);
    assert.equal(raizDoHook(nada, {}, nada), null, 'sem nenhum repositório');
    assert.equal(raizDoHook(nada, { CLAUDE_PROJECT_DIR: join(b, 'nao-existe') }, nada), null);
  } finally { rmSync(b, { recursive: true, force: true }); }
});

test('a CLI: uso errado sai 2; --slug com um slug inválido sai 2 sem tocar no docker', () => {
  const b = base('fv2-limpar-cli-');
  try {
    const dk = dockerNoPath(b);
    const corre = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8', env: dk.env, cwd: b, windowsHide: true });
    assert.equal(corre().status, 2);
    const r = corre('--slug', 'a;rm');
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout, /slug inválido/);
    assert.deepEqual(dk.chamadas(), []);
  } finally { rmSync(b, { recursive: true, force: true }); }
});
