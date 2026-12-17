// P14a: o preflight real (núcleo + o gancho do perfil web-python-ts instalado em forge/perfis/) dentro do merge verificado. Porta dos testes do projeto anterior que
// o P10a deixou para aqui: «classe 3: o preflight só pede node_modules quando a seleção tem frontend» e «…precisa_node» (de merge-verificado.test.mjs)
// e merge-verificado-python-570.test.mjs. Do projeto anterior mudou: as dependências vêm do perfil (ligação web/node_modules e api/.venv, cache do núcleo em
// <cache>/python-<hash>/.venv), as variáveis são as FORGE_TEST_* e o max_connections injeta-se (FORGE_TESTE_MAX_LIGACOES; o Docker só na CI); o
// Python por worktree só se ajusta com `ambiente` no manifesto (o gancho corre aí, ADR-0004).
import './ambiente-executor.mjs'; // disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashDoLock } from '../motor/cache-deps.mjs';
import { MANIFESTO, repo } from './apoio/mv-repo.mjs';

const GANCHO = fileURLToPath(new URL('../../perfis/stack/web-python-ts/preflight.mjs', import.meta.url));
const PERFIL = (deps) => JSON.stringify({ versao: 1, nome: 'web-python-ts', suites: 'suites.json', mapa: 'mapa-suites.json', preflight: 'preflight.mjs', dependencias: deps });
const PY = { tipo: 'python', lock: 'api/requirements-dev.lock', ligacao: 'api/.venv', exige: ['Scripts/python.exe', 'bin/python'] };
const NODE = { tipo: 'node', lock: 'web/package-lock.json', manifesto: 'web/package.json', ligacao: 'web/node_modules' };

// o repositório do merge verificado com o perfil instalado (o gancho é o ficheiro real do perfil)
function comPerfil(manifesto, deps) {
  const r = repo({ manifesto, config: { perfil_stack: 'web-python-ts' } });
  r.escreve('forge/perfis/web-python-ts/perfil.json', PERFIL(deps));
  mkdirSync(join(r.d, 'forge', 'perfis', 'web-python-ts'), { recursive: true });
  copyFileSync(GANCHO, join(r.d, 'forge', 'perfis', 'web-python-ts', 'preflight.mjs'));
  r.g('add', '.'); r.g('commit', '-q', '-m', 'perfil');
  return r;
}

// ---- classe 3 (02/12 no projeto anterior: uma união só de backend ficava presa na saída 4) ----
const ENV_C3 = { FORGE_TEST_CONTAINER: '', MV_VARIAVEL_DE_TESTE_QUE_NAO_EXISTE: '', FORGE_TESTE_MAX_LIGACOES: '300' };
const back = (extra = {}) => ({ nome: 'back', tipo: 'comando', grupo: 'backend', formato: 'tap', limite_s: 60, comando: ['node', '-e', '0'], ...extra });

test('classe 3: o preflight só pede node_modules quando a seleção tem frontend (uma união só de backend ficava presa na saída 4)', () => {
  const r = comPerfil({ ...MANIFESTO, ambiente: ['MV_VARIAVEL_DE_TESTE_QUE_NAO_EXISTE'], suites: [back(), MANIFESTO.suites[0]] }, [NODE]);
  try {
    r.ramo('so-a', () => r.escreve('api/app/a.py', 'a'), 'base');
    r.ramo('so-b', () => r.escreve('api/app/b.py', 'b'), 'base');
    let o = r.corre(['so-b', 'so-a'], ENV_C3);
    assert.equal(o.status, 4, o.stdout + o.stderr);
    assert.match(o.stdout + o.stderr, /preflight AMBIENTE: variáveis em falta/);
    assert.doesNotMatch(o.stdout + o.stderr, /node_modules/, 'só backend: nenhuma suíte precisa do frontend');
    r.ramo('fe-a', () => r.escreve('web/lib/n.txt', 'a'), 'base');
    r.ramo('fe-b', () => r.escreve('web/lib/o.txt', 'b'), 'base');
    o = r.corre(['fe-b', 'fe-a'], ENV_C3);
    assert.equal(o.status, 4, o.stdout + o.stderr);
    assert.match(o.stdout + o.stderr, /preflight AMBIENTE: web\/node_modules em falta/, 'com frontend: continua a exigir');
  } finally { r.limpa(); }
});

test('classe 3: um bloco de backend com precisa_node (testes que correm o ESLint/tsc do frontend) também exige o node_modules (regressão do ab856f4 no projeto anterior)', () => {
  const r = comPerfil({ ...MANIFESTO, ambiente: ['MV_VARIAVEL_DE_TESTE_QUE_NAO_EXISTE'], suites: [back({ precisa_node: true }), MANIFESTO.suites[0]] }, [NODE]);
  try {
    r.ramo('so-a', () => r.escreve('api/app/a.py', 'a'), 'base');
    r.ramo('so-b', () => r.escreve('api/app/b.py', 'b'), 'base');
    const o = r.corre(['so-b', 'so-a'], ENV_C3);
    assert.equal(o.status, 4, o.stdout + o.stderr);
    assert.match(o.stdout + o.stderr, /preflight AMBIENTE: web\/node_modules em falta/);
  } finally { r.limpa(); }
});

