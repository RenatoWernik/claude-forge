#!/usr/bin/env node
// Guarda do observador (P24, ADR-0010): o hook PreToolUse que confina o agente `observador` no código, não por uma frase.
//   - escrita (Write, Edit, MultiEdit, NotebookEdit): só dentro de <raiz>/observatorio/ (sem `..`, sem sair por ligação simbólica);
//   - Read e Grep: nunca um .env pedido pelo caminho ou pelo glob (o .env.example pode); uma pesquisa ampla do Grep (sem caminho nem glob de .env) não é filtrada aqui;
//   - Bash: só comandos de leitura (deLeitura), sem escapes, redirecionamentos, subcomandos, variáveis nem globs; `gh issue create` só com
//     observatorio.issues = true no forge.config.json e com o rótulo dos achados (achados.rotulo), num comando sozinho;
//   - as outras ferramentas passam (o frontmatter do agente já as limita).
// Ligação: no frontmatter do agente (`hooks:` → PreToolUse), corre só enquanto o observador corre. Com --so-observador, só se aplica
// quando a entrada traz agent_type = "observador" (para o portão do projeto a poder chamar em todas as ferramentas).
// Um erro ou uma entrada ilegível BARRA (é a restrição do papel: na dúvida, não escreve).
//   node forge/observatorio/guarda.mjs [--so-observador]      (entrada do hook no stdin)
// Saída: 0 deixa passar; 2 barra (o motivo e a correção no stderr, que o Claude Code entrega ao agente).
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lerConfig } from '../config.mjs';
import { ehPrincipal } from '../principal.mjs';

