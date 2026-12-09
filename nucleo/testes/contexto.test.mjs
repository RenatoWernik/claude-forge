// Oráculo do P16, critério 3: o hook de contexto (aviso aos 85 %, checkpoint + handoff aos 90 %), a retoma sem perguntar no SessionStart e o batimento
// (vigia + linha no checkpoint, e o despertar depois da quota, do acordar do Forge v1).
// Caso de origem (08/12): um aviso «contexto 91 %» da sessão do orquestrador chegou a dois subagentes do Forge v2 e fê-los parar sem razão. O hook que o deu
// media pelo session_id, que os subagentes partilham com o orquestrador; o payload de um subagente traz o MESMO session_id e o transcript_path da sessão
// principal, mais agent_id e agent_type (documentação oficial dos hooks: «the input carries the agent_id and agent_type … that identify the subagent»;
// no SubagentStop, «the transcript_path is the main session's transcript, while agent_transcript_path is the subagent's own transcript stored in a nested
// subagents/ folder»). Os testes reproduzem essa forma.
// Tudo é sintético: transcrições JSONL geradas aqui (nenhuma transcrição real), repositórios git temporários, relógios injetados; o estado dos hooks vai
// para uma pasta temporária própria (TMPDIR/TEMP/TMP do filho).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alvo } from '../continuidade/contexto.mjs';
import { relatorio } from '../continuidade/retoma.mjs';
import { batimento, despertar, hora, linhaDoBatimento } from '../continuidade/batimento.mjs';

