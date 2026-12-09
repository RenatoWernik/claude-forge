// O modelo de checkpoint (P03): o bloco ESTADO no topo e os 5 itens da retoma (addyosmani/agent-skills, context-engineering,
// «Restartable Session Boundaries»), e o README que os projetos recebem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODELO = readFileSync(join(RAIZ, 'nucleo', 'continuidade', 'modelo-checkpoint.md'), 'utf8');
const README = readFileSync(join(RAIZ, 'modelos', '.checkpoints', 'README.md'), 'utf8');

const seccoes = (t) => t.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3).trim());

test('o modelo começa pelo bloco ESTADO, com a fase, o próximo passo exato e os processos em segundo plano', () => {
  assert.equal(seccoes(MODELO)[0], 'ESTADO');
  const estado = MODELO.split('## ESTADO')[1].split('\n## ')[0];
  for (const campo of ['Fase:', 'Próximo passo exato:', 'Processos em segundo plano:']) assert.ok(estado.includes(campo), campo);
});

test('o modelo tem os 5 itens da retoma, por esta ordem', () => {
  assert.deepEqual(seccoes(MODELO).slice(1), [
    '1. Âmbito e decisões',
    '2. Estado da tarefa',
    '3. Estado da árvore',
    '4. Verificação',
    '5. Perguntas, riscos e aprovações pendentes',
  ]);
});

test('o README dos projetos aponta para o modelo e para o checkpoint.mjs, e este repositório usa o mesmo README', () => {
  assert.ok(README.includes('forge/continuidade/modelo-checkpoint.md'));
  assert.ok(README.includes('node forge/continuidade/checkpoint.mjs'));
  assert.equal(readFileSync(join(RAIZ, '.checkpoints', 'README.md'), 'utf8'), README);
});
