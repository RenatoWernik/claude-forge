// Oráculo do preflight do perfil web-python-ts (perfis/stack/web-python-ts/preflight.mjs; porta do preflight-testes.test.mjs do projeto anterior, D-0108): cada
// falha de ambiente da noite de 28 para 29/11 tem de ser apanhada, e um ambiente certo tem de passar. Do projeto anterior mudou (P14a, E1/E2): as variáveis do
// manifesto e o disco são do núcleo (nucleo/testes/preflight.test.mjs: «a MASTER_KEY em falta» e o critério 1 do #482 estão lá); as ADS_* passam a
// FORGE_TEST_*; o contentor da preview e o prefixo do E2E vêm de FORGE_PREVIEW_CONTAINER e FORGE_E2E_PREFIXO; o Python escolhe-se na cache do núcleo
// (<cache>/python-<hash>/<pasta da ligação>/<exige>) pelo perfil instalado; o hash do lock é o do cache-deps (lê o ficheiro). Mais o critério 6 do
// proc-482-disco-cache (o venv sem python).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NUCLEO } from '../motor/preflight.mjs';
import { avalia, escolhePython, MIN_LIGACOES, precisaNodeModules, preflight, pythonExiste, pythonParaWorktree } from '../../perfis/stack/web-python-ts/preflight.mjs';

const manifesto = { suites: [{ nome: 'backend-01', grupo: 'backend' }, { nome: 'eslint', grupo: 'frontend' }, { nome: 'e2e-1', grupo: 'frontend' }, { nome: 'solta' }, { nome: 'backend-rotas', grupo: 'backend', precisa_node: true }] };
const url = 'postgresql://t:x@127.0.0.1:54400/t';
const certo = () => ({ FORGE_TEST_DATABASE_URL: url, DATABASE_URL: url, FORGE_TEST_CONTAINER: 't-teste-x', E2E_DB: 'e2e_x', FORGE_LIVE: '0', FORGE_PREVIEW_CONTAINER: 't-postgres' });
const corre = (env, extra = {}) => avalia({ env, maxLigacoes: MIN_LIGACOES, temNodeModules: true, ...extra });

test('um ambiente certo passa', () => assert.deepEqual(corre(certo()), []));

test('max_connections=100 é apanhado com a correção escrita', () => {
  const p = corre(certo(), { maxLigacoes: 100 }).join('\n');
  assert.match(p, /max_connections=100/);
  assert.match(p, /suite\.mjs --so-ambiente/);
});

test('o contentor que não responde é apanhado', () => assert.match(corre(certo(), { maxLigacoes: null }).join('\n'), /não consegui ler max_connections/));

test('o nome da base do E2E sem o prefixo é apanhado (o prefixo vem de FORGE_E2E_PREFIXO)', () => {
  assert.match(corre({ ...certo(), E2E_DB: 'x' }).join('\n'), /E2E_DB=x/);
  assert.deepEqual(corre({ ...certo(), E2E_DB: 'proj_e2e_1', FORGE_E2E_PREFIXO: 'proj_e2e_' }), []);
});

test('o contentor da preview é recusado', () => assert.match(corre({ ...certo(), FORGE_TEST_CONTAINER: 't-postgres' }).join('\n'), /preview/));

test('sem contentor próprio é recusado', () => {
  const env = certo(); delete env.FORGE_TEST_CONTAINER;
  assert.match(corre(env).join('\n'), /FORGE_TEST_CONTAINER em falta/);
});

test('DATABASE_URL diferente do banco de testes é apanhado', () => assert.match(corre({ ...certo(), DATABASE_URL: 'postgresql://t:x@127.0.0.1:5432/t' }).join('\n'), /DATABASE_URL é diferente/));

test('FORGE_LIVE ligado é recusado', () => assert.match(corre({ ...certo(), FORGE_LIVE: '1' }).join('\n'), /FORGE_LIVE/));

test('as dependências node em falta são apanhadas, com o caminho da ligação do perfil', () => assert.match(corre(certo(), { temNodeModules: false, ligacaoNode: 'web/node_modules' }).join('\n'), /web\/node_modules em falta: corra node forge\/motor\/cache-deps\.mjs/));

