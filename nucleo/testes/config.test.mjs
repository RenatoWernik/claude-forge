// Testes da configuração do projeto (forge.config.json) e do validador de esquemas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErroConfig, lerConfig, main, validarConfig } from '../config.mjs';
import { validar } from '../esquema.mjs';

const MINIMA = { versao: 1, projeto: { nome: 'loja-online' }, perfil_stack: 'web-python-ts' };
const comCampo = (extra) => ({ ...structuredClone(MINIMA), ...extra });
const ABSOLUTO_WIN = 'C' + ':' + '\\' + 'x' + '\\suites.json';

test('a configuração mínima valida e recebe os padrões', () => {
  const c = validarConfig(structuredClone(MINIMA));
  assert.equal(c.modo, 'lotes');
  assert.deepEqual(c.ramos, { principal: 'main', prefixo_lote: 'lote-' });
  assert.deepEqual(c.manifesto, { suites: 'forge/suites.json', mapa: 'forge/mapa-suites.json', falhas: 'forge/falhas-conhecidas.json', windows_sensivel: 'forge/windows-sensivel.json' });
  assert.equal(c.compose.prefixo, 'loja-online', 'sem prefixo, o do compose é o nome do projeto');
  assert.equal(c.orquestrador.nome, 'orquestrador');
  assert.deepEqual(c.modelos, {});
  assert.deepEqual(c.prompts, []);
});

test('valores dados ganham aos padrões', () => {
  const c = validarConfig(comCampo({ modo: 'direto', compose: { prefixo: 'loja' }, ramos: { principal: 'trunk' }, prompts: ['app/prompts/**'] }));
  assert.equal(c.modo, 'direto');
  assert.equal(c.compose.prefixo, 'loja');
  assert.deepEqual(c.ramos, { principal: 'trunk', prefixo_lote: 'lote-' });
});

// Corpus de inválidas: [configuração, campo esperado no erro].
const INVALIDAS = [
  [{ projeto: { nome: 'a' }, perfil_stack: 'x' }, 'versao'],
  [comCampo({ versao: 2 }), 'versao'],
  [comCampo({ projeto: { nome: 'Loja Online' } }), 'projeto.nome'],
  [comCampo({ projeto: {} }), 'projeto.nome'],
  [{ versao: 1, projeto: { nome: 'a' } }, 'perfil_stack'],
  [comCampo({ modo: 'rapido' }), 'modo'],
  [comCampo({ manifesto: { suites: '/abs/suites.json' } }), 'manifesto.suites'],
  [comCampo({ manifesto: { suites: ABSOLUTO_WIN } }), 'manifesto.suites'],
  [comCampo({ manifesto: { mapa: '../fora/mapa.json' } }), 'manifesto.mapa'],
  [comCampo({ manifesto: { mapa: 'forge/mapa.yaml' } }), 'manifesto.mapa'],
  [comCampo({ compose: { prefixo: 'Com_Maiusculas' } }), 'compose.prefixo'],
  [comCampo({ ramos: { prefixo_lote: 'lote' } }), 'ramos.prefixo_lote'],
  [comCampo({ modelos: { implementador: '' } }), 'modelos.implementador'],
  [comCampo({ modelos: { tester: 'x' } }), 'modelos.tester'],
  [comCampo({ prompts: ['a/**', 'a/**'] }), 'prompts'],
  [comCampo({ prompts: ['../x/**'] }), 'prompts[0]'],
  [comCampo({ perfil: 'x' }), 'perfil'],
];

test('cada configuração inválida dá erro com o campo, o problema e a correção', () => {
  for (const [config, campo] of INVALIDAS) {
    assert.throws(
      () => validarConfig(config),
      (e) => e instanceof ErroConfig && e.message.includes(`forge.config.json: ${campo}: `) && /Correção: \S/.test(e.message),
      `${campo}: ${JSON.stringify(config)}`,
    );
  }
});

