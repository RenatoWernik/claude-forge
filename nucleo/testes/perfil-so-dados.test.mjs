// P19c-2 (critério 5): o caminho só de dados. Um perfil sem nenhum .mjs (comandos falsos em Node) numa subpasta: o manifesto gerado pelo forge init
// (nucleo/manifesto-gerado.mjs) leva o executor real do princípio ao fim: o `prepara` corre na pasta do perfil antes das suítes, a suíte corre com
// cwd = a pasta (E2); verde → 0, uma falha → 1; o testar por preencher (null) → saída 2 com a correção.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gerarManifesto } from '../manifesto-gerado.mjs';
import { semDependencias } from '../motor/cache-deps.mjs';

const EXECUTOR = fileURLToPath(new URL('../motor/executor.mjs', import.meta.url));
const pastas = [];
after(() => { for (const d of pastas) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const git = (d, ...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });

// o perfil só de dados: o instalar escreve uma marca no cwd; o testar corre os testes do cwd em TAP
const PERFIL = {
  versao: 1, nome: 'dados', suites: 'suites.json', mapa: 'mapa-suites.json',
  comandos: { dados: { instalar: ['node', '-e', "require('fs').writeFileSync('instalado','1')"], testar: ['node', '--test', '--test-reporter=tap'] } },
};
const MODELO = { versao: 1, paralelo: 1, vagas_globais: 2, carga_sensivel: 1, orcamento_s: 300, prepara: '{comandos.instalar}',
  suites: [{ nome: 'testes', grupo: 'principal', tipo: 'comando', comando: '{comandos.testar}', formato: 'tap', limite_s: 120 }] };

function projeto({ testar = PERFIL.comandos.dados.testar, passa = true } = {}) {
  const r = mkdtempSync(join(tmpdir(), 'perfil-so-dados-'));
  pastas.push(r);
  const dir = join(r, 'forge', 'perfis', 'dados');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'perfil.json'), JSON.stringify({ ...PERFIL, comandos: { dados: { ...PERFIL.comandos.dados, testar } } }));
  writeFileSync(join(dir, 'suites.json'), JSON.stringify(MODELO));
  writeFileSync(join(dir, 'mapa-suites.json'), JSON.stringify({ versao: 2, grupos: { principal: { raiz: '.' } }, sempre: {} }));
  assert.deepEqual(readdirSync(dir).filter((f) => /\.(?:mjs|cjs|js)$/.test(f)), [], 'o perfil é só de dados');
  mkdirSync(join(r, 'web'), { recursive: true });
  writeFileSync(join(r, 'web', 'a.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('a', () => assert.equal(1, ${passa ? 1 : 2}));\n`);
  const entradas = [{ perfil: 'dados', pasta: 'web', variante: 'dados' }];
  writeFileSync(join(r, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'sd' }, perfil_stack: entradas }));
  const g = gerarManifesto(entradas, () => ({ dir, perfil: { ...PERFIL, comandos: { dados: { ...PERFIL.comandos.dados, testar } } } }), { raiz: r });
  writeFileSync(join(r, 'forge', 'suites.json'), JSON.stringify(g.suites, null, 2));
  writeFileSync(join(r, 'forge', 'mapa-suites.json'), JSON.stringify(g.mapa, null, 2));
  writeFileSync(join(r, '.gitignore'), '.forge/\n.vagas/\nweb/instalado\n');
  git(r, 'init', '-q', '-b', 'main');
  git(r, 'add', '-A');
  git(r, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  return { r, g };
}
const executor = (r) => spawnSync(process.execPath, [EXECUTOR, '--todas', '--preparar', '--raiz', r], { cwd: r, encoding: 'utf8', windowsHide: true, timeout: 300000,
  env: { ...process.env, FORGE_VAGAS_DIR: join(r, '.vagas'), FORGE_MIN_DISCO_GB: '1', NODE_TEST_CONTEXT: '' } }); // o runner da CI tem ~20 GB livres

test('o manifesto gerado: a suíte em web, o prepara em lista com a pasta (E2, E3)', () => {
  const { g } = projeto();
  assert.deepEqual(g.suites.suites.map((s) => [s.nome, s.grupo, s.pasta, s.formato]), [['web-testes', 'web', 'web', 'tap']]);
  assert.deepEqual(g.suites.prepara, [{ pasta: 'web', comando: PERFIL.comandos.dados.instalar }]);
});

test('a suite.mjs e o merge verificado pedem o prepara (--preparar) só com perfis sem dependencias e um manifesto com prepara', () => {
  const { r } = projeto();
  assert.equal(semDependencias(r), true);
  const comDeps = projeto();
  writeFileSync(join(comDeps.r, 'forge', 'perfis', 'dados', 'perfil.json'), JSON.stringify({ ...PERFIL, dependencias: [{ tipo: 't', lock: 'l', ligacao: 'd' }] }));
  assert.equal(semDependencias(comDeps.r), false, 'com dependencias: a cache-deps instala');
  const semPrepara = projeto({ testar: PERFIL.comandos.dados.testar });
  writeFileSync(join(semPrepara.r, 'forge', 'suites.json'), JSON.stringify({ ...semPrepara.g.suites, prepara: undefined }));
  assert.equal(semDependencias(semPrepara.r), false, 'sem prepara no manifesto: nada a pedir');
});

