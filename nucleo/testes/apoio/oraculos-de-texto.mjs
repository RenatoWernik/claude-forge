// Oráculos dos textos do Forge (modelos de texto do P18, guias do P23, observador do P24), num módulo de apoio para os testes os
// partilharem sem importar um .test.mjs (que voltaria a registar os testes dele).
//   1. citações: cada script ou comando citado existe: `forge/<x>` → `nucleo/<x>` (ou um dos ficheiros que o forge init escreve
//      em forge/); `node <caminho>` só sob `forge/`; `forge <comando>` → um comando do bin/forge.mjs; nenhum `.ps1`;
//   2. termos proibidos: os do verificar-especificos, as regras do verificar-dados-pessoais e a lista fechada EXTRA abaixo (os
//      termos da «Reprova» do P18 que os dois verificadores não apanham), cada termo da EXTRA com o seu caso.
// Os literais proibidos montam-se por partes (j) para este ficheiro não ser apanhado pelos próprios verificadores.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TERMOS } from '../../../scripts/verificar-especificos.mjs';
import { REGRAS } from '../../../scripts/verificar-dados-pessoais.mjs';

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const j = (...p) => p.join('');

// ---- 1. citações -------------------------------------------------------------------------------------------------------------------
const FONTE_CLI = readFileSync(join(RAIZ, 'bin', 'forge.mjs'), 'utf8');
// os comandos do `forge`: os do texto de uso que o main despacha (cada um aparece como literal no código)
export const COMANDOS = [...new Set([...FONTE_CLI.matchAll(/forge\.mjs ([a-z][\w-]*)/g)].map((m) => m[1]))].filter((c) => FONTE_CLI.includes(`'${c}'`));
// os ficheiros que o forge init escreve em forge/ (não têm fonte em nucleo/)
export const GERADOS = ['VERSAO', 'MANIFESTO.json'].filter((g) => FONTE_CLI.includes(`'${g}'`));

export function citacoes(texto) {
  const forge = [...texto.matchAll(/(?<![\w./$-])forge\/([A-Za-z0-9_./-]*[A-Za-z0-9_])/g)].map((m) => m[1]);
  const node = [...texto.matchAll(/\bnode ([^\s`"']+\.(?:mjs|cjs|js))/g)].map((m) => m[1]);
  const cli = [...texto.matchAll(/`forge ([a-z][\w-]*)/g)].map((m) => m[1]);
  const ps1 = [...texto.matchAll(/[\w./-]*\.ps1\b/gi)].map((m) => m[0]);
  // todo o script .mjs/.cjs citado, com ou sem `node` à frente (`"$raiz/forge/x.mjs"` nos hooks do git e
  // `"${CLAUDE_PROJECT_DIR}/forge/x.mjs"` nos hooks do Claude Code contam como forge/x.mjs)
  // um nome antes da extensão: `*.mjs` (gitattributes) não é um script
  const scripts = [...texto.matchAll(/[\w./$-]*[\w$-]\.(?:mjs|cjs)\b/g)].map((m) => m[0].replace(/^(?:\$raiz)?\/(?=forge\/)/, ''));
  return { forge, node, cli, ps1, scripts };
}

export function problemasDeCitacao(texto) {
  const c = citacoes(texto);
  const p = [];
  const noNucleo = (x) => GERADOS.includes(x) || existsSync(join(RAIZ, 'nucleo', x));
  for (const x of c.forge) if (!noNucleo(x)) p.push(`forge/${x} não existe em nucleo/`);
  for (const x of c.node) if (!x.startsWith('forge/')) p.push(`node ${x}: só se citam scripts do núcleo (forge/...)`);
  for (const x of c.cli) if (!COMANDOS.includes(x)) p.push(`forge ${x}: comando que o bin/forge.mjs não tem`);
  for (const x of c.ps1) p.push(`${x}: os scripts do Forge são em Node (ADR-0003)`);
  for (const x of c.scripts) {
    if (!x.startsWith('forge/')) p.push(`${x}: script sem o caminho instalado forge/... (só se citam scripts do núcleo)`);
    else if (!noNucleo(x.slice('forge/'.length))) p.push(`${x} não existe em nucleo/`);
  }
  return [...new Set(p)];
}

// ---- 2. nada do projeto de origem, da pessoa ou da máquina ------------------------------------------------------------------------
export const EXTRA = [
  { id: 'contas-de-anuncios', re: /\bcontas? de an[úu]ncios\b/i, caso: j('nunca escreve em contas de an', 'úncios reais') },
  { id: 'anuncios', re: /\ban[úu]ncios?\b/i, caso: j('o an', 'úncio da campanha') },
  { id: 'lingua-fixa', re: /\bPT-(?:PT|BR)\b/, caso: j('peças em PT', '-PT') },
  { id: 'decisao-numerada', re: /\bD-\d{4}\b/, caso: j('(D-', '0093)') },
  { id: 'issue-numerada', re: /(?<![\w&])#\d{3,}\b/, caso: j('(#', '459)') },
  { id: 'pessoa', re: new RegExp(j('\\b(?:ren', 'ato|wer', 'nik)'), 'i'), caso: j('o Ren', 'ato decide') },
  { id: 'projeto-de-origem', re: new RegExp(j('\\b(?:Sistema Completo|SC|Kr', 'iti)\\b')), caso: j('regras do S', 'C') },
  { id: 'nome-de-modelo', re: /\b(?:opus|sonnet|haiku|fable)\b|\bgpt-\d/i, caso: j('Son', 'net 5.5, high') },
  { id: 'runner-da-maquina', re: /\bubicloud\b/i, caso: j('CI da Ubi', 'cloud') },
];

export function termosProibidos(texto) {
  const achados = [];
  texto.split(/\r?\n/).forEach((linha, i) => {
    for (const t of TERMOS) if (t.re.test(linha)) achados.push(`${i + 1}: ${t.id}`);
    for (const r of REGRAS) if (new RegExp(r.re.source, r.re.flags.replace('g', '')).test(linha)) achados.push(`${i + 1}: ${r.id}`);
    for (const t of EXTRA) if (t.re.test(linha)) achados.push(`${i + 1}: ${t.id}`);
  });
  return achados;
}
