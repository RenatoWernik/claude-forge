#!/usr/bin/env node
// Pré-entrega (v2.1.0, L2; porta do pre-entrega.mjs do projeto anterior, #743): as recusas baratas do merge verificado, ditas ao implementador ANTES de entregar, em
// segundos, sem worktree nem suítes. Caso de origem (projeto anterior, 09/12): 11 recusas evitáveis num dia (registo de entrega 3, floor-guard 3, conflito 1, lote sem a
// principal 4), 189 min de tickets parados entre a recusa e a corrida seguinte; nenhuma precisava das suítes para ser vista.
//   node forge/motor/pre-entrega.mjs <ramo> <lote> [--raiz <repo>]      (o mesmo que `forge pre-entrega <ramo> <lote>`)
// Saída: 0 em ordem; 1 há problemas (TODOS listados de uma vez, com a correção de cada um); 2 uso.
// O que confere, pela ordem do merge verificado (as funções dele, as mesmas mensagens):
//   1. a principal: o lote ou o ramo contêm a ponta da origin/<principal> (projeto anterior #460);       2. floor-guard: nenhuma fasquia baixada sem `Limiar-revisto` (#553);
//   3. o registo de entrega e a idade do `ci_run` face à ponta do ramo (seam `entrega`, #591); e numa entrega de ticket (ticket → lote; em modo direto,
//   ticket → principal; nunca uma junção da principal, que traz o que a principal já verificou):
//   4. a ponta do lote contida no ramo (o passo «merge da ponta da integração» do implementador; `pontaDoLote`);
//   5. CONFLITO: `git merge-tree` do ramo contra a ponta do lote, sem tocar em nenhuma árvore de trabalho (`conflito`);
//   6. numerações repetidas: o que o ramo acrescenta numa numeração de `pre_entrega.numeracoes` (forge.config.json do destino; por omissão as decisões
//      do responsável) e o destino, a principal ou QUALQUER lote aberto já tem com outro conteúdo (#731).
// O merge verificado corre este módulo primeiro com `pontaDoLote: false` e `conflito: false`: o lote avança enquanto o ticket espera na fila (exigir a
// ponta recusaria um ticket a cada merge de outro), e o conflito ele próprio vê-o na worktree descartável, antes das suítes, com a prova (saída 1).
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDe, eJuncaoDaMain, exigeEntregaE2E, exigeLimiaresRevistos, exigeMainNoLote, regrasDe } from './merge-verificado.mjs';
import { carregaSeams } from './mv-seams.mjs';
import { desafio as desafioRisco, verificar as verificarRisco } from './risco.mjs';
import { ehPrincipal } from '../principal.mjs';

const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true });
const nomes = (t) => t.split('\0').filter(Boolean);
const curto = (s) => s.slice(0, 7);
const primeira = (r) => (r.stderr || r.stdout || '').trim().split('\n')[0];

// a entrega de um ticket: o que o implementador entrega (e não o que já passou pela verificação noutro sítio)
export const eEntregaDeTicket = (o, R) => (R.eLote(o.destino) || (R.direto && R.ePrincipal(o.destino))) && !R.eLote(o.origem) && !R.ePrincipal(o.origem) && !o.origem.startsWith('refs/mv-grupo/');

// CONFLITO: a junção do ramo com a ponta do destino, sem worktree (git ≥ 2.38); [] = limpa
export function conflitos(raiz, o) {
  const r = git(raiz, 'merge-tree', '--write-tree', '--name-only', '--no-messages', o.destino, o.origem);
  // saída 0 = limpa; > 1 = um git sem `merge-tree --write-tree` (< 2.38): não se confere aqui (o merge verificado vê o conflito na junção, saída 1);
  // recusar recusaria todos os tickets por causa do git da máquina
  if (r.status !== 1) return [];
  const ficheiros = r.stdout.split(/\r?\n/).slice(1).filter(Boolean);
  return [`CONFLITO ao juntar ${o.origem} em ${o.destino}: ${ficheiros.join(', ')}. Junte a ponta de ${o.destino} ao ramo e resolva (num registo por ordem, como o das decisões, fiquem as linhas dos dois lados e renumere as do ramo)`];
}