test('verde: o prepara corre na pasta do perfil antes das suítes e a suíte corre nela; saída 0', () => {
  const { r } = projeto();
  const x = executor(r);
  assert.equal(x.status, 0, x.stdout + x.stderr);
  assert.ok(existsSync(join(r, 'web', 'instalado')), 'o instalar correu com cwd = web');
});

test('uma falha na suíte da pasta: saída 1', () => {
  const { r } = projeto({ passa: false });
  const x = executor(r);
  assert.equal(x.status, 1, x.stdout + x.stderr);
});

// Ponta a ponta pela suite.mjs (o caminho do implementador: preflight do núcleo, dependências, executor com --preparar) num monorepo de 2 pastas com
// o mesmo perfil só de dados: o instalar corre em cada pasta antes das suítes, cada suíte corre na sua pasta; verde → 0, uma falha numa pasta → 1.
const SUITE = fileURLToPath(new URL('../motor/suite.mjs', import.meta.url));
function monorepo({ falhaEm = null } = {}) {
  const r = mkdtempSync(join(tmpdir(), 'perfil-so-dados-mono-'));
  pastas.push(r);
  const dir = join(r, 'forge', 'perfis', 'dados');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'perfil.json'), JSON.stringify(PERFIL));
  writeFileSync(join(dir, 'suites.json'), JSON.stringify(MODELO));
  writeFileSync(join(dir, 'mapa-suites.json'), JSON.stringify({ versao: 2, grupos: { principal: { raiz: '.' } }, sempre: {} }));
  for (const p of ['web', 'api']) {
    mkdirSync(join(r, p), { recursive: true });
    writeFileSync(join(r, p, `${p}.test.mjs`), `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('${p}', () => assert.equal(1, ${falhaEm === p ? 2 : 1}));\n`);
  }
  const entradas = [{ perfil: 'dados', pasta: 'web', variante: 'dados' }, { perfil: 'dados', pasta: 'api', variante: 'dados' }];
  writeFileSync(join(r, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'sdm' }, perfil_stack: entradas }));
  const g = gerarManifesto(entradas, () => ({ dir, perfil: PERFIL }), { raiz: r });
  writeFileSync(join(r, 'forge', 'suites.json'), JSON.stringify(g.suites, null, 2));
  writeFileSync(join(r, 'forge', 'mapa-suites.json'), JSON.stringify(g.mapa, null, 2));
  writeFileSync(join(r, '.gitignore'), '.forge/\n.vagas/\ninstalado\n');
  git(r, 'init', '-q', '-b', 'main');
  git(r, 'add', '-A');
  git(r, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  return r;
}
const suiteMjs = (r) => {
  const env = { ...process.env, FORGE_VAGAS_DIR: join(r, '.vagas'), FORGE_MIN_DISCO_GB: '1', NODE_TEST_CONTEXT: '' };
  let x;
  for (let i = 0; i < 10; i++) { // a suite.mjs volta com 3 quando ainda falta: repete-se com --continuar (como o implementador faz)
    x = spawnSync(process.execPath, [SUITE, '--suites', 'web-testes,api-testes', ...(i ? ['--continuar'] : []), '--raiz', r], { cwd: r, encoding: 'utf8', windowsHide: true, timeout: 600000, env });
    if (x.status !== 3) break;
  }
  return x;
};

test('monorepo de 2 pastas pela suite.mjs: o instalar corre em cada pasta e as duas suítes passam; saída 0', () => {
  const r = monorepo();
  const x = suiteMjs(r);
  assert.equal(x.status, 0, x.stdout + x.stderr);
  for (const p of ['web', 'api']) assert.ok(existsSync(join(r, p, 'instalado')), `o instalar correu com cwd = ${p}`);
});

test('monorepo de 2 pastas pela suite.mjs: uma falha só na pasta api dá saída 1', () => {
  const r = monorepo({ falhaEm: 'api' });
  const x = suiteMjs(r);
  assert.equal(x.status, 1, x.stdout + x.stderr);
});

test('o testar por preencher (null): saída 2 com a correção, sem correr nada', () => {
  const { r, g } = projeto({ testar: null });
  assert.equal(g.suites.suites[0].por_preencher, true);
  const x = executor(r);
  assert.equal(x.status, 2, x.stdout + x.stderr);
  assert.match(x.stdout + x.stderr, /suite web-testes: comando por preencher \(null\)\. Correção: escreva o comando da suíte em forge\/suites\.json/);
  assert.ok(!existsSync(join(r, 'web', 'instalado')));
});
