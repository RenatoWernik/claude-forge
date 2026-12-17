// Oráculo do hook espera-corrida (projeto anterior #508): um subagente não termina a vez enquanto tem uma corrida em segundo plano viva.
// Casos de origem:
//  - 03/12, um implementador: parou a dizer «aguardo a notificação da corrida em segundo plano»; os avisos não chegam a subagentes e o orquestrador teve de o acordar.
//  - 05/12, noite: as mensagens enviadas a um agente às 00:33, 00:49 e 01:04 só lhe chegaram às 01:31 (e outro esteve parado desde as 00:35); um agente
//    sem chamadas de ferramenta não recebe mensagens. Manter o agente em chamadas (ler o log, dormir, ler) é o que as faz chegar.
// O formato do transcrito e dos `background_tasks` vem de um transcrito de subagente real (não versionado) e da documentação dos hooks (SubagentStop).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../continuidade/espera-corrida.mjs';

const HOOK = fileURLToPath(new URL('../continuidade/espera-corrida.mjs', import.meta.url));
const LOG = join(tmpdir(), 'tasks', 'blm8q52v7.output'); // o caminho real do harness era da máquina; o hook aceita qualquer caminho

// Um transcrito de subagente com um Bash em segundo plano (as duas linhas que o harness grava: a chamada e o resultado).
const arranque = (id, log = LOG) => [
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: `tu_${id}`, name: 'Bash', input: { command: 'pytest -n 2 > out.log', run_in_background: true } }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `tu_${id}`, content: [{ type: 'text', text: `Command running in background with ID: ${id}. Output is being written to: ${log}. You will be notified when it completes` }] }] },
    toolUseResult: { stdout: '', stderr: '', backgroundTaskId: id } },
];
const transcrito = (...linhas) => { const d = mkdtempSync(join(tmpdir(), 'espera-')); const f = join(d, 'agent-x.jsonl'); writeFileSync(f, linhas.flat().map((l) => JSON.stringify(l)).join('\n') + '\n'); return { f, d }; };
const viva = (id, extra = {}) => ({ id, type: 'shell', status: 'running', description: 'pytest', command: 'pytest -n 2', ...extra });
const entrada = (f, tarefas, extra = {}) => ({ hook_event_name: 'SubagentStop', agent_id: 'x', agent_type: 'desenvolvedor', agent_transcript_path: f,
  last_assistant_message: 'Aguardo a notificação da corrida em segundo plano.', background_tasks: tarefas, ...extra });