const DIR = fileURLToPath(new URL('../continuidade/', import.meta.url));
const CONTEXTO = join(DIR, 'contexto.mjs'), RETOMA = join(DIR, 'retoma.mjs'), BATIMENTO = join(DIR, 'batimento.mjs');
const JANELA = 100000;
const temps = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); temps.push(d); return d; };
after(() => { for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const ESTADO = tmp('contexto-estado-');

// ambiente do filho: sem herdar a janela, os relógios nem o contexto do node --test; o estado dos hooks numa pasta própria
const envFilho = (extra = {}) => {
  const env = { ...process.env, TMPDIR: ESTADO, TEMP: ESTADO, TMP: ESTADO };
  for (const k of Object.keys(env)) if (/^(NODE_TEST_CONTEXT|NODE_OPTIONS|FORGE_CONTEXT_WINDOW|FORGE_NOW_MS|FORGE_VIGIA_NOW_MS)$/i.test(k)) delete env[k];
  return { ...env, ...extra };
};
const no = (script, args, { input, env, cwd } = {}) => spawnSync(process.execPath, [script, ...args], { input, cwd, encoding: 'utf8', env: envFilho(env), timeout: 60000, windowsHide: true });

// ---- transcrições sintéticas ----
let n = 0;
const sessao = () => `sessao-teste-${process.pid}-${++n}`;
const resposta = (pct, { sidechain = false, modelo = 'modelo-teste' } = {}) =>
  JSON.stringify({ type: 'assistant', isSidechain: sidechain, message: { model: modelo, role: 'assistant', usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: (pct * JANELA) / 100 - 10, output_tokens: 5 } } }) + '\n';
const pergunta = (sidechain = false) => JSON.stringify({ type: 'user', isSidechain: sidechain, message: { role: 'user', content: 'continua' } }) + '\n';
function transcrito(ficheiro, pct, { sidechain = false } = {}) {
  mkdirSync(dirname(ficheiro), { recursive: true });
  writeFileSync(ficheiro, pergunta(sidechain) + resposta(pct, { sidechain }));
  return ficheiro;
}
const mais = (ficheiro, pct, op) => appendFileSync(ficheiro, pergunta(op?.sidechain) + resposta(pct, op));

// corre o hook com o JSON do evento → { status, aviso (additionalContext ou null), stdout }
function hook(entrada, env = { FORGE_CONTEXT_WINDOW: String(JANELA) }) {
  const r = no(CONTEXTO, [], { input: JSON.stringify(entrada), env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const aviso = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : null;
  return { ...r, aviso };
}
const doOrquestrador = (sid, f, extra = {}) => ({ hook_event_name: 'PostToolUse', session_id: sid, transcript_path: f, cwd: tmpdir(), ...extra });

// ---- critério 3a: os pontos 84, 85, 89, 90 e 95 % ----
test('contexto: 84 % não avisa; 85 % e 89 % avisam (prepara-te); 90 % e 95 % mandam gravar o checkpoint e chamar memory_handoff_begin, sem pedir sessão nova', () => {
  const d = tmp('contexto-pontos-');
  const esperado = { 84: null, 85: 1, 89: 1, 90: 2, 95: 2 };
  for (const [pct, nivel] of Object.entries(esperado)) {
    const r = hook(doOrquestrador(sessao(), transcrito(join(d, `s${pct}.jsonl`), Number(pct))));
    if (nivel === null) { assert.equal(r.stdout, '', `${pct} %: ${r.stdout}`); continue; }
    assert.match(r.aviso, new RegExp(`^forge contexto: ${pct} % do contexto desta sessão usado`));
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.hookEventName, 'PostToolUse');
    if (nivel === 1) {
      assert.match(r.aviso, /aviso dos 85 %.*Prepara-te/);
      assert.doesNotMatch(r.aviso, /Grava já/);
    } else {
      assert.match(r.aviso, /crítico, 90 %.*Grava já o checkpoint .*\.checkpoints[\\/]orquestrador\.md/);
      assert.match(r.aviso, /memory_handoff_begin/);
      assert.match(r.aviso, /continua o trabalho/);
      assert.match(r.aviso, /Nunca peças ao utilizador uma sessão nova/);
    }
  }
});

test('contexto: na mesma sessão só avisa quando o nível sobe (84 → 85 → 89 → 90 → 95 → 80 → 86), lendo só os bytes novos', () => {
  const sid = sessao(), f = transcrito(join(tmp('contexto-seq-'), 's.jsonl'), 84);
  const passos = [[84, null], [85, /aviso dos 85/], [89, null], [90, /crítico/], [95, null], [80, null], [86, /aviso dos 85/]];
  passos.forEach(([pct, esperado], i) => {
    if (i > 0) mais(f, pct);
    const r = hook(doOrquestrador(sid, f));
    if (esperado) assert.match(r.aviso ?? '', esperado, `${pct} %`);
    else assert.equal(r.stdout, '', `${pct} %: ${r.stdout}`);
  });
});

test('contexto: o checkpoint dos 90 % é o do orquestrador da configuração (orquestrador.nome), na cópia principal', () => {
  const repo = tmp('contexto-cfg-');
  spawnSync('git', ['init', '-q', repo], { windowsHide: true });
  writeFileSync(join(repo, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'p' }, perfil_stack: 'x', orquestrador: { nome: 'chefe' } }));
  const r = hook(doOrquestrador(sessao(), transcrito(join(repo, 't.jsonl'), 92), { cwd: repo }));
  assert.match(r.aviso, /Grava já o checkpoint \S*\.checkpoints[\\/]chefe\.md/);
});

// ---- critério 3b: o hook mede só a sessão em que corre (caso de origem 08/12) ----
test('contexto (caso de origem 08/12): orquestrador a 91 % e subagente a 20 % → o subagente não recebe aviso nem ordem de parar; o orquestrador recebe o dele', () => {
  const d = tmp('contexto-duas-'), sid = sessao();
  const principal = transcrito(join(d, `${sid}.jsonl`), 91);
  const doSub = transcrito(join(d, sid, 'subagents', 'agent-a1.jsonl'), 20, { sidechain: true });
  // a forma documentada do PostToolUse num subagente: o mesmo session_id e o transcript_path da sessão principal, mais agent_id/agent_type
  const sub = { hook_event_name: 'PostToolUse', session_id: sid, transcript_path: principal, agent_id: 'a1', agent_type: 'implementador', cwd: d };
  assert.deepEqual(alvo(sub), { ficheiro: doSub, chave: `${sid}\0a1`, agente: 'a1', sidechain: true }, 'o subagente mede o transcrito dele, nunca o transcript_path');
  for (const ev of ['PostToolUse', 'UserPromptSubmit']) assert.equal(hook({ ...sub, hook_event_name: ev }).stdout, '', `${ev} do subagente a 20 %`);
  assert.equal(hook({ ...sub, agent_transcript_path: doSub }).stdout, '', 'com agent_transcript_path explícito, também nada');
  const orq = hook(doOrquestrador(sid, principal, { cwd: d }));
  assert.match(orq.aviso, /^forge contexto: 91 % do contexto desta sessão usado \(crítico, 90 %\)/, 'controlo positivo: o mesmo par de transcrições avisa o orquestrador');
  // o estado é por sessão + agente: o aviso já dado ao orquestrador não muda nada no subagente, e vice-versa
  assert.equal(hook(sub).stdout, '', 'depois do aviso ao orquestrador, o subagente continua sem nada');
  mais(doSub, 22, { sidechain: true });
  assert.equal(hook(sub).stdout, '');
});

