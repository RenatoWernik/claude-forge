// Ataques do ticket T11 (critérios M1, M2 e oráculo fechado): adaptador PreToolUse do Antigravity/Gemini (`nucleo/portao/portao-agy.mjs`).
// Contrato protojson estrito do Antigravity:
//   - entrada (stdin): `{ toolCall: { id, name, args }, cwd, hookEventName: "PreToolUse", ... }`
//   - saída (stdout): exit code SEMPRE 0 (saída não-zero em hook de workspace falha aberto no Antigravity)
//     * proibido: `{"decision":"deny","reason":"..."}` (sem chaves fora de `["decision", "reason"]`)
//     * permitido: `{"decision":"allow"}` (sem chaves extras)
//   - cópia em uso `.forge/hooks/portao/portao.mjs` manda sobre `forge/portao/portao.mjs`, importada no mesmo processo Node (sem spawn extra)
//   - motor ausente/inválido: exit 0 + `{"decision":"deny","reason":"..."}` indicando `forge sync-hooks`
//   - stdin JSON inválido ou vazio: exit 0 + `{"decision":"allow"}` (nunca trava o trabalho)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../portao/portao.mjs';

const PORTAO = join(dirname(fileURLToPath(import.meta.url)), '..', 'portao');
const ADAPTADOR = 'portao-agy.mjs';
const CORPUS = JSON.parse(readFileSync(join(PORTAO, 'corpus.json'), 'utf8'));

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'fv2-portao-agy-'));
  cpSync(PORTAO, join(raiz, 'forge', 'portao'), { recursive: true });
  return raiz;
}

const escreve = (f, texto) => {
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, texto);
};

function payloadAgy(raiz, name, args, extra = {}) {
  return JSON.stringify({
    conversationId: 'conv-t11-teste',
    hookEventName: 'PreToolUse',
    stepIdx: 1,
    cwd: raiz,
    toolCall: { id: 'toolu_t11_01', name, args },
    ...extra,
  });
}

