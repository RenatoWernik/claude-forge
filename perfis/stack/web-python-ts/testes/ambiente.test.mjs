// O gancho ambiente.mjs do perfil (o banco de testes pelo compose do perfil): o comando exato, o ambiente que devolve, e os problemas (nunca uma
// exceção) quando falta a senha sintética ou o Docker falha. Docker falso injetado: nunca Docker no PC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ambiente, COMPOSE, SERVICO } from '../ambiente.mjs';

const ESTADO = { sinteticas: { FORGE_TEST_SENHA: 'sintetica/abc' } };

test('sobe o serviço do compose do perfil num projeto por worktree e devolve o contentor e a URL de testes', async () => {
  const chamadas = [];
  const r = await ambiente({ projeto: 'app-teste-p19', estado: ESTADO, garantePorta: async () => 54400, env: {}, correr: (exe, args, o) => { chamadas.push({ exe, args, env: o.env }); return { status: 0 }; } });
  assert.deepEqual(r.problemas, []);
  assert.deepEqual(r.env, { FORGE_TEST_CONTAINER: 'app-teste-p19-banco', FORGE_TEST_DATABASE_URL: 'postgresql://forge:sintetica%2Fabc@127.0.0.1:54400/forge_teste' });
  assert.equal(chamadas.length, 1);
  assert.deepEqual(chamadas[0].args, ['compose', '-f', COMPOSE, '-p', 'app-teste-p19', '--profile', 'teste', 'up', '-d', '--wait', SERVICO]);
  assert.equal(chamadas[0].env.FORGE_TEST_PORTA, '54400');
  assert.equal(chamadas[0].env.FORGE_TEST_CONTAINER, 'app-teste-p19-banco');
});

test('sem a senha sintética ou com o Docker a falhar: problemas com a correção, nunca uma exceção', async () => {
  const sem = await ambiente({ projeto: 'p', estado: {}, garantePorta: async () => 1, correr: () => assert.fail('não chama o Docker') });
  assert.match(sem.problemas[0], /FORGE_TEST_SENHA/);
  const falha = await ambiente({ projeto: 'p', estado: ESTADO, garantePorta: async () => 1, env: {}, correr: () => ({ status: 1, stderr: 'Cannot connect to the Docker daemon' }) });
  assert.match(falha.problemas[0], /não subiu.*Cannot connect to the Docker daemon/);
  const ausente = await ambiente({ projeto: 'p', estado: ESTADO, garantePorta: async () => 1, env: {}, correr: () => ({ error: new Error('spawn docker ENOENT') }) });
  assert.match(ausente.problemas[0], /ENOENT/);
});

test('o compose do perfil: 300 ligações, tmpfs e nenhum volume', () => {
  const c = readFileSync(COMPOSE, 'utf8');
  assert.match(c, /max_connections=300/);
  assert.match(c, /tmpfs:\s*\n\s*- \/var\/lib\/postgresql\/data/);
  assert.doesNotMatch(c, /^\s*volumes:/m);
});

// o gancho e o preflight do perfil juntos: o ambiente que o gancho devolve, com o `env` do manifesto modelo, passa no `avalia` do preflight (o
// contentor próprio, a URL de testes, a flag LIVE desligada); o utilizador da URL é o do compose (o psql do max_connections entra com ele)
test('o env do gancho + o do manifesto modelo passam no preflight do perfil; o utilizador da URL é o do compose', async () => {
  const { avalia, MIN_LIGACOES } = await import('../preflight.mjs');
  const manifesto = JSON.parse(readFileSync(new URL('../suites.json', import.meta.url), 'utf8'));
  const r = await ambiente({ projeto: 'app-teste-p19', estado: ESTADO, garantePorta: async () => 54400, env: {}, correr: () => ({ status: 0 }) });
  const env = { ...manifesto.env, ...r.env, E2E_DB: 'e2e_0a0b0c0d' };
  for (const k of manifesto.ambiente) assert.ok(env[k], `${k} em falta no ambiente`);
  assert.deepEqual(avalia({ env, maxLigacoes: MIN_LIGACOES, temNodeModules: true }), []);
  assert.match(avalia({ env: { ...env, FORGE_LIVE: '1' }, maxLigacoes: MIN_LIGACOES, temNodeModules: true }).join('\n'), /FORGE_LIVE ligado/);
  assert.equal(new URL(r.env.FORGE_TEST_DATABASE_URL).username, /POSTGRES_USER: (\w+)/.exec(readFileSync(COMPOSE, 'utf8'))[1]);
});

// o prefixo do E2E segue o FORGE_TEST_PREFIXO quando este existe: o banco que o e2e-servidor.mjs cria (<prefixo>_e2e_<hex>) passa no preflight
test('FORGE_E2E_PREFIXO segue o FORGE_TEST_PREFIXO (sem os _ do fim); o explícito ganha; sem nenhum, e2e_', async () => {
  const { avalia, prefixoDoE2e, MIN_LIGACOES } = await import('../preflight.mjs');
  assert.equal(prefixoDoE2e({}), 'e2e_');
  assert.equal(prefixoDoE2e({ FORGE_TEST_PREFIXO: 'dev_x_' }), 'dev_x_e2e_');
  assert.equal(prefixoDoE2e({ FORGE_TEST_PREFIXO: 'dev_x' }), 'dev_x_e2e_');
  assert.equal(prefixoDoE2e({ FORGE_TEST_PREFIXO: 'dev_x_', FORGE_E2E_PREFIXO: 'outro_' }), 'outro_');
  const base = { FORGE_TEST_CONTAINER: 'c', FORGE_TEST_DATABASE_URL: 'postgresql://forge:s@127.0.0.1:1/forge_teste' };
  const ok = (env) => avalia({ env: { ...base, ...env }, maxLigacoes: MIN_LIGACOES, temNodeModules: true });
  assert.deepEqual(ok({ FORGE_TEST_PREFIXO: 'dev_x_', E2E_DB: 'dev_x_e2e_0a0b0c0d' }), []);
  assert.match(ok({ FORGE_TEST_PREFIXO: 'dev_x_', E2E_DB: 'e2e_0a0b0c0d' }).join('\n'), /não começa por dev_x_e2e_/);
  assert.deepEqual(ok({ E2E_DB: 'e2e_0a0b0c0d' }), []);
});
