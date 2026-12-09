// A lista fechada dos ganchos (P19c, ADR-0020 decisão 2): só estes campos podem apontar para um módulo; um campo de módulo fora dela é erro
// no esquema do perfil, na validação do manifesto do executor e na do mapa das afetadas. Oráculo: os casos abaixo (campos da lista, campos
// fora, e as formas que nunca são um módulo: globs, textos com espaços, elementos de listas).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GANCHOS, exigirGanchos, modulosForaDosGanchos } from '../ganchos.mjs';
import { ErroConfig, validarPerfilStack } from '../config.mjs';
import { lerMapa } from '../motor/afetadas.mjs';
import * as k from './apoio/executor-real.mjs';
import { limpo, registaRaiz } from './apoio/motor-robustez.mjs';

const MINIMO = { versao: 1, nome: 'teste', suites: 'suites.json', mapa: 'mapa-suites.json' };

test('a lista fechada: perfil, manifesto e mapa', () => {
  assert.deepEqual(GANCHOS.perfil, ['instalador_deps', 'preflight', 'ambiente.gancho', 'portao', 'entrada_fila', 'check_ticket', 'e2e.servidor', 'formatos.*.isolar']);
  assert.deepEqual(GANCHOS.manifesto, ['repetidor', 'flaky']);
  assert.deepEqual(GANCHOS.mapa, ['seletor']);
  assert.ok(Object.isFrozen(GANCHOS) && Object.isFrozen(GANCHOS.perfil));
});

test('os campos da lista podem ser módulos; os de fora não; globs, textos com espaços e elementos de listas nunca contam', () => {
  const perfil = {
    ...MINIMO, portao: 'portao.mjs', preflight: 'preflight.mjs', instalador_deps: 'i.mjs', check_ticket: 'c.mjs', entrada_fila: 'e.mjs',
    ambiente: { gancho: 'a.mjs' }, e2e: { servidor: 's.mjs', comando: 'corre e2e.mjs' }, formatos: { x: { isolar: 'isolar.mjs' }, y: { isolar: 'outro.cjs' } },
    partilhados: ['**/*.mjs', 'x.mjs'], windows_sensivel: [{ glob: '**/*.js', motivo: 'm' }],
  };
  assert.deepEqual(modulosForaDosGanchos(perfil, 'perfil'), []);
  assert.deepEqual(modulosForaDosGanchos({ ...MINIMO, comandos: { v: { testar: 'corre.mjs' } }, extra: { modulo: 'x.cjs' }, e2e: { comando: 'e.js' } }, 'perfil'),
    ['comandos.v.testar', 'e2e.comando', 'extra.modulo']);
  assert.deepEqual(modulosForaDosGanchos({ formatos: { x: { relatorio: 'r.mjs' } } }, 'perfil'), ['formatos.x.relatorio']);
  const manifesto = { versao: 1, repetidor: 'forge/perfis/p/rep.mjs', flaky: 'f.mjs', suites: [{ nome: 'a', comando: ['node', 'x.mjs'] }, { nome: 'b', comando: 'node x.mjs', leitor: 'l.mjs' }] };
  assert.deepEqual(modulosForaDosGanchos(manifesto, 'manifesto'), ['suites.1.leitor']);
  assert.deepEqual(modulosForaDosGanchos({ seletor: 's.mjs', grupos: { a: { raiz: 'a', modulo: 'm.mjs' } }, catalogos: [{ ficheiros: ['**/*.mjs'], leitores: ['x.mjs'] }] }, 'mapa'), ['grupos.a.modulo']);
  assert.deepEqual(modulosForaDosGanchos({ seletor: 's.mjs' }, 'manifesto'), ['seletor'], 'o seletor só vale no mapa');
  assert.throws(() => modulosForaDosGanchos({}, 'outro'), /tipo desconhecido/);
});

test('exigirGanchos: a mensagem diz o ficheiro, o campo e a lista', () => {
  assert.doesNotThrow(() => exigirGanchos({ flaky: 'f.mjs' }, 'manifesto', 'suites.json'));
  assert.throws(() => exigirGanchos({ x: 'y.mjs' }, 'manifesto', 'suites.json'), (e) => /^suites\.json: x aponta para um módulo fora da lista fechada dos ganchos \(repetidor, flaky\)\. Correção: /.test(e.message));
});

test('o esquema do perfil recusa um campo de módulo fora da lista, com a correção', () => {
  assert.doesNotThrow(() => validarPerfilStack({ ...MINIMO, formatos: { x: { isolar: 'isolar.mjs' } } }));
  assert.throws(() => validarPerfilStack({ ...MINIMO, comandos: { v: { testar: 'corre.mjs' } } }),
    (e) => e instanceof ErroConfig && /perfil\.json: comandos\.v\.testar aponta para um módulo fora da lista fechada dos ganchos/.test(e.message));
});

test('o mapa das afetadas recusa um campo de módulo fora da lista', () => {
  const d = mkdtempSync(join(tmpdir(), 'forge-ganchos-'));
  try {
    writeFileSync(join(d, 'bom.json'), JSON.stringify({ versao: 2, grupos: { a: { raiz: 'a' } }, seletor: 's.mjs' }));
    writeFileSync(join(d, 'mau.json'), JSON.stringify({ versao: 2, grupos: { a: { raiz: 'a', leitor: 'l.mjs' } } }));
    assert.equal(lerMapa(d, 'bom.json').seletor, 's.mjs');
    assert.throws(() => lerMapa(d, 'mau.json'), /mau\.json: grupos\.a\.leitor aponta para um módulo fora da lista fechada dos ganchos \(seletor\)/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('o manifesto do executor recusa um campo de módulo fora da lista (saída 2, com o campo)', limpo(async () => {
  const bloco = { nome: 'bloco', tipo: 'comando', limite_s: 60, comando: ['node', '-e', '0'], leitor: 'l.mjs' };
  const raiz = registaRaiz(k.repo('gancho-fora', { 'forge/suites.json': k.manifesto([bloco]) }));
  const p = k.lancaExecutor(raiz, k.ambiente({}));
  assert.equal(await p.fim, 2);
  assert.match(p.saida, /suites\.json: suites\.0\.leitor aponta para um módulo fora da lista fechada dos ganchos/);
}));