test('contexto: um subagente a 91 % do SEU transcrito recebe o aviso dele (checkpoint próprio, sem handoff); sem transcrito próprio fica calado mesmo com o principal a 95 %', () => {
  const d = tmp('contexto-sub-'), sid = sessao();
  const principal = transcrito(join(d, `${sid}.jsonl`), 10);
  transcrito(join(d, sid, 'subagents', 'agent-a2.jsonl'), 91, { sidechain: true });
  const r = hook({ hook_event_name: 'PostToolUse', session_id: sid, transcript_path: principal, agent_id: 'a2', agent_type: 'implementador' });
  assert.match(r.aviso, /^forge contexto: 91 % do contexto DESTE subagente \(a2\) usado \(crítico, 90 %\)\. Grava já o teu checkpoint/);
  assert.doesNotMatch(r.aviso, /memory_handoff_begin/);
  assert.equal(hook({ hook_event_name: 'PostToolUse', session_id: sid, transcript_path: principal }).stdout, '', 'o orquestrador a 10 % não recebe o aviso do subagente');
  const s2 = sessao(), p2 = transcrito(join(d, `${s2}.jsonl`), 95);
  assert.equal(hook({ hook_event_name: 'PostToolUse', session_id: s2, transcript_path: p2, agent_id: 'sem-ficheiro' }).stdout, '', 'sem o transcrito do subagente: nunca cai para o transcript_path');
  assert.equal(hook({ hook_event_name: 'PostToolUse', session_id: s2, transcript_path: p2, agent_id: '../fora' }).stdout, '', 'um agent_id que não é um nome simples não forma caminho');
});

test('contexto: na sessão principal as entradas sidechain não contam (um transcrito só de sidechain a 95 % não avisa)', () => {
  const f = transcrito(join(tmp('contexto-side-'), 's.jsonl'), 95, { sidechain: true });
  assert.equal(hook(doOrquestrador(sessao(), f)).stdout, '');
});

