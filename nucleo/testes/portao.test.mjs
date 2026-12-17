// P19b (ADR-0020): as regras do núcleo do portão sem linguagem. A base (docker/compose, as pastas de teste) fica no núcleo; os comandos destrutivos
// de uma stack e os ficheiros de teste da regra do `fix` vêm do campo `portao_dados` dos perfis instalados. Oráculo: os mesmos comandos e commits
// com e sem o perfil de teste (fixtures/perfil-de-teste/perfil.json, os padrões de antes tal e qual), um perfil instalado de verdade numa pasta
// temporária, e um perfil partido que barra em vez de deixar passar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avalia } from '../portao/portao.mjs';
import { fixSemChecagem } from '../portao/regras/nucleo.mjs';
import { compilaPortaoDados, lerDadosDosPerfis, nomesDosPerfis } from '../portao/fasquias.mjs';
import { DADOS_DE_TESTE, instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

const nomes = (c, opcoes = {}) => avalia({ tool_name: 'Bash', tool_input: { command: c }, cwd: tmpdir() }, { raiz: tmpdir(), ...opcoes }).map((x) => x.nome);
const DA_STACK = ['npx prisma migrate reset --force', 'prisma db push --accept-data-loss', 'pnpm db:reset', 'npm run db:push --force-reset', 'bash -c "yarn db:reset"'];

test('apagar-dados: a base (docker/compose) barra sem perfil; os comandos destrutivos da stack só com o perfil que os declara', () => {
  for (const c of ['docker compose down -v', 'docker volume rm x', 'docker volume prune -f']) {
    assert.deepEqual(nomes(c, { dados: { portao_dados: [] } }), ['apagar-dados'], c);
    assert.deepEqual(nomes(c, { dados: DADOS_DE_TESTE }), ['apagar-dados'], c);
  }
  for (const c of DA_STACK) {
    assert.deepEqual(nomes(c, { dados: { portao_dados: [] } }), [], `sem perfil, o núcleo não conhece a ferramenta: ${c}`);
    assert.deepEqual(nomes(c, { dados: DADOS_DE_TESTE }), ['apagar-dados'], c);
  }
  for (const c of ['npx prisma migrate deploy', 'pnpm db:push', 'docker compose down', 'echo "pnpm db:reset"']) assert.deepEqual(nomes(c, { dados: DADOS_DE_TESTE }), [], c);
});

test('apagar-dados: a mensagem não nomeia nenhuma ferramenta de stack e mantém o prefixo', () => {
  const msg = avalia({ tool_name: 'Bash', tool_input: { command: 'pnpm db:reset' }, cwd: tmpdir() }, { raiz: tmpdir(), dados: DADOS_DE_TESTE })[0].msg;
  assert.match(msg, /^portão: não apague bancos nem volumes/);
  assert.doesNotMatch(msg, /prisma|pnpm|npm|yarn|bun/i);
});

test('o perfil instalado (forge/perfis/<perfil_stack>/perfil.json) é lido do projeto; um perfil partido barra (não correu conta como falha)', (t) => {
  const raiz = mkdtempSync(join(tmpdir(), 'fv2-portao-dados-')); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const ve = (c) => avalia({ tool_name: 'Bash', tool_input: { command: c }, cwd: raiz }, { raiz }).map((x) => x.nome);
  assert.deepEqual(ve('pnpm db:reset'), [], 'sem perfil instalado');
  instalaPerfilDeTeste(raiz);
  assert.deepEqual(ve('pnpm db:reset'), ['apagar-dados']);
  assert.deepEqual(ve('ls'), []);
  writeFileSync(join(raiz, 'forge', 'perfis', 'perfil-de-teste', 'perfil.json'), JSON.stringify({ versao: 1, nome: 'perfil-de-teste', suites: 's.json', mapa: 'm.json', portao_dados: { apagar_dados: ['(sem fecho'] } }));
  const r = avalia({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: raiz }, { raiz });
  assert.deepEqual(r.map((x) => x.nome), ['apagar-dados']);
  assert.match(r[0].msg, /a regra apagar-dados não correu \(perfil perfil-de-teste: portao_dados\.apagar_dados\[0\] não é uma expressão regular válida/);
  mkdirSync(join(raiz, 'forge', 'perfis', 'outro'), { recursive: true });
  writeFileSync(join(raiz, 'forge', 'perfis', 'outro', 'perfil.json'), '{ partido');
  assert.throws(() => lerDadosDosPerfis(raiz, 'outro'), /perfil outro: perfil\.json não é JSON/);
});

test('fix-sem-checagem: os ficheiros de teste da stack vêm do perfil; a base conhece as pastas de teste e os testes do Node', () => {
  const existe = () => false, fix = (ficheiros, teste) => fixSemChecagem({ assunto: 'fix(x): y', ficheiros, corpo: '', existe, teste });
  const T = compilaPortaoDados(DADOS_DE_TESTE.portao_dados).ficheiros_teste;
  for (const f of ['tests/test_a.py', 'web/e2e/a.spec.ts', 'nucleo/testes/a.test.mjs', 'forge/motor/preflight-testes.mjs']) assert.equal(fix([f]), null, f);
  for (const f of ['web/src/a.spec.ts', 'web/eslint.config.js']) {
    assert.match(fix([f]), /não toca/, `sem perfil: ${f}`);
    assert.equal(fix([f], T), null, `com o perfil de teste: ${f}`);
  }
});

test('nomesDosPerfis: o perfil_stack em texto ou em lista ({ perfil, pasta, variante }); um nome que não é de pasta fica de fora', () => {
  assert.deepEqual(nomesDosPerfis('web-x'), ['web-x']);
  assert.deepEqual(nomesDosPerfis([{ perfil: 'a', pasta: 'api' }, { perfil: 'b', pasta: 'web' }]), ['a', 'b']);
  assert.deepEqual(nomesDosPerfis(['../fora', null, 'a/b', 'Maiusculas']), []);
  assert.deepEqual(nomesDosPerfis(undefined), []);
});
