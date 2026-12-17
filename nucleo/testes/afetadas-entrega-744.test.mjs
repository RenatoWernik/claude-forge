// L3 da v2.1.0 (porta do projeto anterior #744): o registo de entrega do implementador (`<entrega_e2e.pasta>/<ticket>.json`, obrigatório em todo o ticket) não é
// código do projeto e não pode ligar TODAS as suítes. Caso de origem (projeto anterior, 08–09/12): um diff só de scripts + o registo ligava as 35 suítes, em 5
// corridas (~1 300 min de CI evitáveis). Oráculo: a mesma lista com e sem o registo; um ficheiro desconhecido continua a ligar tudo; um registo noutra
// forma (aninhado, não .json, fora da pasta) segue as regras de sempre; desligado (entrega_e2e.ligado false), o registo não tem nada de especial.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afetadas, preparar } from '../motor/afetadas.mjs';
import { criarProjeto } from './apoio/projeto-sintetico.mjs';

const config = (entrega) => JSON.stringify({ versao: 1, projeto: { nome: 'sintetico' }, perfil_stack: 'web-python-ts', ...(entrega ? { entrega_e2e: entrega } : {}) });
async function comProjeto(entrega, f) {
  const p = criarProjeto();
  try {
    writeFileSync(join(p.d, 'forge.config.json'), config(entrega));
    const ctx = await preparar(p.d);
    return f((ficheiros) => afetadas(ficheiros, ctx).suites);
  } finally { p.limpa(); }
}
const LIGADO = { ligado: true, pasta: 'entregas' };

test('um diff que só acrescenta o registo de entrega dá só as suítes sem grupo (não todas)', () => comProjeto(LIGADO, (nomes) => {
  const todas = nomes(['ficheiro-fora-de-tudo.xyz']);
  assert.ok(todas.length > 3, `o ficheiro desconhecido continua a ligar tudo (${todas.join(', ')})`);
  assert.deepEqual(nomes(['entregas/fix-744.json']), nomes([]), 'o registo sozinho = o diff vazio');
}));

test('o registo não muda a lista de um diff de código (as mesmas suítes com e sem ele)', () => comProjeto(LIGADO, (nomes) => {
  for (const f of ['backend/tests/test_c1.py', 'frontend/lib/a.ts', 'forge/x.mjs', 'docs/x.md']) assert.deepEqual(nomes([f, 'entregas/t.json']), nomes([f]), f);
}));

test('só o registo na forma certa conta: aninhado, não .json ou fora da pasta segue as regras (liga tudo)', () => comProjeto(LIGADO, (nomes) => {
  const todas = nomes(['ficheiro-fora-de-tudo.xyz']);
  for (const f of ['entregas/sub/x.json', 'entregas.json', 'entregas/x.md', 'outra/entregas/x.json']) assert.deepEqual(nomes([f]), todas, f);
}));

test('a pasta vem da configuração (entrega_e2e.pasta), também dentro da raiz de um grupo', () => comProjeto({ ligado: true, pasta: 'backend/registos/' }, (nomes) => {
  assert.deepEqual(nomes(['backend/registos/t.json']), nomes([]));
  assert.deepEqual(nomes(['entregas/t.json']), nomes(['ficheiro-fora-de-tudo.xyz']), 'a pasta por omissão já não é o registo');
}));

test('com entrega_e2e desligado o ficheiro não tem nada de especial (falha do lado largo)', () => comProjeto(null, (nomes) => {
  assert.deepEqual(nomes(['entregas/t.json']), nomes(['ficheiro-fora-de-tudo.xyz']));
}));
