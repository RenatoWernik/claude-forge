// Oráculo da lista de falhas conhecidas (#457, critério 2): «a lista só encolhe». Uma entrada nova sem issue nova reprova; encolher ou ficar igual passa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, problemasDeCrescimento, problemasDeForma } from '../motor/falhas-conhecidas.mjs';

const CAMINHO = 'forge/falhas-conhecidas.json'; // o padrão do forge.config.json

const e = (teste, issue, extra = {}) => ({ teste, motivo: 'm', issue, dono: 'orquestrador', data: '2026-11-30', ...extra });
const lista = (...falhas) => ({ versao: 1, falhas });

test('a forma: teste, motivo, issue #N, dono e data; sem repetidos', () => {
  assert.deepEqual(problemasDeForma(lista(e('a', '#1'), e('b', '#1'))), []);
  assert.match(problemasDeForma(lista(e('a', '#1', { dono: '' })))[0], /cada entrada tem/);
  assert.match(problemasDeForma(lista({ teste: 'a', motivo: 'm', issue: '#1', data: '2026-11-30' }))[0], /dono/);
  assert.match(problemasDeForma(lista(e('a', '1')))[0], /issue é #N/);
  assert.match(problemasDeForma(lista(e('a', '#1', { data: '30/11' })))[0], /data é AAAA-MM-DD/);
  assert.match(problemasDeForma(lista(e('a', '#1'), e('a', '#2')))[0], /teste repetido/);
  assert.match(problemasDeForma({ versao: 2, falhas: [] })[0], /versao 1/);
  const antiga = lista({ teste: 'a', motivo: 'm', issue: '#1', data: '2026-11-30' });
  assert.deepEqual(problemasDeForma(antiga, { exigeDono: false }), [], 'uma lista anterior ao dono lê-se no destino');
});

test('uma entrada acrescentada sem issue nova reprova; com issue nova, a retirada e a lista igual passam', () => {
  const base = lista(e('a', '#441'), e('b', '#441'));
  assert.equal(problemasDeCrescimento(base, lista(e('a', '#441'), e('b', '#441'), e('c', '#441'))).length, 1, 'mais um vermelho na mesma issue');
  assert.equal(problemasDeCrescimento(base, lista(e('a', '#441'), e('b', '#441'), e('c', '#442'), e('d', '#442'))).length, 0, 'issue nova pode ter várias entradas');
  assert.equal(problemasDeCrescimento(base, lista(e('a', '#441'))).length, 0, 'encolher');
  assert.equal(problemasDeCrescimento(base, base).length, 0, 'igual');
  assert.equal(problemasDeCrescimento(base, lista(e('a', '#441'), e('b', '#900'))).length, 0, 'mudar a issue de uma entrada que já existia não é entrada nova');
  assert.equal(problemasDeCrescimento(null, lista(e('a', '#1'))).length, 0, 'sem lista na base, a primeira não cresce nada');
});

test('o script: em dois commits reais, a entrada sem issue nova sai 1, com issue nova sai 0', () => {
  const d = mkdtempSync(join(tmpdir(), 'fc-teste-'));
  try {
    const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
    const escreve = (l) => { mkdirSync(dirname(join(d, CAMINHO)), { recursive: true }); writeFileSync(join(d, CAMINHO), JSON.stringify(l)); };
    g('init', '-q', '-b', 'base');
    writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
    escreve(lista(e('a', '#441')));
    g('add', '-A'); g('commit', '-q', '-m', 'base');
    const corre = () => { const out = []; return { codigo: main(['--raiz', d, '--base', 'base'], (l) => out.push(l)), out: out.join('\n') }; };
    escreve(lista(e('a', '#441'), e('b', '#441')));
    let r = corre();
    assert.equal(r.codigo, 1); assert.match(r.out, /entrada nova sem issue nova.*«b».*#441/);
    escreve(lista(e('a', '#441'), e('b', '#500')));
    r = corre(); assert.equal(r.codigo, 0, r.out);
    escreve(lista());
    r = corre(); assert.equal(r.codigo, 0, r.out);
    assert.equal(main(['--raiz', d, '--base', 'nao-existe'], () => {}), 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('o modelo que o forge init instala está bem formado e vazio', () => {
  const real = JSON.parse(readFileSync(fileURLToPath(new URL('../../modelos/falhas-conhecidas.json', import.meta.url)), 'utf8'));
  assert.deepEqual(problemasDeForma(real), []);
  assert.deepEqual(real.falhas, []);
});

test('o caminho da lista vem do forge.config.json; sem configuração o script sai 2 e diz o que fazer', () => {
  const d = mkdtempSync(join(tmpdir(), 'fc-config-'));
  try {
    const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
    g('init', '-q', '-b', 'main');
    const out = [];
    assert.equal(main(['--raiz', d, '--base', 'HEAD'], (l) => out.push(l)), 2);
    assert.match(out.join('\n'), /forge\.config\.json: em falta/);
    writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', manifesto: { falhas: 'qa/vermelhos.json' } }));
    mkdirSync(join(d, 'qa'));
    writeFileSync(join(d, 'qa', 'vermelhos.json'), JSON.stringify(lista(e('a', '#1'))));
    g('add', '-A'); g('commit', '-q', '-m', 'x');
    const out2 = [];
    assert.equal(main(['--raiz', d, '--base', 'HEAD'], (l) => out2.push(l)), 0, out2.join('\n'));
    assert.match(out2.join('\n'), /1 entrada/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
