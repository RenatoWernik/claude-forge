// P14a, critério 1: o suite.mjs (porta do suite-completa.ps1 do projeto anterior em versão anterior para Node, ADR-0003). Oráculo: a tabela de opções e saídas do cabeçalho
// do .ps1, transcrita abaixo, e os 4 testes do projeto anterior que corriam o .ps1 (#462 -Continuar, critério 5 do #459 «saída 5 antes do Docker», #626 -Ci -Suites,
// #451 -Limpar), agora sobre o suite.mjs: em processo com o executor, os lotes, o perfil e o preflight FALSOS (a ordem das chamadas é o oráculo), e pela
// linha de comando com o lotes-prontos e o executor REAIS (saída 5 sem estado criado; o ENOSPC sai 4 e nenhuma unidade conta como falha).
import './ambiente-executor.mjs'; // disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroDeps } from '../motor/cache-deps.mjs';
import { ORCAMENTO_S, SAIDAS, suite } from '../motor/suite.mjs';
import { git, manifesto, pasta, repo } from './apoio/executor-real.mjs';

const SCRIPT = fileURLToPath(new URL('../motor/suite.mjs', import.meta.url));
const LOTES = fileURLToPath(new URL('../motor/lotes-prontos.mjs', import.meta.url));

// a tabela do cabeçalho do suite-completa.ps1 (versão anterior, linhas 11–21), transcrita: opção do .ps1 → opção do suite.mjs; código → significado
const OPCOES_PS1 = { '-SoAmbiente': '--so-ambiente', '-Continuar': '--continuar', '-Suites': '--suites', '-Ci': '--ci', '-Sozinho': '--sozinho', '-Limpar': '--limpar' };
const SAIDAS_PS1 = { 0: 'verde', 1: 'falhou', 2: 'uso', 3: 'incompleto', 4: 'ambiente', 5: 'recusada' };

