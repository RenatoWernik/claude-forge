#!/usr/bin/env node
// Lotes prontos (pacote P10b; porta do lotes-prontos.mjs do projeto anterior, #459 critério 5, já genérico: só os caminhos e as opções da suíte mudaram).
// Método da Lauren Tan: a regra «uma suíte conjunta quando dois lotes ficam prontos perto» é uma checagem, não uma frase.
// Caso de origem (projeto anterior, 30/11): um lote ficou pronto, esperou 2 h 48 pela suíte de outro lote e só a suíte dele apanhou a falha entre os dois.
// Estado: `.forge/lotes-prontos.json` ({ versao: 1, lotes: [{ lote, commit, pronto_em, suite_em? }], sozinho: [{ quando, motivo, cobertos, outros }] }) no checkout principal
// do repositório (o diretório pai do git-common-dir), um só para todas as worktrees; o `.forge/` é ignorado pelo git (a «versão» é o campo `versao`, como no falhas-conhecidas.json).
// Em `modo: direto` (ADR-0008) não há lotes: o merge verificado nunca marca nenhum e `verificar` aceita sempre.
//   node forge/motor/lotes-prontos.mjs pronto <lote> [<commit>] [--raiz R] [--agora ISO]   # o lote ficou pronto (o merge-verificado.mjs --lote-pronto chama-o): repõe a espera pela suíte
//   node forge/motor/lotes-prontos.mjs verificar [--sozinho "<motivo>"] [--continuacao] [--raiz R] [--agora ISO]   # a suíte do HEAD pode arrancar? 0 sim; 1 não (outro lote pronto há < 2 h e sem suíte)
//   node forge/motor/lotes-prontos.mjs suite [--raiz R] [--agora ISO]                      # a suíte arrancou: os lotes que o HEAD contém têm suíte (deixam de bloquear os outros)
// Quem chama `verificar` e `suite` é a suíte completa (P14a: recusa com saída 5). `--continuacao` (o --continuar da suíte): passa sem repetir a decisão só se TODOS os lotes
// que o HEAD contém já têm suíte arrancada; um --continuar sem suíte arrancada é uma suíte nova e é verificado.
// «Suíte de um lote» = o HEAD contém o commit de pelo menos um lote pronto. O HEAD que não contém nenhum (a main, um ticket) não é suíte de lote: aceita. Os lotes que o HEAD
// contém são cobertos (um ramo de integração com dois lotes cobre os dois); bloqueiam os outros lotes prontos há menos de 2 h e sem suíte. `--sozinho` aceita e fica escrito.
// Falha fechada: um estado ilegível ou de outra versão sai com 2. Saída: 0 ok; 1 recusa; 2 erro de uso ou estado inválido.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehPrincipal } from '../principal.mjs';

export const JANELA_MS = 2 * 3600e3;
class Uso extends Error {}
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true });
const gitOk = (cwd, ...a) => { const r = git(cwd, ...a); if (r.status !== 0) throw new Uso(`git ${a.join(' ')}: ${(r.stderr || r.stdout).trim()}`); return r.stdout.trim(); };

export function ficheiroDeEstado(raiz) {
  const comum = resolve(raiz, gitOk(raiz, 'rev-parse', '--git-common-dir'));
  return join(dirname(comum), '.forge', 'lotes-prontos.json');
}

