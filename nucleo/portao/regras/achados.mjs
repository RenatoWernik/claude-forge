// 9. O merge de um lote na `main` (#461; método da Lauren Tan: um achado que nenhuma checagem apanhou vira uma checagem). A revisão de fecho apanhou a regressão A01, o ciclo de IA paga (R4),
//    a decisão ignorada (R5), o erro 500 da Equipa e a senha em evidências, e ninguém sabia quantos desses achados uma checagem já apanharia. O `achados.md` do fecho ganha a tabela
//    `| Achado | Uma checagem existente o apanharia? | Issue virar-checagem |`: «sim» com o comando entre crases; «não» com `#N` de uma issue que existe e tem o rótulo `virar-checagem`
//    (o caso de origem lá escrito). Sem a tabela, ou com um «não» sem issue, o push para a main que traz esse lote é barrado. Um lote é um ramo `lote-*` (local ou origin/) que o commit
//    empurrado contém e a origin/main ainda não. O `gh` vai UMA vez (a listagem por rótulo; 8 s o token e 15 s a listagem, dentro dos 60 s do hook em .claude/settings.json, porque o timeout do hook deixa passar) e, se falhar, recusa. Esta parte é autónoma (sem imports do repositório):
//    a cópia em uso do hook fica sozinha numa pasta.
// P08 (porte de projeto-anterior, linhas 169–300, em versão anterior): o específico do projeto anterior passa à configuração (forge.config.json):
//    a pasta dos fechos (`achados.pasta`, relativa ao checkout principal; no projeto anterior uma pasta da máquina por variável de ambiente), o rótulo (`achados.rotulo`),
//    o ramo principal (`ramos.principal`) e o prefixo dos lotes (`ramos.prefixo_lote`); o `gh` sem slug (o repositório do push, pelo cwd) e sem
//    `auth token --user`; o executável injetável por opção (no projeto anterior, por variável de ambiente). Sai a deteção «isto é o SC»: a regra corre em qualquer repositório.
//    Ilegível = barrado: cada falha do git ou do gh lança (o motor barra, `bloqueiaEmErro`); só «não é um repositório» não se aplica (ver ../git.mjs), e
//    «ainda não há origin/<principal>» não se aplica à regra dos achados (o floor-guard desse push lê tudo: fasquiasDosLotes).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pushesDoComando } from '../comandos.mjs';
import { fasquiasDoProjeto } from '../fasquias.mjs';
import { MSG_FLOOR_GUARD, avaliaFloorGuard, lerCommits, relatorioFloorGuard } from '../floor-guard.mjs';
import { checkoutPrincipal, dentroDeRepositorio, dentroDoPrazo, erroGit, existeRef, git as gitPadrao, ramoEstrito, topoDe } from '../git.mjs';

