// Oráculo do cache-deps (P14b, critério 2): porta do infra-01-c6-cache-copia do projeto anterior, do que verificava o critico-infra-01-r0-c6-cache-deps e do
// critério 5 do proc-482-disco-cache. As dependências instalam-se UMA vez por hash do lock numa cache comum, com a marca `.pronto` só no fim
// (atómico: pasta temporária + renomear); a ligação («ligacao») é uma junction/symlink para a cache, a cópia («copia») é uma pasta real na
// worktree, trocada de forma atómica. Oráculo: o registo do instalador falso (quantas instalações de cada tipo) e o estado das pastas, com
// worktrees falsas (com um espaço no caminho) e processos mortos a meio. Windows, macOS e Linux.
// Fora daqui, com o motivo: o ORACULO REAL do projeto anterior (npm ci do frontend do projeto anterior → next build → next start) precisa do frontend de um projeto; passa ao
// perfil web-python-ts (P19). O instalador real do perfil corre no último teste com locks sem pacotes (sem rede).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pastaDaCache, prepararDependencias } from '../motor/cache-deps.mjs';
import { ambiente, dorme, git, lerJsonl, mataArvore, pasta, repo, vivo } from './apoio/executor-real.mjs';

const SCRIPT = fileURLToPath(new URL('../motor/cache-deps.mjs', import.meta.url));
const INSTALADOR = fileURLToPath(new URL('./apoio/instalador-falso.mjs', import.meta.url));
const INSTALADOR_WEB = fileURLToPath(new URL('../../perfis/stack/web-python-ts/instalar-deps.mjs', import.meta.url));
const NM = 'web/node_modules', VENV = 'api/.venv';
const PERFIL = {
  versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa-suites.json', instalador_deps: 'instalar.mjs',
  dependencias: [
    { tipo: 'node', lock: 'web/package-lock.json', manifesto: 'web/package.json', ligacao: NM, modo: 'copia' },
    { tipo: 'python', lock: 'api/requirements.lock', ligacao: VENV, exige: ['Scripts/python.exe', 'bin/python'] },
  ],
};
const lockNode = (v) => `${JSON.stringify({ name: 'falso', version: v, lockfileVersion: 3, requires: true, packages: { '': { name: 'falso', version: v } } }, null, 2)}\n`;
const LOCK_PY = '# lock falso (sem pacotes)\n';
const worktree = (nome, v = '0.0.1', py = LOCK_PY, perfil = PERFIL) => repo(`${nome} com espaco`, {
  'forge/perfis/t/perfil.json': JSON.stringify(perfil),
  'web/package.json': `${JSON.stringify({ name: 'falso', version: v, private: true })}\n`,
  'web/package-lock.json': lockNode(v),
  'api/requirements.lock': py,
  '.gitignore': '.forge/\nnode_modules/\n.venv/\n',
});
const nova = () => { const cache = pasta('cache'); return { cache, log: `${cache}-instalador.jsonl` }; };
const envDe = (cache, log, extra = {}) => ambiente({ FORGE_CACHE_DIR: cache, FORGE_CACHE_INSTALAR: INSTALADOR, FAKE_INST_LOG: log, ...extra });
const corre = (wt, env, args = [], ms = 120000) => { const r = spawnSync(process.execPath, [SCRIPT, '--raiz', wt, ...args], { cwd: wt, env, encoding: 'utf8', timeout: ms, windowsHide: true }); return { rc: r.status, saida: `${r.stdout}\n${r.stderr}` }; };
const lanca = (wt, env) => {
  const p = spawn(process.execPath, [SCRIPT, '--raiz', wt], { cwd: wt, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  p.saida = ''; p.stdout.on('data', (b) => { p.saida += b; }); p.stderr.on('data', (b) => { p.saida += b; });
  p.fim = new Promise((ok) => p.on('close', ok));
  return p;
};
const alvo = (wt, rel) => { try { return realpathSync.native(join(wt, rel)); } catch { return null; } };
const ligacao = (wt, rel) => { try { return lstatSync(join(wt, rel)).isSymbolicLink(); } catch { return false; } };
const completa = (dir) => !!dir && existsSync(join(dir, 'marca.json')) && !existsSync(join(dir, 'parcial.txt'));
const instalacoes = (log, tipo) => lerJsonl(log).filter((e) => e.tipo === tipo && e.ev === 'inicio').length;
const dentro = (dir, raiz) => !!dir && dir.toLowerCase().startsWith(`${realpathSync.native(raiz).toLowerCase()}${sep}`);
// o node_modules é uma pasta REAL dentro da worktree (não ligação), com o conteúdo da instalação da cache e completa
const copiaDoFrontend = (wts, cache) => {
  const marcaCache = readdirSync(cache).filter((n) => /^node-[0-9a-f]+$/.test(n)).map((n) => join(cache, n, 'node_modules', 'marca.json')).filter((p) => existsSync(p));
  for (const wt of wts) {
    assert.ok(!ligacao(wt, NM), `${NM} é uma ligação (tem de ser uma cópia)`);
    assert.ok(dentro(alvo(wt, NM), wt), `${NM} aponta para fora da worktree: ${alvo(wt, NM)}`);
    assert.ok(completa(alvo(wt, NM)), `${NM} é uma cópia incompleta`);
    assert.ok(marcaCache.some((p) => readFileSync(p, 'utf8') === readFileSync(join(wt, NM, 'marca.json'), 'utf8')), `${NM} não tem o conteúdo da cache`);
  }
};

test('duas worktrees com o mesmo lock: uma instalação de cada; o venv ligado à mesma pasta da cache, o node_modules uma cópia real em cada worktree', () => {
  const { cache, log } = nova();
  const [a, b] = [worktree('a'), worktree('b')];
  for (const wt of [a, b]) { const r = corre(wt, envDe(cache, log)); assert.equal(r.rc, 0, r.saida.slice(-1500)); }
  copiaDoFrontend([a, b], cache);
  assert.notEqual(alvo(a, NM), alvo(b, NM), 'as duas worktrees partilham o mesmo node_modules (não é uma cópia)');
  assert.ok(ligacao(a, VENV) && ligacao(b, VENV), `${VENV} não é uma ligação nas duas worktrees`);
  assert.equal(alvo(a, VENV), alvo(b, VENV), `${VENV}: o mesmo lock deu pastas diferentes`);
  assert.ok(dentro(alvo(a, VENV), cache), `${VENV} aponta para fora da cache: ${alvo(a, VENV)}`);
  assert.ok(completa(alvo(a, VENV)), `${VENV} aponta para uma instalação incompleta`);
  assert.equal(instalacoes(log, 'node'), 1, 'node_modules instalado mais de uma vez para o mesmo lock');
  assert.equal(instalacoes(log, 'python'), 1, 'venv instalado mais de uma vez para o mesmo lock');
});

test('lock diferente: outra pasta (e o lock que não mudou continua partilhado)', () => {
  const { cache, log } = nova();
  const [a, b] = [worktree('la', '0.0.1'), worktree('lb', '0.0.2')];
  for (const wt of [a, b]) { const r = corre(wt, envDe(cache, log)); assert.equal(r.rc, 0, r.saida.slice(-1500)); }
  assert.notEqual(readFileSync(join(a, NM, 'marca.json'), 'utf8'), readFileSync(join(b, NM, 'marca.json'), 'utf8'), 'locks de node diferentes deram a mesma instalação');
  assert.ok(completa(alvo(a, NM)) && completa(alvo(b, NM)));
  assert.equal(instalacoes(log, 'node'), 2);
  assert.equal(alvo(a, VENV), alvo(b, VENV), 'o lock de python não mudou e o venv não foi partilhado');
  assert.equal(instalacoes(log, 'python'), 1);
});

test('duas worktrees ao mesmo tempo com o mesmo lock: uma instalação, as duas com a mesma instalação', async () => {
  const { cache, log } = nova();
  const [a, b] = [worktree('ca'), worktree('cb')];
  const env = envDe(cache, log, { FAKE_INST_DORME_MS: '2500' });
  const ps = [lanca(a, env), lanca(b, env)];
  const rcs = await Promise.all(ps.map((p) => p.fim));
  assert.deepEqual(rcs, [0, 0], ps.map((p) => p.saida.slice(-800)).join('\n---\n'));
  copiaDoFrontend([a, b], cache);
  assert.equal(alvo(a, VENV), alvo(b, VENV), `${VENV}: pastas diferentes para o mesmo lock`);
  assert.ok(completa(alvo(a, VENV)), `${VENV} ligada a uma instalação incompleta`);
  assert.equal(instalacoes(log, 'node'), 1, 'corrida na criação da pasta: duas instalações de node');
  assert.equal(instalacoes(log, 'python'), 1, 'corrida na criação da pasta: duas instalações de python');
});

test('instalação que falha a meio: saída 1, nada meio feito fica em uso, e a seguinte instala de novo', () => {
  const { cache, log } = nova();
  const wt = worktree('f');
  const r1 = corre(wt, envDe(cache, log, { FAKE_INST_FALHA: 'node' }));
  assert.equal(r1.rc, 1, r1.saida);
  const a1 = alvo(wt, NM);
  assert.ok(a1 === null || completa(a1), `node_modules ficou com uma instalação meio feita: ${a1}`);
  const r2 = corre(wt, envDe(cache, log));
  assert.equal(r2.rc, 0, r2.saida.slice(-1500));
  assert.ok(completa(alvo(wt, NM)), 'depois da falha o node_modules não tem uma instalação completa');
  assert.equal(instalacoes(log, 'node'), 2, 'a pasta meio feita da 1.ª tentativa foi reaproveitada');
});

test('processo morto a meio da instalação: a corrida seguinte acaba (a trava do morto recupera-se) e nada meio feito fica em uso', async () => {
  const { cache, log } = nova();
  const wt = worktree('m');
  const p = lanca(wt, envDe(cache, log, { FAKE_INST_DORME_MS: '60000' }));
  const t0 = Date.now();
  while (!lerJsonl(log).some((e) => e.ev === 'inicio') && Date.now() - t0 < 60000) await dorme(200);
  const ini = lerJsonl(log).find((e) => e.ev === 'inicio');
  mataArvore(p.pid);
  await p.fim;
  if (ini && vivo(ini.pid)) mataArvore(ini.pid);
  assert.ok(ini, `a instalação nunca começou: ${p.saida.slice(-800)}`);
  for (const rel of [NM, VENV]) { const a = alvo(wt, rel); assert.ok(a === null || completa(a), `${rel} com uma pasta meio feita depois da morte`); }
  const r = corre(wt, envDe(cache, log), [], 120000);
  assert.equal(r.rc, 0, `depois da morte a corrida seguinte não acabou bem (trava presa?): ${r.saida.slice(-1500)}`);
  for (const rel of [NM, VENV]) assert.ok(completa(alvo(wt, rel)), `${rel} não tem uma instalação completa`);
});

test('cópia: a segunda corrida não copia outra vez; um lock novo substitui a cópia; nenhuma pasta temporária fica no projeto', () => {
  const { cache, log } = nova();
  const wt = worktree('r', '0.0.1');
  assert.equal(corre(wt, envDe(cache, log)).rc, 0);
  writeFileSync(join(wt, NM, 'meu.txt'), 'x'); // se a corrida seguinte copiasse outra vez, isto desaparecia
  const r2 = corre(wt, envDe(cache, log));
  assert.equal(r2.rc, 0, r2.saida);
  assert.ok(existsSync(join(wt, NM, 'meu.txt')), 'a 2.ª corrida com o mesmo lock voltou a copiar');
  writeFileSync(join(wt, 'web/package-lock.json'), lockNode('0.0.2'));
  const r3 = corre(wt, envDe(cache, log));
  assert.equal(r3.rc, 0, r3.saida);
  assert.ok(!existsSync(join(wt, NM, 'meu.txt')), 'o lock mudou e a cópia antiga ficou');
  assert.equal(instalacoes(log, 'node'), 2);
  assert.deepEqual(readdirSync(join(wt, 'web')).filter((n) => n !== 'node_modules' && !n.startsWith('package')), [], 'sobrou uma pasta temporária da cópia');
});

test('cópia: uma ligação deixada por uma versão antiga é substituída (sem apagar o alvo); uma pasta sem marca também (dado derivado)', () => {
  const { cache, log } = nova();
  const velha = worktree('j');
  const alvoVelho = pasta('alvo-velho');
  symlinkSync(alvoVelho, join(velha, NM), 'junction');
  assert.equal(corre(velha, envDe(cache, log)).rc, 0);
  assert.ok(!ligacao(velha, NM) && existsSync(join(velha, NM, 'marca.json')), 'a ligação antiga não foi substituída por uma cópia');
  assert.ok(existsSync(alvoVelho), 'a pasta para onde a ligação apontava foi apagada');

  const semMarca = worktree('sem-marca');
  mkdirSync(join(semMarca, NM), { recursive: true });
  writeFileSync(join(semMarca, NM, 'resto.txt'), 'meio feito');
  const r = corre(semMarca, envDe(cache, log));
  assert.equal(r.rc, 0, r.saida);
  assert.ok(!existsSync(join(semMarca, NM, 'resto.txt')) && existsSync(join(semMarca, NM, 'marca.json')), 'um node_modules sem marca não foi substituído');
});

test('cópia: morto em cada fase da troca, a corrida seguinte deixa sempre um node_modules válido, sem restos e com o git limpo', async () => {
  const { cache, log } = nova();
  const wt = worktree('kill');
  assert.equal(corre(wt, envDe(cache, log)).rc, 0);
  const nodeCache = readdirSync(cache).filter((n) => /^node-[0-9a-f]+$/.test(n)).map((n) => join(cache, n, 'node_modules'))[0];
  for (let i = 0; i < 3000; i++) writeFileSync(join(nodeCache, `f${i}.txt`), 'x'); // a cópia demora o bastante para a apanharmos a meio
  const hash = readFileSync(join(wt, NM, '.cache-deps'), 'utf8');
  const tmp = join(wt, '.forge', 'cache-deps-tmp');
  const total = (d) => readdirSync(d, { recursive: true }).length;
  for (const atraso of [0, 20, 60, 120, 250, 500, 900]) {
    rmSync(join(wt, NM, '.cache-deps'), { force: true }); // sem marca: a corrida tem de substituir
    const p = spawn(process.execPath, [SCRIPT, '--raiz', wt], { cwd: wt, env: envDe(cache, log), stdio: 'ignore', windowsHide: true });
    const fim = new Promise((ok) => p.on('close', ok));
    const t0 = Date.now();
    while (!(existsSync(tmp) && readdirSync(tmp).some((n) => /^\d+-(novo|velho)$/.test(n))) && Date.now() - t0 < 30000) await dorme(5);
    await dorme(atraso);
    mataArvore(p.pid); await fim;
    const r = corre(wt, envDe(cache, log));
    assert.equal(r.rc, 0, `atraso ${atraso}: ${r.saida.slice(-800)}`);
    assert.equal(readFileSync(join(wt, NM, '.cache-deps'), 'utf8'), hash, `atraso ${atraso}: node_modules sem a marca do hash`);
    assert.equal(total(join(wt, NM)), total(nodeCache) + 1, `atraso ${atraso}: node_modules incompleto`);
    assert.deepEqual(existsSync(tmp) ? readdirSync(tmp).filter((n) => /^\d+-/.test(n)) : [], [], `atraso ${atraso}: restos de PIDs mortos por limpar`);
    const st = git(wt, 'status', '--porcelain');
    assert.ok(!/cache-deps-tmp|node_modules/.test(st), `atraso ${atraso}: git status sujo:\n${st}`);
  }
});

test('projeto anterior #482: uma cache com `.pronto` mas sem o que o `exige` pede (a pasta esvaziada) é reconstruída em vez de ligada', () => {
  const { cache, log } = nova();
  const wt = worktree('p482');
  assert.equal(corre(wt, envDe(cache, log)).rc, 0);
  assert.equal(corre(wt, envDe(cache, log)).rc, 0);
  assert.equal(instalacoes(log, 'python'), 1, 'uma cache boa foi reinstalada');
  const py = readdirSync(cache).find((n) => /^python-[0-9a-f]+$/.test(n));
  const python = join(cache, py, '.venv', 'Scripts', 'python.exe');
  assert.ok(existsSync(python), 'a cache boa tem de ter o python');
  rmSync(join(cache, py, '.venv'), { recursive: true, force: true }); mkdirSync(join(cache, py, '.venv')); // o estado de 01/12: pasta vazia com `.pronto`
  assert.ok(existsSync(join(cache, py, '.pronto')));
  const r = corre(wt, envDe(cache, log));
  assert.equal(r.rc, 0, r.saida);
  assert.match(r.saida, /tem a marca \.pronto mas falta/);
  assert.equal(instalacoes(log, 'python'), 2, 'a cache estragada não foi reconstruída');
  assert.ok(existsSync(python), 'depois de reconstruída tem de ter o python');
  assert.ok(ligacao(wt, VENV));
});

test('o seam --sem-deps (merge verificado, P10a): nada se instala nem se liga e sai 0; sem ele, instala', () => {
  const { cache, log } = nova();
  const wt = worktree('sem-deps');
  const r = corre(wt, envDe(cache, log), ['--sem-deps']);
  assert.equal(r.rc, 0, r.saida);
  assert.match(r.saida, /--sem-deps: dependências não instaladas/);
  assert.deepEqual(lerJsonl(log), []);
  assert.equal(existsSync(join(wt, NM)) || existsSync(join(wt, VENV)), false);
  const linhas = [];
  assert.equal(prepararDependencias(wt, { semDeps: true, escrever: (t) => linhas.push(t) }), false);
  assert.equal(prepararDependencias(wt, { env: envDe(cache, log), escrever: (t) => linhas.push(t), erro: () => {} }), true);
  assert.equal(instalacoes(log, 'node') + instalacoes(log, 'python'), 2);
});

test('a pasta da cache: FORGE_CACHE_DIR; senão pastas.cache do perfil do responsável; senão <checkout principal>/.forge/cache', () => {
  const wt = worktree('cfg');
  const home = pasta('home');
  const resp = join(home, 'resp.json');
  writeFileSync(resp, JSON.stringify({ versao: 1, pastas: { cache: join(home, 'cache-do-responsavel') } }));
  assert.equal(pastaDaCache(wt, { env: { FORGE_CACHE_DIR: join(home, 'outra-cache'), FORGE_RESPONSAVEL: resp } }), join(home, 'outra-cache'));
  assert.equal(pastaDaCache(wt, { env: { FORGE_RESPONSAVEL: resp } }), join(home, 'cache-do-responsavel'));
  assert.equal(realpathSync.native(join(pastaDaCache(wt, { env: { HOME: home, USERPROFILE: home } }), '..', '..')), realpathSync.native(wt));
});

test('sem dependências no perfil (ou sem perfil instalado): nada a instalar, saída 0; um perfil inválido sai 2 com o campo; uso errado sai 2', () => {
  const { cache, log } = nova();
  const vazio = worktree('vazio', '0.0.1', LOCK_PY, { ...PERFIL, dependencias: [] });
  const r = corre(vazio, envDe(cache, log));
  assert.equal(r.rc, 0, r.saida);
  assert.match(r.saida, /não declara dependências; nada a instalar/);
  const semPerfil = repo('sem-perfil', {});
  assert.equal(corre(semPerfil, envDe(cache, log)).rc, 0);
  const mau = worktree('mau', '0.0.1', LOCK_PY, { ...PERFIL, dependencias: [{ tipo: 'node', lock: '../fora.lock', ligacao: NM }] });
  const r2 = corre(mau, envDe(cache, log));
  assert.equal(r2.rc, 2, r2.saida);
  assert.match(r2.saida, /dependencias\[0\]\.lock/);
  assert.deepEqual(lerJsonl(log), [], 'nada foi instalado');
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', windowsHide: true }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--raiz', mau, '--inventada'], { encoding: 'utf8', windowsHide: true }).status, 2);
});

