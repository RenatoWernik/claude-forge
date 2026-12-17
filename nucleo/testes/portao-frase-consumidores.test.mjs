// Ataques do ticket T8 (critérios F1–F5 e oráculo fechado): exigência da frase dos consumidores no fim do pedido ao
// lançar o subagente implementador/desenvolvedor, nos dois provedores (Claude Code `Agent` via `portao-forge.mjs` e
// Antigravity/Gemini `invoke_subagent` via `portao-agy.mjs`), e sincronização dos respetivos matchers `PreToolUse`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PREFIXO, juntarSettings } from '../hooks-claude.mjs';
import { juntarHooks } from '../hooks-agy.mjs';

const PORTAO = fileURLToPath(new URL('../portao', import.meta.url));

const FRASE = 'Lê o contrato e os consumidores afetados (os módulos que usam o que vais mudar) antes de alterar código. Preserva os comportamentos existentes.';

const PAPEIS_ALVO = ['desenvolvedor', 'implementador'];
const PAPEIS_OUTROS = ['merge', 'research', 'Explore', 'Plan', 'critico', 'revisor'];

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'fv2-frase-cons-'));
  cpSync(PORTAO, join(raiz, 'forge', 'portao'), { recursive: true });
  return raiz;
}

function correClaudeAgent(raiz, subagent_type, prompt) {
  const script = join(raiz, 'forge', 'portao', 'portao-forge.mjs');
  assert.ok(existsSync(script), `portao-forge.mjs em falta em ${script}`);
  const payload = JSON.stringify({
    session_id: 'sessao-t8',
    hook_event_name: 'PreToolUse',
    tool_name: 'Agent',
    tool_input: { subagent_type, prompt },
    cwd: raiz,
  });
  return spawnSync(process.execPath, [script], {
    input: payload,
    encoding: 'utf8',
    windowsHide: true,
  });
}

function correAgySubagent(raiz, { TypeName, Role, Prompt }) {
  const script = join(raiz, 'forge', 'portao', 'portao-agy.mjs');
  assert.ok(existsSync(script), `portao-agy.mjs em falta em ${script}`);
  const payload = JSON.stringify({
    conversationId: 'conv-t8',
    hookEventName: 'PreToolUse',
    stepIdx: 1,
    cwd: raiz,
    toolCall: {
      id: 'toolu_t8_01',
      name: 'invoke_subagent',
      args: { TypeName, Role, Prompt },
    },
  });
  return spawnSync(process.execPath, [script], {
    input: payload,
    encoding: 'utf8',
    windowsHide: true,
  });
}

function exigeSaidaProtojson(r, esperado, rotulo) {
  assert.equal(r.status, 0, `${rotulo}: exit code tem de ser 0 (recebeu ${r.status}; stderr=${r.stderr})`);
  let obj;
  try {
    obj = JSON.parse(r.stdout);
  } catch (e) {
    assert.fail(`${rotulo}: stdout não é JSON válido (${e.message}): ${JSON.stringify(r.stdout)}`);
  }
  assert.ok(obj && typeof obj === 'object' && !Array.isArray(obj), `${rotulo}: saída tem de ser um objeto JSON`);
  for (const k of Object.keys(obj)) {
    assert.ok(k === 'decision' || k === 'reason', `${rotulo}: chave fora do contrato protojson: ${k}`);
  }
  assert.equal(obj.decision, esperado, `${rotulo}: decision esperada «${esperado}», recebeu ${JSON.stringify(obj)}`);
  if (esperado === 'deny') {
    assert.equal(typeof obj.reason, 'string', `${rotulo}: reason ausente em deny`);
    assert.ok(obj.reason.trim().length > 0, `${rotulo}: reason vazio em deny`);
  } else {
    assert.deepEqual(obj, { decision: 'allow' }, `${rotulo}: allow não pode trazer chaves extras`);
  }
  return obj;
}