export const ETIQUETA = 'virar-checagem';
const SEM_TABELA = (rotulo) => `sem a tabela «achado · uma checagem existente o apanharia? · issue ${rotulo}»`;
const semAcentos = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// as colunas separam-se por `|` fora de crases e sem `\|`: um comando como `grep x | wc` na coluna «sim» não parte a célula
const celulas = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|(?=(?:[^`]*`[^`]*`)*[^`]*$)/).map((c) => c.trim().replace(/\\\|/g, '|'));
export const respostaDe = (r) => { const x = semAcentos(r); return /^sim\b/.test(x) ? 'sim' : /^nao\b/.test(x) ? 'nao' : null; };

// A tabela pelo cabeçalho (três colunas), não pelo título da secção: o «Tabela de achados» do fecho do lote 3 tem outras colunas. Acaba na primeira linha que não é de tabela.
export function lerTabela(texto) {
  const linhas = String(texto).split(/\r?\n/), col = (c, re) => c.findIndex((x) => re.test(x));
  const cabecalho = (l) => { if (!/^\s*\|/.test(l)) return null; const c = celulas(l).map(semAcentos); const r = [col(c, /^achado/), col(c, /(?=.*checagem)(?=.*apanh)/), col(c, /issue/)]; return r.every((i) => i >= 0) ? r : null; };
  const ini = linhas.findIndex((l) => cabecalho(l));
  if (ini < 0) return null;
  const [ia, ic, ii] = cabecalho(linhas[ini]), fora = [];
  for (let i = ini + 1; i < linhas.length && /^\s*\|/.test(linhas[i]); i++) {
    const c = celulas(linhas[i]);
    if (!c.every((x) => /^:?-+:?$/.test(x))) fora.push({ achado: c[ia] ?? '', resposta: (c[ic] ?? '').replace(/[*_]/g, '').trim(), issue: c[ii] ?? '' });
  }
  return { linhas: fora, nenhum: fora.length === 1 && /^nenhum$/i.test(fora[0].achado) && [fora[0].resposta, fora[0].issue].every((x) => /^[—–-]*$/.test(x)) };
}

// `issues` devolve o conjunto dos números das issues com o rótulo; só é chamado quando há um «não» a confirmar. Devolve os problemas (vazio = a tabela é válida).
export function validaTabela(texto, issues, rotulo = ETIQUETA) {
  const t = lerTabela(texto);
  if (!t) return { problemas: [SEM_TABELA(rotulo)] };
  if (!t.linhas.length) return { problemas: ['a tabela não tem linhas (sem achados, escreva uma linha «nenhum | — | —»)'] };
  if (t.nenhum) return { problemas: [] };
  const problemas = []; let conjunto, falhou = false;
  for (const { achado, resposta, issue } of t.linhas) {
    const nome = achado.slice(0, 40) || '(linha sem achado)', r = respostaDe(resposta);
    if (!achado) problemas.push('uma linha da tabela sem o achado');
    else if (r === 'sim') { if (!/`[^`]+`/.test(resposta)) problemas.push(`${nome}: «sim» sem o comando da checagem entre crases`); }
    else if (r === 'nao') {
      const refs = [...issue.matchAll(/#(\d+)|\/issues\/(\d+)/g)].map((m) => Number(m[1] ?? m[2]));
      if (!refs.length) { problemas.push(`${nome}: «não» sem issue ${rotulo} (abra-a com o caso de origem e escreva #N)`); continue; }
      try { conjunto ??= issues(); } catch (e) { if (!falhou) problemas.push(`não consegui confirmar as issues ${rotulo} (gh: ${String(e.message).split('\n')[0]})`); falhou = true; continue; }
      for (const n of refs) if (!conjunto.has(n)) problemas.push(`${nome}: a issue #${n} não existe ou não tem o rótulo ${rotulo}`);
    } else problemas.push(`${nome}: a resposta tem de ser sim ou não (está «${resposta}»)`);
  }
  return { problemas };
}

// O relatório do fecho de um lote: `fecho-<ramo>/achados.md`; senão o `fecho-*/achados.md` cuja linha Entrada/Alvo (das primeiras 15) nomeia o ramo (os nomes das pastas reais
// não saem dos ramos: `lote-p13-c4` → `fecho-lote-c4`, `lote-p13-2` → `fecho-lote-p13-2a`).
export function achadosDoLote(lote, pasta) {
  const direto = join(pasta, `fecho-${lote}`, 'achados.md');
  if (existsSync(direto)) return direto;
  if (!existsSync(pasta)) return undefined;
  const nome = new RegExp(`(?<![\\w-])${lote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  const nomeiam = readdirSync(pasta).filter((n) => n.startsWith('fecho-')).map((d) => join(pasta, d, 'achados.md'))
    .filter((f) => { try { return readFileSync(f, 'utf8').split(/\r?\n/).slice(0, 15).some((l) => /^\W*(?:entrada|alvo)\b/i.test(l) && nome.test(l)); } catch { return false; } }); // um fecho ilegível não nomeia nada
  return nomeiam.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]; // dois fechos do mesmo ramo: vale o mais recente
}

export function problemasDeFecho(lote, { pasta, issues, rotulo = ETIQUETA } = {}) {
  const f = achadosDoLote(lote, pasta);
  if (!f) return [`${lote}: sem o achados.md do fecho em ${pasta} (fecho-${lote}/achados.md, ou um fecho-*/achados.md cuja linha Entrada/Alvo nomeia ${lote})`];
  let texto;
  try { texto = readFileSync(f, 'utf8'); } catch (e) { return [`${lote} (${f}): não consegui ler o achados.md (${e.code ?? e.message})`]; }
  return validaTabela(texto, issues, rotulo).problemas.map((p) => `${lote} (${f}): ${p}`);
}

// Os números das issues com o rótulo, numa só chamada: `gh issue list` no repositório do push (o cwd; o gh acha o repositório pelo remoto, sem slug),
// com a conta que o gh já tem (sem `auth token --user`). `gh` é o executável (por omissão o do PATH) ou um script .mjs/.cjs/.js (testes). Ilegível lança.
export function issuesVirarChecagem({ cwd = process.cwd(), rotulo = ETIQUETA, gh = 'gh' } = {}) {
  const [cmd, pre] = /\.[cm]?js$/.test(gh) ? [process.execPath, [gh]] : [gh, []];
  const r = dentroDoPrazo(cmd, [...pre, 'issue', 'list', '--label', rotulo, '--state', 'all', '--limit', '1000', '--json', 'number'], { cwd, timeout: 15000 });
  if (r.error || r.status !== 0) throw new Error((r.error?.message || r.stderr || `saída ${r.status}`).trim());
  let lista;
  try { lista = JSON.parse(r.stdout); } catch (e) { throw new Error(`o gh não devolveu JSON (${e.message})`); }
  if (!Array.isArray(lista)) throw new Error('o gh não devolveu uma lista');
  return new Set(lista.map((x) => x.number));
}

// Os `git push` deste comando cujo destino é a principal (`ramos.principal`): o diretório de cada um (-C, `cd`/`Set-Location` antes dele, `$w='…'` no mesmo comando; o que não se resolve usa o cwd) e a origem
// (`HEAD`, um ramo ou um commit). `--delete` não conta. Os push de pushesDoComando (../comandos.mjs) cujo destino é a principal.
// Com `literais` (A3, A3b; opção desligada por omissão), o `cd`/`-C`, o remoto e cada refspec com aspas literais leem-se como sem aspas; com expansão na
// parte entre aspas vem com `incerto: true` (sem ler o ramo: não se sabe onde corre nem o que envia). Sem `literais`, um refspec entre aspas fica de fora.
export function pushParaMain(cmd, cwd, ramo = ramoEstrito, principal = 'main', { literais = false } = {}) {
  return pushesDoComando(cmd, cwd, { literais }).filter(({ dir, src, dst, semRefspec, incerto }) => incerto || (semRefspec ? ramo(dir) // `git push` solto: empurra o ramo atual
    : (dst ?? (src === 'HEAD' ? ramo(dir) : src)).replace(/^refs\/heads\//, '')) === principal) // `HEAD` sem destino vai para o ramo atual
    .map(({ dir, src, incerto }) => ({ dir, src, ...(incerto ? { incerto } : {}) }));
}

// Os ramos de lote (locais ou origin/, com o prefixo da configuração) que `src` contém e a origin/<principal> ainda não: os lotes que este push leva para
// a principal (pelas pontas: `git branch --merged`), só para a regra dos achados. `fix-lote-*` não é um lote. Sem origin/<principal> (o primeiro push)
// devolve [], como o projeto anterior (secção 9 em versão anterior): a regra dos achados deixa passar o primeiro push. Um git que falha lança (ilegível = barrado; o projeto anterior
// devolvia []).
export function lotesNovosNoPush(dir, src, { principal = 'main', prefixo = 'lote-', git = gitPadrao } = {}) {
  if (!existeRef(dir, `refs/remotes/origin/${principal}`, git)) return [];
  const r = git(dir, 'branch', '-a', '--merged', src, '--no-merged', `origin/${principal}`, '--format=%(refname:short)');
  if (r.status !== 0 || r.error) throw erroGit(`os ramos de lote que ${src} contém`, r);
  return [...new Set(r.stdout.split(/\r?\n/).map((x) => x.trim().replace(/^origin\//, '')).filter((x) => x.startsWith(prefixo)))];
}

// Os push para a principal de um comando, com o diretório e a raiz de cada um; os diretórios fora de um repositório não se aplicam. Um caminho literal
// entre aspas resolve-se (A3); um com expansão (incerto) não se lê aqui: a ranhura floor-guard barra esse push e pede o caminho literal.
function pushes(cmd, ctx) {
  const ramo = (d) => (dentroDeRepositorio(d) ? ramoEstrito(d, ctx.git) : '');
  return pushParaMain(cmd, ctx.cwd, ramo, ctx.config.principal, { literais: true }).filter(({ dir, incerto }) => !incerto && dentroDeRepositorio(dir));
}
// a pasta dos fechos: `achados.pasta` da configuração, relativa ao checkout principal do repositório do push (comum a todas as worktrees)
export const pastaDosFechos = (dir, pasta, git = gitPadrao) => (isAbsolute(pasta) ? pasta : resolve(checkoutPrincipal(dir, git), pasta));
const opcoesLote = (ctx) => ({ principal: ctx.config.principal, prefixo: ctx.config.prefixoLote, git: ctx.git });

export function fechosSemTabela(cmd, ctx) {
  const { pasta, rotulo } = ctx.config.achados, maus = [], vistos = new Set();
  let lista;
  for (const { dir, src } of pushes(cmd, ctx)) {
    const top = topoDe(dir, ctx.git), uma = () => (lista ??= (ctx.issues ?? issuesVirarChecagem)({ cwd: top, rotulo, gh: ctx.gh })); // uma só listagem para todos os lotes e linhas
    for (const lote of lotesNovosNoPush(dir, src, opcoesLote(ctx))) {
      if (vistos.has(lote)) continue;
      vistos.add(lote);
      maus.push(...problemasDeFecho(lote, { pasta: pastaDosFechos(dir, pasta, ctx.git), issues: uma, rotulo }));
    }
  }
  return maus;
}
// #611: o `HEAD --not --remotes` do push só lê o que ainda não está em nenhum remoto; os commits de um lote que já estão na origin/lote-* chegavam à main sem
// o floor-guard os ver. Todo o push para a principal lê tudo o que leva para ela (`<src> --not origin/<principal>`), com ou sem lotes (P08-ajustes,
// desenho (a)): antes só corria quando lotesNovosNoPush achava um lote pelas pontas, e `git push origin lote-x~1:main` (a ponta do lote fora da fonte)
// levava os commits do lote, já na origin/lote-x, sem ser lido. Sem origin/<principal> (o primeiro push; A2) lê tudo o que `src` contém.
export function fasquiasDosLotes(cmd, ctx, commits = (top, ...revs) => lerCommits(top, revs, ctx.git)) {
  const maus = [];
  for (const { dir, src } of pushes(cmd, ctx)) {
    const principal = `origin/${ctx.config.principal}`, temPrincipal = existeRef(dir, `refs/remotes/${principal}`, ctx.git);
    const fg = avaliaFloorGuard(commits(dir, src, ...(temPrincipal ? ['--not', principal] : [])), { prompts: ctx.config.prompts, fasquias: fasquiasDoProjeto(topoDe(dir, ctx.git)) });
    if (fg.barrados.length) maus.push(relatorioFloorGuard(fg).barrados);
  }
  return maus;
}

const MSG_FECHO = (maus, rotulo) => `portão: push para a main barrado (#461): o fecho do lote não tem a tabela de rendimento da revisão.\n  ${maus.join('\n  ')}\n`
  + 'Cada achado do fecho entra no achados.md na tabela `| Achado | Uma checagem existente o apanharia? | Issue ' + rotulo + ' |`: «sim: `<comando que o apanha>`», ou «não» com o `#N` de uma '
  + `issue com o rótulo ${rotulo} e o caso de origem (p. ex. «nenhuma cadeia de eventos sem ação humana dispara mais do que N chamadas pagas»). `
  + 'O achados.md fica em <pasta achados.pasta do forge.config.json>/fecho-<lote>/achados.md (ou num fecho-*/achados.md cuja linha Entrada/Alvo nomeia o lote). '
  + 'Se o lote já está na main do GitHub e a origin/main local está atrasada, `git fetch -q origin` primeiro. '
  + `O rótulo cria-se uma vez: \`gh label create ${rotulo} --color D93F0B --description "Achado da revisão de fecho que nenhuma checagem apanhou"\`.`;

// As ranhuras `achados` (regra 9) e `fasquias-dos-lotes` (#611) do motor; bloqueiam em erro (RANHURAS em ../portao.mjs).
export const REGRA_ACHADOS = {
  nome: 'achados',
  testaTudo: (cmd, ctx) => { const maus = fechosSemTabela(cmd, ctx); return maus.length ? maus : false; },
  msg: (maus, ctx) => MSG_FECHO(maus, ctx.config.achados.rotulo),
};
export const REGRA_FASQUIAS = {
  nome: 'fasquias-dos-lotes',
  testaTudo: (cmd, ctx) => { const maus = fasquiasDosLotes(cmd, ctx); return maus.length ? maus.join('\n') : false; },
  msg: (texto) => `portão: push para a main barrado (#611). ${MSG_FLOOR_GUARD(texto)}`,
};