test('o instalador do perfil web-python-ts, real e sem rede (locks sem pacotes): o node_modules é uma pasta real na worktree e o python do venv ligado corre com o sys.prefix na cache', () => {
  const cache = pasta('cache-real');
  const wt = worktree('real', '0.0.1', '');
  const env = ambiente({ FORGE_CACHE_DIR: cache, FORGE_CACHE_INSTALAR: INSTALADOR_WEB, PIP_NO_INDEX: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', npm_config_offline: 'true', npm_config_update_notifier: 'false' });
  const r = corre(wt, env, [], 300000);
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.ok(!ligacao(wt, NM) && dentro(alvo(wt, NM), wt), `node_modules: ${alvo(wt, NM)}`);
  assert.ok(ligacao(wt, VENV) && dentro(alvo(wt, VENV), cache), `.venv: ${alvo(wt, VENV)}`);
  const exe = process.platform === 'win32' ? join(wt, VENV, 'Scripts', 'python.exe') : join(wt, VENV, 'bin', 'python');
  const py = spawnSync(exe, ['-c', 'import sys; print(sys.prefix)'], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.equal(py.status, 0, `o python do venv ligado não corre (venv renomeado depois de criado?): ${py.stderr}`);
  assert.ok(dentro(realpathSync.native(py.stdout.trim()), cache) || realpathSync.native(py.stdout.trim()).toLowerCase() === alvo(wt, VENV).toLowerCase(), py.stdout);
});