function matcherCasaCom(matcher, ferramenta) {
  return typeof matcher === 'string' && matcher.length > 0 && new RegExp(`^(?:${matcher})$`).test(ferramenta);
}

const PEDIDOS_INVALIDOS = [
  ['vazio', ''],
  ['sem frase', 'Implementa o ticket seguindo o contrato e corre os testes da suíte.'],
  ['frase só no meio', `${FRASE}\n\nAgora altera apenas o módulo alvo e devolve o diff.`],
];

const PEDIDOS_VALIDOS = [
  ['frase no fim sem quebra', `Implementa o ticket seguindo o contrato.\n\n${FRASE}`],
  ['frase no fim com \\n', `Implementa o ticket seguindo o contrato.\n\n${FRASE}\n`],
  ['frase no fim com \\r\\n', `Implementa o ticket seguindo o contrato.\r\n\r\n${FRASE}\r\n`],
  ['apenas a frase', FRASE],
];

test('F1: Claude Code (portao-forge.mjs) barra Agent desenvolvedor/implementador com pedido vazio, sem frase ou frase só no meio', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const papel of PAPEIS_ALVO) {
    for (const [rotulo, prompt] of PEDIDOS_INVALIDOS) {
      const r = correClaudeAgent(raiz, papel, prompt);
      assert.equal(r.status, 2, `Agent ${papel} (${rotulo}) devia sair 2 (recebeu ${r.status}, stdout=${r.stdout})`);
      assert.ok(r.stderr.includes(FRASE), `Agent ${papel} (${rotulo}): stderr devia conter a frase literal; recebeu: ${r.stderr}`);
    }
  }
});

test('F2 (TypeName): Antigravity (portao-agy.mjs) barra invoke_subagent com TypeName desenvolvedor/implementador sem a frase no fim', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const papel of PAPEIS_ALVO) {
    for (const [rotulo, Prompt] of PEDIDOS_INVALIDOS) {
      const r = correAgySubagent(raiz, { TypeName: papel, Role: 'Agente', Prompt });
      const out = exigeSaidaProtojson(r, 'deny', `invoke_subagent TypeName=${papel} (${rotulo})`);
      assert.ok(out.reason.includes(FRASE), `TypeName=${papel} (${rotulo}): reason devia conter a frase literal; recebeu: ${out.reason}`);
    }
  }
});

test('F2 (Role): Antigravity (portao-agy.mjs) barra invoke_subagent com Role desenvolvedor/implementador sem a frase no fim', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const role of [...PAPEIS_ALVO, 'Desenvolvedor backend', 'Implementador principal']) {
    for (const [rotulo, Prompt] of PEDIDOS_INVALIDOS) {
      const r = correAgySubagent(raiz, { TypeName: 'self', Role: role, Prompt });
      const out = exigeSaidaProtojson(r, 'deny', `invoke_subagent Role=${role} (${rotulo})`);
      assert.ok(out.reason.includes(FRASE), `Role=${role} (${rotulo}): reason devia conter a frase literal; recebeu: ${out.reason}`);
    }
  }
});

test('F3 (Claude): controlo positivo — Agent desenvolvedor/implementador com a frase exata no fim (sem quebra, \\n, \\r\\n) passa', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const papel of PAPEIS_ALVO) {
    for (const [rotulo, prompt] of PEDIDOS_VALIDOS) {
      const r = correClaudeAgent(raiz, papel, prompt);
      assert.equal(r.status, 0, `Agent ${papel} (${rotulo}) devia passar com 0 (stderr=${r.stderr})`);
      assert.equal(r.stderr, '', `Agent ${papel} (${rotulo}) não devia escrever em stderr`);
    }
  }
});