test('contexto: robustez — transcrito em falta, stdin inválido ou sem session_id: sai 0 sem nada; uma resposta <synthetic> não repõe o nível; janela [1m] sem FORGE_CONTEXT_WINDOW', () => {
  const d = tmp('contexto-rob-');
  assert.equal(hook(doOrquestrador(sessao(), join(d, 'nao-existe.jsonl'))).stdout, '');
  for (const input of ['isto não é json', 'null', '{}', JSON.stringify({ transcript_path: join(d, 'x.jsonl') })]) {
    const r = no(CONTEXTO, [], { input });
    assert.equal(r.status, 0); assert.equal(r.stdout, '', input);
  }
  const sid = sessao(), f = transcrito(join(d, 'sint.jsonl'), 86);
  assert.match(hook(doOrquestrador(sid, f)).aviso, /aviso dos 85/);
  appendFileSync(f, JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', usage: { input_tokens: 0 } } }) + '\n');
  mais(f, 87);
  assert.equal(hook(doOrquestrador(sid, f)).stdout, '', 'o <synthetic> não repôs o nível: 87 % não volta a avisar');
  // janela de 1 milhão pelo anexo do modelo: 900000 usados = 90 %; sem o anexo seriam > 200000 → também 1 milhão
  const g = join(d, '1m.jsonl');
  writeFileSync(g, JSON.stringify({ type: 'attachment', attachment: { type: 'model', identity: { modelId: 'modelo-teste[1m]' } } }) + '\n' + JSON.stringify({ type: 'assistant', message: { model: 'modelo-teste', usage: { input_tokens: 900000 } } }) + '\n');
  assert.match(hook(doOrquestrador(sessao(), g), {}).aviso, /^forge contexto: 90 %/);
});

// ---- repositório sintético com um implementador parado (a forma dos testes do vigia) ----
const AGORA = Date.parse('2026-12-06T12:00:00Z');
const antes = (m) => AGORA - m * 60e3;
const iso = (ms) => new Date(ms).toISOString();
function repoComParado({ nome = 'chefe', checkpointOrq = true } = {}) {
  const d = tmp('contexto-repo-');
  const g = (cwd, quando, ...a) => {
    const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: iso(quando), GIT_AUTHOR_DATE: iso(quando) }, windowsHide: true });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  };
  g(d, antes(5000), 'init', '-q', '-b', 'main');
  writeFileSync(join(d, '.gitignore'), '.checkpoints/\n.forge/\n');
  writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'p' }, perfil_stack: 'x', orquestrador: { nome } }));
  g(d, antes(5000), 'add', '.'); g(d, antes(5000), 'commit', '-q', '-m', 'base');
  const w = `${d}-wt`; temps.push(w);
  g(d, antes(4000), 'worktree', 'add', '-q', '-b', 'fix-9', w, 'main');
  writeFileSync(join(w, 'a.txt'), 'a'); g(w, antes(120), 'add', '.'); g(w, antes(120), 'commit', '-q', '-m', 'a');
  mkdirSync(join(d, '.checkpoints'));
  const ck = join(d, '.checkpoints', 'implementador-9.md');
  writeFileSync(ck, '# implementador-9\n## ESTADO\n- a trabalhar\n'); utimesSync(ck, new Date(antes(45)), new Date(antes(45)));
  const orq = join(d, '.checkpoints', `${nome}.md`);
  if (checkpointOrq) { writeFileSync(orq, '# orquestrador\n'); utimesSync(orq, new Date(antes(12)), new Date(antes(12))); }
  return { d, orq };
}

// ---- critério 3c: a retoma no SessionStart ----
test('retoma: o SessionStart manda retomar do handoff e do checkpoint sem perguntar, diz a idade do checkpoint do orquestrador e quem está PARADO (pelo vigia)', () => {
  const { d, orq } = repoComParado();
  for (const source of ['compact', 'resume', 'startup']) {
    const r = no(RETOMA, [], { input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: sessao(), cwd: d }), env: { FORGE_VIGIA_NOW_MS: String(AGORA) } });
    assert.equal(r.status, 0, r.stderr);
    const ls = r.stdout.trim().split(/\r?\n/);
    assert.match(ls[0], new RegExp(`^forge: sessão retomada \\(${source}\\)\\. Retoma sem perguntar: o handoff do ai-memory .*memory_handoff_accept.*chefe\\.md.*continua o trabalho\\. Nunca perguntes ao utilizador`));
    assert.match(r.stdout, /checkpoint do orquestrador: .*chefe\.md gravado há 12 min/);
    assert.match(r.stdout, /^PARADO: fix-9 \(implementador\), último efeito checkpoint há 45 min, limite 30 min: acorda-o/m);
  }
  assert.ok(readFileSync(orq, 'utf8') === '# orquestrador\n', 'a retoma não escreve no checkpoint');
});

