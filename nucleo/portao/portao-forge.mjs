#!/usr/bin/env node
// Lançador do portão do Forge (P07, ADR-0013), versionado em forge/portao/ e chamado pelo .claude/settings.json com
// `node ${CLAUDE_PROJECT_DIR}/forge/portao/portao-forge.mjs` no PreToolUse (Bash|PowerShell|Edit|Write|MultiEdit|Agent). O nome `portao-<nome>.mjs` cala o
// portão global da máquina (kit portao-global.mjs) neste projeto: as regras do projeto mandam.
// Corre o motor da cópia em uso (<raiz>/.forge/hooks/portao/portao.mjs, refrescada da ponta da main) ou, se faltar, o desta pasta, com import() no
// MESMO processo (nunca um segundo node: o arranque custa ~80 ms). <raiz> é a pasta duas acima desta.
// Saída: 0 deixa passar; 2 barra (a mensagem em stderr vai para o agente). Motor em falta ou que não carrega (erro de sintaxe, sem decide, regras do
// perfil que não carregam) → 2: um portão em falta nunca deixa passar em silêncio. Um erro de uma regra deixa passar, salvo as marcadas
// `bloqueiaEmErro` (decide no motor); um stdin que não é JSON deixa passar.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '..', '..');

async function principal() {
  const motor = [join(RAIZ, '.forge', 'hooks', 'portao', 'portao.mjs'), join(AQUI, 'portao.mjs')].find((f) => existsSync(f));
  let m, perfil;
  try {
    if (!motor) throw new Error('nem .forge/hooks/portao/portao.mjs nem forge/portao/portao.mjs existem');
    m = await import(pathToFileURL(motor).href);
    if (typeof m.decide !== 'function') throw new Error(`${motor} não exporta decide`);
    perfil = (await m.carregaPerfil?.(RAIZ)) ?? [];
  } catch (e) {
    process.stderr.write(`portão em falta: corra forge sync-hooks (o motor do portão não carrega: ${String(e?.message ?? e).split('\n')[0]}). Até lá, nenhum comando passa.\n`);
    return 2;
  }
  try {
    const motivo = m.decide(JSON.parse(readFileSync(0, 'utf8') || '{}'), { raiz: RAIZ, perfil });
    if (motivo) { process.stderr.write(motivo + '\n'); return 2; }
  } catch { /* erro interno: deixa passar (nunca prende o trabalho) */ }
  return 0;
}

process.exitCode = await principal();