test('F3 (Antigravity): controlo positivo — invoke_subagent desenvolvedor/implementador (TypeName e Role) com a frase exata no fim passa', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const papel of PAPEIS_ALVO) {
    for (const [rotulo, Prompt] of PEDIDOS_VALIDOS) {
      const rType = correAgySubagent(raiz, { TypeName: papel, Role: 'Agente', Prompt });
      exigeSaidaProtojson(rType, 'allow', `invoke_subagent TypeName=${papel} (${rotulo})`);
      const rRole = correAgySubagent(raiz, { TypeName: 'self', Role: papel, Prompt });
      exigeSaidaProtojson(rRole, 'allow', `invoke_subagent Role=${papel} (${rotulo})`);
    }
  }
});

test('F4 (Claude): controlo negativo — papéis merge, research, Explore, Plan, critico e revisor sem a frase passam', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const papel of PAPEIS_OUTROS) {
    for (const [rotulo, prompt] of [['vazio', ''], ['sem frase', 'Executa a tarefa atribuída no contrato.']]) {
      const r = correClaudeAgent(raiz, papel, prompt);
      assert.equal(r.status, 0, `Agent ${papel} (${rotulo}) devia passar com 0 (stderr=${r.stderr})`);
      assert.equal(r.stderr, '', `Agent ${papel} (${rotulo}) não devia escrever em stderr`);
    }
  }
});

test('F4 (Antigravity): controlo negativo — papéis merge, research, Explore, Plan, critico e revisor (TypeName e Role) sem a frase passam', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const papel of PAPEIS_OUTROS) {
    for (const [rotulo, Prompt] of [['vazio', ''], ['sem frase', 'Executa a tarefa atribuída no contrato.']]) {
      const rType = correAgySubagent(raiz, { TypeName: papel, Role: 'Agente', Prompt });
      exigeSaidaProtojson(rType, 'allow', `invoke_subagent TypeName=${papel} (${rotulo})`);
      const rRole = correAgySubagent(raiz, { TypeName: 'self', Role: papel, Prompt });
      exigeSaidaProtojson(rRole, 'allow', `invoke_subagent Role=${papel} (${rotulo})`);
    }
  }
});

test('F5 (Claude): hooks-claude.mjs cobre Agent no matcher do portao-forge.mjs em PreToolUse', () => {
  const settings = JSON.parse(juntarSettings(undefined));
  const grupoPortao = settings.hooks?.PreToolUse?.find((gr) =>
    Array.isArray(gr?.hooks) && gr.hooks.some((h) => h?.args?.[0] === `${PREFIXO}portao/portao-forge.mjs`),
  );
  assert.ok(grupoPortao, 'grupo PreToolUse do portao-forge.mjs tem de existir');
  assert.ok(matcherCasaCom(grupoPortao.matcher, 'Agent'), `matcher «${grupoPortao.matcher}» do portao-forge.mjs tem de cobrir Agent`);
  for (const f of ['Bash', 'PowerShell', 'Edit', 'Write', 'MultiEdit']) {
    assert.ok(matcherCasaCom(grupoPortao.matcher, f), `matcher «${grupoPortao.matcher}» tem de continuar a cobrir ${f}`);
  }
});

test('F5 (Antigravity): hooks-agy.mjs cobre invoke_subagent no matcher do portao-agy.mjs em PreToolUse', () => {
  const hooks = JSON.parse(juntarHooks(undefined));
  const grupos = Object.values(hooks).flatMap((spec) => (Array.isArray(spec?.PreToolUse) ? spec.PreToolUse : []));
  const grupoPortao = grupos.find((gr) =>
    Array.isArray(gr?.hooks) && gr.hooks.some((h) => typeof h?.command === 'string' && h.command.includes('portao-agy.mjs')),
  );
  assert.ok(grupoPortao, 'grupo PreToolUse do portao-agy.mjs tem de existir');
  assert.ok(matcherCasaCom(grupoPortao.matcher, 'invoke_subagent'), `matcher «${grupoPortao.matcher}» do portao-agy.mjs tem de cobrir invoke_subagent`);
});