test('origem 03/12 (um implementador): corrida própria viva e «aguardo a notificação» → barra e manda ler o log', () => {
  const { f, d } = transcrito(arranque('blm8q52v7'));
  try {
    const r = decide(entrada(f, [viva('blm8q52v7')]));
    assert.equal(r.decision, 'block');
    assert.match(r.reason, /blm8q52v7/);
    assert.ok(r.reason.includes(LOG), 'o caminho do log vem no aviso');
    assert.match(r.reason, /não chegam/i);
    // #566 (prova real de 06/12): o harness bloqueia «dormir e reler» (sleep seguido de outro comando); o que funcionou foi um laço até-condição sobre o log, ou o Monitor com until
    assert.match(r.reason, /while \(-not \(Select-String -Path <log> -Pattern <fim> -Quiet\)\) \{ Start-Sleep -Seconds 5 \}/);
    assert.match(r.reason, /Monitor/);
    assert.doesNotMatch(r.reason, /Start-Sleep -Seconds 60/, 'a forma «dormir 60 s e reler» é a que o harness bloqueia');
    assert.doesNotMatch(r.reason.replace(/Start-Sleep/g, ''), /sleep /i, 'o `sleep` nu do Bash é barrado em primeiro plano neste harness (#566/A4)');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('origem 05/12 (mensagens 30–60 min tarde): o agente que termina a vez com a corrida viva é barrado, seja qual for o que disse', () => {
  const { f, d } = transcrito(arranque('b1'));
  try {
    for (const msg of ['Entregue; aguardo.', '', 'Fico à espera do merge.', 'A suíte corre; volto quando acabar.'])
      assert.equal(decide(entrada(f, [viva('b1')], { last_assistant_message: msg }))?.decision, 'block', msg);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a corrida de OUTRO agente (os background_tasks são da sessão inteira) não prende este', () => {
  const { f, d } = transcrito(arranque('minha'));
  try {
    assert.equal(decide(entrada(f, [viva('doOrquestrador'), viva('doOutro')])), null);
    // e com a minha ao lado, só a minha é nomeada
    const r = decide(entrada(f, [viva('doOrquestrador'), viva('minha')]));
    assert.match(r.reason, /minha/);
    assert.doesNotMatch(r.reason, /doOrquestrador/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('sem corrida viva (acabou, não há nenhuma ou a lista vem vazia) deixa terminar', () => {
  const { f, d } = transcrito(arranque('b1'));
  try {
    assert.equal(decide(entrada(f, [])), null);
    assert.equal(decide(entrada(f, undefined)), null);
    assert.equal(decide(entrada(f, [viva('b1', { status: 'completed' })])), null);
    assert.equal(decide(entrada(f, [viva('b1', { type: 'monitor' })])), null, 'só as corridas de shell');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('um transcrito sem corridas em segundo plano, ilegível ou ausente nunca prende o agente', () => {
  const { f, d } = transcrito([{ type: 'assistant', message: { content: [{ type: 'text', text: 'olá' }] } }]);
  try {
    assert.equal(decide(entrada(f, [viva('b1')])), null);
    assert.equal(decide(entrada(join(d, 'nao-existe.jsonl'), [viva('b1')])), null);
    assert.equal(decide(entrada(undefined, [viva('b1')])), null);
    assert.equal(decide({}), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('várias corridas vivas: nomeia todas; o log de cada uma vem no aviso', () => {
  const A1 = join(tmpdir(), 't', 'a1.output'), A2 = join(tmpdir(), 't', 'a2.output');
  const { f, d } = transcrito(arranque('a1', A1), arranque('a2', A2));
  try {
    const r = decide(entrada(f, [viva('a1'), viva('a2')]));
    assert.match(r.reason, /a1/); assert.match(r.reason, /a2/);
    assert.ok(r.reason.includes(A1) && r.reason.includes(A2));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('ponta a ponta: o processo lê o JSON do stdin e responde com decision block (saída 0); sem corrida não escreve nada', () => {
  const { f, d } = transcrito(arranque('blm8q52v7'));
  try {
    const corre = (e) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(e), encoding: 'utf8', windowsHide: true });
    const a = corre(entrada(f, [viva('blm8q52v7')]));
    assert.equal(a.status, 0);
    assert.equal(JSON.parse(a.stdout).decision, 'block');
    const b = corre(entrada(f, []));
    assert.equal(b.status, 0); assert.equal(b.stdout, '');
    const c = spawnSync(process.execPath, [HOOK], { input: 'não é json', encoding: 'utf8', windowsHide: true });
    assert.equal(c.status, 0); assert.equal(c.stdout, '');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// P16, critério 2: deixa terminar quando as corridas próprias já acabaram, seja qual for o estado final, mesmo com a de outro agente viva
test('P16: as próprias acabaram (completed, failed, killed, stopped) e só a de outro agente corre → deixa terminar; uma própria ainda viva → barra', () => {
  const { f, d } = transcrito(arranque('p1'), arranque('p2'), arranque('p3'), arranque('p4'));
  try {
    const acabadas = [viva('p1', { status: 'completed' }), viva('p2', { status: 'failed' }), viva('p3', { status: 'killed' }), viva('p4', { status: 'stopped' })];
    assert.equal(decide(entrada(f, [...acabadas, viva('doOutro')])), null);
    const r = decide(entrada(f, [...acabadas.slice(0, 3), viva('p4'), viva('doOutro')]));
    assert.equal(r?.decision, 'block');
    assert.deepEqual(r.reason.match(/^- \w+/gm), ['- p4'], 'só a própria viva é nomeada');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