test('retoma: nunca bloqueia — fora de um repositório e com o vigia a falhar sai 0 e a 1.ª linha é a ordem de retomar; MORTO pede o relançamento', () => {
  const fora = tmp('contexto-fora-');
  const r = no(RETOMA, [], { input: JSON.stringify({ source: 'compact', cwd: fora }) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^forge: sessão retomada \(compact\)\. Retoma sem perguntar/);
  const falha = relatorio({ raiz: fora, agora: AGORA, correVigia: () => { throw new Error('git em falta'); } });
  assert.equal(falha.at(-1), 'vigia: não correu (git em falta)');
  const morto = relatorio({ raiz: fora, agora: AGORA, correVigia: () => ({ linhas: [{ id: 'mv-1', tipo: 'merge', estado: 'MORTO', ultimo: { fonte: 'log' }, idade_s: 600, limite_s: 1200 }, { id: 'ok-1', tipo: 'merge', estado: 'ok', ultimo: { fonte: 'log' }, idade_s: 60, limite_s: 1200 }] }) });
  assert.deepEqual(morto.slice(2), ['MORTO: mv-1 (merge), último efeito log há 10 min, limite 20 min: relança-o a partir do checkpoint dele']);
  const nada = relatorio({ raiz: fora, agora: AGORA, correVigia: () => ({ linhas: [] }) });
  assert.equal(nada.at(-1), 'vigia: nenhum agente parado (0 vigiados)');
  const vazio = no(RETOMA, ['--raiz', fora], { input: '' });
  assert.equal(vazio.status, 0); assert.match(vazio.stdout, /^forge: sessão retomada\. Retoma sem perguntar/);
});

// ---- critério 3d: o batimento chama o vigia e grava o checkpoint ----
test('batimento: corre o vigia (fixture PARADO), acrescenta a linha ao checkpoint do orquestrador da configuração e sai com o código do vigia', () => {
  const { d, orq } = repoComParado();
  const r = no(BATIMENTO, ['--raiz', d, '--agora', iso(AGORA)]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /fix-9\s+implementador\s+PARADO/);
  const linhas = readFileSync(orq, 'utf8').split('\n');
  assert.equal(linhas[0], '# orquestrador');
  assert.match(linhas[1], /^- \d{4}-\d\d-\d\d \d\d:\d\d batimento: 0 ok, 1 PARADO \(fix-9: checkpoint há 45 min\), 0 MORTO$/);
  assert.equal(linhas.length, 3, 'uma linha só, em append');
  // a função: o mesmo, com --arquivo explícito
  const f = join(d, 'outro.md'); writeFileSync(f, '');
  const b = batimento({ raiz: d, agora: iso(AGORA), arquivo: f });
  assert.equal(b.codigo, 1); assert.equal(b.erro, null);
  assert.match(readFileSync(f, 'utf8'), /batimento: 0 ok, 1 PARADO \(fix-9: checkpoint há 45 min\), 0 MORTO\n$/);
});

test('batimento: sem o checkpoint do orquestrador, o aviso vai para o stderr; um PARADO continua a sair com 1 e um batimento limpo sai com 3', () => {
  const { d } = repoComParado({ checkpointOrq: false });
  const r = no(BATIMENTO, ['--raiz', d, '--agora', iso(AGORA)]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /batimento: a linha não se gravou no checkpoint \(.*chefe\.md não existe/);
  const limpo = no(BATIMENTO, ['--raiz', d, '--agora', iso(antes(100))]); // 20 min depois do commit: dentro do limite
  assert.equal(limpo.status, 3, limpo.stdout + limpo.stderr);
  assert.equal(no(BATIMENTO, ['--nao-existe']).status, 3);
  assert.equal(linhaDoBatimento([{ id: 'a', estado: 'ok' }, { id: 'b', estado: 'terminado' }, { id: 'c', estado: 'MORTO', ultimo: { fonte: 'log' }, idade_s: 7500 }]), 'batimento: 1 ok, 0 PARADO, 1 MORTO (c: log há 2 h 05), 1 terminado');
});

// ---- o despertar depois da quota (acordar do v1, c4-acordar adaptado; TZ=UTC no filho para o oráculo ser o do UTC) ----
const U = (m, d, h, mi) => Date.UTC(2026, m - 1, d, h, mi);
const AGORA_C4 = U(10, 31, 17, 0);
const TABELA = [
  [AGORA_C4, '18:58', U(10, 31, 19, 0)], [U(10, 31, 18, 59), '18:58', U(10, 31, 19, 0)], [U(10, 31, 19, 0), '6pm', U(11, 1, 18, 2)],
  [U(10, 31, 23, 0), '11:59pm', U(11, 1, 0, 1)], [AGORA_C4, '12am', U(11, 1, 0, 2)], [AGORA_C4, '12pm', U(11, 1, 12, 2)], [AGORA_C4, '7:30 PM', U(10, 31, 19, 32)],
  // um caso por formato aceite, sem distinguir maiúsculas
  [AGORA_C4, '23:59', U(11, 1, 0, 1)], [AGORA_C4, '00:00', U(11, 1, 0, 2)], [AGORA_C4, '6 pm', U(10, 31, 18, 2)], [AGORA_C4, '6 PM', U(10, 31, 18, 2)],
  [AGORA_C4, '11AM', U(11, 1, 11, 2)], [AGORA_C4, '7:30pm', U(10, 31, 19, 32)], [AGORA_C4, '7:30Pm', U(10, 31, 19, 32)], [AGORA_C4, '12:15 am', U(11, 1, 0, 17)],
  [AGORA_C4, '4:59 pm', U(10, 31, 17, 1)], [AGORA_C4, '4:58 pm', U(11, 1, 17, 0)], // hora + 2 min = agora: não é depois de agora, vai para amanhã
];
const acordar = (args, agora) => no(BATIMENTO, ['acordar', ...args], { env: { TZ: 'UTC', FORGE_NOW_MS: String(agora) } });

test('batimento acordar: a tabela do v1 e os cinco formatos (sem opção e com --cron)', () => {
  for (const [agora, h, esperado] of TABELA) {
    const r = acordar(['--at', h], agora);
    assert.equal(r.status, 0, `--at ${h}: ${r.stderr}`);
    const e = new Date(esperado), p2 = (x) => String(x).padStart(2, '0');
    assert.equal(r.stdout.trim(), `acordar: ${e.getUTCFullYear()}-${p2(e.getUTCMonth() + 1)}-${p2(e.getUTCDate())} ${p2(e.getUTCHours())}:${p2(e.getUTCMinutes())} local (${e.toISOString()})`, `--at ${h}`);
    const c = acordar(['--at', h, '--cron'], agora);
    assert.equal(c.stdout.trim(), `${e.getUTCMinutes()} ${e.getUTCHours()} ${e.getUTCDate()} ${e.getUTCMonth() + 1} *`, `--at ${h} --cron`);
  }
});

test('batimento acordar: hora desconhecida sai com 1 e «hora de reposição desconhecida»; sem --at ou com --cron e --sleep juntos, uso', () => {
  for (const h of ['25:00', '7.30pm', '', 'abc', '18h58', '13pm', '0am', '18:60']) {
    const r = acordar(['--at', h], AGORA_C4);
    assert.equal(r.status, 1, h);
    assert.equal(r.stderr.trim(), `hora de reposição desconhecida: ${h}`.trim());
  }
  assert.equal(acordar([], AGORA_C4).status, 1);
  assert.match(acordar(['--at', '18:58', '--cron', '--sleep'], AGORA_C4).stderr, /^uso: /);
});

test('batimento acordar --sleep: com o despertar a 1,5 s espera e imprime «acordar: agora»', () => {
  const t = Date.now();
  const r = acordar(['--at', '18:58', '--sleep'], U(10, 31, 19, 0) - 1500);
  const ms = Date.now() - t;
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'acordar: agora');
  assert.ok(ms >= 1400, `durou ${ms} ms`); // sem teto apertado: a carga da máquina só atrasa
});

test('batimento acordar, propriedade (gerador fixo, 200 casos, fora das mudanças de hora): o despertar é depois de agora, no máximo 24 h depois, e cai 2 min depois da hora pedida', () => {
  let s = 7;
  const rnd = (k) => { s = (s * 1103515245 + 12345) % 2147483648; return s % k; };
  for (let i = 0; i < 200; i++) {
    const agora = new Date(2026, 6, 15, 0, 0).getTime() + rnd(24 * 60) * 60e3 + rnd(60) * 1000;
    const hh = rnd(24), mm = rnd(60);
    const w = despertar(agora, hora(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`));
    assert.ok(w > agora && w - agora <= 24 * 3600e3, `${hh}:${mm}`);
    const pedido = new Date(w - 2 * 60e3);
    assert.deepEqual([pedido.getHours(), pedido.getMinutes()], [hh, mm]);
  }
});
