#!/usr/bin/env node
// Hook SessionStart (P17, ADR-0006): garante que o servidor ai-memory DESTE projeto está de pé. Se a porta do projeto (a do .mcp.json)
// não responde, arranca-o escondido e espera até FORGE_AI_MEMORY_ESPERA_MS (10 s por omissão, como o hook do projeto anterior); se responde e é o
// deste projeto, não faz nada nem escreve nada. Nunca se liga a uma porta de portas_proibidas do perfil, e nas outras situações (sem a
// entrada no .mcp.json, sem binário, outro servidor na porta) não arranca nada: diz uma linha. Sai sempre 0 e nunca segura o início
// da sessão (um relógio acaba-o). FORGE_AI_MEMORY_COMANDO_MS muda o prazo de cada comando do ai-memory (1,5 s por omissão).
// Forma do projeto anterior (projeto-anterior em versão anterior, reescrito em Node pela ADR-0003) com o arranque e o estado do v1
// (v1:templates/.claude/hooks/forge-ai-memory.mjs e start-ai-memory.mjs, fb08180, MIT), que só avisava e não arrancava.
//   node forge/memoria/ai-memory-garantir.mjs [--raiz <projeto>]   (raiz: --raiz, senão CLAUDE_PROJECT_DIR, senão a pasta acima de forge/)
// A ativação no .claude/settings.json é do instalador (P21).
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REAL, arranca, aviso, estado } from './start-ai-memory.mjs';
import { ehPrincipal } from '../principal.mjs';

export const ESPERA_MS = 10000;
export const COMANDO_MS = 1500;

export async function garantir(raiz, sys, escrever, { esperaMs = ESPERA_MS } = {}) {
  const e = await estado(raiz, sys);
  if (e.state === 'on') return 0; // a porta do projeto responde e é deste projeto: nada a fazer
  if (e.state !== 'off') { escrever(aviso(e)); return 0; }
  await arranca(raiz, sys, escrever, { esperaMs });
  return 0;
}

if (ehPrincipal(import.meta.url)) {
  const esperaMs = Number(process.env.FORGE_AI_MEMORY_ESPERA_MS) || ESPERA_MS;
  const comandoMs = Number(process.env.FORGE_AI_MEMORY_COMANDO_MS) || COMANDO_MS;
  const dizer = (l) => process.stdout.write(l + '\n');
  const relogio = setTimeout(() => process.stdout.write('ai-memory: estado desconhecido (sem resposta a tempo).\n', () => process.exit(0)), esperaMs + 5000);
  try {
    const i = process.argv.indexOf('--raiz');
    const raiz = resolve(i > 0 && process.argv[i + 1] ? process.argv[i + 1] : process.env.CLAUDE_PROJECT_DIR || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
    const real = REAL();
    // cada comando do ai-memory tem 1,5 s (FORGE_AI_MEMORY_COMANDO_MS): um binário preso não segura a sessão. O botão é dos testes, que correm um
    // binário falso em node e, com a máquina carregada, levavam > 1,5 s só a arrancá-lo (R10: «binário não encontrado» em 23 de 25 falhas)
    await garantir(raiz, { ...real, run: (cmd, args, o) => real.run(cmd, args, { ...o, timeout: comandoMs }) }, dizer, { esperaMs });
  } catch (err) {
    dizer(`ai-memory: estado desconhecido (${String(err.message).split('\n')[0]}).`);
  }
  clearTimeout(relogio);
  process.exitCode = 0;
}