// as pontas contra as quais uma numeração nova não se pode repetir: o destino, a principal e todos os lotes abertos (locais e da origem), sem os que já
// contêm o ramo (o número veio dele) nem pontas repetidas
export function pontas(raiz, o, R) {
  const lotes = R.direto ? [] : git(raiz, 'for-each-ref', '--format=%(refname)', `refs/heads/${R.config.ramos.prefixo_lote}*`, `refs/remotes/origin/${R.config.ramos.prefixo_lote}*`).stdout.split(/\r?\n/).filter(Boolean);
  const vistas = new Set(), r = [];
  for (const ref of [o.destino, R.MAIN, ...lotes]) {
    const sha = git(raiz, 'rev-parse', '--verify', '-q', `${ref}^{commit}`).stdout.trim();
    if (!sha || vistas.has(sha)) continue;
    vistas.add(sha);
    if (git(raiz, 'merge-base', '--is-ancestor', o.origem, sha).status === 0) continue;
    r.push({ ref: ref.replace(/^refs\/(?:heads|remotes)\//, ''), sha });
  }
  return r;
}

// as entradas de uma numeração numa árvore: [{ numero, chave }] (chave = o nome do ficheiro ou a linha inteira: o mesmo número com a mesma chave é a
// mesma entrada, já junta por outro caminho; com outra chave é uma colisão)
function entradas(raiz, ref, regra, re) {
  if (regra.pasta) {
    const t = git(raiz, 'ls-tree', '--name-only', '-z', `${ref}:${regra.pasta.replace(/\/+$/, '')}`);
    return t.status === 0 ? nomes(t.stdout).map((n) => ({ numero: re.exec(n)?.[1], chave: n })).filter((x) => x.numero) : [];
  }
  const t = git(raiz, 'show', `${ref}:${regra.ficheiro}`);
  return t.status === 0 ? t.stdout.split(/\r?\n/).map((l) => ({ numero: re.exec(l)?.[1], chave: l.trimEnd() })).filter((x) => x.numero) : [];
}

// o que o ramo acrescenta em cada numeração desde o ponto de partida e o destino, a principal ou um lote aberto já tem com outra chave → [mensagens]
export function colisoes(raiz, o, R, lista = pontas(raiz, o, R)) {
  const mb = git(raiz, 'merge-base', o.destino, o.origem);
  if (mb.status !== 0) return [`numerações: não consegui ler o ponto de partida de ${o.origem} contra ${o.destino} (${primeira(mb)})`];
  const base = mb.stdout.trim(), maus = [];
  for (const regra of R.config.pre_entrega.numeracoes) {
    const re = new RegExp(regra.expressao, 'm');
    // novo = um NÚMERO que o ponto de partida não tem (editar o título de uma decisão ou renomear um ficheiro numerado não é uma numeração nova)
    const naBase = new Set(entradas(raiz, base, regra, re).map((x) => x.numero));
    const novas = entradas(raiz, o.origem, regra, re).filter((x) => !naBase.has(x.numero));
    const porNumero = new Map();
    for (const x of novas) (porNumero.get(x.numero) ?? porNumero.set(x.numero, []).get(x.numero)).push(x.chave);
    for (const [n, cs] of porNumero) if (cs.length > 1) maus.push(`${regra.nome} ${n} repetida no próprio ramo: ${cs.join(' | ')}`);
    for (const p of lista) {
      const deles = entradas(raiz, p.sha, regra, re);
      for (const x of novas) {
        const outras = deles.filter((y) => y.numero === x.numero && y.chave !== x.chave);
        if (outras.length) maus.push(`${regra.nome} ${x.numero} repetida: «${x.chave}» (do ramo) e «${outras[0].chave}» (já em ${p.ref}, ${curto(p.sha)}); renumere a do ramo`);
      }
    }
  }
  return [...new Set(maus)];
}

// Os problemas da entrega de `o.origem` para `o.destino` ([] = em ordem). `entrega` = o seam (carregaSeams().entrega) ou null (desligado); `R` e `A`/`B`
// opcionais (o merge verificado já os tem). Nunca lança por um problema da entrega: só por um ref que não existe (Error).
export function problemasDaEntrega(raiz, o, { R = null, A = null, B = null, saida = () => {}, entrega = null, gh, pontaDoLote = true, conflito = true } = {}) {
  const sha = (ref) => git(raiz, 'rev-parse', '--verify', '-q', `${ref}^{commit}`).stdout.trim();
  A ??= sha(o.destino); B ??= sha(o.origem);
  if (!A || !B) throw new Error(`pre-entrega: ${!A ? o.destino : o.origem} não existe em ${raiz}`);
  R ??= regrasDe(configDe(raiz, A));
  const p = [];
  const tenta = (f) => { try { f(); } catch (e) { p.push(e.message); } };
  tenta(() => exigeMainNoLote(raiz, o, A, B, R));
  tenta(() => exigeLimiaresRevistos(raiz, o, saida, R));
  tenta(() => exigeEntregaE2E(raiz, o, R, { entrega, gh }));
  const M = R.eLote(o.destino) && !R.ePrincipal(o.origem) ? sha(R.MAIN) : '';
  if (!R.ePrincipal(o.origem)) tenta(() => verificarRisco(raiz, A, B, null, M ? { principal: M } : {}));
  // M10: num lote, antecipa o conflito código + teste protegido face à principal antes de aceitar outro ticket no lote
  if (M && M !== A) {
    try {
      desafioRisco(raiz, M, B);
    } catch (e) {
      if (/alterou código e teste de aceitação/.test(e.message)) {
        p.push(`lote ${o.destino} já alterou o outro lado (código ou teste de aceitação) face a ${R.MAIN}: ${e.message}. Integre o lote na principal antes de enviar este ticket`);
      } else if (!/configure forge\.risco\.json/.test(e.message)) {
        p.push(e.message);
      }
    }
  }
  if (eEntregaDeTicket(o, R) && !eJuncaoDaMain(raiz, o, R.MAIN)) {
    if (pontaDoLote && git(raiz, 'merge-base', '--is-ancestor', A, B).status !== 0) p.push(`${o.origem} não tem a ponta de ${o.destino} (${curto(A)}): antes de entregar, junte-a ao ramo (git merge ${o.destino}), corra de novo os testes afetados e repita`);
    if (conflito) p.push(...conflitos(raiz, o));
    p.push(...colisoes(raiz, o, R));
  }
  return p;
}

export const USO = 'uso: forge pre-entrega <ramo> <lote> [--raiz <repo>]   (node forge/motor/pre-entrega.mjs <ramo> <lote> [--raiz <repo>])';
// argv → código de saída (0 em ordem, 1 problemas, 2 uso)
// os argumentos → { origem, destino, raiz } ou null (uso errado)
export function lerArgs(argv) {
  const a = [...argv], i = a.indexOf('--raiz');
  if (i >= 0 && (!a[i + 1] || a[i + 1].startsWith('--'))) return null;
  const raiz = i >= 0 ? resolve(a.splice(i, 2)[1]) : null;
  return a.length === 2 && !a.some((x) => x.startsWith('--')) ? { origem: a[0], destino: a[1], raiz } : null;
}

export async function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t), gh, seams } = {}) {
  const args = lerArgs(argv);
  if (!args) { erro(`${USO}\n`); return 2; }
  const { raiz } = args, o = { origem: args.origem, destino: args.destino, aplicar: false };
  try {
    const r = raiz ?? git(process.cwd(), 'rev-parse', '--show-toplevel').stdout.trim();
    if (!r) throw new Error('não estou num repositório git (use --raiz <repo>)');
    const s = await carregaSeams(seams);
    const p = problemasDaEntrega(r, o, { entrega: s.entrega, gh, saida: (l) => escrever(`${l}\n`) });
    if (!p.length) { escrever(`pre-entrega: ${o.origem} → ${o.destino}: em ordem (principal contida, floor-guard, registo de entrega, ponta do lote, sem conflito, sem numerações repetidas)\n`); return 0; }
    erro(`pre-entrega: ${o.origem} → ${o.destino} NÃO está pronta (${p.length} problema(s)); corrija todos e repita:\n${p.map((x) => `  - ${x.replace(/\n/g, '\n    ')}`).join('\n')}\n`);
    return 1;
  } catch (e) { erro(`pre-entrega: ${e.message}\n`); return 2; }
}

if (ehPrincipal(import.meta.url)) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