test('lerConfig: ficheiro em falta, JSON partido, BOM e CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fv2-config-'));
  try {
    assert.throws(() => lerConfig(dir), /em falta .*Correção: corra forge init/);
    writeFileSync(join(dir, 'forge.config.json'), '{ "versao": 1, }');
    assert.throws(() => lerConfig(dir), /não é JSON válido/);
    writeFileSync(join(dir, 'forge.config.json'), '﻿' + JSON.stringify(MINIMA));
    assert.equal(lerConfig(dir).projeto.nome, 'loja-online', 'o BOM do PowerShell não parte a leitura');
    let out = '';
    assert.equal(main(['--raiz', dir], { escrever: (t) => (out += t), erro: () => {} }), 0);
    assert.equal(JSON.parse(out).modo, 'lotes');
    writeFileSync(join(dir, 'forge.config.json'), JSON.stringify(comCampo({ modo: 'x' })));
    let err = '';
    assert.equal(main(['--raiz', dir], { escrever: () => {}, erro: (t) => (err += t) }), 1);
    assert.match(err, /modo: devia ser um de/);
    assert.equal(main(['--x'], { escrever: () => {}, erro: () => {} }), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('o validador recusa palavras de esquema que não conhece (nunca as ignora)', () => {
  assert.throws(() => validar({ type: 'string', format: 'email' }, 'x'), /palavra não suportada «format»/);
  assert.deepEqual(validar({ type: ['integer', 'null'], minimum: 1 }, null), []);
  assert.equal(validar({ type: 'integer' }, 1.5).length, 1);
  assert.deepEqual(validar({ type: 'number' }, 1), []);
});

// P19c-2 (ADR-0020, decisão 5): o perfil_stack em texto (como sempre) ou em lista [{ perfil, pasta, variante }], um perfil por pasta
test('P19c-2: perfil_stack em lista valida; o texto continua igual', () => {
  assert.equal(validarConfig(comCampo({ perfil_stack: 'go' })).perfil_stack, 'go');
  const lista = [{ perfil: 'go', pasta: 'api', variante: 'go' }, { perfil: 'node-ts', pasta: 'web', variante: 'npm' }, { perfil: 'node-ts', pasta: 'admin' }, { perfil: 'python', pasta: '.' }];
  assert.deepEqual(validarConfig(comCampo({ perfil_stack: lista })).perfil_stack, lista);
});

test('P19c-2: perfil_stack em lista mal formada é recusada, com o campo e a correção', () => {
  for (const [ps, re] of [
    [[], /perfil_stack: tem menos de 1 elementos/],
    [[{ perfil: 'go' }], /perfil_stack\[0\]\.pasta: em falta/],
    [[{ perfil: 'Go', pasta: 'api' }], /perfil_stack\[0\]\.perfil: não segue o padrão/],
    [[{ perfil: 'go', pasta: '../fora' }], /perfil_stack\[0\]\.pasta: não segue o padrão/],
    [[{ perfil: 'go', pasta: '/abs' }], /perfil_stack\[0\]\.pasta: não segue o padrão/],
    [[{ perfil: 'go', pasta: 'api/' }], /perfil_stack\[0\]\.pasta: não segue o padrão/],
    [[{ perfil: 'go', pasta: 'api', outro: 1 }], /perfil_stack\[0\]\.outro: não é um campo conhecido/],
    [[{ perfil: 'go', pasta: 'api' }, { perfil: 'node-ts', pasta: 'api' }], /perfil_stack: a pasta «api» aparece 2 vezes/],
    [[{ perfil: 'go', pasta: '.' }, { perfil: 'go', pasta: 'svc/a' }], /perfil_stack: o perfil «go» em «svc\/a» está dentro de «\.», do mesmo perfil\. Correção: /],
    [[{ perfil: 'node-ts', pasta: 'web' }, { perfil: 'node-ts', pasta: 'web/pkg' }], /o perfil «node-ts» em «web\/pkg» está dentro de «web»/],
  ]) {
    assert.throws(() => validarConfig(comCampo({ perfil_stack: ps })), (e) => e instanceof ErroConfig && re.test(e.message), String(re));
  }
  // pastas irmãs do mesmo perfil, e perfis diferentes aninhados, são válidos
  assert.doesNotThrow(() => validarConfig(comCampo({ perfil_stack: [{ perfil: 'node-ts', pasta: 'web' }, { perfil: 'node-ts', pasta: 'webx' }, { perfil: 'go', pasta: 'web/api' }] })));
});