// 02/12 (merge verificado de uma união só de backend): o preflight exigia o node_modules do frontend mesmo sem nenhuma suíte de frontend na seleção. Classe:
// só as suítes escolhidas decidem; sem lista (suíte completa) exige-se tudo como antes; um nome que o manifesto não conhece falha fechado.
test('node_modules do frontend só é exigido quando a seleção tem uma suíte de frontend', () => {
  assert.equal(precisaNodeModules(manifesto, undefined), true, 'sem lista = suíte completa');
  assert.equal(precisaNodeModules(manifesto, []), true, 'lista vazia = suíte completa');
  assert.equal(precisaNodeModules(manifesto, ['backend-01']), false);
  assert.equal(precisaNodeModules(manifesto, ['backend-01', 'solta']), false, 'sem grupo: o merge verificado também não instala o frontend por elas');
  for (const f of ['eslint', 'e2e-1']) assert.equal(precisaNodeModules(manifesto, ['backend-01', f]), true, f);
  assert.equal(precisaNodeModules(manifesto, ['backend-01', 'backend-rotas']), true, 'um bloco de backend com precisa_node (testes que correm o eslint/tsc do frontend)');
  assert.equal(precisaNodeModules(manifesto, ['backend-01', 'inexistente']), true, 'nome desconhecido falha fechado');
});

test('uma seleção só de backend passa sem node_modules; uma com frontend não', () => {
  const sem = (suites) => corre(certo(), { temNodeModules: false, exigeNodeModules: precisaNodeModules(manifesto, suites) });
  assert.deepEqual(sem(['backend-01']), []);
  assert.match(sem(['backend-01', 'e2e-1']).join('\n'), /node_modules em falta/);
  assert.match(sem(undefined).join('\n'), /node_modules em falta/);
});

// 04/12 (fecho da P-13 do projeto anterior): a suíte completa falhou com «No module named 'pypdf'»: a suíte escolhia o python MAIS RECENTE da cache (de um lock
// antigo) em vez do que corresponde ao lock da worktree. Classe: o Python tem de ser o da cache do lock da worktree, escolhido pela chave (a do
// cache-deps: 16 primeiros hex do sha256), nunca por data nem por uma pasta «-estragado-».
const LOCK_CERTO = '388213fc6ec99c16', LOCK_ANTIGO = '9a83b5b5970c0bb6';
const U = 'Z' + ':'; // uma unidade de disco sintética do Windows (escrita assim para não parecer um caminho da máquina)
const pyDe = (pasta) => `${U}\\cache\\${pasta}\\.venv\\Scripts\\python.exe`;

test('o FORGE_TEST_PYTHON na cache de outro lock é ambiente errado (caso de origem: 9a83… contra um lock que dá 388213…)', () => {
  const p = corre({ ...certo(), FORGE_TEST_PYTHON: pyDe(`python-${LOCK_ANTIGO}`) }, { hashLock: LOCK_CERTO }).join('\n');
  assert.match(p, /o FORGE_TEST_PYTHON aponta para a cache de outro lock/);
  assert.match(p, new RegExp(LOCK_ANTIGO));
  assert.match(p, new RegExp(LOCK_CERTO));
});

test('o FORGE_TEST_PYTHON na cache do lock da worktree passa (com / ou \\)', () => {
  assert.deepEqual(corre({ ...certo(), FORGE_TEST_PYTHON: pyDe(`python-${LOCK_CERTO}`) }, { hashLock: LOCK_CERTO }), []);
  assert.deepEqual(corre({ ...certo(), FORGE_TEST_PYTHON: `/cache/python-${LOCK_CERTO}/.venv/bin/python` }, { hashLock: LOCK_CERTO }), []);
});

test('uma pasta «-estragado-» nunca serve, nem com o hash certo', () => {
  const p = corre({ ...certo(), FORGE_TEST_PYTHON: pyDe(`python-${LOCK_CERTO}-estragado-20261201`) }, { hashLock: LOCK_CERTO }).join('\n');
  assert.match(p, /estragad/);
});

