#!/usr/bin/env node
// O corpus do portão no projeto (P21b; kit da Poteto, camada 2: o portão do projeto com corpus de testes). Corre cada caso de forge/portao/corpus.json
// (as regras do núcleo) e de docs/agents/portao-corpus.json (os do projeto, se existir) pelo motor do portão com a configuração e as regras do perfil
// do projeto, e compara o veredito com o esperado.
//   node forge/portao/corpus.mjs [--raiz <projeto>]     saída 0 todos batem; 1 algum caso diferente (listado); 2 uso ou corpus ilegível
// Um caso: { regra?, so_regra?, ferramenta: "Bash" | "PowerShell" | "Edit" | "Write" | "Agent", comando? | ficheiro? | tool_input?, entrada?, ramo?, barra: true | false }.
//   O veredito é o do portão inteiro. so_regra: true (#18) compara só o da `regra` (barra: ela está entre as que barram; não barra: ela não está),
//          independente das outras regras e do repositório onde o corpus corre (as regras do push leem os commits do repositório).
//   entrada: os outros campos da entrada do hook (#18: `agent_id` e `agent_type` de um subagente, na forma real do PreToolUse).
//   ramo: o ramo do HEAD que as regras leem em qualquer diretório (sem ele, o do repositório).
//   {orquestrador} e {principal} (no comando, no ficheiro e no ramo) são orquestrador.nome e ramos.principal do forge.config.json.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { avalia, carregaPerfil, lerConfig } from './portao.mjs';
import { ehPrincipal } from '../principal.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));

export async function correr(raiz) {
  const config = lerConfig(raiz);
  const perfil = (await carregaPerfil(raiz)) ?? [];
  let nome = 'orquestrador';
  try {
    nome = JSON.parse(readFileSync(join(raiz, 'forge.config.json'), 'utf8').replace(/^\uFEFF/, '')).orquestrador?.nome || nome;
  } catch { /* sem configuração: o padrão */ }
  const casos = [join(AQUI, 'corpus.json'), join(raiz, 'docs', 'agents', 'portao-corpus.json')]
    .filter((f) => existsSync(f))
    .flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).casos.map((c) => ({ ...c, origem: f })));
  const diferentes = [];
  const troca = (x) => x.replaceAll('{orquestrador}', nome).replaceAll('{principal}', config.principal);
  for (const c of casos) {
    const tool_input = c.comando !== undefined ? { command: troca(c.comando) } : c.ficheiro !== undefined ? { file_path: troca(c.ficheiro) } : (c.tool_input ?? {});
    const fora = avalia({ ...c.entrada, tool_name: c.ferramenta, tool_input, cwd: raiz }, { raiz, config, perfil, ...(c.ramo !== undefined && { ramo: () => troca(c.ramo) }) });
    const barrou = c.so_regra ? fora.some((x) => x.nome === c.regra) : fora.length > 0;
    const alvo = c.comando ?? c.ficheiro ?? c.tool_input?.subagent_type ?? c.tool_input?.role ?? '';
    if (barrou !== c.barra) diferentes.push(`${c.barra ? 'devia barrar' : 'barrou'}: ${c.ferramenta} ${alvo}${c.regra ? ` (${c.regra})` : ''}${c.entrada?.agent_type ? ` [${c.entrada.agent_type}]` : ''}`);
  }
  return { casos: casos.length, diferentes };
}

if (ehPrincipal(import.meta.url)) {
  const a = process.argv.slice(2);
  const ok = a.length === 0 || (a.length === 2 && a[0] === '--raiz');
  if (!ok) {
    process.stderr.write('uso: corpus.mjs [--raiz <projeto>]\n');
    process.exitCode = 2;
  } else {
    try {
      const r = await correr(resolve(a[1] ?? process.cwd()));
      process.stdout.write(`corpus do portão: ${r.casos} casos, ${r.diferentes.length} diferente(s)\n${r.diferentes.map((d) => `  ${d}\n`).join('')}`);
      process.exitCode = r.diferentes.length ? 1 : 0;
    } catch (e) {
      process.stderr.write(`corpus do portão: ${String(e?.message ?? e).split('\n')[0]}\n`);
      process.exitCode = 2;
    }
  }
}
