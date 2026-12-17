// O texto de uso do CLI e o que os parsers aceitam (achados da revisão do README, 2.0.3).
// Oráculo 1 (uso ⇔ parser, por subcomando): para cada opção candidata (as dos textos de uso e as literais '--x' das fontes do CLI), o parser
//   do subcomando aceita-a se e só se o texto de uso desse subcomando a nomeia. Textos de uso: o USO do bin/forge.mjs, o do bin/aterrar.mjs, o
//   do forge memoria e o bloco «Pelo CLI» do README. Casos de origem: `doctor --catalogo` no uso e recusado (saída 2); `aterrar --nome`
//   aceite e fora do uso do bin/forge.mjs.
// Oráculo 2 (comandos citados): cada `forge <palavra>` nas fontes do CLI e do núcleo (fora dos testes) é um comando do bin/forge.mjs, salvo a
//   lista fechada NAO_COMANDOS (cada entrada com o sítio). Caso de origem: a correção «use forge update» (antes de implementar o comando).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { USO as USO_FORGE, lerOpcoes as opcoesForge, main } from '../../bin/forge.mjs';
import { USO as USO_ATERRAR, lerOpcoes as opcoesAterrar } from '../../bin/aterrar.mjs';
import { USO as USO_MEMORIA, lerOpcoes as opcoesMemoria } from '../memoria/memoria.mjs';
import { lerArgs as argsFila } from '../motor/fila.mjs';
import { lerArgs as argsPreEntrega } from '../motor/pre-entrega.mjs';
import { COMANDOS, RAIZ } from './apoio/oraculos-de-texto.mjs';

const ler = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');

// texto de uso → { comando: Set(opções) } (um segmento por «forge[.mjs] <comando>»; as opções são os --x do segmento)
function usoPorComando(texto) {
  const r = {};
  for (const seg of texto.split(/\r?\n|\s\|\s/)) {
    const m = seg.match(/\bforge(?:\.mjs)? ([a-z][\w-]*)(.*)$/);
    if (!m) continue;
    const s = (r[m[1]] ??= new Set());
    for (const o of m[2].matchAll(/--[a-z][a-z-]*/g)) s.add(o[0]);
  }
  return r;
}
const README_CLI = ler('README.md').split(/\r?\n/).filter((l) => l.startsWith('node bin/forge.mjs ')).join('\n');

const TMP = mkdtempSync(join(tmpdir(), 'fv2-cli-uso-'));
test.after(() => rmSync(TMP, { recursive: true, force: true }));
// o parser de cada subcomando: aceita os argumentos que vêm depois da pasta?
const ACEITA = {
  update: (args) => main(['update', TMP, ...args], { escrever: () => {}, erro: () => {} }) !== 2,
  init: (args) => opcoesForge('init', args).mau === undefined,
  doctor: (args) => opcoesForge('doctor', args).mau === undefined,
  aterrar: (args) => opcoesAterrar(args).mau === undefined,
  memoria: (args) => opcoesMemoria(args) !== null,
  // o sync-hooks só aceita a pasta: com uma opção, o main sai 2 antes de correr o que quer que seja
  'sync-hooks': (args) => main(['sync-hooks', TMP, ...args], { escrever: () => {}, erro: () => {} }) !== 2,
  // v2.1.0: a fila aceita a opção se um dos seus subcomandos a aceita; a pré-entrega, depois do ramo e do lote
  fila: (args) => [['poe', 'r', 'l'], ['corre'], ['estado']].some((c) => argsFila([...c, ...args]) !== null),
  'pre-entrega': (args) => argsPreEntrega(['r', 'l', ...args]) !== null,
};
const VALOR = { '--pronto-para': 'testar', '--perfil': 'rascunho', '--modelo': 'merge=m1', '--intervalo': '30' };
const aceita = (comando, opcao) => ACEITA[comando]([opcao]) || ACEITA[comando]([opcao, VALOR[opcao] ?? 'x']);