test('um FORGE_TEST_PYTHON fora da cache (python do sistema, venv próprio) ou sem hash do lock não é verificado', () => {
  assert.deepEqual(corre({ ...certo(), FORGE_TEST_PYTHON: 'python' }, { hashLock: LOCK_CERTO }), []);
  assert.deepEqual(corre({ ...certo(), FORGE_TEST_PYTHON: `${U}\\meu\\venv\\Scripts\\python.exe` }, { hashLock: LOCK_CERTO }), []);
  assert.deepEqual(corre({ ...certo(), FORGE_TEST_PYTHON: pyDe(`python-${LOCK_ANTIGO}`) }, {}), [], 'sem hashLock (lock ilegível) não há medida');
});

// ---- uma worktree com o perfil instalado (forge/perfis/w/perfil.json com as dependências) e uma cache própria ----
const PERFIL = { versao: 1, nome: 'w', suites: 'suites.json', mapa: 'mapa-suites.json', preflight: 'preflight.mjs',
  dependencias: [{ tipo: 'python', lock: 'api/requirements-dev.lock', ligacao: 'api/.venv', exige: ['Scripts/python.exe', 'bin/python'] },
    { tipo: 'node', lock: 'web/package-lock.json', manifesto: 'web/package.json', ligacao: 'web/node_modules' }] };
function worktree(lock = 'pypdf==1\n') {
  const raiz = mkdtempSync(join(tmpdir(), 'pfp-raiz-')), cache = mkdtempSync(join(tmpdir(), 'pfp-cache-'));
  const escreve = (rel, txt) => { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), txt); };
  escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 'w' }));
  escreve('forge/perfis/w/perfil.json', JSON.stringify(PERFIL));
  if (lock !== null) escreve('api/requirements-dev.lock', lock);
  const env = { FORGE_CACHE_DIR: cache };
  const hash = lock === null ? null : NUCLEO.hashDoLock(join(raiz, 'api/requirements-dev.lock'));
  // uma cache python-<h> com o python em .venv/<sub>; `pronto` = com a marca
  const faz = (pasta, { pronto = true, sub = 'Scripts/python.exe' } = {}) => {
    const py = join(cache, pasta, '.venv', sub); mkdirSync(dirname(py), { recursive: true }); writeFileSync(py, '');
    if (pronto) writeFileSync(join(cache, pasta, '.pronto'), '');
    return py;
  };
  return { raiz, cache, env, hash, faz, escreve, limpa: () => { rmSync(raiz, { recursive: true, force: true }); rmSync(cache, { recursive: true, force: true }); } };
}

test('escolhePython: devolve a cache do hash do lock mesmo havendo outra mais recente, e ignora «-estragado-»; o executável é o do `exige` do perfil', () => {
  const w = worktree();
  try {
    const o = { nucleo: NUCLEO, env: w.env };
    assert.match(w.hash, /^[0-9a-f]{16}$/);
    assert.equal(escolhePython(w.raiz, o), null, 'cache vazia: nada a escolher');
    w.faz(`python-${w.hash}`, { pronto: false });
    assert.equal(escolhePython(w.raiz, o), null, 'sem .pronto não serve');
    w.faz(`python-${w.hash}-estragado-20261201`);
    w.faz('python-0000000000000000'); // criada depois, logo a mais recente
    assert.equal(escolhePython(w.raiz, o), null, 'só há cache pronta de outros locks e uma estragada');
    writeFileSync(join(w.cache, `python-${w.hash}`, '.pronto'), '');
    assert.equal(escolhePython(w.raiz, o), join(w.cache, `python-${w.hash}`, '.venv', 'Scripts', 'python.exe'));
    rmSync(join(w.cache, `python-${w.hash}`, '.venv', 'Scripts', 'python.exe'));
    assert.equal(escolhePython(w.raiz, o), null, '.pronto sem o executável (cache esvaziada) não serve');
    const posix = w.faz(`python-${w.hash}`, { sub: 'bin/python' });
    assert.equal(escolhePython(w.raiz, o), posix, 'o venv de Linux/macOS (bin/python, a 2.ª alternativa do exige)');
  } finally { w.limpa(); }
});

