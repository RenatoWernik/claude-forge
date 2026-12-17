#!/usr/bin/env node
// Os hooks do Antigravity/Gemini de um projeto (T11, ADR-0021): gere o `.agents/hooks.json` de forma idempotente,
// preservando outros hooks nomeados do projeto e usando comando relativo a `.agents/` (sem caminhos absolutos da máquina, ADR-0014).
//   node forge/hooks-agy.mjs [--raiz <projeto>]
// Saída: 0 feito (ou nada a fazer); 1 o .agents/hooks.json não é JSON ou não tem a forma esperada (nunca se reescreve); 2 uso errado.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ehPrincipal } from './principal.mjs';

export const NOME_HOOK = 'forge';
export const COMANDO = 'node ../forge/portao/portao-agy.mjs';
export const FERRAMENTAS = [
  'run_command',
  'write_to_file',
  'write_file',
  'replace_file_content',
  'multi_replace_file_content',
  'edit_file',
  'sed_file',
  'invoke_subagent',
];
export const MATCHER = FERRAMENTAS.join('|');
const EVENTOS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'SessionStart', 'Stop', 'SubagentStop', 'PreCompact', 'Notification'];

export class HooksAgyInvalido extends Error {}

const objeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const doForge = (h) => objeto(h) && h.type === 'command' && typeof h.command === 'string' && h.command.includes('portao-agy.mjs');

function esperado() {
  return {
    PreToolUse: [
      {
        matcher: MATCHER,
        hooks: [{ type: 'command', command: COMANDO, timeout: 60 }],
      },
    ],
  };
}

// O texto novo do .agents/hooks.json, ou null quando fica como está. previo: o texto atual (undefined = não há ficheiro).
export function juntarHooks(previo) {
  let s = {};
  if (previo !== undefined) {
    try {
      s = JSON.parse(previo.replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new HooksAgyInvalido(`.agents/hooks.json não é JSON válido (${String(e.message).split('\n')[0]}). O Forge não escreveu nada. Correção: corrija o ficheiro ou mova-o e corra forge sync-hooks`);
    }
    const formaValida = objeto(s) && Object.values(s).every((spec) =>
      objeto(spec)
      && EVENTOS.every((ev) => spec[ev] === undefined || (Array.isArray(spec[ev]) && spec[ev].every(objeto)))
    );
    if (!formaValida) {
      throw new HooksAgyInvalido('.agents/hooks.json não tem a forma esperada (um objeto de hooks nomeados com listas de eventos). O Forge não escreveu nada. Correção: corrija o ficheiro e corra forge sync-hooks');
    }
  }
  const quer = esperado();
  const temFora = Object.entries(s).some(([k, spec]) => k !== NOME_HOOK && Array.isArray(spec.PreToolUse)
    && spec.PreToolUse.some((g) => Array.isArray(g?.hooks) && g.hooks.some(doForge)));
  if (previo !== undefined && !temFora && JSON.stringify(s[NOME_HOOK]) === JSON.stringify(quer)) return null;
  if (temFora) {
    for (const [k, spec] of Object.entries(s)) {
      if (k === NOME_HOOK || !Array.isArray(spec.PreToolUse)) continue;
      const resto = spec.PreToolUse.flatMap((g) => {
        if (!Array.isArray(g?.hooks)) return [g];
        const ficam = g.hooks.filter((h) => !doForge(h));
        return ficam.length === g.hooks.length ? [g] : ficam.length ? [{ ...g, hooks: ficam }] : [];
      });
      if (resto.length) spec.PreToolUse = resto;
      else delete spec.PreToolUse;
    }
  }
  s[NOME_HOOK] = quer;
  return `${JSON.stringify(s, null, 2)}\n`;
}

export const juntarSettings = juntarHooks;

// O que o sync mudaria, sem escrever nada (para o «Pular se» do forge init e para o forge doctor). → [problemas]; [] = sincronizado.
export function porSincronizar(raiz) {
  raiz = resolve(raiz);
  const f = join(raiz, '.agents', 'hooks.json');
  const p = [];
  try {
    if (juntarHooks(existsSync(f) ? readFileSync(f, 'utf8') : undefined) !== null) {
      p.push('.agents/hooks.json sem o hook do Forge deste núcleo');
    }
  } catch (e) {
    p.push(String(e.message).split(' O Forge não escreveu nada.')[0]);
  }
  return p;
}

// → { hooks: 'escrito' | 'igual' }; lança HooksAgyInvalido.
export function sincronizar(raiz) {
  raiz = resolve(raiz);
  const f = join(raiz, '.agents', 'hooks.json');
  const texto = juntarHooks(existsSync(f) ? readFileSync(f, 'utf8') : undefined);
  if (texto !== null) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, texto);
  }
  return { hooks: texto === null ? 'igual' : 'escrito' };
}

export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else {
      erro(`uso: hooks-agy.mjs [--raiz <projeto>]\nargumento desconhecido ou sem valor: ${argv[i]}\n`);
      return 2;
    }
  }
  raiz ??= resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const r = sincronizar(raiz);
    escrever(`forge sync-hooks (Antigravity): .agents/hooks.json ${r.hooks}\n`);
    return 0;
  } catch (e) {
    erro(`forge sync-hooks (Antigravity): ${String(e?.message ?? e).split('\n')[0]}\n`);
    return 1;
  }
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