export function lerEstado(raiz) {
  const f = ficheiroDeEstado(raiz);
  if (!existsSync(f)) return { versao: 1, lotes: [], sozinho: [] };
  let j;
  try { j = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { throw new Uso(`${f} não é JSON (${e.message}): apague-o ou corrija-o; sem estado fiável nada é aceite`); }
  const ok = j?.versao === 1 && Array.isArray(j.lotes) && j.lotes.every((l) => typeof l?.lote === 'string' && /^[0-9a-f]{40}$/.test(l.commit ?? '') && Number.isFinite(Date.parse(l.pronto_em))
    && (l.suite_em === undefined || Number.isFinite(Date.parse(l.suite_em))));
  if (!ok) throw new Uso(`${f}: versao 1 com lotes[] ({ lote, commit, pronto_em, suite_em? }) esperada; apague-o ou corrija-o`);
  return { versao: 1, lotes: j.lotes, sozinho: Array.isArray(j.sozinho) ? j.sozinho : [] };
}

function gravaEstado(raiz, estado) {
  const f = ficheiroDeEstado(raiz), tmp = `${f}.${process.pid}.tmp`;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(tmp, JSON.stringify(estado, null, 1));
  for (let i = 0; ; i++) { // no Windows o rename dá EPERM/EBUSY enquanto outro processo lê o ficheiro
    try { renameSync(tmp, f); return; } catch (e) { if (i === 9) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
  }
}

// o lote ficou pronto neste commit: entrada nova (ou substituída), sem suíte
export function marcaPronto(raiz, lote, commit, agora, extra = {}) { // `extra`: a marca de proveniência do merge-verificado (completa/seletiva)
  const e = lerEstado(raiz);
  e.lotes = [...e.lotes.filter((l) => l.lote !== lote), { lote, commit, pronto_em: agora, ...extra }];
  gravaEstado(raiz, e);
}

const contem = (raiz, head, commit) => git(raiz, 'merge-base', '--is-ancestor', commit, head).status === 0;
function situacao(raiz, estado, agora) {
  const head = gitOk(raiz, 'rev-parse', '--verify', 'HEAD^{commit}');
  const cobertos = estado.lotes.filter((l) => contem(raiz, head, l.commit));
  const outros = estado.lotes.filter((l) => !cobertos.includes(l) && !l.suite_em && Date.parse(agora) - Date.parse(l.pronto_em) < JANELA_MS);
  return { cobertos, outros };
}

export function verificar(raiz, { agora, sozinho, continuacao }) {
  const e = lerEstado(raiz), { cobertos, outros } = situacao(raiz, e, agora);
  if (continuacao && cobertos.length && cobertos.every((l) => l.suite_em)) return { codigo: 0, texto: 'lotes-prontos: a suíte deste HEAD já arrancou e foi aceite (continuação)' };
  if (!cobertos.length || !outros.length) return { codigo: 0, texto: cobertos.length ? 'lotes-prontos: nenhum outro lote pronto à espera de suíte' : 'lotes-prontos: o HEAD não contém nenhum lote pronto (não é a suíte de um lote)' };
  const lista = outros.map((l) => `${l.lote} (pronto às ${l.pronto_em})`).join(', ');
  if (sozinho === undefined || !sozinho.trim()) {
    return { codigo: 1, texto: [`lotes-prontos: RECUSADO: ${lista} está pronto há menos de 2 h e ainda não tem suíte; esta suíte só cobre ${cobertos.map((l) => l.lote).join(', ')}.`,
      'Crie o ramo de integração (integracao-<data>) com a principal e esses lotes, pelo merge verificado (node forge/motor/merge-verificado.mjs <lote> integracao-<data> --aplicar), e corra UMA suíte nele;',
      'ou, se for mesmo para correr este lote sozinho, repita com --sozinho "<motivo>" (o motivo fica escrito em .forge/lotes-prontos.json).'].join('\n') };
  }
  e.sozinho = [...e.sozinho, { quando: agora, motivo: sozinho.trim(), cobertos: cobertos.map((l) => l.lote), outros: outros.map((l) => l.lote) }];
  gravaEstado(raiz, e);
  return { codigo: 0, texto: `lotes-prontos: ACEITE com --sozinho (${sozinho.trim()}); ${lista} fica sem esta suíte; registado em ${ficheiroDeEstado(raiz)}` };
}

// a suíte arrancou: os lotes que o HEAD contém ganham suite_em
export function marcaSuite(raiz, agora) {
  const e = lerEstado(raiz), { cobertos } = situacao(raiz, e, agora);
  for (const l of cobertos) l.suite_em = agora;
  if (cobertos.length) gravaEstado(raiz, e);
  return cobertos.map((l) => l.lote);
}

function lerArgs(argv) {
  const o = { pos: [], raiz: null, agora: null, sozinho: undefined, continuacao: false };
  const valor = (i, n) => { if (i + 1 >= argv.length || (argv[i + 1].startsWith('--') && n !== '--sozinho')) throw new Uso(`${n} precisa de um valor`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--raiz') o.raiz = resolve(valor(i++, a));
    else if (a === '--agora') { o.agora = valor(i++, a); if (!Number.isFinite(Date.parse(o.agora))) throw new Uso('--agora: data ISO'); }
    else if (a === '--sozinho') o.sozinho = valor(i++, a);
    else if (a === '--continuacao') o.continuacao = true;
    else if (a.startsWith('--')) throw new Uso(`argumento desconhecido: ${a}`);
    else o.pos.push(a);
  }
  return o;
}

export function principal(argv, saida = (l) => console.log(l)) {
  const o = lerArgs(argv), [sub, ...resto] = o.pos;
  const raiz = o.raiz ?? gitOk(process.cwd(), 'rev-parse', '--show-toplevel'), agora = o.agora ?? new Date().toISOString();
  if (sub === 'pronto') {
    if (resto.length < 1 || resto.length > 2) throw new Uso('uso: lotes-prontos.mjs pronto <lote> [<commit>]');
    const commit = gitOk(raiz, 'rev-parse', '--verify', `${resto[1] ?? resto[0]}^{commit}`);
    marcaPronto(raiz, resto[0], commit, agora);
    saida(`lotes-prontos: ${resto[0]} pronto em ${commit.slice(0, 7)} (${agora})`);
    return 0;
  }
  if (resto.length) throw new Uso(`${sub}: argumentos a mais`);
  if (sub === 'verificar') { const r = verificar(raiz, { agora, sozinho: o.sozinho, continuacao: o.continuacao }); saida(r.texto); return r.codigo; }
  if (sub === 'suite') { const l = marcaSuite(raiz, agora); saida(`lotes-prontos: suíte arrancada; cobre ${l.length ? l.join(', ') : 'nenhum lote pronto'}`); return 0; }
  throw new Uso('uso: lotes-prontos.mjs (pronto <lote> [<commit>] | verificar [--sozinho "<motivo>"] [--continuacao] | suite) [--raiz R] [--agora ISO]');
}

if (ehPrincipal(import.meta.url)) {
  try { process.exit(principal(process.argv.slice(2))); } catch (e) { console.error(`lotes-prontos: ${e instanceof Uso ? e.message : e.stack}`); process.exit(2); }
}