test('o hash do lock é o do cache-deps (16 primeiros hex do sha256 dos bytes do ficheiro)', () => {
  const w = worktree('abc');
  try { assert.equal(w.hash, 'ba7816bf8f01cfea'); } finally { w.limpa(); }
});

// #570 (06/12): o merge verificado saiu com 4 porque o Python herdado do chamador era a cache de OUTRO lock. Classe: o Python de cada worktree descartável
// (junção e destino) escolhe-se pelo lock DELA; o do chamador só vale se for o da cache desse mesmo lock ou não for de uma cache de dependências.
test('#570 pythonParaWorktree: o FORGE_TEST_PYTHON de outro lock é trocado pelo da cache do lock da worktree (e o E2E_PYTHON que o copiava)', () => {
  const w = worktree('lock-novo\n');
  try {
    const certoPy = w.faz(`python-${w.hash}`), velho = pyDe(`python-${LOCK_ANTIGO}`), o = { nucleo: NUCLEO, env: w.env };
    assert.deepEqual(pythonParaWorktree(w.raiz, { FORGE_TEST_PYTHON: velho, E2E_PYTHON: velho }, o), { FORGE_TEST_PYTHON: certoPy, E2E_PYTHON: certoPy });
    assert.deepEqual(pythonParaWorktree(w.raiz, { FORGE_TEST_PYTHON: velho, E2E_PYTHON: `${U}\\meu\\e2e\\python.exe` }, o), { FORGE_TEST_PYTHON: certoPy }, 'um E2E_PYTHON próprio fica');
  } finally { w.limpa(); }
});

test('#570 pythonParaWorktree: o do próprio lock, um Python fora da cache e um lock ilegível ficam como estão', () => {
  const w = worktree('lock-novo\n'), sem = worktree(null);
  try {
    const certoPy = w.faz(`python-${w.hash}`), o = { nucleo: NUCLEO, env: w.env };
    assert.deepEqual(pythonParaWorktree(w.raiz, { FORGE_TEST_PYTHON: certoPy }, o), {});
    assert.deepEqual(pythonParaWorktree(w.raiz, { FORGE_TEST_PYTHON: 'python' }, o), {});
    assert.deepEqual(pythonParaWorktree(w.raiz, { FORGE_TEST_PYTHON: `${U}\\meu\\venv\\Scripts\\python.exe` }, o), {});
    assert.deepEqual(pythonParaWorktree(sem.raiz, { FORGE_TEST_PYTHON: pyDe(`python-${LOCK_ANTIGO}`) }, { nucleo: NUCLEO, env: sem.env }), {}, 'sem lock não há medida');
  } finally { w.limpa(); sem.limpa(); }
});

test('#570 pythonParaWorktree: sem FORGE_TEST_PYTHON escolhe o do lock (sem cache fica vazio); de outro lock e sem cache construída chama construir e, se continua em falta, falha com a correção', () => {
  const w = worktree('lock-novo\n');
  try {
    let construcoes = 0;
    const construir = (raiz) => { construcoes++; assert.equal(raiz, w.raiz); return w.faz(`python-${w.hash}`); };
    const o = { nucleo: NUCLEO, env: w.env, construir };
    assert.deepEqual(pythonParaWorktree(w.raiz, {}, o), {}, 'sem cache do lock e sem FORGE_TEST_PYTHON não se constrói');
    assert.equal(construcoes, 0);
    const p = pythonParaWorktree(w.raiz, { FORGE_TEST_PYTHON: pyDe(`python-${LOCK_ANTIGO}`) }, o);
    assert.equal(construcoes, 1);
    assert.deepEqual(p, { FORGE_TEST_PYTHON: join(w.cache, `python-${w.hash}`, '.venv', 'Scripts', 'python.exe'), E2E_PYTHON: p.FORGE_TEST_PYTHON });
    assert.deepEqual(pythonParaWorktree(w.raiz, {}, o), { FORGE_TEST_PYTHON: p.FORGE_TEST_PYTHON, E2E_PYTHON: p.FORGE_TEST_PYTHON }, 'sem FORGE_TEST_PYTHON, com a cache pronta');
    const vazia = mkdtempSync(join(tmpdir(), 'pfp-vazia-'));
    try { assert.throws(() => pythonParaWorktree(w.raiz, { FORGE_TEST_PYTHON: pyDe(`python-${LOCK_ANTIGO}`) }, { nucleo: NUCLEO, env: { FORGE_CACHE_DIR: vazia }, construir: () => {} }), /cache-deps\.mjs/); }
    finally { rmSync(vazia, { recursive: true, force: true }); }
  } finally { w.limpa(); }
});

