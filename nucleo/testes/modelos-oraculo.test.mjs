// Oráculo de preservação dos modelos de texto (a mistura D: orientação oficial + princípios e tabela «regra → quem a impõe»).
// Nenhuma regra da v2.0.0 se perde na reescrita: os 150 trechos entre crases e marcadores do AGENTS.md + CLAUDE.md da v2.0.0 (543e83f)
// e as 36 frases das saídas e das regras da comparação dos modelos estão, cada um, em algum ficheiro do pacote que o forge init instala
// a partir dos mesmos modelos (AGENTS.md, CLAUDE.md, o processo do orquestrador e os dois agentes). O oráculo é fechado: a lista
// congelada em fixtures/oraculo-modelos-a.json, não o texto de hoje. Uma frase com «|» aceita qualquer das alternativas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ } from './apoio/oraculos-de-texto.mjs';

const ORACULO = JSON.parse(readFileSync(new URL('./fixtures/oraculo-modelos-a.json', import.meta.url), 'utf8'));
const PACOTE = ['AGENTS.md', 'CLAUDE.md', 'docs/agents/processo-orquestrador.md', '.claude/agents/desenvolvedor.md', '.claude/agents/merge.md'];
const lerPacote = () => PACOTE.map((f) => readFileSync(join(RAIZ, 'modelos', f), 'utf8').replace(/\r\n/g, '\n')).join('\n');

export function emFalta(pacote, { tokens, frases }) {
  const min = pacote.toLowerCase();
  return [
    ...tokens.filter((t) => !pacote.includes(t)).map((t) => `token: ${t}`),
    ...frases.filter((f) => !f.split('|').some((x) => min.includes(x.toLowerCase()))).map((f) => `frase: ${f}`),
  ];
}

test('o oráculo congelado tem os 150 trechos da v2.0.0 e as 36 frases', () => {
  assert.equal(ORACULO.tokens.length, 150);
  assert.equal(new Set(ORACULO.tokens).size, 150, 'trechos repetidos');
  assert.equal(ORACULO.frases.length, 36);
  assert.ok(ORACULO.tokens.some((t) => /^\{\{config:[\w.]+\}\}$/.test(t)), 'os marcadores fazem parte do oráculo');
});

test('os modelos de texto instalados guardam cada trecho e cada frase do oráculo: 0 em falta', () => {
  assert.deepEqual(emFalta(lerPacote(), ORACULO), []);
});

test('o oráculo morde: um trecho ou uma frase a menos no pacote aparece em falta', () => {
  const pacote = lerPacote();
  const t = 'forge/motor/check-ticket.mjs';
  assert.ok(ORACULO.tokens.some((x) => x.includes(t)), t);
  const semTrecho = pacote.split(t).join('');
  assert.ok(emFalta(semTrecho, ORACULO).some((x) => x.startsWith('token: ') && x.includes(t)));
  const semFrase = pacote.replace(/menos de 2 h/gi, '');
  assert.deepEqual(emFalta(semFrase, ORACULO), ['frase: menos de 2 h']);
  // uma frase com alternativas basta uma delas
  assert.deepEqual(emFalta('nunca volumes', { tokens: [], frases: ['nunca volumes|volumes ficam'] }), []);
  assert.deepEqual(emFalta('volumes ficam', { tokens: [], frases: ['nunca volumes|volumes ficam'] }), []);
});