export const PASTA = 'observatorio';
const ESCRITA = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const ENV = /(?:^|[\\/\s"'=:])\.env(?!\.example\b)(?:\.[\w.-]+)?(?=$|[\s"'\\/])/;

// Bash numa lista de permissão: o que a guarda não consegue ler com certeza, barra. Por isso, antes de partir o comando:
// nada de escapes (\), redirecionamentos (< >), subcomandos, subshells e variáveis (` $ ( )), globs e expansões (* ? [ ] { }), til no início de uma
// palavra (~ ou x=~/…; o HEAD~1 do git não se expande) nem várias linhas. Sem isto, o bash não tem outra leitura do comando além da
// do partir() abaixo (aspas simples e duplas literais).
const ILEGIVEIS = /[\\<>`$*?[\]{}()\r\n]|(?:^|[\s"'=:])~/;
const GIT_LER = new Set(['log', 'show', 'diff', 'status', 'rev-parse', 'ls-files', 'blame', 'shortlog', 'rev-list', 'cat-file', 'describe']);
const GIT_BRANCH = new Set(['-a', '-r', '-v', '-vv', '--all', '--remotes', '--list', '--show-current']);
const FICHEIROS = new Set(['ls', 'cat', 'head', 'tail', 'wc']);

// comando → [[ficha, …] por segmento], com as aspas tiradas; null se uma aspa fica aberta. Separadores fora das aspas: ; & |
export function partir(cmd) {
  const segs = [[]];
  let ficha = null, aspa = null;
  const fecha = () => {
    if (ficha !== null) segs.at(-1).push(ficha);
    ficha = null;
  };
  for (const c of cmd) {
    if (aspa) {
      if (c === aspa) aspa = null;
      else ficha += c;
    } else if (c === '"' || c === "'") {
      aspa = c;
      ficha ??= '';
    } else if (/\s/.test(c)) fecha();
    else if (';&|'.includes(c)) {
      fecha();
      if (segs.at(-1).length) segs.push([]);
    } else ficha = (ficha ?? '') + c;
  }
  if (aspa) return null;
  fecha();
  return segs.filter((s) => s.length);
}

// lista fechada dos comandos de leitura, ficha a ficha
export function deLeitura(f) {
  if (f.some((x) => /^--output(?:=|$)/.test(x))) return false; // git diff --output=<ficheiro> escreve
  if (FICHEIROS.has(f[0])) return true;
  if (f[0] === 'git') {
    let i = 1;
    while (f[i] === '-C' && f[i + 1] !== undefined) i += 2;
    return GIT_LER.has(f[i]) || (f[i] === 'branch' && f.slice(i + 1).every((x) => GIT_BRANCH.has(x)));
  }
  if (f[0] === 'gh') return (['run', 'issue', 'pr', 'release'].includes(f[1]) && ['list', 'view'].includes(f[2])) || (f[1] === 'pr' && ['diff', 'checks'].includes(f[2]));
  return false;
}

const barra = (motivo, correcao) => ({ ok: false, motivo, correcao });
const passa = { ok: true };

const comparavel = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
// o caminho real: o do antepassado mais fundo que existe + o resto (um ficheiro novo ainda não existe)
function real(p) {
  let a = p;
  const resto = [];
  while (!existsSync(a) && dirname(a) !== a) {
    resto.unshift(a.slice(dirname(a).length + 1));
    a = dirname(a);
  }
  return resolve(realpathSync.native(a), ...resto);
}
export function dentroDaPasta(raiz, caminho) {
  const pasta = real(resolve(raiz, PASTA));
  const alvo = real(isAbsolute(caminho) ? caminho : resolve(raiz, caminho));
  const r = relative(comparavel(pasta), comparavel(alvo));
  return r !== '' && !r.startsWith('..') && !isAbsolute(r) && !r.split(sep).includes('..');
}

function rotulos(f) {
  const r = [];
  for (let i = 0; i < f.length; i++) {
    const m = f[i].match(/^--label=(.*)$/);
    if (m) r.push(...m[1].split(','));
    else if ((f[i] === '--label' || f[i] === '-l') && f[i + 1] !== undefined) r.push(...f[++i].split(','));
  }
  return r.map((x) => x.trim());
}

function bash(cmd, config) {
  if (ILEGIVEIS.test(cmd)) return barra('o comando tem escapes, redirecionamentos, subcomandos, variáveis, globs ou várias linhas', 'escreva em observatorio/ com a ferramenta Write; corra os comandos de leitura numa linha, com nomes de ficheiro literais');
  const segs = partir(cmd);
  if (!segs) return barra('aspa por fechar', 'feche as aspas');
  if (!segs.length) return barra('comando vazio', 'nada a corrigir');
  if (segs.flat().some((x) => ENV.test(` ${x}`))) return barra('o observador nunca lê um .env', 'leia o .env.example ou peça o valor ao responsável');
  if (segs.some((f) => f[0] === 'gh' && f[1] === 'issue' && f[2] === 'create')) {
    const rotulo = config.achados.rotulo;
    if (!config.observatorio.issues) return barra('abrir issues não está autorizado (observatorio.issues = false no forge.config.json)', `escreva a proposta em observatorio/propostas/; só o responsável liga observatorio.issues`);
    if (segs.length > 1) return barra('gh issue create tem de ser um comando sozinho', 'corra-o sem && ; |');
    if (!rotulos(segs[0]).includes(rotulo)) return barra(`a issue do observador leva o rótulo ${rotulo}`, `acrescente --label ${rotulo} e o corpo com --body-file observatorio/propostas/<ficheiro>.md`);
    return passa;
  }
  const fora = segs.find((f) => !deLeitura(f));
  if (fora) return barra(`comando fora da lista de leitura: ${fora.slice(0, 3).join(' ')}`, 'só git log/show/diff/status/…, gh run|issue|pr|release list|view, gh pr diff|checks, ls, cat, head, tail, wc (para pesquisar, use a ferramenta Grep)');
  return passa;
}

// entrada do hook → { ok } | { ok: false, motivo, correcao }
export function decidir(entrada, { raiz, config, soObservador = false }) {
  if (soObservador && entrada.agent_type !== 'observador') return passa;
  const t = entrada.tool_input ?? {};
  if (ESCRITA.has(entrada.tool_name)) {
    const caminho = t.file_path ?? t.notebook_path;
    if (typeof caminho !== 'string' || !caminho) return barra('escrita sem caminho', 'indique o ficheiro dentro de observatorio/');
    return dentroDaPasta(raiz, caminho) ? passa : barra(`o observador só escreve dentro de ${PASTA}/ (pediu ${caminho})`, `grave o caso ou a proposta em ${PASTA}/casos/ ou ${PASTA}/propostas/`);
  }
  const nomes = entrada.tool_name === 'Read' ? [t.file_path] : entrada.tool_name === 'Grep' ? [t.path, t.glob] : [];
  if (nomes.some((n) => typeof n === 'string' && /\.env(?!\.example\b)/.test(n))) return barra('o observador nunca lê um .env', 'leia o .env.example ou peça o valor ao responsável');
  if (entrada.tool_name === 'Bash') return bash(String(t.command ?? ''), config);
  return passa;
}

export function main(argv, { stdin = () => readFileSync(0, 'utf8'), env = process.env, erro = (t) => process.stderr.write(t) } = {}) {
  let d;
  try {
    if (argv.some((a) => a !== '--so-observador')) throw new Error(`argumento desconhecido: ${argv.find((a) => a !== '--so-observador')}`);
    const entrada = JSON.parse(stdin());
    const raiz = env.CLAUDE_PROJECT_DIR || entrada.cwd || process.cwd();
    d = decidir(entrada, { raiz, config: lerConfig(raiz), soObservador: argv.includes('--so-observador') });
  } catch (e) {
    d = barra(`a guarda não conseguiu decidir (${String(e.message).split('\n')[0]})`, 'na dúvida não passa; corrija a entrada ou o forge.config.json');
  }
  if (d.ok) return 0;
  erro(`observador: ${d.motivo}. Correção: ${d.correcao}\n`);
  return 2;
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
