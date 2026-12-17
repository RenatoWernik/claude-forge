#!/usr/bin/env node
// Lançador e adaptador PreToolUse do portão do Forge para o Antigravity/Gemini (T11, ADR-0019, ADR-0021), versionado em forge/portao/ e
// chamado pelo .agents/hooks.json com `node ../forge/portao/portao-agy.mjs` (cwd = <projeto>/.agents).
// Corre o motor da cópia em uso (<raiz>/.forge/hooks/portao/portao.mjs) ou, se faltar, o desta pasta, com import() no MESMO processo
// (nunca um segundo processo Node: ADR-0019). <raiz> é a pasta duas acima desta.
// Contrato protojson estrito do Antigravity:
//   - saída sempre com código 0 (saída não-zero em hooks de workspace falha aberto no Antigravity);
//   - stdout apenas JSON estrito com chaves em {"decision", "reason"}: {"decision":"deny","reason":"..."} ou {"decision":"allow"};
//   - motor ausente ou inválido: exit 0 + deny instruindo `forge sync-hooks`;
//   - stdin vazio ou JSON inválido: exit 0 + {"decision":"allow"} (nunca prende o trabalho).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '..', '..');

const FERRAMENTAS = {
  run_command: 'Bash',
  write_to_file: 'Write',
  write_file: 'Write',
  replace_file_content: 'Edit',
  multi_replace_file_content: 'MultiEdit',
  edit_file: 'Edit',
  sed_file: 'Edit',
  invoke_subagent: 'Agent',
};

const escreveJson = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

function traduzirEntrada(bruto) {
  const nome = bruto?.toolCall?.name ?? bruto?.tool_name;
  const args = bruto?.toolCall?.args ?? bruto?.tool_input ?? {};
  const tool_name = FERRAMENTAS[nome] ?? nome;
  const tool_input = typeof args === 'object' && args !== null && !Array.isArray(args) ? { ...args } : {};
  if (tool_name === 'Bash') {
    const cmd = tool_input.CommandLine ?? tool_input.command;
    if (cmd !== undefined) tool_input.command = cmd;
  } else if (tool_name === 'Write' || tool_name === 'Edit' || tool_name === 'MultiEdit') {
    const fp = tool_input.file_path ?? tool_input.TargetFile ?? tool_input.Path ?? tool_input.AbsolutePath;
    if (fp !== undefined) tool_input.file_path = fp;
  } else if (tool_name === 'Agent') {
    const sub = tool_input.subagent_type ?? tool_input.TypeName;
    if (sub !== undefined) tool_input.subagent_type = sub;
    const role = tool_input.role ?? tool_input.Role;
    if (role !== undefined) tool_input.role = role;
    const prompt = tool_input.prompt ?? tool_input.Prompt;
    if (prompt !== undefined) tool_input.prompt = prompt;
  }
  return { ...bruto, tool_name, tool_input, cwd: bruto?.cwd || RAIZ };
}

async function principal() {
  const motor = [join(RAIZ, '.forge', 'hooks', 'portao', 'portao.mjs'), join(AQUI, 'portao.mjs')].find((f) => existsSync(f));
  let m, perfil;
  try {
    if (!motor) throw new Error('nem .forge/hooks/portao/portao.mjs nem forge/portao/portao.mjs existem');
    m = await import(pathToFileURL(motor).href);
    if (typeof m.decide !== 'function') throw new Error(`${motor} não exporta decide`);
    perfil = (await m.carregaPerfil?.(RAIZ)) ?? [];
  } catch (e) {
    escreveJson({
      decision: 'deny',
      reason: `portão em falta: corra forge sync-hooks (o motor do portão não carrega: ${String(e?.message ?? e).split('\n')[0]}). Até lá, nenhum comando passa.`,
    });
    return 0;
  }
  let bruto;
  try {
    const texto = readFileSync(0, 'utf8');
    if (!texto.trim()) {
      escreveJson({ decision: 'allow' });
      return 0;
    }
    bruto = JSON.parse(texto);
    if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
      escreveJson({ decision: 'allow' });
      return 0;
    }
  } catch {
    escreveJson({ decision: 'allow' });
    return 0;
  }
  try {
    const motivo = m.decide(traduzirEntrada(bruto), { raiz: RAIZ, perfil });
    if (motivo) {
      escreveJson({ decision: 'deny', reason: String(motivo) });
      return 0;
    }
  } catch { /* erro interno: deixa passar (nunca prende o trabalho) */ }
  escreveJson({ decision: 'allow' });
  return 0;
}

process.exitCode = await principal();
