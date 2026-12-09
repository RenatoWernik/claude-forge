// #18 (opção B): commit e push no principal só pelo orquestrador. Dentro de um subagente ou teammate a entrada do PreToolUse traz `agent_id`; a
// regra `principal-so-orquestrador` barra aí o `git commit` com o HEAD no principal e o `git push` para o principal. Sem `agent_id` (a sessão
// principal, também com --agent, que só traz `agent_type`) deixa passar. As entradas abaixo têm a forma real medida a 09/12 (ids encurtados); a da
// sessão com --agent vem da documentação dos hooks. Oráculo: o corpus fechado de comandos dos dois lados, nas duas ferramentas, e o hook real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avalia } from '../portao/portao.mjs';
import { correr } from '../portao/corpus.mjs';
import { eCommitOuPushNoPrincipal } from '../portao/regras/nucleo.mjs';

const HOOK = fileURLToPath(new URL('../portao/portao-forge.mjs', import.meta.url));
const REGRA = 'principal-so-orquestrador';
const COMUM = { session_id: '2aea4e42', transcript_path: 'sessao.jsonl', permission_mode: 'bypassPermissions', effort: { level: 'medium' }, hook_event_name: 'PreToolUse' };
const SUBAGENTE = { ...COMUM, agent_id: 'af99668', agent_type: 'general-purpose', tool_use_id: 'toolu_01znar' };
const MERGE = { ...COMUM, agent_id: 'aabe105', agent_type: 'merge', tool_use_id: 'toolu_01jsqs' };
const PRINCIPAL = { ...COMUM, tool_use_id: 'toolu_01tr4k' };
const COM_AGENT = { ...PRINCIPAL, agent_type: 'orquestrador' }; // sessão principal com --agent (documentação: agent_type sem agent_id)

// as outras regras do push ficam caladas (ranhuras vazias, git que não lê nada): o veredito é só o desta regra, e sem spawns
const CALADAS = { ranhuras: { achados: {}, 'fasquias-dos-lotes': {}, 'segredos-de-teste': {}, 'floor-guard': {} }, git: () => ({ status: 1, stdout: '', stderr: '' }) };
const barra = (entrada, ferramenta, command, ramo, opcoes = {}) =>
  avalia({ ...entrada, tool_name: ferramenta, tool_input: { command }, cwd: tmpdir() }, { ...CALADAS, ramo: () => ramo, ...opcoes }).some((x) => x.nome === REGRA);

// [comando, ramo do HEAD]
const BARRADOS = [
  ['git push origin main', 'ticket-7'], ['git push origin HEAD:main', 'ticket-7'], ['git push origin HEAD:refs/heads/main', 'ticket-7'],
  ['git push origin +ticket-7:main', 'ticket-7'], ['git push -f origin ticket-7:main', 'ticket-7'], ['git push origin :main', 'ticket-7'],
  ['git push origin --delete main', 'ticket-7'], ['git push --all origin', 'ticket-7'], ['git push --mirror origin', 'ticket-7'], ['git push --branches', 'ticket-7'],
  ['git push origin refs/heads/*:refs/heads/*', 'ticket-7'], ['git push origin "$B:main"', 'ticket-7'], ['git push origin "HEAD:$P"', 'ticket-7'],
  ['git push origin main 2> "$LOG"', 'ticket-7'], ['git -C ../x push origin main', 'ticket-7'], ['git push "origin" "main"', 'ticket-7'],
  ['cmd /c "git push origin main"', 'ticket-7'], ["sh -c 'git push origin main'", 'ticket-7'], ['bash -c "git push origin HEAD:main"', 'ticket-7'],
  ['powershell -NoProfile -Command "git push origin main"', 'ticket-7'], ['git status; git push origin main', 'ticket-7'],
  ['(cd x && git push origin main)', 'ticket-7'], ['X=1 git push origin main', 'ticket-7'], ['$env:X=1; git push origin main', 'ticket-7'], ['git push origin @', 'main'],
  // o HEAD no principal: push sem refspec ou com HEAD, e o commit
  ['git push', 'main'], ['git push origin', 'main'], ['git push origin HEAD', 'main'], ['git push -u origin HEAD', 'main'],
  ['git commit -m x', 'main'], ['git commit --amend --no-edit', 'main'], ['git -c user.name=x commit -m y', 'main'], ['git -C ../wt commit -am x', 'main'],
  ['cmd /c "git commit -m x"', 'main'], ['git add a && git commit -m x && git push -u origin ticket-7', 'main'],
  // um checkout|switch antes, no mesmo comando, decide o ramo (o agente de merge a ir ao principal)
  ['git checkout main && git merge ticket-7 && git push', 'lote-1'], ['git switch main; git commit -m x', 'ticket-7'], ['git checkout "$R" && git push', 'ticket-7'],
  // o diretório não se resolve: não se sabe que HEAD é
  ['cd "$X" && git commit -m x', 'ticket-7'], ['cd "$X" && git push', 'ticket-7'],
];
const PASSAM = [
  ['git push', 'ticket-7'], ['git push -u origin ticket-7', 'ticket-7'], ['git push origin HEAD', 'ticket-7'], ['git push origin HEAD:ticket-7', 'ticket-7'],
  ['git push origin main-fix', 'ticket-7'], ['git push origin ticket-7:mainline', 'ticket-7'], ['git push --tags origin', 'ticket-7'], ['git push origin --delete ticket-7', 'ticket-7'],
  ['git push -o "ci.skip $x" origin ticket-7', 'ticket-7'], ['(cd x && git push origin ticket-7)', 'ticket-7'], ['git push origin @', 'ticket-7'], ['git push origin ticket-7 > "$env:TEMP\\log.txt"', 'ticket-7'],
  ['git commit -m x', 'ticket-7'], ['git commit -m "git push origin main"', 'ticket-7'], ['echo "git push origin main"', 'main'], ['git commit-graph write', 'main'],
  ['git log main', 'main'], ['git fetch origin main', 'main'], ['git diff origin/main', 'main'], ['git status', 'main'], ['ls', 'main'],
  ['git checkout -b ticket-8 && git commit -m x && git push -u origin ticket-8', 'main'], ['git switch ticket-7; git commit -m x', 'main'],
  ["Add-Content nota.md 'git push origin main foi barrado'", 'main'],
];