// proc-482 critério 6 (01/12: apagar worktrees esvaziou a cache partilhada do venv, mas a marca `.pronto` ficou)
test('critério 6 do #482: um venv sem python é recusado; um nome simples no FORGE_TEST_PYTHON ou nenhum venv não é prova', () => {
  const w = worktree();
  try {
    const venv = join(w.raiz, 'api', '.venv'); mkdirSync(venv, { recursive: true });
    assert.equal(pythonExiste(undefined, venv), false, 'um .venv vazio (a cache esvaziada) não tem python');
    assert.equal(pythonExiste(join(w.raiz, 'nao-existe', 'python.exe'), venv), false);
    assert.equal(pythonExiste('python', venv), null);
    assert.equal(pythonExiste(undefined, join(w.raiz, 'outro')), null);
    mkdirSync(join(venv, 'bin')); writeFileSync(join(venv, 'bin', 'python'), '');
    assert.equal(pythonExiste(undefined, venv), true);
    assert.match(corre(certo(), { pythonExiste: false }).join('\n'), /python/i);
    assert.deepEqual(corre(certo(), { pythonExiste: true }), []);
    assert.deepEqual(corre(certo()), [], 'sem a medida o preflight não inventa o problema');
  } finally { w.limpa(); }
});

test('o gancho completo: as dependências e o Python vêm do perfil instalado; o env devolvido é o Python do lock; a leitura do max_connections é injetável', () => {
  const w = worktree('lock\n');
  try {
    const py = w.faz(`python-${w.hash}`);
    let lido = null;
    const ler = (c, u) => { lido = [c, u]; return MIN_LIGACOES; };
    let r = preflight({ raiz: w.raiz, suites: ['backend-01'], manifesto, env: { ...certo(), ...w.env }, nucleo: NUCLEO, lerMaxLigacoes: ler });
    assert.deepEqual(r, { problemas: [], env: { FORGE_TEST_PYTHON: py, E2E_PYTHON: py } });
    assert.deepEqual(lido, ['t-teste-x', 't']);
    r = preflight({ raiz: w.raiz, suites: ['eslint'], manifesto, env: { ...certo(), ...w.env }, nucleo: NUCLEO, lerMaxLigacoes: ler });
    assert.match(r.problemas.join('\n'), /web\/node_modules em falta/);
    r = preflight({ raiz: w.raiz, suites: ['backend-01'], manifesto, env: { ...certo(), ...w.env, FORGE_TEST_PYTHON: pyDe(`python-${LOCK_ANTIGO}`) }, nucleo: { ...NUCLEO, prepararDependencias: () => {} }, lerMaxLigacoes: ler });
    assert.deepEqual(r.env, { FORGE_TEST_PYTHON: py, E2E_PYTHON: py }, 'o de outro lock é trocado (#570)');
    rmSync(join(w.cache, `python-${w.hash}`), { recursive: true, force: true });
    r = preflight({ raiz: w.raiz, suites: ['backend-01'], manifesto, env: { ...certo(), ...w.env, FORGE_TEST_PYTHON: pyDe(`python-${LOCK_ANTIGO}`) }, nucleo: { ...NUCLEO, prepararDependencias: () => {} }, lerMaxLigacoes: ler });
    assert.match(r.problemas.join('\n'), /não há a cache de Python do lock/);
  } finally { w.limpa(); }
});
