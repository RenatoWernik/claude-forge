// #566 do projeto anterior (A3 do fecho do lote-checagens): um hook instalado tem de existir e ser igual à fonte versionada.
// Caso de origem: o #508 do projeto anterior acrescentou um hook ao SubagentStop cuja cópia nunca foi instalada; o hook falhava em cada fim de subagente e nunca atuava.
// P09: porte do testes/hooks-instalados.test.mjs dos scripts do projeto anterior (versão anterior). No projeto anterior os hooks eram os do .claude/settings.json com cópia numa pasta
// da máquina; os do Forge que este pacote entrega são os do git: os modelos em modelos/.githooks/ chamam `"$raiz/forge/<x>"`, que o forge init copia do
// nucleo/<x>. Os mesmos testes, sobre esse par: cada chamada tem uma fonte versionada, o pre-commit está ligado ao verificador, e uma cópia instalada
// em falta ou diferente da fonte é apanhada (em vez de «só no PC», num projeto temporário). Os hooks do .claude/settings.json: equivalente no P21.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODELOS = join(raiz, 'modelos', '.githooks');

// os caminhos `forge/...` que um hook do git chama (`"$raiz/forge/x.mjs"`)
export function hooksInstalados(texto) {
  return [...new Set([...texto.matchAll(/\$raiz\/(forge\/[\w./-]+)/g)].map((m) => m[1]))];
}
export const fonteDe = (caminho, existe = existsSync) => { const f = join(raiz, 'nucleo', caminho.replace(/^forge\//, '')); return existe(f) ? f : undefined; };
// num projeto instalado: as chamadas cuja cópia falta ou difere da fonte
export const copiasErradas = (projeto, caminhos) => caminhos.filter((c) => !existsSync(join(projeto, c)) || readFileSync(join(projeto, c), 'utf8') !== readFileSync(fonteDe(c), 'utf8'));

const hooks = readdirSync(MODELOS).map((n) => [n, readFileSync(join(MODELOS, n), 'utf8')]);
const chamadas = hooks.flatMap(([, t]) => hooksInstalados(t));

test('cada hook do git em modelos/.githooks chama só ficheiros com fonte versionada em nucleo/', () => {
  assert.ok(chamadas.length >= 1);
  for (const c of chamadas) assert.ok(fonteDe(c), `${c}: sem fonte em nucleo/`);
});

test('o pre-commit está ligado ao verificador de segredos de teste', () => {
  const pc = hooks.find(([n]) => n === 'pre-commit');
  assert.ok(pc, 'falta modelos/.githooks/pre-commit');
  assert.deepEqual(hooksInstalados(pc[1]), ['forge/hooks-git/segredos-no-commit.mjs']);
});

test('num projeto instalado: a cópia de cada ficheiro chamado existe e é igual à fonte; falta ou diferença é apanhada', () => {
  const p = mkdtempSync(join(tmpdir(), 'hooks-instalados-'));
  try {
    for (const c of chamadas) { mkdirSync(dirname(join(p, c)), { recursive: true }); copyFileSync(fonteDe(c), join(p, c)); }
    assert.deepEqual(copiasErradas(p, chamadas), []);
    writeFileSync(join(p, chamadas[0]), '// cópia antiga\n');
    assert.deepEqual(copiasErradas(p, chamadas), [chamadas[0]]);
    rmSync(join(p, chamadas[0]));
    assert.deepEqual(copiasErradas(p, chamadas), [chamadas[0]]);
  } finally { rmSync(p, { recursive: true, force: true }); }
});

test('o detetor apanha um hook sem fonte (caso sintético: um hook que chama um ficheiro que ainda não existe no nucleo/)', () => {
  const t = '#!/bin/sh\nexec node "$raiz/forge/hooks-git/inventado.mjs"\n';
  assert.deepEqual(hooksInstalados(t), ['forge/hooks-git/inventado.mjs']);
  assert.equal(fonteDe('forge/hooks-git/inventado.mjs'), undefined);
});