test('#18: dentro de um subagente (agent_id), commit no principal e push para o principal barram, em Bash e PowerShell, também embrulhados', () => {
  for (const ferramenta of ['Bash', 'PowerShell']) {
    for (const [c, ramo] of BARRADOS) assert.ok(barra(SUBAGENTE, ferramenta, c, ramo), `${ferramenta} [${ramo}]: ${c}`);
    for (const [c, ramo] of PASSAM) assert.ok(!barra(SUBAGENTE, ferramenta, c, ramo), `${ferramenta} [${ramo}]: ${c}`);
  }
});

test('#18: o agente de merge (agent_type merge) também barra; empurrar o ramo de integração passa', () => {
  for (const [c, ramo] of [['git push origin lote-1:main', 'lote-1'], ['git checkout main && git merge ticket-7 && git push', 'lote-1'], ['git commit -m merge', 'main']]) {
    assert.ok(barra(MERGE, 'Bash', c, ramo), c);
  }
  for (const [c, ramo] of [['git push origin lote-1', 'lote-1'], ['git push', 'lote-1'], ['git commit -m merge', 'lote-1']]) assert.ok(!barra(MERGE, 'Bash', c, ramo), c);
});

test('#18: sem agent_id deixa passar tudo, também na sessão com --agent (agent_type sem agent_id) e com agent_id vazio', () => {
  for (const entrada of [PRINCIPAL, COM_AGENT, { ...SUBAGENTE, agent_id: '' }, { ...SUBAGENTE, agent_id: undefined }]) {
    for (const ferramenta of ['Bash', 'PowerShell']) {
      for (const [c, ramo] of BARRADOS) assert.ok(!barra(entrada, ferramenta, c, ramo), `${JSON.stringify(entrada.agent_type)} ${ferramenta} [${ramo}]: ${c}`);
    }
  }
});

test('#18: o principal vem de ramos.principal (trunk)', () => {
  const config = { prefixoLote: 'lote-', principal: 'trunk', orquestrador: 'orquestrador', perfil: null, prompts: [], achados: { pasta: '.forge/fechos', rotulo: 'virar-checagem' } };
  assert.ok(barra(SUBAGENTE, 'Bash', 'git push origin HEAD:trunk', 'x', { config }));
  assert.ok(barra(SUBAGENTE, 'Bash', 'git commit -m x', 'trunk', { config }));
  assert.ok(!barra(SUBAGENTE, 'Bash', 'git push origin HEAD:main', 'x', { config }));
  assert.ok(!barra(SUBAGENTE, 'Bash', 'git commit -m x', 'main', { config }));
  assert.ok(eCommitOuPushNoPrincipal('git push origin trunk', '.', () => 'x', 'trunk'));
});

test('#18: o ramo que não se lê num repositório barra (bloqueiaEmErro); fora de um repositório não se aplica', () => {
  const noRepo = dirname(fileURLToPath(import.meta.url)); // dentro do repositório do Forge
  const falha = () => ({ status: 128, stdout: '', stderr: 'fatal: avaria simulada' });
  const fora = avalia({ ...SUBAGENTE, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: noRepo }, { git: falha });
  const msg = fora.find((x) => x.nome === REGRA)?.msg ?? '';
  assert.match(msg, /a regra principal-so-orquestrador não correu .*avaria simulada/, JSON.stringify(fora));
  const solto = mkdtempSync(join(tmpdir(), 'portao-principal-'));
  try {
    assert.ok(!avalia({ ...SUBAGENTE, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: solto }, { git: falha }).some((x) => x.nome === REGRA));
  } finally { rmSync(solto, { recursive: true, force: true }); }
});

test('#18 ponta a ponta: o hook sai com 2 e diz ao subagente o que fazer; a sessão principal passa', () => {
  const corre = (entrada) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ ...entrada, tool_name: 'PowerShell', tool_input: { command: 'git push origin HEAD:main' }, cwd: tmpdir() }), encoding: 'utf8', windowsHide: true });
  for (const e of [SUBAGENTE, MERGE]) {
    const r = corre(e);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`está num subagente \\(${e.agent_type}\\).*só do orquestrador.*git push -u origin <o seu ramo>.*diga ao orquestrador o ramo e o HEAD`, 's'));
  }
  for (const e of [PRINCIPAL, COM_AGENT]) { const r = corre(e); assert.equal(r.status, 0, r.stderr); }
});

test('#18: o corpus do núcleo dá os vereditos esperados com outro principal ({principal} = trunk)', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'portao-principal-corpus-'));
  try {
    writeFileSync(join(raiz, 'forge.config.json'), JSON.stringify({ ramos: { principal: 'trunk' } }));
    const r = await correr(raiz);
    assert.deepEqual(r.diferentes, []);
    assert.ok(r.casos >= 29, String(r.casos));
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});
