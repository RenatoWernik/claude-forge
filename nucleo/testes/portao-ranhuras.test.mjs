// As ranhuras do motor do portão para os pacotes que ainda não chegaram (critério 3 do P07): cada uma com um falso, e as regras do perfil de stack
// carregadas pelo campo `portao` do perfil.json. P08: achados (regra 9 do projeto anterior), fasquias dos lotes (#611) e floor-guard (regra 10), que barram quando
// não conseguem ler; P09: segredos de teste (regra 6), que deixa passar em erro; P19: o perfil (regras 1 e 2 do projeto anterior e o #483).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RANHURAS, avalia, carregaPerfil, decide } from '../portao/portao.mjs';

const push = (opcoes) => decide({ tool_name: 'Bash', tool_input: { command: 'git push origin HEAD:main' }, cwd: tmpdir() }, opcoes);

test('as ranhuras registadas e o pacote dono de cada uma', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(RANHURAS).map(([n, r]) => [n, [r.pacote, !!r.bloqueiaEmErro]])), {
    perfil: ['P19', false], achados: ['P08', true], 'fasquias-dos-lotes': ['P08', true], 'risco-push': ['B2', true], 'segredos-de-teste': ['P09', false], 'floor-guard': ['P08', true],
  });
});

// P08/P09: as ranhuras do P08 e a do P09 estão ligadas ao código real (que não se aplica fora de um repositório: o tmpdir); a do perfil continua vazia.
test('fora de um repositório as ranhuras não barram; com um falso, o falso corre só no git push e a mensagem dele barra', () => {
  assert.equal(push({}), null);
  for (const nome of ['achados', 'fasquias-dos-lotes', 'risco-push', 'segredos-de-teste', 'floor-guard']) {
    let chamadas = 0;
    const falso = { testaTudo: (cmd, ctx) => { chamadas++; assert.equal(typeof ctx.git, 'function'); return `lote-x sem ${nome}`; }, msg: (det) => `falso ${nome}: ${det}` };
    assert.equal(decide({ tool_name: 'Bash', tool_input: { command: 'ls' } }, { ranhuras: { [nome]: falso } }), null, nome);
    assert.equal(chamadas, 0, `${nome} correu fora do push`);
    assert.equal(push({ ranhuras: { [nome]: falso } }), `falso ${nome}: lote-x sem ${nome}`);
    assert.equal(chamadas, 1, nome);
  }
});

test('uma ranhura que rebenta: as do P08 barram («não correu conta como falha»), a do P09 deixa passar', () => {
  const rebenta = { testaTudo: () => { throw new Error('gh: sem rede'); }, msg: 'x' };
  for (const nome of ['achados', 'fasquias-dos-lotes', 'risco-push', 'floor-guard']) assert.match(push({ ranhuras: { [nome]: rebenta } }) ?? '', new RegExp(`a regra ${nome} não correu \\(gh: sem rede\\)`), nome);
  assert.equal(push({ ranhuras: { 'segredos-de-teste': rebenta } }), null);
});

test('a ordem do projeto anterior: as regras do perfil antes dos volumes; várias que barram vêm todas na mensagem', () => {
  const perfil = [{ nome: 'docker-run-pg', testa: (s) => /^docker\s+run\b.*\bpostgres\b/i.test(s), msg: 'perfil: crie o banco de testes pelo compose' }];
  const c = 'docker run -d postgres:17; docker volume rm x';
  assert.deepEqual(avalia({ tool_name: 'Bash', tool_input: { command: c } }, { perfil }).map((x) => x.nome), ['docker-run-pg', 'apagar-dados']);
  assert.match(decide({ tool_name: 'Bash', tool_input: { command: c } }, { perfil }), /^perfil: crie o banco[\s\S]*\n\nportão: não apague bancos nem volumes/);
  assert.equal(decide({ tool_name: 'Bash', tool_input: { command: 'echo "docker run postgres"' } }, { perfil }), null);
});

test('carregaPerfil: o módulo do campo `portao` do perfil.json; sem perfil, sem ficheiro ou sem o campo, nenhuma; caminho fora da pasta ou sem REGRAS, erro', async (t) => {
  const raiz = mkdtempSync(join(tmpdir(), 'fv2-perfil-')); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const pasta = join(raiz, 'forge', 'perfis', 'falso');
  const perfil = (extra) => writeFileSync(join(pasta, 'perfil.json'), JSON.stringify({ versao: 1, nome: 'falso', suites: 's.json', mapa: 'm.json', ...extra }));
  const config = { prefixoLote: 'lote-', orquestrador: 'orquestrador', perfil: 'falso' };
  assert.deepEqual(await carregaPerfil(raiz, { ...config, perfil: null }), []);
  assert.deepEqual(await carregaPerfil(raiz, config), []);
  mkdirSync(pasta, { recursive: true });
  perfil({});
  assert.deepEqual(await carregaPerfil(raiz, config), []);
  writeFileSync(join(pasta, 'portao.mjs'), "export const REGRAS = [{ nome: 'docker-run-pg', testa: (s) => s.startsWith('docker run'), msg: 'use o compose' }];\n");
  perfil({ portao: 'portao.mjs' });
  const regras = await carregaPerfil(raiz, config);
  assert.deepEqual(regras.map((r) => r.nome), ['docker-run-pg']);
  assert.equal(decide({ tool_name: 'Bash', tool_input: { command: 'docker run x' } }, { perfil: regras }), 'use o compose');
  perfil({ portao: '../fora.mjs' });
  await assert.rejects(carregaPerfil(raiz, config), /relativo à pasta do perfil/);
  writeFileSync(join(pasta, 'vazio.mjs'), 'export const OUTRA = 1;\n');
  perfil({ portao: 'vazio.mjs' });
  await assert.rejects(carregaPerfil(raiz, config), /não exporta REGRAS/);
});