const FONTES_CLI = [['bin', 'forge.mjs'], ['bin', 'aterrar.mjs'], ['nucleo', 'memoria', 'memoria.mjs']];
const USOS = [['bin/forge.mjs (USO)', USO_FORGE], ['bin/aterrar.mjs (USO)', USO_ATERRAR], ['forge memoria (USO)', USO_MEMORIA], ['README.md («Pelo CLI»)', README_CLI]];
const CANDIDATAS = [...new Set([
  ...USOS.flatMap(([, t]) => [...t.matchAll(/--[a-z][a-z-]*/g)].map((m) => m[0])),
  ...FONTES_CLI.flatMap((f) => [...ler(...f).matchAll(/'(--[a-z][a-z-]*)'/g)].map((m) => m[1])),
  '--plano', '--aplicar', '--raiz', // as do parseArgs do forge memoria (chaves sem os traços na fonte)
])].sort();

test('oráculo 1: em cada texto de uso, cada subcomando nomeia exatamente as opções que o parser dele aceita', () => {
  assert.deepEqual(Object.keys(usoPorComando(USO_FORGE)).sort(), ['aterrar', 'doctor', 'fila', 'init', 'memoria', 'pre-entrega', 'sync-hooks', 'update'], 'o USO do bin/forge.mjs cobre os oito comandos');
  assert.deepEqual(Object.keys(usoPorComando(README_CLI)).sort(), ['aterrar', 'doctor', 'fila', 'init', 'memoria', 'pre-entrega', 'sync-hooks', 'update'], 'o README cobre os oito comandos');
  const problemas = [];
  for (const [onde, texto] of USOS) {
    for (const [comando, nomeadas] of Object.entries(usoPorComando(texto))) {
      for (const o of CANDIDATAS) {
        const a = aceita(comando, o);
        if (a && !nomeadas.has(o)) problemas.push(`${onde}: ${comando} aceita ${o}, que o uso não nomeia`);
        if (!a && nomeadas.has(o)) problemas.push(`${onde}: ${comando} nomeia ${o}, que o parser recusa`);
      }
    }
  }
  assert.deepEqual(problemas, []);
});

test('oráculo 1 morde: uma opção fora do uso e uma do uso que o parser recusa aparecem', () => {
  assert.equal(aceita('aterrar', '--nome'), true);
  assert.equal(aceita('init', '--inventada'), false);
  assert.equal(aceita('memoria', '--raiz'), true);
  assert.equal(aceita('sync-hooks', '--raiz'), false);
  assert.ok(usoPorComando('forge.mjs doctor <pasta> [--catalogo <pasta>] | forge.mjs sync-hooks [<pasta>]').doctor.has('--catalogo'));
  assert.ok(!usoPorComando('forge.mjs doctor <pasta> | forge.mjs sync-hooks [<pasta>] [--catalogo <pasta>]').doctor.has('--catalogo'));
});

// ---- 2. comandos citados ------------------------------------------------------------------------------------------------------------------
// «forge <palavra>» que não é um comando do CLI, cada um com o sítio (lista fechada)
const NAO_COMANDOS = {
  contexto: 'nucleo/continuidade/contexto.mjs: o rótulo do aviso do hook («forge contexto: N % do contexto…»)',
  o: 'nucleo/motor/executor.mjs: prosa num comentário («no `node-test` do forge o skip de âmbito»)',
};
function fontes(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'testes' ? [] : fontes(join(dir, e.name))) : /\.(?:mjs|cjs)$/.test(e.name) ? [join(dir, e.name)] : []));
}
const citados = (texto) => [...texto.matchAll(/(?<![\w./-])forge ([a-z][\w-]*)/g)].map((m) => m[1]);

test('oráculo 2: cada «forge <comando>» das fontes do CLI e do núcleo é um comando do bin/forge.mjs (ou da lista fechada)', () => {
  const problemas = [];
  for (const f of [...fontes(join(RAIZ, 'bin')), ...fontes(join(RAIZ, 'nucleo'))]) {
    for (const c of citados(readFileSync(f, 'utf8'))) if (!COMANDOS.includes(c) && !(c in NAO_COMANDOS)) problemas.push(`${relative(RAIZ, f).split('\\').join('/')}: forge ${c}`);
  }
  assert.deepEqual([...new Set(problemas)], []);
  // não vácuo: o oráculo vê os comandos reais e morde num inventado
  assert.ok(citados(ler('bin', 'forge.mjs')).includes('init'));
  assert.deepEqual(citados('Correção: use forge update; o .forge e o forge/x'), ['update']);
});