test('a tabela do .ps1: as mesmas opções (com o nome Node) e as mesmas saídas, no cabeçalho do suite.mjs', () => {
  const cab = readFileSync(SCRIPT, 'utf8').split('\nimport ')[0];
  for (const [ps1, node] of Object.entries(OPCOES_PS1)) assert.match(cab, new RegExp(`suite\\.mjs ${node.replace(/-/g, '\\-')}\\b`), `${ps1} → ${node} em falta no uso`);
  assert.deepEqual(Object.fromEntries(Object.entries(SAIDAS).map(([k, v]) => [v, k])), SAIDAS_PS1);
  assert.match(cab, /Saída: 0 verde; 1 falhou; 2 erro de uso; 3 incompleto \(repetir com --continuar\); 4 ambiente errado/);
  assert.match(cab, /5 \(#459\) recusada/);
  assert.equal(ORCAMENTO_S, 420, 'a chamada cabe nos 10 min de uma ferramenta (o .ps1 passava --orcamento 420)');
});

// ---- em processo: um repositório com a configuração, o executor/lotes/hooks/limpar falsos e o preflight falso ----
function caixa({ perfil = null, lotes = 0, gravada = null, executor = 0, problemas = [], gancho, porta, deps = () => {} } = {}) {
  const d = repo('suite', perfil ? { 'forge/perfis/t/perfil.json': JSON.stringify(perfil) } : {});
  const chamadas = [], linhas = [];
  const corre = (script, args, o = {}) => {
    chamadas.push({ script, args, env: o.env, estado: existsSync(join(d, '.forge', 'ambiente-teste.json')) });
    if (script === 'motor/lotes-prontos.mjs') return { status: args[0] === 'verificar' ? lotes : 0, stdout: '' };
    if (args.includes('--selecao-gravada')) return gravada === null ? { status: 1, stdout: '' } : { status: 0, stdout: `${gravada}\n` };
    if (script === 'motor/executor.mjs' || script === 'motor/suite-ci.mjs') return { status: executor, stdout: '' };
    return { status: 0, stdout: '' };
  };
  const preflight = async (a) => { chamadas.push({ script: 'preflight', args: a.suites ?? null, env: a.env }); return { problemas, env: { DO_PREFLIGHT: 'p' } }; };
  const corridos = [];
  const comando = (c, o) => { corridos.push({ c, env: o.env, cwd: o.cwd }); return 7; };
  const vistasDeps = []; // o passo das dependências: em que ponto da sequência de chamadas correu
  const dependencias = (a) => { vistasDeps.push({ antes: chamadas.length, env: a.env }); deps(a); };
  const run = (argv) => suite(['--raiz', d, ...argv], { saida: (l) => linhas.push(l), corre, preflight, comando, dependencias, gancho, ...(porta ? { garantePorta: porta } : {}) });
  const nomes = () => chamadas.map((c) => (c.script === 'motor/lotes-prontos.mjs' ? `lotes ${c.args[0]}` : c.script === 'motor/executor.mjs' && c.args.includes('--selecao-gravada') ? 'gravada' : c.script));
  return { d, chamadas, linhas, corridos, vistasDeps, run, nomes, texto: () => linhas.join('\n') };
}
const PERFIL = (extra = {}) => ({ versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa-suites.json', ...extra });
const doExecutor = (c) => c.chamadas.find((x) => x.script === 'motor/executor.mjs' && !x.args.includes('--selecao-gravada'));

test('suíte completa: a checagem dos lotes vem antes de tudo; os hooks antes do estado; a marca da suíte depois do preflight e antes do executor (#459 critério 5, #449)', async () => {
  const c = caixa();
  assert.equal(await c.run([]), 0, c.texto());
  assert.deepEqual(c.nomes(), ['lotes verificar', 'hooks-git/instalar-hooks.mjs', 'preflight', 'lotes suite', 'motor/executor.mjs']);
  assert.equal(c.chamadas[1].estado, false, 'os hooks instalam-se ANTES de gravar o estado com os valores sintéticos');
  assert.deepEqual(doExecutor(c).args, ['--todas', '--orcamento', '420', '--raiz', c.d]);
  assert.equal(doExecutor(c).env.DO_PREFLIGHT, 'p', 'o ambiente que o preflight devolve chega ao executor');
});

test('saída 5 (#459): outro lote pronto → recusada ANTES de criar o estado; --sozinho vazio também é 5; --sozinho com motivo passa à checagem', async () => {
  let c = caixa({ lotes: 1 });
  assert.equal(await c.run([]), SAIDAS.recusada);
  assert.deepEqual(c.nomes(), ['lotes verificar']);
  assert.ok(!existsSync(join(c.d, '.forge', 'ambiente-teste.json')), 'a recusa sai antes de criar o estado do ambiente');
  c = caixa();
  assert.equal(await c.run(['--sozinho', '  ']), SAIDAS.recusada);
  assert.match(c.texto(), /--sozinho precisa de um motivo/);
  assert.deepEqual(c.chamadas, []);
  c = caixa();
  assert.equal(await c.run(['--sozinho', 'o outro só mexe em docs']), 0);
  assert.deepEqual(c.chamadas[0].args, ['verificar', '--raiz', c.d, '--sozinho', 'o outro só mexe em docs']);
  c = caixa({ lotes: 2 });
  assert.equal(await c.run([]), SAIDAS.uso, 'a checagem que falha por uso sai 2');
});

test('a recusa vale só para a suíte COMPLETA que arranca: --suites, --so-ambiente e --limpar não passam pela checagem; o --continuar passa com --continuacao e não volta a marcar', async () => {
  for (const argv of [['--suites', 'a'], ['--so-ambiente'], ['--limpar']]) {
    const c = caixa({ lotes: 1 });
    await c.run(argv);
    assert.ok(!c.nomes().some((n) => n.startsWith('lotes')), `${argv[0]} passou pela checagem`);
  }
  const c = caixa({ gravada: '*' });
  assert.equal(await c.run(['--continuar']), 0);
  assert.deepEqual(c.nomes(), ['gravada', 'lotes verificar', 'hooks-git/instalar-hooks.mjs', 'preflight', 'motor/executor.mjs']);
  assert.ok(c.chamadas[1].args.includes('--continuacao'));
  assert.deepEqual(doExecutor(c).args, ['--todas', '--continuar', '--orcamento', '420', '--raiz', c.d]);
});

test('#462: o --continuar sem --suites passa a seleção parcial gravada; sem corrida ou com a completa fica --todas; com --suites não lê; sem --continuar nada se lê', async () => {
  let c = caixa();
  await c.run(['--continuar']);
  assert.match(c.texto(), /aviso: sem seleção gravada/);
  assert.deepEqual(doExecutor(c).args.slice(0, 2), ['--todas', '--continuar'], 'sem corrida neste HEAD: a suíte completa, como antes');
  c = caixa({ gravada: 'lenta,lenta2' });
  await c.run(['--continuar']);
  assert.deepEqual(doExecutor(c).args.slice(0, 3), ['--suites', 'lenta,lenta2', '--continuar'], 'o caso do lote 4: seleção parcial em curso');
  assert.ok(!c.nomes().some((n) => n.startsWith('lotes')), 'uma seleção parcial não passa pela checagem da suíte completa');
  c = caixa({ gravada: 'lenta,lenta2' });
  await c.run(['--continuar', '--suites', 'rapida']);
  assert.ok(!c.nomes().includes('gravada'));
  assert.deepEqual(doExecutor(c).args.slice(0, 2), ['--suites', 'rapida'], 'um --suites explícito não é alterado');
  c = caixa({ gravada: 'lenta' });
  await c.run([]);
  assert.ok(!c.nomes().includes('gravada'), 'sem --continuar nada é lido');
  c = caixa({ gravada: '*' });
  await c.run(['--continuar']);
  assert.equal(doExecutor(c).args[0], '--todas', 'a completa gravada continua a ser --todas');
});

test('#626: --ci recusa --suites com a saída 2 antes de tudo; --ci corre o suite-ci (sem o preflight do PC) com o orçamento e o --continuar', async () => {
  let c = caixa();
  assert.equal(await c.run(['--ci', '--suites', 'a']), SAIDAS.uso);
  assert.match(c.texto(), /--ci corre sempre a suíte completa/);
  assert.deepEqual(c.chamadas, []);
  c = caixa({ executor: 3 });
  assert.equal(await c.run(['--ci', '--continuar']), 3);
  assert.deepEqual(c.nomes(), ['lotes verificar', 'hooks-git/instalar-hooks.mjs', 'motor/suite-ci.mjs']);
  assert.deepEqual(c.chamadas.at(-1).args, ['--raiz', c.d, '--orcamento', '420', '--continuar']);
});

test('#451 --limpar: chama o limpar-testes com o slug da worktree antes de criar estado ou contentores, devolve a saída dele, e o suite.mjs nunca pede volumes', async () => {
  const c = caixa();
  assert.equal(await c.run(['--limpar']), 0);
  assert.deepEqual(c.chamadas.map((x) => [x.script, x.args]), [['motor/limpar-testes.mjs', ['--slug', c.d.split(/[\\/]/).pop().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '')]]]);
  assert.ok(!existsSync(join(c.d, '.forge')), 'o --limpar não cria nada');
  const codigo = readFileSync(SCRIPT, 'utf8').split(/\r?\n/).filter((l) => !l.trimStart().startsWith('//')).join('\n');
  assert.doesNotMatch(codigo, /'volume'|--volumes|'-v'|'prune'/);
});

test('saídas passadas do executor: 0, 1 e 4 tal e qual; 3 com o aviso de chamar de novo com --continuar', async () => {
  for (const n of [0, 1, 4]) assert.equal(await caixa({ executor: n }).run([]), n);
  const c = caixa({ executor: 3 });
  assert.equal(await c.run([]), 3);
  assert.match(c.texto(), /incompleto .*Chame de novo com --continuar; não espere aviso/);
});

test('saída 4: um problema do preflight, o estado de outra versão (o do .ps1) e um problema do gancho do perfil; nada chega ao executor', async () => {
  let c = caixa({ problemas: ['variáveis em falta: X'] });
  assert.equal(await c.run([]), SAIDAS.ambiente);
  assert.match(c.texto(), /preflight AMBIENTE: variáveis em falta: X/);
  assert.equal(doExecutor(c), undefined);
  c = caixa();
  mkdirSync(join(c.d, '.forge'), { recursive: true });
  writeFileSync(join(c.d, '.forge', 'ambiente-teste.json'), JSON.stringify({ porta: 1, senha: 'x', master_key: 'y' }));
  assert.equal(await c.run([]), SAIDAS.ambiente);
  assert.match(c.texto(), /AMBIENTE: .*de outra versão.*--limpar/);
  c = caixa({ gancho: async () => ({ problemas: ['o compose não subiu o banco de testes'] }) });
  assert.equal(await c.run([]), SAIDAS.ambiente);
  assert.match(c.texto(), /suite: AMBIENTE: o compose não subiu o banco de testes/);
});

test('uso: argumento desconhecido, `--` sem --so-ambiente, valor em falta e sem forge.config.json saem 2', async () => {
  for (const argv of [['--nada'], ['--', 'node'], ['--suites'], ['--so-ambiente', '--']]) assert.equal(await caixa().run(argv), SAIDAS.uso, argv.join(' '));
  const sem = pasta('sem-config'); git(sem, 'init', '-q');
  assert.equal(await suite(['--raiz', sem], { saida: () => {} }), SAIDAS.uso);
});

test('estado e ambiente: uma sintética por nome do perfil (base64url de 32 bytes, estável); o gancho recebe o projeto <prefixo>-teste-<slug>, o estado e a porta, que se grava; o env dele chega ao preflight', async () => {
  const vistos = [];
  const gancho = async (a) => { vistos.push(a); const porta = await a.garantePorta(); return { env: { DATABASE_URL: `postgresql://x@127.0.0.1:${porta}/t` } }; };
  const portas = [];
  const porta = async (gravada, { gravar }) => { portas.push(gravada); if (gravada) return gravada; gravar(50300); return 50300; };
  const c = caixa({ perfil: PERFIL({ ambiente: { variaveis_sinteticas: ['MASTER_KEY', 'POSTGRES_PASSWORD'] } }), gancho, porta });
  assert.equal(await c.run(['--suites', 'a']), 0, c.texto());
  const e = JSON.parse(readFileSync(join(c.d, '.forge', 'ambiente-teste.json'), 'utf8'));
  const slug = c.d.split(/[\\/]/).pop().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '');
  assert.equal(e.projeto, `t-teste-${slug}`);
  assert.equal(vistos[0].projeto, e.projeto);
  assert.equal(e.porta, 50300);
  for (const n of ['MASTER_KEY', 'POSTGRES_PASSWORD']) assert.match(e.sinteticas[n], /^[A-Za-z0-9_-]{43}=$/, n);
  const pre = c.chamadas.find((x) => x.script === 'preflight');
  assert.deepEqual(pre.args, ['a']);
  assert.equal(pre.env.MASTER_KEY, e.sinteticas.MASTER_KEY);
  assert.equal(pre.env.DATABASE_URL, 'postgresql://x@127.0.0.1:50300/t');
  assert.equal(await c.run(['--suites', 'a']), 0);
  assert.deepEqual(JSON.parse(readFileSync(join(c.d, '.forge', 'ambiente-teste.json'), 'utf8')), e, 'a 2.ª chamada não muda o estado');
  assert.deepEqual(portas, [undefined, 50300], 'a porta gravada volta a ser verificada (não se escolhe outra se serve)');
  assert.ok(c.linhas.every((l) => !l.includes(e.sinteticas.MASTER_KEY) && !l.includes(e.sinteticas.POSTGRES_PASSWORD)), 'um valor sintético foi impresso');
});

test('garantePorta sem porta possível: o gancho que a pede faz a suíte sair 4 com a correção', async () => {
  const c = caixa({ perfil: PERFIL(), gancho: async (a) => { await a.garantePorta(); return {}; }, porta: async () => null });
  assert.equal(await c.run([]), SAIDAS.ambiente);
  assert.match(c.texto(), /AMBIENTE: nenhuma porta livre fora dos intervalos reservados/);
});

test('--so-ambiente: prepara e sai 0 sem executor nem marca, com os NOMES das variáveis (nunca os valores); com `-- <comando>` corre-o no ambiente e sai com o código dele', async () => {
  let c = caixa({ perfil: PERFIL({ ambiente: { variaveis_sinteticas: ['MASTER_KEY'] } }) });
  assert.equal(await c.run(['--so-ambiente']), 0);
  assert.deepEqual(c.nomes(), ['hooks-git/instalar-hooks.mjs', 'preflight']);
  const valor = JSON.parse(readFileSync(join(c.d, '.forge', 'ambiente-teste.json'), 'utf8')).sinteticas.MASTER_KEY;
  assert.match(c.texto(), /ambiente pronto .*variáveis: DO_PREFLIGHT, MASTER_KEY/);
  assert.ok(!c.texto().includes(valor));
  c = caixa({ perfil: PERFIL({ ambiente: { variaveis_sinteticas: ['MASTER_KEY'] } }) });
  assert.equal(await c.run(['--so-ambiente', '--', 'pytest', '-q']), 7);
  assert.deepEqual(c.corridos[0].c, ['pytest', '-q']);
  assert.equal(c.corridos[0].cwd, c.d);
  assert.ok(c.corridos[0].env.MASTER_KEY && c.corridos[0].env.DO_PREFLIGHT === 'p');
});

test('as dependências do perfil (o .ps1 construía a cache do Python): correm logo antes do preflight, com o ambiente da suíte; uma falha sai 4 sem preflight nem executor; com --ci não correm no PC', async () => {
  let c = caixa({ perfil: PERFIL({ ambiente: { variaveis_sinteticas: ['MASTER_KEY'] } }) });
  assert.equal(await c.run([]), 0);
  assert.equal(c.vistasDeps.length, 1);
  assert.deepEqual(c.nomes().slice(c.vistasDeps[0].antes), ['preflight', 'lotes suite', 'motor/executor.mjs'], 'as dependências correm logo antes do preflight');
  assert.ok(c.vistasDeps[0].env.MASTER_KEY);
  c = caixa({ deps: () => { throw new ErroDeps('a instalação python falhou (saída 1)'); } });
  assert.equal(await c.run([]), SAIDAS.ambiente);
  assert.match(c.texto(), /AMBIENTE: as dependências do perfil não se instalaram \(a instalação python falhou/);
  assert.ok(!c.nomes().includes('preflight') && !doExecutor(c));
  c = caixa();
  await c.run(['--ci']);
  assert.equal(c.vistasDeps.length, 0, 'com --ci as dependências do PC são do suite-ci');
});

test('as dependências reais: só se instalam quando falta uma ligação do perfil; um lock em falta sai 4 com a correção', async () => {
  const perfil = PERFIL({ dependencias: [{ tipo: 'python', lock: 'api/requirements.lock', ligacao: 'api/.venv' }], instalador_deps: 'instalar.mjs' });
  const d = repo('suite-deps', { 'forge/perfis/t/perfil.json': JSON.stringify(perfil) });
  const linhas = [];
  const preflight = async () => ({ problemas: [], env: {} });
  const o = await suite(['--raiz', d, '--so-ambiente'], { saida: (l) => linhas.push(l), corre: () => ({ status: 0, stdout: '' }), preflight, env: { ...process.env, FORGE_CACHE_DIR: pasta('cache-deps') } });
  assert.equal(o, SAIDAS.ambiente, linhas.join('\n'));
  assert.match(linhas.join('\n'), /AMBIENTE: as dependências do perfil não se instalaram \(falta .*requirements\.lock\).*cache-deps\.mjs --raiz/);
  mkdirSync(join(d, 'api', '.venv'), { recursive: true }); // a ligação existe: nada a instalar (a cópia de trabalho do responsável pode ter a sua)
  assert.equal(await suite(['--raiz', d, '--so-ambiente'], { saida: () => {}, corre: () => ({ status: 0, stdout: '' }), preflight }), 0);
});

// ---- pela linha de comando, com os scripts REAIS ----
const corre = (d, args, env = {}) => spawnSync(process.execPath, [SCRIPT, '--raiz', d, ...args], { encoding: 'utf8', timeout: 240000, env: { ...process.env, ...env }, windowsHide: true });
const fim = (r) => `${r.stdout}${r.stderr}`;

test('critério 5 do #459 (CLI, lotes-prontos real): dois lotes prontos, a suíte de um deles sai 5 e diz qual e como (--sozinho), sem criar o estado; --sozinho vazio também 5', () => {
  const d = repo('suite-lotes', {});
  for (const l of ['lote-a', 'lote-b']) { git(d, 'checkout', '-q', '-b', l, 'main'); writeFileSync(join(d, `${l}.txt`), l); git(d, 'add', '.'); git(d, 'commit', '-q', '-m', l); }
  for (const l of ['lote-a', 'lote-b']) assert.equal(spawnSync(process.execPath, [LOTES, 'pronto', l, '--raiz', d], { encoding: 'utf8', windowsHide: true }).status, 0);
  git(d, 'checkout', '-q', 'lote-a');
  let o = corre(d, []);
  assert.equal(o.status, 5, fim(o));
  assert.match(o.stdout, /lote-b/);
  assert.match(o.stdout, /--sozinho/);
  o = corre(d, ['--sozinho', '  ']);
  assert.equal(o.status, 5, fim(o));
  assert.ok(!existsSync(join(d, '.forge', 'ambiente-teste.json')), 'a recusa sai antes de criar o estado do ambiente');
});

test('Reprova do P14a (CLI, executor real): um motor que morre por ENOSPC dá 4 («ambiente») e nenhuma unidade conta como falha; depois a suíte acaba verde; o disco abaixo do mínimo sai 4 no preflight', () => {
  const rapida = { nome: 'rapida', tipo: 'comando', formato: 'codigo', limite_s: 60, comando: ['node', '-e', '0'] };
  const d = repo('suite-enospc', { 'forge/suites.json': manifesto([rapida]) });
  let o = corre(d, ['--suites', 'rapida'], { FORGE_TESTE_ENOSPC: '1' });
  assert.equal(o.status, 4, fim(o));
  assert.match(fim(o), /AMBIENTE.*(ENOSPC|disco)/i);
  const res = join(d, '.forge', 'resultados');
  for (const n of readdirSync(res).filter((x) => x.endsWith('.json'))) {
    assert.ok(JSON.parse(readFileSync(join(res, n), 'utf8')).unidades.every((u) => u.estado !== 'fail' && u.estado !== 'erro'), 'uma unidade ficou como falha por causa do disco');
  }
  o = corre(d, ['--suites', 'rapida', '--continuar']);
  assert.equal(o.status, 0, fim(o));
  o = corre(d, ['--suites', 'rapida'], { FORGE_TESTE_DISCO_LIVRE_GB: '1' });
  assert.equal(o.status, 4, fim(o));
  assert.match(o.stdout, /preflight AMBIENTE: .*disco/);
});