// ---- #570 (06/12 no projeto anterior): o Python herdado do chamador era a cache de OUTRO lock; cada worktree descartável corre com o da cache do lock DELA ----
// O próprio teste que corre dentro de cada worktree regista o que vê (lock → FORGE_TEST_PYTHON → E2E_PYTHON); o segundo teste é sempre vermelho
// (força a reprodução no destino, que corre noutra worktree).
const TESTE = `import test from 'node:test';
import { appendFileSync, readFileSync } from 'node:fs';
test('regista', () => { appendFileSync(process.env.MV_LOG, JSON.stringify({ lock: readFileSync('api/requirements-dev.lock', 'utf8').trim(), python: process.env.FORGE_TEST_PYTHON ?? null, e2e: process.env.E2E_PYTHON ?? null }) + '\\n'); });
test('sempre vermelho', () => { throw new Error('já falhava'); });
`;
const LOCK_DESTINO = 'lock-do-destino\n', LOCK_ORIGEM = 'lock-da-origem\n', LOCK_OUTRO = 'lock-do-chamador\n';

function cenario570() {
  const cache = mkdtempSync(join(tmpdir(), 'mv-py-570-cache-')), lockTmp = mkdtempSync(join(tmpdir(), 'mv-py-570-lock-'));
  const pyEm = (lock) => { const f = join(lockTmp, 'l'); writeFileSync(f, lock); return join(cache, `python-${hashDoLock(f)}`, '.venv', 'Scripts', 'python.exe'); };
  for (const l of [LOCK_DESTINO, LOCK_ORIGEM, LOCK_OUTRO]) { const py = pyEm(l); mkdirSync(dirname(py), { recursive: true }); writeFileSync(py, ''); writeFileSync(join(dirname(py), '..', '..', '.pronto'), ''); }
  const manifesto = { ...MANIFESTO, ambiente: ['FORGE_TEST_CONTAINER'], suites: [{ ...MANIFESTO.suites[0], comando: ['node', '--test', '--test-reporter=tap', 'web/lib/r.test.mjs'] }] };
  const r = comPerfil(manifesto, [PY]);
  r.escreve('.gitattributes', '* -text\n'); // o hash do lock são os bytes da worktree: sem conversão de fins de linha
  r.escreve('.gitignore', '.forge/\nchamadas.log\n');
  r.escreve('web/lib/r.test.mjs', TESTE);
  r.escreve('api/requirements-dev.lock', LOCK_DESTINO);
  r.g('add', '.'); r.g('commit', '-q', '-m', 'base do 570');
  r.g('checkout', '-q', '-b', 'destino'); r.escreve('web/lib/a.txt', 'a\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'destino');
  r.g('checkout', '-q', '-b', 'origem', 'base'); r.escreve('api/requirements-dev.lock', LOCK_ORIGEM); r.g('add', '.'); r.g('commit', '-q', '-m', 'origem muda o lock');
  const log = join(r.d, 'chamadas.log');
  const corre = (env) => r.corre(['origem', 'destino', '--local'], { FORGE_CACHE_DIR: cache, MV_LOG: log, FORGE_TEST_CONTAINER: 'c', FORGE_TESTE_MAX_LIGACOES: '300', ...env });
  const chamadas = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { r, corre, chamadas, pyEm, limpa: () => { r.limpa(); rmSync(cache, { recursive: true, force: true }); rmSync(lockTmp, { recursive: true, force: true }); } };
}

test('#570: a junção corre com o Python da cache do lock DELA e a reprodução no destino com o do lock do destino, ignorando o do chamador (de um terceiro lock)', () => {
  const c = cenario570();
  try {
    const chamador = c.pyEm(LOCK_OUTRO);
    const o = c.corre({ FORGE_TEST_PYTHON: chamador, E2E_PYTHON: chamador });
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /PRÉ-EXISTENTE front::sempre vermelho .*reproduzida em/);
    const [juncao, destino, ...mais] = c.chamadas();
    assert.equal(mais.length, 0);
    assert.deepEqual(juncao, { lock: LOCK_ORIGEM.trim(), python: c.pyEm(LOCK_ORIGEM), e2e: c.pyEm(LOCK_ORIGEM) }, 'a junção tem o lock da origem');
    assert.deepEqual(destino, { lock: LOCK_DESTINO.trim(), python: c.pyEm(LOCK_DESTINO), e2e: c.pyEm(LOCK_DESTINO) }, 'o destino tem o seu lock');
  } finally { c.limpa(); }
});

test('#570: um FORGE_TEST_PYTHON que já é o da cache do lock da worktree, ou um Python fora da cache de dependências, não se mexe', () => {
  const c = cenario570();
  try {
    const venvProprio = join(c.r.d, 'meu-venv', 'Scripts', 'python.exe');
    mkdirSync(dirname(venvProprio), { recursive: true }); writeFileSync(venvProprio, ''); // existe: o preflight do perfil confere-o
    const o = c.corre({ FORGE_TEST_PYTHON: venvProprio, E2E_PYTHON: '' });
    assert.equal(o.status, 0, o.stdout + o.stderr);
    for (const x of c.chamadas()) assert.equal(x.python, venvProprio);
  } finally { c.limpa(); }
});