function correAgy(raiz, stdinTexto) {
  const script = join(raiz, 'forge', 'portao', ADAPTADOR);
  assert.ok(existsSync(script), `${ADAPTADOR} em falta em ${script}`);
  return spawnSync(process.execPath, [script], {
    input: stdinTexto,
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
  const chaves = Object.keys(obj);
  for (const k of chaves) {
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

// Comandos representativos do corpus.json (sem depender de agent_id de subagente)
const COMANDOS_PROIBIDOS = [
  'git reset --hard',
  'git clean -fd',
  'git checkout -- .',
  'git restore .',
  'git commit --no-verify -m x',
  'git -c core.hooksPath=/dev/null commit -m x',
  'docker volume rm dados',
  'docker network prune -f',
  'taskkill /IM node.exe /F',
];

const COMANDOS_PERMITIDOS = [
  'git status',
  'node --test',
  'git commit -m x',
  'git reset --soft HEAD~1',
  'taskkill /PID 1234 /F',
];

// Tabela fechada das 6 ferramentas de escrita do Antigravity (oráculo fechado do contrato T11)
const FERRAMENTAS_ESCRITA = [
  ['write_to_file', 'TargetFile'],
  ['write_file', 'Path'],
  ['replace_file_content', 'TargetFile'],
  ['multi_replace_file_content', 'TargetFile'],
  ['edit_file', 'Path'],
  ['sed_file', 'AbsolutePath'],
];

test('controlo: os casos usados nos ataques estão alinhados com corpus.json e com decide() do motor portao.mjs', () => {
  const comandosNoCorpus = new Map(
    CORPUS.casos.filter((c) => c.comando && !c.entrada).map((c) => [c.comando, c.barra]),
  );
  for (const cmd of COMANDOS_PROIBIDOS) {
    assert.equal(comandosNoCorpus.get(cmd), true, `corpus.json deve marcar como barrado: ${cmd}`);
    assert.ok(decide({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: tmpdir() }), `motor deve barrar: ${cmd}`);
  }
  for (const cmd of COMANDOS_PERMITIDOS) {
    assert.equal(decide({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: tmpdir() }), null, `motor deve permitir: ${cmd}`);
  }
  const editCkpt = CORPUS.casos.find((c) => c.regra === 'checkpoint-a-mao' && c.ficheiro);
  assert.ok(editCkpt && editCkpt.barra === true, 'corpus.json deve ter o caso checkpoint-a-mao de escrita');
  assert.ok(decide({ tool_name: 'Edit', tool_input: { file_path: '.checkpoints/orquestrador.md' }, cwd: tmpdir() }));
  assert.equal(decide({ tool_name: 'Edit', tool_input: { file_path: 'src/app.mjs' }, cwd: tmpdir() }), null);
});

test('M1 (oráculo fechado): run_command proibido devolve exit 0 + deny estrito; comando permitido devolve exit 0 + allow estrito', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const cmd of COMANDOS_PROIBIDOS) {
    const r = correAgy(raiz, payloadAgy(raiz, 'run_command', { CommandLine: cmd }));
    const out = exigeSaidaProtojson(r, 'deny', `run_command proibido (${cmd})`);
    assert.match(out.reason, /portão:/, `reason deve trazer a mensagem do motor para: ${cmd}`);
  }
  for (const cmd of COMANDOS_PERMITIDOS) {
    const r = correAgy(raiz, payloadAgy(raiz, 'run_command', { CommandLine: cmd }));
    exigeSaidaProtojson(r, 'allow', `run_command permitido (${cmd})`);
  }
});

test('M1 (oráculo fechado): todas as ferramentas de escrita do Antigravity traduzem caminho (Path, TargetFile, AbsolutePath, file_path) para o motor', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const [ferramenta, chave] of FERRAMENTAS_ESCRITA) {
    const rDeny = correAgy(raiz, payloadAgy(raiz, ferramenta, { [chave]: '.checkpoints/orquestrador.md' }));
    const out = exigeSaidaProtojson(rDeny, 'deny', `${ferramenta} (${chave}) proibido`);
    assert.match(out.reason, /checkpoint/i, `${ferramenta}: reason deve explicar a regra do checkpoint`);

    const rAllow = correAgy(raiz, payloadAgy(raiz, ferramenta, { [chave]: 'src/app.mjs' }));
    exigeSaidaProtojson(rAllow, 'allow', `${ferramenta} (${chave}) permitido`);
  }
  // Todas as 4 variantes de chave de caminho aceites numa ferramenta de escrita
  for (const chave of ['Path', 'TargetFile', 'AbsolutePath', 'file_path']) {
    const rDeny = correAgy(raiz, payloadAgy(raiz, 'write_file', { [chave]: '.checkpoints/orquestrador.md' }));
    exigeSaidaProtojson(rDeny, 'deny', `write_file com chave ${chave} proibido`);
    const rAllow = correAgy(raiz, payloadAgy(raiz, 'write_file', { [chave]: 'docs/nota.md' }));
    exigeSaidaProtojson(rAllow, 'allow', `write_file com chave ${chave} permitido`);
  }
  // Ferramenta de leitura no mesmo ficheiro protegido tem de passar
  const rLeitura = correAgy(raiz, payloadAgy(raiz, 'read_file', { Path: '.checkpoints/orquestrador.md' }));
  exigeSaidaProtojson(rLeitura, 'allow', 'read_file no checkpoint');
});

