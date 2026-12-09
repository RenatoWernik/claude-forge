#!/usr/bin/env node
// O corpus do portão no projeto (P21b; kit da Poteto, camada 2: o portão do projeto com corpus de testes). Corre cada caso de forge/portao/corpus.json
// (as regras do núcleo) e de docs/agents/portao-corpus.json (os do projeto, se existir) pelo motor do portão com a configuração e as regras do perfil
// do projeto, e compara o veredito com o esperado.
//   node forge/portao/corpus.mjs [--raiz <projeto>]     saída 0 todos batem; 1 algum caso diferente (listado); 2 uso ou corpus ilegível
// Um caso: { regra?, ferramenta: "Bash" | "PowerShell" | "Edit" | "Write", comando? | ficheiro?, barra: true | false }.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { carregaPerfil, decide, lerConfig } from './portao.mjs';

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
  for (const c of casos) {
    const tool_input = c.comando !== undefined ? { command: c.comando } : { file_path: c.ficheiro.replaceAll('{orquestrador}', nome) };
    const motivo = decide({ tool_name: c.ferramenta, tool_input, cwd: raiz }, { raiz, config, perfil });
    if (!!motivo !== c.barra) diferentes.push(`${c.barra ? 'devia barrar' : 'barrou'}: ${c.ferramenta} ${c.comando ?? c.ficheiro}${c.regra ? ` (${c.regra})` : ''}`);
  }
  return { casos: casos.length, diferentes };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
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