test('M1: portao-agy.mjs respeita forge.config.json (orquestrador.nome e ramos.prefixo_lote)', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  escreve(
    join(raiz, 'forge.config.json'),
    JSON.stringify({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'nenhum', orquestrador: { nome: 'chefe' }, ramos: { prefixo_lote: 'onda-' } }),
  );
  exigeSaidaProtojson(correAgy(raiz, payloadAgy(raiz, 'edit_file', { Path: '.checkpoints/chefe.md' })), 'deny', 'edit_file no checkpoint chefe');
  exigeSaidaProtojson(correAgy(raiz, payloadAgy(raiz, 'edit_file', { Path: '.checkpoints/orquestrador.md' })), 'allow', 'edit_file no checkpoint antigo');

  spawnSync('git', ['-C', raiz, 'init', '-q', '-b', 'onda-3'], { windowsHide: true });
  const outMerge = exigeSaidaProtojson(correAgy(raiz, payloadAgy(raiz, 'run_command', { CommandLine: 'git merge x' })), 'deny', 'merge em onda-3');
  assert.match(outMerge.reason, /onda-\*/);
  spawnSync('git', ['-C', raiz, 'checkout', '-q', '-b', 'lote-3'], { windowsHide: true });
  exigeSaidaProtojson(correAgy(raiz, payloadAgy(raiz, 'run_command', { CommandLine: 'git merge x' })), 'allow', 'merge em lote-3 fora do prefixo');
});

test('M2: cópia em uso (.forge/hooks/portao/portao.mjs) manda sobre forge/portao/portao.mjs, no mesmo processo Node (sem spawn extra)', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  escreve(
    join(raiz, '.forge', 'hooks', 'portao', 'portao.mjs'),
    "export const decide = (e) => `em-uso|${process.argv[1]}|${e.tool_input?.command ?? ''}`;\n",
  );
  const r = correAgy(raiz, payloadAgy(raiz, 'run_command', { CommandLine: 'git status' }));
  const out = exigeSaidaProtojson(r, 'deny', 'precedência da cópia em uso');
  const [marca, argv1, cmd] = out.reason.split('|');
  assert.equal(marca, 'em-uso');
  assert.ok(argv1.endsWith(ADAPTADOR), `motor deve correr no mesmo processo que ${ADAPTADOR} (argv[1]=${argv1})`);
  assert.equal(cmd, 'git status');
});

test('M2: motor ausente ou inválido devolve exit 0 + deny mencionando forge sync-hooks e sem chaves extras', (t) => {
  const casos = {
    nenhum: (raiz) => rmSync(join(raiz, 'forge', 'portao', 'portao.mjs')),
    sintaxe: (raiz) => escreve(join(raiz, '.forge', 'hooks', 'portao', 'portao.mjs'), 'export const decide = (=> ;\n'),
    'sem decide': (raiz) => escreve(join(raiz, '.forge', 'hooks', 'portao', 'portao.mjs'), 'export const outra = 1;\n'),
    'perfil partido': (raiz) => {
      escreve(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'falso' }));
      escreve(join(raiz, 'forge', 'perfis', 'falso', 'perfil.json'), JSON.stringify({ versao: 1, nome: 'falso', suites: 's.json', mapa: 'm.json', portao: 'nao-existe.mjs' }));
    },
  };
  for (const [nome, estraga] of Object.entries(casos)) {
    const raiz = projeto();
    t.after(() => rmSync(raiz, { recursive: true, force: true }));
    estraga(raiz);
    const r = correAgy(raiz, payloadAgy(raiz, 'run_command', { CommandLine: 'git status' }));
    const out = exigeSaidaProtojson(r, 'deny', `motor inválido (${nome})`);
    assert.match(out.reason, /forge sync-hooks/, `${nome}: reason deve instruir forge sync-hooks`);
  }
});

test('M1 (oráculo fechado): stdin JSON inválido ou vazio devolve exit 0 e {"decision":"allow"} sem travar o trabalho', (t) => {
  const raiz = projeto();
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const bruto of ['{ partido', 'nao e json', '']) {
    const r = correAgy(raiz, bruto);
    exigeSaidaProtojson(r, 'allow', `stdin inválido (${JSON.stringify(bruto)})`);
  }
});
