#!/usr/bin/env node
// Merge verificado (pacote P10a; porta do merge-verificado.mjs do projeto anterior, ramo fix-win-seletivo = versão anterior + #632 + #710, generalizada pelo forge.config.json).
// Método da Lauren Tan: cada classe repetida vira uma checagem. No projeto anterior, 7+ regressões de integração entre lotes só apareceram na suíte completa,
// 3 h depois, e um vermelho herdado foi aceite como «pré-existente» por juízo do agente. Este script faz o merge numa worktree DESCARTÁVEL, corre as
// suítes afetadas pela UNIÃO dos dois lados e só deixa avançar o destino se nada de novo ficou vermelho. Só biblioteca padrão.
//   node forge/motor/merge-verificado.mjs <origem> <destino> [--aplicar] [--ja-falhava <id>]... [--so <suíte,suíte>] [--lote-pronto] [--completo] [--sem-retoma]
//        [--destacado] [--ci | --local] [--ci-fluxo <ref>] [--raiz <repo>] [--sem-deps] [--sem-fail-fast] [--sem-entrada]
//   node forge/motor/merge-verificado.mjs --grupo <t1,t2[,t3,t4]> <destino> [--aplicar] [...]   (piloto, P12)
// Ramos pela configuração DO DESTINO (forge.config.json no commit do destino: um ramo não muda as regras que o verificam): `ramos.principal`
// (a «main»), `ramos.prefixo_lote` (os lotes) e `modo` (lotes | direto, ADR-0008). Em `direto` não há lotes: as regras dos lotes desligam-se e o
// floor-guard vale para o ticket → principal.
// 0. (projeto anterior #460) um destino lote que não tem a origin/<principal> só aceita uma origem que a contém (a própria, ou um fix lote+principal): «junte primeiro
//    a principal neste lote». A recusa (saída 2) sai antes de qualquer worktree ou suíte, e sem rede o lote também não recebe nada;
// 1. worktree descartável no commit do destino (<tmp>/mv-XXXXXX); `git merge <origem>` lá dentro (um conflito sai com 1);
// 2. as afetadas (afetadas.mjs) sobre `git diff base..destino` ∪ `base..origem` (base = merge-base): o que cada lado mudou;
// 3. as suítes pelo executor (`--continuar` enquanto sair 3);
// 4. cada vermelho é «pré-existente» só se estiver na lista de falhas conhecidas (manifesto.falhas) NO DESTINO (a lista que o ramo traz não conta), ou se
//    uma corrida das mesmas suítes no destino (worktree à parte, sem o merge) o reproduzir; a prova fica em <raiz>/.forge/merge-verificado/. Senão: NOVA FALHA.
//    (T9) Reproduzir é ficar vermelho no destino com o mesmo id NA MESMA unidade: numa suíte `node-test`, o mesmo ficheiro e o mesmo bloco. O mesmo id
//    noutra unidade é outro vermelho. A lista vale pelo id, com ou sem unidade;
//    A nota «já falhava» de um agente (--ja-falhava) nunca decide: só é confrontada com o destino;
// 5. verde: `--aplicar` avança o ramo local do destino ao commit verificado (fast-forward; NUNCA a principal, em nenhum modo: o merge na principal é do
//    orquestrador). Sem `--aplicar` é um ensaio. `--so a,b` é um ensaio PARCIAL (só essas das afetadas): nunca se combina com `--aplicar`.
// Falha fechada: um id ao nível da unidade (`unidade:<suíte>`: erro, limite, lint, nada lido) só passa pela lista; uma unidade que correu 0 testes ou uma
// prova vazia nunca é verde nem pré-existente; antes de correr, cada worktree descartável passa o gancho `preflight` do perfil de stack (saída 4; P14a).
// (projeto anterior #553) um ticket que baixa uma fasquia sem `Limiar-revisto: #<issue> <motivo>` recusa a junção (saída 2); (#611) também lote → principal; (#461) um
// ensaio lote → principal recusa à partida um lote cujo fecho não tem a tabela «achado · checagem · issue» (achados.pasta e achados.rotulo da config).
// (#479) CARGA: um teste lido pelo nome que falha na junção mas NÃO no destino é re-corrido isolado 3×; 3/3 e a sequência completa verde na junção → `CARGA <id>` (não reprova; issue flaky);
// falha ≥ 1 → NOVA FALHA. (T6, regra única dos intermitentes) vale em todos os tipos de suíte com caminho de isolamento; cada repetição (do isolado, do
// conjunto e do complemento) corre com a árvore reposta ao estado de antes da 1.ª corrida; no modo CI não há CARGA (o conjunto correu num runner remoto);
// cada vermelho é classificado na unidade em que falhou (numa suíte `node-test`, o ficheiro e o bloco: o mesmo id noutra unidade é outro vermelho, e a
// linha diz a unidade: `CARGA <id> (<suíte>, <ficheiro> [<bloco>])`). (#478) RE-CORRIDA SELETIVA depois de uma corrida completa do mesmo par: afetadas(diff incremental) ∪ vermelhas da anterior;
// um ficheiro partilhado (núcleo + `partilhados` do mapa) → completa; `--completo` força-a. (#476) `FALHA DO LOTE`: lote → principal com um vermelho que
// passa na principal; com destino lote a saída separa «pré-existente na principal» de «só no lote». (#548) entre voltas do executor um vermelho por
// confirmar pára o motor (executor --parar) e é confirmado; NOVA → a junção pára e reprova; uma paragem sem NOVA nunca acaba verde (saída 3);
// `--sem-fail-fast` corre tudo. (#711) uma corrida por worktree: o cadeado .forge/merge-verificado/cadeado.lock recusa a segunda (saída 5).
// Seams (mv-seams.mjs): CI `--ci`/`--local`/`--ci-fluxo` e o complemento Windows (#710, P13), entrada da fila e `--sem-entrada` (P11), `--grupo` (P12),
// `--lote-pronto`, `--destacado` (lancaDestacado), retoma e ordem (P10b), entrega E2E e DORA (P15). `--sem-deps` salta a cache de dependências (cache-deps.mjs, P14b).
// Saída: 0 verde; 1 NOVA FALHA ou conflito; 2 erro de uso ou lote atrás da principal; 3 incompleto (repetir); 4 ambiente de testes errado (preflight,
// disco, ENOSPC); 5 ocupado (outra corrida do merge verificado nesta worktree).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerConfig, lerJson, validarConfig } from '../config.mjs';
import { problemasDeCrescimento, problemasDeForma } from './falhas-conhecidas.mjs';
import { afetadas, preparar } from './afetadas.mjs';
import { TENTATIVAS, TOKENS, aLancar, contagens, cwdDe, desfazTap, escapaRegex, estadoDe, executa, fotografaArvore, lerFotoPreparada, repoeArvore, testesDoTap } from './executor.mjs';
import { registarFlaky } from './flaky-issues.mjs';
import { idsDeFalha, lerFormatos } from './formatos.mjs';
import { alvosDoPerfil, prepararDependencias, semDependencias } from './cache-deps.mjs';
import { preflight as preflightCompleto } from './preflight.mjs';
import { desfazLigacoes } from './limpar-testes.mjs';
import { casa, comSensiveisDoPerfil, decideWindows, lerLista } from './mv-windows.mjs';
import { PACOTE, carregaSeams } from './mv-seams.mjs';
import { colisoes, problemasDaEntrega } from './pre-entrega.mjs';
import { avaliaFloorGuard, commitsDe, relatorioFloorGuard } from '../portao/floor-guard.mjs';
import { fasquiasDoProjeto } from '../portao/fasquias.mjs';
import { issuesVirarChecagem, pastaDosFechos, problemasDeFecho } from '../portao/regras/achados.mjs';
import { ehPrincipal } from '../principal.mjs';

export class Uso extends Error {}
export class Ambiente extends Error {} // saída 4
export class Ocupado extends Error {} // saída 5
class Incompleto extends Error {} // uma corrida de confirmação que não acabou: saída 3
const IDENT = ['-c', 'user.name=merge-verificado', '-c', 'user.email=merge-verificado@local'];
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true });
const gitOk = (cwd, ...a) => { const r = git(cwd, ...a); if (r.status !== 0) throw new Uso(`git ${a.join(' ')}: ${(r.stderr || r.stdout).trim()}`); return r.stdout.trim(); };
const curto = (sha) => sha.slice(0, 7);
const lerJsonF = (f) => JSON.parse(readFileSync(f, 'utf8'));
const pastaProva = (raiz) => join(raiz, '.forge', 'merge-verificado');
export const baseDe = (nome) => nome.replace(/@windows$/, ''); // um complemento `x@windows` (P13) tem as regras da suíte x

// As regras dos ramos a partir da configuração: a principal, os lotes e o modo. Em `direto` nenhum ramo é lote.
const PRE = '(?:refs\\/heads\\/|refs\\/remotes\\/origin\\/|origin\\/)?';
export function regrasDe(config) {
  const lote = new RegExp(`^${PRE}${escapaRegex(config.ramos.prefixo_lote)}`), principal = new RegExp(`^${PRE}${escapaRegex(config.ramos.principal)}$`);
  const direto = config.modo === 'direto';
  return { config, direto, principal: config.ramos.principal, MAIN: `origin/${config.ramos.principal}`, eLote: (r) => !direto && lote.test(r), ePrincipal: (r) => principal.test(r),
    semPrefixo: (r) => r.replace(/^(?:refs\/heads\/|refs\/remotes\/origin\/|origin\/)/, '') };
}
// a configuração tal como está no commit do destino (validada, com os padrões)
export function configDe(raiz, sha) {
  const r = git(raiz, 'show', `${sha}:forge.config.json`);
  if (r.status !== 0) throw new Uso(`o destino (${curto(sha)}) não tem forge.config.json: corra forge init e faça commit dele`);
  try { return validarConfig(JSON.parse(r.stdout.replace(/^\uFEFF/, ''))); } catch (e) { throw new Uso(`forge.config.json do destino (${curto(sha)}): ${e.message}`); }
}

// os ficheiros que cada lado mudou desde o merge-base, juntos (a regressão nasce na junção)
export function uniaoDeFicheiros(raiz, a, b) {
  const base = gitOk(raiz, 'merge-base', a, b), lado = (x) => gitOk(raiz, 'diff', '--name-only', '--no-renames', '-z', base, x).split('\0').filter(Boolean);
  return [...new Set([...lado(a), ...lado(b)])].sort();
}

// Os ids dos testes vermelhos de uma unidade, iguais em duas worktrees diferentes (sem caminhos absolutos): node --test (TAP) → `<suite>::<teste>` (só as
// folhas); um formato `resumo` do perfil → o `falha_id` dele (o `limpar` tira o que um merge desloca, ex.: linha:coluna). Nada lido → `unidade:<suite>`.
// `formatos` = os do perfil da worktree (formatos.mjs; sem perfil, nenhum: só o id da unidade, que só a lista absolve).
export function falhasDeSaida({ formato, nome }, texto, formatos = {}) {
  let ids = [];
  if (formato !== 'tap' && formato !== undefined && formato !== 'codigo') ids = idsDeFalha(formatos[formato], texto);
  else if (formato === 'tap' || formato === undefined) {
    const nomes = testesDoTap(texto).filter((t) => t.estado === 'fail').map((t) => t.nome);
    ids = nomes.filter((n) => !nomes.some((o) => o.startsWith(`${n} > `))).map((n) => `${nome}::${n}`);
  }
  ids = [...new Set(ids)];
  return ids.length ? ids : [`unidade:${nome}`];
}

export function lerArgs(argv) {
  const o = { grupo: false, resto: [], jaFalhava: [], completo: false, semRetoma: false, destacado: false, execucao: null, aplicar: false, lotePronto: false, semDeps: false, semFailFast: false, semEntrada: false, raiz: null, so: null, modo: 'auto', ciFluxo: null, pos: [] };
  const valor = (i, n) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Uso(`${n} precisa de um valor`); return argv[i + 1]; };
  const posIdx = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--grupo') o.grupo = true;
    else if (a === '--aplicar') o.aplicar = true;
    else if (a === '--sem-deps') o.semDeps = true;
    else if (a === '--sem-fail-fast') o.semFailFast = true;
    else if (a === '--sem-entrada') o.semEntrada = true;
    else if (a === '--lote-pronto') o.lotePronto = true;
    else if (a === '--completo') o.completo = true;
    else if (a === '--sem-retoma') o.semRetoma = true;
    else if (a === '--ci' || a === '--local') o.modo = a.slice(2);
    else if (a === '--ci-fluxo') o.ciFluxo = valor(i++, a);
    else if (a === '--destacado') o.destacado = true;
    else if (a === '--execucao') o.execucao = resolve(valor(i++, a)); // o registo que o lançamento destacado passa ao filho (mv-destacado.mjs)
    else if (a === '--ja-falhava') o.jaFalhava.push(valor(i++, a));
    else if (a === '--so') o.so = valor(i++, a).split(',').filter(Boolean);
    else if (a === '--raiz') o.raiz = resolve(valor(i++, a));
    else if (a.startsWith('--')) throw new Uso(`argumento desconhecido: ${a}`);
    else { o.pos.push(a); posIdx.push(i); }
  }
  o.resto = argv.filter((a, i) => a !== '--grupo' && !posIdx.includes(i));
  if (o.pos.length !== 2) throw new Uso('uso: merge-verificado.mjs <origem> <destino> [--aplicar] [--ja-falhava <id>]... [--so <suíte,suíte>] [--lote-pronto] [--completo] [--sem-retoma] [--destacado] [--ci | --local] [--ci-fluxo <ref>] [--raiz <repo>] [--sem-deps] [--sem-fail-fast] [--sem-entrada]');
  [o.origem, o.destino] = o.pos;
  if (o.so && o.aplicar) throw new Uso('--so é um ensaio parcial: não se combina com --aplicar');
  return o;
}
// as recusas que só dependem das opções e do tipo do destino (R = regrasDe(config)) → a mensagem, ou null
export function recusaDaCombinacao(o, R) {
  if (o.lotePronto && !(o.aplicar && R.eLote(o.destino))) return '--lote-pronto só com --aplicar e um destino lote: marca o lote como pronto depois de avançar';
  // a principal compara-se sem caixa (num disco que a ignora, refs/heads/MAIN é o ficheiro de main)
  if (o.aplicar && R.semPrefixo(o.destino).toLowerCase() === R.principal.toLowerCase()) return `--aplicar nunca avança a principal (${R.principal}): o merge na principal é do orquestrador; sem --aplicar é um ensaio`;
  return null;
}
// as opções que só um pacote posterior entrega: saída 2 antes de qualquer worktree (falha fechada; nunca um verde por um seam em falta)
function exigeSeams(o, s) {
  const falta = (opcao, k) => { if (!s[k]) throw new Uso(`${opcao}: opção entregue no ${PACOTE[k]} (não instalada neste forge/)`); };
  if (o.grupo) {
    falta('--grupo', 'grupo');
    o.tickets = o.origem.split(',').filter(Boolean);
    if (o.tickets.length < 2 || o.tickets.length > s.grupo.MAX_GRUPO || new Set(o.tickets).size !== o.tickets.length) throw new Uso(`--grupo: 2 a ${s.grupo.MAX_GRUPO} tickets diferentes separados por vírgula (recebi «${o.origem}»)`);
    if (o.so || o.lotePronto) throw new Uso('--grupo (piloto) não se combina com --so nem --lote-pronto: o último ticket do lote corre sozinho');
  }
  if (o.lotePronto) falta('--lote-pronto', 'lotes');
  if (o.modo === 'ci') falta('--ci', 'ci');
  if (o.ciFluxo) falta('--ci-fluxo', 'ci');
}

// a lista de falhas conhecidas tal como está num commit (um ramo não se absolve a si próprio); sem ficheiro, null
function lerListaDe(raiz, sha, caminho) {
  const r = git(raiz, 'show', `${sha}:${caminho}`);
  if (r.status !== 0) return null;
  let j;
  try { j = JSON.parse(r.stdout); } catch (e) { throw new Uso(`${caminho} não é JSON (${curto(sha)}): ${e.message}`); }
  const p = problemasDeForma(j, { exigeDono: false }); // a lista do destino pode ser anterior ao `dono` (projeto anterior #457)
  if (p.length) throw new Uso(`${caminho} (${curto(sha)}): ${p.join('; ')}`);
  return j;
}
// A lista do DESTINO; mais a da origin/<principal> quando a ORIGEM é exatamente a ponta dela. A de um ramo de ticket nunca vale, nem que seja igual.
function lerConhecidas(raiz, destinoSha, origemSha, R) {
  const main = git(raiz, 'rev-parse', '--verify', '-q', `${R.MAIN}^{commit}`).stdout.trim();
  const caminho = R.config.manifesto.falhas;
  const listas = [lerListaDe(raiz, destinoSha, caminho), ...(main && main === origemSha ? [lerListaDe(raiz, origemSha, caminho)] : [])];
  return new Map(listas.flatMap((l) => l?.falhas ?? []).map((f) => [f.teste, f]));
}

// worktree descartável: destacada no commit, em <tmp>/mv-XXXXXX (o portão reconhece-a por este nome, P07); a limpeza nunca usa `worktree remove --force`
// e desfaz antes as ligações das dependências do perfil (cache-deps): apagar através de uma junction esvaziava a cache
function worktreeDescartavel(raiz, sha) {
  const dir = mkdtempSync(join(tmpdir(), 'mv-'));
  rmSync(dir, { recursive: true, force: true }); // o git cria a pasta
  gitOk(raiz, 'worktree', 'add', '--detach', '-q', dir, sha);
  return dir;
}
function limpaWorktree(raiz, dir) {
  try { desfazLigacoes(dir, alvosDoPerfil(dir).alvos.map((a) => relative(dir, a.ligacao))); } catch { /* sem configuração ou perfil: nada ligado */ }
  for (let i = 0; i < 5; i++) {
    try { rmSync(dir, { recursive: true, force: true }); break; } catch (e) { if (i === 4) console.error(`merge-verificado: não consegui apagar ${dir}: ${e.message}`); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
  git(raiz, 'worktree', 'prune');
}

const manifestoJson = (w) => lerJsonF(join(w, lerConfig(w).manifesto.suites));
const manifestoDe = (w) => new Map(manifestoJson(w).suites.map((s) => [s.nome, s]));

// projeto anterior #452: os testes que só passaram numa repetição (o executor guarda-os em `flakies`): listados, nunca NOVA FALHA
export function intermitentes(resultado) {
  return (resultado?.unidades ?? []).flatMap((u) => (u.flakies ?? []).map((f) => ({ suite: u.suite, id: f.teste, estado: f.estado, numero: f.numero, tentativa: f.tentativa })));
}
function listaIntermitentes(resultado, onde, saida) {
  const lista = intermitentes(resultado).map((i) => ({ ...i, onde }));
  for (const i of lista) saida(`INTERMITENTE ${i.id} (${i.suite}, ${onde}): passou à tentativa ${i.tentativa} de ${TENTATIVAS}, flaky ${i.estado} (#${i.numero}); não conta como NOVA FALHA`);
  return lista;
}

// corre as suítes pelo executor, a repetir `--continuar` enquanto sair 3. projeto anterior #548: com `ordem` o executor corre por essa ordem; com `vigia` (só a junção
// local) cada volta é curta e, quando o vigia vê um vermelho por confirmar, o motor pára (--parar), o vigia confirma-o e, se for NOVA, a corrida acaba aí.
const VIGIA_S = 30;
async function corre(w, suites, saida, executar, retoma = null, { ordem = null, vigia = null } = {}) {
  let codigo = 3, parado = false;
  for (let i = 0; i < 1000 && codigo === 3; i++) {
    codigo = await executar(['--suites', suites.join(','), '--raiz', w, ...(semDependencias(w) ? ['--preparar'] : []), ...(ordem ? ['--ordem', ordem.join(',')] : []), ...(vigia?.haPorConfirmar ? ['--orcamento', String(VIGIA_S)] : []), ...(i || retoma?.semeado ? ['--continuar'] : [])], { saida, ...(vigia?.aoFalhar ? { vigia: vigia.aoFalhar } : {}) });
    retoma?.espelha();
    if (codigo === 3 && vigia?.haPorConfirmar?.()) {
      if (await executar(['--parar', '--raiz', w], { saida }) !== 0) throw new Uso(`o motor da junção não parou (executor --parar) em ${w}`);
      retoma?.espelha();
      if (await vigia.confirma()) { parado = true; break; }
    }
  }
  // projeto anterior #482: o executor sai 4 com o ambiente errado (pouco disco, ENOSPC): saída 4, nunca NOVA FALHA nem «incompleto»; o destino não muda
  if (codigo === 4) throw new Ambiente(`o executor recusou o ambiente (saída 4: pouco disco ou ENOSPC) na worktree descartável ${w}; nada foi avaliado, o destino não mudou`);
  const resultado = ultimoResultado(w);
  return { codigo, parado: parado || resultado?.parado === true, resultado };
}
function ultimoResultado(w) {
  const pasta = join(w, '.forge', 'resultados');
  const jsons = existsSync(pasta) ? readdirSync(pasta).filter((n) => n.endsWith('.json')).map((n) => join(pasta, n)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs) : [];
  return jsons.length ? lerJsonF(jsons[0]) : null;
}

// As unidades que não correram a verde, com os ids vermelhos e o texto (stdout e stderr). Uma unidade `pass` que nem correu nem saltou nenhum teste conta
// como vermelha (`unidade:<suíte>`); um shard com tudo `skipped` por desenho é verde, como no executor.
export function vermelhos(w, resultado) {
  const manifesto = manifestoDe(w), { formatos } = formatosDe(w), fora = [];
  for (const u of resultado?.unidades ?? []) {
    if (u.estado === 'pass' && (u.pass ?? 0) + (u.skip ?? 0) + (u.todo ?? 0) > 0) continue;
    const s = manifesto.get(baseDe(u.suite)) ?? {}, formato = u.formato ?? (s.tipo === 'node-test' ? 'tap' : s.formato);
    const ler = (rel) => { const f = rel ? join(w, rel) : ''; return f && existsSync(f) ? readFileSync(f, 'utf8') : ''; };
    const texto = ler(u.tap), err = ler(u.tap ? `${u.tap}.err` : ''), falhados = u.fail ?? 0;
    const intermitentes = new Set((u.flakies ?? []).map((f) => f.teste)); // L4: o complemento repete a sequência, nunca absolve só pelo isolado
    const lidos = u.estado === 'pass' ? [`unidade:${u.suite}`] : falhasDeSaida({ formato, nome: u.suite }, texto, formatos);
    const ids = lidos.filter((i) => !intermitentes.has(i));
    if (!ids.length) ids.push(`unidade:${u.suite}`);
    // o executor contou mais vermelhos do que os ids lidos (saída cortada): o que sobra fica no id da unidade, que só a lista absolve
    if (formatos[formato]?.tipo === 'resumo' && lidos.length < falhados && !ids.includes(`unidade:${u.suite}`)) ids.push(`unidade:${u.suite}`);
    // `unidade` (T6): o ficheiro, o bloco e as contagens da corrida que falhou, para a CARGA voltar a correr a MESMA sequência com a mesma cobertura.
    // `rotulo`: «ficheiro [bloco]» quando a unidade não é a suíte inteira (`node-test`), para a saída dizer em que unidade o id ficou vermelho
    fora.push({ suite: u.suite, estado: u.estado, falhados, ids, texto: err ? `${texto}\n--- stderr ---\n${err}` : texto, tap: u.tap,
      unidade: { ficheiro: u.ficheiro, bloco: u.bloco, pass: u.pass ?? 0, fail: u.fail ?? 0, skip: u.skip ?? 0, todo: u.todo ?? 0,
        rotulo: s.tipo === 'node-test' && u.ficheiro ? `${u.ficheiro}${u.bloco ? ` [${u.bloco}]` : ''}` : null } });
  }
  return fora;
}

// O preflight de cada worktree descartável é o do núcleo + o gancho `preflight` do perfil de stack (P14a, forge/motor/preflight.mjs; o gancho
// devolve { problemas, env? }, `env` = o ambiente da worktree, ex.: o interpretador do lock DELA, projeto anterior #570).
export { preflightDoPerfil } from './preflight.mjs';

// os logs das unidades que não passaram (e os resultados do executor) copiam-se para <raiz>/.forge/merge-verificado/<id>/<rotulo>/ ANTES de a worktree sair
function guardaLogs(raiz, w, id, rotulo) {
  const destino = join(pastaProva(raiz), id, rotulo), copia = (rel) => { try { const f = join(w, rel); if (existsSync(f)) { mkdirSync(dirname(join(destino, rel)), { recursive: true }); copyFileSync(f, join(destino, rel)); } } catch { /* melhor esforço */ } };
  const pasta = join(w, '.forge', 'resultados');
  if (!existsSync(pasta)) return;
  for (const n of readdirSync(pasta).filter((x) => x.endsWith('.json'))) {
    copia(join('.forge', 'resultados', n));
    for (const u of lerJsonF(join(pasta, n)).unidades ?? []) if (u.estado !== 'pass' && u.tap) { copia(u.tap); copia(`${u.tap}.err`); }
  }
}

// projeto anterior #460: nenhum lote recebe trabalho novo com a principal atrasada. A origin/<principal> atualiza-se primeiro e falha fechada (sem rede, nada).
export function exigeMainNoLote(raiz, o, A, B, R) {
  if (!R.eLote(o.destino)) return;
  const f = git(raiz, 'fetch', '-q', 'origin', R.principal);
  if (f.status !== 0) throw new Uso(`${o.destino} é um lote e não consegui atualizar ${R.MAIN} (${(f.stderr || f.stdout).trim().split('\n')[0]}): sem a principal mais recente o lote não recebe nada; repita com rede`);
  const main = gitOk(raiz, 'rev-parse', '--verify', `${R.MAIN}^{commit}`);
  // (projeto anterior #460, opção B) uma origem que contém a PONTA da origin/<principal> também entra; uma principal antiga na origem não chega
  const tem = (ref) => git(raiz, 'merge-base', '--is-ancestor', main, ref).status === 0;
  if (tem(A) || tem(B)) return;
  throw new Uso(`junte primeiro a principal neste lote: ${o.destino} (${curto(A)}) não tem ${R.MAIN} (${curto(main)}) e a origem também não. `
    + `Corra: node forge/motor/merge-verificado.mjs ${R.MAIN} ${o.destino}${o.aplicar ? ' --aplicar' : ''}`);
}

// projeto anterior #461: juntar um lote à principal exige a tabela do fecho desse lote, a mesma que o portão exige no push (P08)
function exigeFechoDoLote(raiz, o, R, gh) {
  if (!R.eLote(o.origem) || !R.ePrincipal(o.destino)) return;
  const { pasta, rotulo } = R.config.achados;
  const problemas = problemasDeFecho(R.semPrefixo(o.origem), { pasta: pastaDosFechos(raiz, pasta), rotulo, issues: () => issuesVirarChecagem({ cwd: raiz, rotulo, gh }) });
  if (problemas.length) throw new Uso(`o fecho de ${o.origem} não tem a tabela de rendimento da revisão (#461):\n  ${problemas.join('\n  ')}`);
}

// projeto anterior #553 (floor-guard, P08): o que um ticket junta a um lote não baixa uma fasquia sem o dizer; (#611) lote → principal lê o lote inteiro; em modo direto,
// ticket → principal. main → lote e lote → lote trazem commits já verificados. Um diff que não se leu recusa: não correu conta como falha.
export function exigeLimiaresRevistos(raiz, o, saida, R = regrasDe(lerConfig(raiz))) {
  const loteParaMain = R.eLote(o.origem) && R.ePrincipal(o.destino);
  const ticketParaPrincipal = R.direto && R.ePrincipal(o.destino) && !R.ePrincipal(o.origem);
  if (!loteParaMain && !ticketParaPrincipal && (!R.eLote(o.destino) || R.eLote(o.origem) || R.ePrincipal(o.origem))) return;
  // sem a origin/<principal> (um repositório sem remoto) o destino chega; lê-se assim MAIS, nunca menos
  const nots = git(raiz, 'rev-parse', '--verify', '-q', R.MAIN).status === 0 ? [o.destino, R.MAIN] : [o.destino];
  let fg;
  try { fg = avaliaFloorGuard(commitsDe(raiz, o.origem, '--not', ...nots), { prompts: R.config.prompts, fasquias: fasquiasDoProjeto(raiz, R.config.perfil_stack) }); } catch (e) { throw new Uso(e.message); }
  const r = relatorioFloorGuard(fg);
  if (r.revistos) saida('merge-verificado: FLOOR-GUARD (#553): fasquias baixadas e revistas (Limiar-revisto), à vista para a revisão:\n' + r.revistos);
  if (fg.barrados.length) throw new Uso(`floor-guard (#553): ${o.origem} baixa uma fasquia sem o dizer:\n${r.barrados}\nSe é legítimo (medido, revisto): uma linha \`Limiar-revisto: #<issue> <porquê>\` no commit (um prompt das pastas \`prompts\` da config: \`Prompt-revisto: #<issue> <quem leu, como>\`, ou um teste de avaliação do prompt) (um commit já enviado: um commit novo com \`aprova=<sha>\`). Se não, cumpra a fasquia. Corra-o antes: node forge/motor/floor-guard.mjs ${o.origem} --not ${nots.join(' ')}`);
}

// projeto anterior #460: uma junção da principal (origem = destino + principal + o merge que os junta) não traz entrega própria: todo commit da origem que nem o destino
// nem a principal têm é um merge de dois pais, um deles na principal
export function eJuncaoDaMain(raiz, o, main) {
  if (git(raiz, 'rev-parse', '--verify', '-q', main).status !== 0) return false;
  const r = git(raiz, 'rev-list', '--parents', o.origem, '--not', o.destino, main);
  if (r.status !== 0) return false;
  const naMain = (c) => git(raiz, 'merge-base', '--is-ancestor', c, main).status === 0;
  return (r.stdout.match(/[^\r\n]+/g) ?? []).every((l) => { const [, ...pais] = l.split(' '); return pais.length === 2 && pais.some(naMain); });
}

// projeto anterior #591 (P15, seam `entrega`): a entrega do ticket traz o campo E2E; sem ela em ordem, a junção ticket → lote recusa (saída 2) antes de qualquer worktree
export function exigeEntregaE2E(raiz, o, R, { entrega = null, gh } = {}) {
  if (!entrega || o.origem.startsWith('refs/mv-grupo/')) return; // projeto anterior #612: cada ticket do grupo já passou este pré-check sozinho
  const direto = R.direto && R.ePrincipal(o.destino);
  if ((!direto && !R.eLote(o.destino)) || R.eLote(o.origem) || R.ePrincipal(o.origem) || (!direto && eJuncaoDaMain(raiz, o, R.MAIN))) return;
  const p = entrega.exige(raiz, o, { main: R.MAIN, gh });
  if (p.length) throw new Uso(`entrega E2E (#591): ${o.origem} não traz o campo E2E em ordem:\n  ${p.join('\n  ')}`);
}

// onde o ramo local do destino está em checkout (uma worktree que não a descartável), ou null
function checkoutDe(raiz, destino, descartavel) {
  const blocos = gitOk(raiz, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
  const b = blocos.find((x) => x.split(/\r?\n/).includes(`branch refs/heads/${destino}`));
  const dir = b?.match(/^worktree (.+)$/m)?.[1];
  return dir && resolve(dir) !== resolve(descartavel) ? dir : null;
}

// projeto anterior #613: as suítes que uma corrida parada (fail-fast) não chegou a acabar (o executor local traz o mapa `suites`; o CI só `unidades`)
export function suitesNaoCorridas(suites, resultado, parado) {
  if (!parado) return [];
  const estadoDe = (s) => (resultado?.suites ? resultado.suites[s]?.estado : (resultado?.unidades ?? []).find((u) => u.suite === s)?.estado);
  return suites.filter((s) => { const e = estadoDe(s); return !e || e === 'em_curso'; });
}

// ---- projeto anterior #479: CARGA ----
const IDS_COM_PROJETO = /^\[(.+?)\] › (.+?) › (.+)$/; // `[projeto] › ficheiro › título`; senão `ficheiro::título`
// os formatos do perfil da worktree; um perfil ilegível conta como nenhum (o executor já o recusou antes, com a correção)
function formatosDe(w) { try { return lerFormatos(w); } catch { return { formatos: {}, pasta: null }; } }
// T6: a linha de comando de uma unidade tal como o executor a lança (a «mesma sequência» em que o teste falhou). Uma suíte `comando` é uma só unidade: a
// linha da suíte, na pasta dela. Numa suíte `node-test` cada ficheiro é uma unidade: `node --test … <ficheiro>`, na raiz, com o padrão do bloco se o
// houver (`semBloco`: sem ele, para isolar um só teste). null se a unidade não tem linha (sem `comando`, ou sem ficheiro lido).
function linhaDaUnidade(w, s, u, { semBloco = false } = {}) {
  if (s.tipo !== 'node-test') return s.comando === undefined ? null : { comando: s.comando, cwd: cwdDe(w, s.pasta) };
  if (!u?.ficheiro) return null;
  return { cwd: w, comando: [process.execPath, '--test', '--test-reporter=tap', ...(s.concorrencia ? [`--test-concurrency=${s.concorrencia}`] : []), ...(u.bloco && !semBloco ? [`--test-name-pattern=${u.bloco}`] : []), u.ficheiro] };
}
// A linha de comando da PRÓPRIA unidade, restrita ao id; null se o formato não deixa isolar. tap: --test-name-pattern ANTES dos ficheiros; um formato `resumo`:
// o gancho `isolar` do perfil (um script: { comando, id } na entrada, { comando } ou null na saída, em JSON).
// `comando` (v2.1.0, L4): a linha de outra unidade com as regras desta suíte (o complemento Windows `<x>@windows`, que corre na raiz da worktree; T6: a
// unidade de uma suíte `node-test`, que não tem `comando` no manifesto).
// T6 (resposta 4 do orquestrador): um `tap` com o comando em TEXTO também se isola. O padrão vai entre aspas na linha que o shell lê (cmd no Windows, sh
// nos outros), escrito por padraoDoTitulo: nenhum carácter do título chega ao shell à letra se não for seguro nos dois.
const OPCAO_TEST = /(^|\s)--test(?=\s|$)/;
// Ronda 2 do T6 (reprovação K4 da crítica): um título com «"», «%», «`», «$», «\», «!» ou quebra de linha não era isolado, e o flaky de carga
// «cobre 100% dos casos» de um `tap` com o comando em texto saía NOVA FALHA (recusa falsa).
// emU: o texto como expressão regular que só leva à letra letras e algarismos ASCII, espaço, «_» e «-»; qualquer outra unidade UTF-16 (pontuação,
// acentos, controlos, cada metade de um par substituto) vai como `\uXXXX`, que numa expressão regular é esse mesmo carácter. Entre aspas duplas, o cmd
// e o sh não interpretam nada disto: não sobra «"», «%», «`», «!» nem quebra de linha, e a barra invertida só aparece antes de «u».
const emU = (s) => s.replace(/[^A-Za-z0-9 _-]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
// O padrão de --test-name-pattern para o título LIDO DO TAP, com `escapa` a escrever cada troço (escapaRegex para uma lista de argumentos, emU para a
// linha de um shell). Casa com o título e com mais nenhum, salvo onde o TAP do node não deixa distinguir: ele escreve um controlo (\n, \t, \r, \b, \f,
// \v) e uma barra invertida seguida dessa letra da mesma maneira, por isso o título lido traz sempre «\» + letra, e o padrão aceita as duas origens
// (`(?:\\n|\u000a)`). Sem isto um título com uma quebra de linha nunca era encontrado pelo isolado. O isolado confere o título na saída TAP (isolarPadrao).
export function padraoDoTitulo(titulo, escapa = emU) {
  return `^${titulo.split(/(\\[bftnrv])/).map((x, i) => (i % 2 ? `(?:${escapa(x)}|${emU(desfazTap(x))})` : escapa(x))).join('')}$`;
}
export function comandoIsolado(w, nomeSuite, id, comando = null) {
  const s = manifestoDe(w).get(nomeSuite), formato = s?.tipo === 'node-test' ? 'tap' : s?.formato, c = comando ?? s?.comando;
  const cwd = comando ? w : cwdDe(w, s?.pasta);
  if (formato === 'tap' && id.includes('::')) {
    const titulo = id.slice(id.indexOf('::') + 2).split(' > ').pop(), padrao = padraoDoTitulo(titulo, escapaRegex);
    if (Array.isArray(c) && c.includes('--test')) {
      const args = [...c.slice(1)];
      args.splice(args.indexOf('--test') + 1, 0, '--test-name-pattern', padrao);
      return { comando: [c[0], ...args], suite: s, formato, titulo, cwd };
    }
    if (typeof c === 'string' && OPCAO_TEST.test(c)) return { comando: c.replace(OPCAO_TEST, (m) => `${m} --test-name-pattern "${padraoDoTitulo(titulo)}"`), suite: s, formato, titulo, cwd };
  }
  const { formatos, pasta } = s && formato !== 'tap' && formato !== 'codigo' ? formatosDe(w) : { formatos: {} }, d = formatos[formato];
  if (!d?.isolar || c === undefined) return null;
  const r = spawnSync(process.execPath, [join(d.dir ?? pasta, d.isolar)], { cwd: w, input: JSON.stringify({ comando: c, id }), encoding: 'utf8', windowsHide: true, timeout: 60000 });
  let o = null;
  try { o = r.status === 0 ? JSON.parse(r.stdout) : null; } catch { o = null; }
  return o?.comando ? { comando: o.comando, suite: s, formato, cwd } : null;
}
// o ambiente que o executor dá a uma unidade: o do processo + `env` do manifesto e da suíte (`@real` = o do processo), sem os tokens do gh
export function envIsolado(w, suite) {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; delete env.FORGE_LOTE_FASE; delete env.FORGE_LOTE_RESULTADOS; // sob um `node --test` o filho recusar-se-ia a correr
  for (const [k, v] of Object.entries({ ...manifestoJson(w).env, ...suite.env })) {
    if (v !== '@real') env[k] = String(v);
    else if (process.env[k] === undefined) delete env[k];
    else env[k] = process.env[k];
  }
  for (const k of Object.keys(env)) if (TOKENS.includes(k.toUpperCase())) delete env[k];
  return env;
}
// passou isolado? Um erro, um limite ou um formato sem comando contam como «não passou»
export function isolarPadrao(w, nomeSuite, id, comando = null) {
  const c = comandoIsolado(w, nomeSuite, id, comando);
  if (!c) return false;
  const env = envIsolado(w, c.suite);
  let l;
  try { l = aLancar(c.comando, env, c.cwd); } catch { return false; }
  const r = spawnSync(l.exe, l.args, { cwd: c.cwd, env, shell: l.shell, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, timeout: 600000 });
  if (r.status !== 0) return false;
  // um padrão que não apanha teste nenhum não prova nada: tem de existir o PRÓPRIO teste, a passar
  return c.formato !== 'tap' || testesDoTap(r.stdout).some((t) => t.folha === c.titulo && t.estado === 'pass');
}
// `comando` (T6): a linha da unidade quando a suíte não a tem no manifesto (`node-test`); vai como 4.º argumento ao `isolar`
export async function passaIsolado3(w, nomeSuite, id, isolar = isolarPadrao, comando = null) {
  for (let i = 0; i < 3; i++) if (!(await isolar(w, nomeSuite, id, comando))) return false;
  return true;
}

// F1: um teste que passa sozinho pode depender do anterior. CARGA requer que a MESMA
// sequência passe na junção. Não generalizar o resultado local para um runner remoto.
// T6 (achado A3 da revisão de 13/12): a confirmação só aceitava `comando` em lista + `tap` e nenhum teste saltado, por isso um flaky de carga de uma
// suíte de outro formato reprovava a junção (recusa falsa). Agora volta a correr a linha da unidade `u` (linhaDaUnidade) em qualquer tipo de suíte,
// e é prova quando: sai 0 e fica verde; a cobertura é a da corrida que falhou (passados + falhados, saltados e `todo` iguais: a regra do
// repeteComplemento); e, onde o formato nomeia os testes que passam (`tap`), o próprio teste está lá, a passar.
function confirmaConjunto(w, nome, id, u) {
  const s = manifestoDe(w).get(nome), linha = s && u ? linhaDaUnidade(w, s, u) : null;
  if (!linha) return false;
  const env = envIsolado(w, s);
  let l, n;
  try { l = aLancar(linha.comando, env, linha.cwd); } catch { return false; }
  const r = spawnSync(l.exe, l.args, { cwd: linha.cwd, env, shell: l.shell, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, timeout: (s.limite_s ?? 240) * 1000 });
  if (r.status !== 0) return false;
  try { n = contagens(s, r.stdout, r.status, formatosDe(w).formatos); } catch { return false; } // um formato que o perfil não declara: nada lido
  if (estadoDe(0, n) !== 'pass' || !(n.pass > 0)) return false;
  if (n.pass + n.fail !== u.pass + u.fail || (n.skip ?? 0) !== u.skip || (n.todo ?? 0) !== u.todo) return false;
  const tap = s.tipo === 'node-test' || s.formato === 'tap' || s.formato === undefined;
  return !tap || testesDoTap(r.stdout).some((t) => t.estado === 'pass' && nome + '::' + t.nome === id);
}

// #745 + F1. Repetir a linha completa até duas vezes, com o ambiente original.
// Preservar o log inicial e rejeitar mudança de cobertura, de sequência TAP ou nova falha.
// T6 (K11; achado M8 da revisão de 13/12): cada repetição corre com a árvore reposta ao estado de antes da 1.ª corrida (a fotografia que o
// correComplemento gravou ao lado do log; executor.mjs: repoeArvore). Caso de origem: o teste B depende de um ficheiro que o teste A, que corre depois
// dele, deixa em disco; na pasta suja pela 1.ª corrida o B passava e saía como intermitente. Sem fotografia, ou com a árvore por repor, não há prova e
// a unidade fica como estava. Fora de um repositório git não há árvore a repor e a repetição corre como antes.
export const REPETIR_MAX = 5;
export async function repeteComplemento(w, c, u, { registaFlaky = registarFlaky, saida = () => {}, env = process.env } = {}) {
  if (u.estado !== 'fail' || env.FORGE_REPETIR === '0') return u;
  let texto;
  try { texto = readFileSync(join(w, u.tap), 'utf8'); } catch { return u; }
  const formato = { formato: u.formato, nome: u.suite }, formatos = formatosDe(w).formatos;
  const ids = falhasDeSaida(formato, texto, formatos);
  if (!ids.length || ids.some((i) => i.startsWith('unidade:')) || ids.length !== u.fail || ids.length > REPETIR_MAX) return u;
  const { correComplemento, ficheiroDaArvore } = await import('./mv-ci.mjs');
  let foto = null;
  try { foto = lerJsonF(join(w, ficheiroDaArvore(u.tap))); } catch { /* sem fotografia: repoeArvore diz que não há prova */ }
  const sequencia = (out) => JSON.stringify(testesDoTap(out).map(t => t.nome));
  let passaram = [];
  for (let tentativa = 2; tentativa <= TENTATIVAS; tentativa++) {
    if (!repoeArvore(w, foto)) return u;
    const v = await correComplemento(w, c, { env: envIsolado(w, c.suite), tentativa });
    if (!['pass', 'fail'].includes(v.estado) || v.pass + v.fail !== u.pass + u.fail || v.skip !== u.skip || v.todo !== u.todo) return u;
    const out = readFileSync(join(w, v.tap), 'utf8');
    if (u.formato === 'tap' && sequencia(texto) !== sequencia(out)) return u;
    const vermelhos = v.estado === 'fail' ? falhasDeSaida(formato, out, formatos) : [];
    if (vermelhos.length !== v.fail || vermelhos.some(i => !ids.includes(i))) return u;
    // Não acumular verdes de execuções diferentes, pois os dois testes podem alternar falhas.
    passaram = ids.filter(i => !vermelhos.includes(i)).map(id => ({ id, tentativa }));
    if (v.estado === 'pass') break;
  }
  if (!passaram.length) return u;
  const flakies = [];
  const regista = (p, estado, numero) => flakies.push({ estado, numero: numero ?? '?', tentativa: p.tentativa, teste: p.id });
  const entradas = passaram.map((p) => ({ ...partesDoId(p.id), log: `COMPLEMENTO ${c.nome} (merge verificado): falhou e passou no conjunto à tentativa ${p.tentativa} de ${TENTATIVAS}.\n${texto.slice(-3000)}`, p }));
  const deEntrada = (f) => entradas.find((e) => e === f || (e.ficheiro === f.ficheiro && e.titulo === f.titulo))?.p;
  const vistos = new Set();
  try {
    registaFlaky(entradas, { aviso: (m) => saida(`  ${m}`), registo: (f, r) => { const p = deEntrada(f); if (p && !vistos.has(p)) { vistos.add(p); regista(p, r.estado, r.numero); } } });
  } catch (e) { saida(`  flaky não registado: ${e.message}`); }
  for (const p of passaram) if (!vistos.has(p)) regista(p, 'sem-issue', null); // o gh falhou: à vista, nunca em silêncio
  const todos = passaram.length === ids.length;
  saida(`merge-verificado: complemento ${c.nome}: ${passaram.length} de ${ids.length} vermelho(s) passaram no conjunto (intermitentes)${todos ? '; o complemento fica verde' : ''}`);
  return { ...u, ...(todos ? { estado: 'pass', pass: (u.pass ?? 0) + (u.fail ?? 0), fail: 0 } : {}), flakies: [...(u.flakies ?? []), ...flakies] };
}
export function partesDoId(id) {
  const pw = IDS_COM_PROJETO.exec(id);
  if (pw) return { ficheiro: pw[2], titulo: pw[3] };
  const i = id.indexOf('::');
  return i < 0 ? { ficheiro: id, titulo: id } : { ficheiro: id.slice(0, i), titulo: id.slice(i + 2) };
}

// ---- projeto anterior #476: onde um pré-existente está ----
// «main»: a lista da principal, ou um destino que não é lote; «so-no-lote»: o destino é um lote e a lista da principal não o tem
export const origemDoPreExistente = (destino, id, listaMain, eLote) => (!eLote(destino) || listaMain?.has(id) ? 'main' : 'so-no-lote');

// ---- projeto anterior #478: re-corrida seletiva ----
// Partilhados do núcleo (configuração, lockfiles, ambiente, CI, o próprio forge/): um deles no diff novo → corrida completa. O que é de uma stack
// (configuração do empacotador, do linter, migrações) vem do campo `partilhados` (globs) do mapa das suítes.
// Os manifestos e lockfiles de cada ecossistema são `partilhados` do perfil (P19a, ADR-0020).
export const PARTILHADOS = ['**/*.lock', '**/Dockerfile*', '**/.env*', '**/docker-compose*', '.github/**', 'forge/**', 'forge.config.json'];
export const ePartilhado = (f, doMapa = []) => [...PARTILHADOS, ...doMapa].some((g) => casa(g, f));
const nomeLimpo = (x) => x.replace(/[^\w.-]+/g, '_');
const ficheiroUltima = (raiz, destino, origem) => join(pastaProva(raiz), 'ultima', `${nomeLimpo(destino)}--${nomeLimpo(origem)}.json`);
function lerUltima(raiz, destino, origem) { try { return lerJsonF(ficheiroUltima(raiz, destino, origem)); } catch { return null; } }
// as suítes que um diff incremental pede (o mapa conservador das afetadas); null = corrida completa (nada novo, ou um ficheiro partilhado)
export async function suitesDoDiff(ficheiros, w, ctx = null) {
  const c = ctx ?? await preparar(w);
  const doPerfil = formatosDe(w).perfil?.partilhados ?? [];
  return !ficheiros.length || ficheiros.some((f) => ePartilhado(f, [...(c.mapa.partilhados ?? []), ...doPerfil])) ? null : afetadas(ficheiros, c).suites;
}
// (projeto anterior, decisão de 01/12) depois de uma corrida COMPLETA registada do mesmo par, a correção seguinte é seletiva mesmo que essa completa tenha acabado com
// NOVA FALHA: as vermelhas dela entram sempre. As suítes a correr, ou null = corrida completa: só com o registo da última completa do mesmo par, o destino
// igual a ela (ou avançado ao commit verificado dela) e a origem a descendê-la.
export async function selecaoIncremental(raiz, o, A, B, w, ctx = null) {
  if (o.completo || o.so) return null;
  const u = lerUltima(raiz, o.destino, o.origem);
  if (!u?.completa || u.destino !== o.destino || u.origem !== o.origem || !(u.A === A || u.V === A) || u.B === B || git(raiz, 'merge-base', '--is-ancestor', u.B, B).status !== 0) return null;
  const ficheiros = gitOk(raiz, 'diff', '--name-only', '--no-renames', '-z', u.B, B).split('\0').filter(Boolean);
  const doDiff = await suitesDoDiff(ficheiros, w, ctx);
  return doDiff && { nomes: new Set([...doDiff, ...(Array.isArray(u.vermelhas) ? u.vermelhas : [])].filter((n) => manifestoDe(w).has(n))), ficheiros, base: u };
}
function gravaUltima(raiz, o, { A, B, V, vermelhas, base }) {
  mkdirSync(dirname(ficheiroUltima(raiz, o.destino, o.origem)), { recursive: true });
  writeFileSync(ficheiroUltima(raiz, o.destino, o.origem), JSON.stringify({ completa: true, destino: o.destino, origem: o.origem, A, V, B: base?.B ?? B, completaV: base?.completaV ?? V, vermelhas, quando: new Date().toISOString() }, null, 1));
}

// ---- projeto anterior #711: uma corrida por worktree ----
// Duas corridas na mesma raiz partilham o .forge e o ambiente de testes da worktree (o mesmo contentor) e partem-se uma à outra sem diagnóstico. O cadeado
// cria-se de forma atómica (`wx`) antes de qualquer worktree e sai em todas as saídas; o de um processo morto recupera-se.
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function tomaCadeado(raiz, argv = []) {
  const f = join(pastaProva(raiz), 'cadeado.lock'), token = randomBytes(8).toString('hex');
  mkdirSync(dirname(f), { recursive: true });
  for (let i = 0; i < 3; i++) {
    try {
      const fd = openSync(f, 'wx');
      try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token, argv, inicio: new Date().toISOString() })); } finally { closeSync(fd); }
      return () => { try { if (lerJsonF(f).token === token) unlinkSync(f); } catch { /* já saiu */ } };
    } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let dono = null;
    try { dono = lerJsonF(f); } catch { /* a ser escrito, ou estragado */ }
    const recente = (() => { try { return Date.now() - statSync(f).mtimeMs < 5000; } catch { return false; } })();
    if (dono ? vivo(dono.pid) : recente) throw new Ocupado(`outra corrida do merge verificado já corre nesta worktree (${raiz})${dono ? `: pid ${dono.pid} desde ${dono.inicio} (${(dono.argv ?? []).join(' ')})` : ''}; duas corridas partilham o .forge e o ambiente de testes e partem-se uma à outra (#711). Espere que acabe e repita.`);
    try { unlinkSync(f); } catch { /* outro já o recuperou */ }
  }
  throw new Ocupado(`não consegui tomar o cadeado ${f} (#711)`);
}

export async function mergeVerificado(argv, opcoes = {}) {
  const o = lerArgs(argv), raiz = o.raiz ?? gitOk(process.cwd(), 'rev-parse', '--show-toplevel');
  if (o.destacado) { // projeto anterior #484 (P10b): o laço num processo à parte, que toma ele o cadeado; este volta já
    const s = await carregaSeams(opcoes.seams);
    if (!s.destacado) throw new Uso(`--destacado: opção entregue no ${PACOTE.destacado} (não instalada neste forge/)`);
    const d = s.destacado.lancaDestacado(argv.filter((a) => a !== '--destacado'), { raiz, script: fileURLToPath(import.meta.url) });
    (opcoes.saida ?? console.log)(`merge-verificado: DESTACADO (pid ${d.pid}); log: ${d.log}; registo (fim e código de saída): ${d.registo}`);
    return 0;
  }
  const liberta = opcoes.cadeadoTomado ? () => {} : tomaCadeado(raiz, argv);
  try { return await verifica(o, raiz, opcoes); } finally { liberta(); }
}

async function verifica(o, raiz, { saida = (l) => console.log(l), isolar = isolarPadrao, registaFlaky = registarFlaky, executar = null, ci = null, entrada, reaproveitar = null, seams = {}, preflight = null, gh = 'gh' }) {
  const s = await carregaSeams(seams);
  const sha = (ref) => gitOk(raiz, 'rev-parse', '--verify', `${ref}^{commit}`);
  const inicio = new Date().toISOString();
  exigeSeams(o, s); // antes de ler qualquer ref: a recusa não depende de os ramos existirem
  const A = sha(o.destino), R = regrasDe(configDe(raiz, A));
  const recusa = recusaDaCombinacao(o, R);
  if (recusa) throw new Uso(recusa);
  if (o.grupo) { // projeto anterior #550 (P12): cada corrida do grupo é uma corrida normal sobre o commit do grupo
    const verificar = (ref, extra = {}) => mergeVerificado([ref, o.destino, ...o.resto], { saida, isolar, registaFlaky, executar, ci, entrada, seams, preflight, gh, cadeadoTomado: true, ...extra });
    const preChecks = (t) => { try { exigeLimiaresRevistos(raiz, { origem: t, destino: o.destino }, saida, R); exigeEntregaE2E(raiz, { origem: t, destino: o.destino }, R, { entrega: s.entrega, gh }); const c = colisoes(raiz, { origem: t, destino: o.destino }, R); return c.length ? c.join('\n') : null; } catch (e) { if (e instanceof Uso) return e.message; throw e; } };
    return s.grupo.emGrupo({ raiz, destino: o.destino, tickets: o.tickets, aplicar: o.aplicar, eTicket: (r) => !R.eLote(r) && !R.ePrincipal(r) }, { verificar, preChecks, saida, lerProva: s.grupo.lerProvaDe(pastaProva(raiz)),
      intermitencia: ({ ids, grupo }) => { // projeto anterior #612: o grupo reprovou e as duas metades passaram → flaky
        const testes = ids.filter((i) => !i.startsWith('unidade:'));
        if (!testes.length) return;
        try { registaFlaky(testes.map((id) => ({ ...partesDoId(id), log: `INTERMITÊNCIA (merge verificado em grupo ${grupo.join(' + ')} → ${o.destino}): falhou na junção do grupo e passou nas duas metades.` })), { aviso: (m) => saida(`  ${m}`), registo: (f, r) => saida(`  flaky ${r.estado} #${r.numero}: ${f.ficheiro} › ${f.titulo}`) }); } catch (e) { saida(`  flaky não registado: ${e.message}`); }
      } });
  }
  const B = sha(o.origem), id = `${curto(B)}-${curto(A)}`;
  if (o.aplicar) { // falha cedo: só um ramo local (a principal, nunca: recusaDaCombinacao), com o nome EXATO
    const nome = R.semPrefixo(o.destino);
    if (o.destino.startsWith('origin/') || o.destino.startsWith('refs/remotes/') || !git(raiz, 'for-each-ref', '--format=%(refname)', 'refs/heads/').stdout.split(/\r?\n/).includes(`refs/heads/${nome}`)) throw new Uso(`--aplicar: ${o.destino} não é um ramo local`);
  }
  // projeto anterior #546: onde correm as suítes. Um `executar` injetado sem `ci` (os testes) é sempre local; `ci.viavel` dispensa a verificação do origin/gh
  const motivoSemCi = o.modo === 'local' ? 'pedido --local' : executar && !ci ? 'executor injetado' : !s.ci ? `CI não instalado (${PACOTE.ci})` : ci?.viavel ? null : s.ci.ciViavel(raiz, ci ?? {});
  if (o.modo === 'ci' && motivoSemCi) throw new Uso(`--ci: o CI não pode correr aqui (${motivoSemCi})`);
  const usaCi = !motivoSemCi, local = executar ?? executa;
  if (motivoSemCi && !['pedido --local', 'executor injetado'].includes(motivoSemCi)) saida(`merge-verificado: CI não usado (${motivoSemCi}); executor local`);
  const faltam = [['retoma', 'retoma'], ['historico', 'ordem pelo histórico'], ['entrega', 'entrega E2E'], ['dora', 'DORA no fecho'], ...(executar ? [] : [['entrada', 'entrada da fila']])].filter(([k]) => !s[k]);
  if (faltam.length) saida(`merge-verificado: não instalados (não correm): ${faltam.map(([k, n]) => `${n} (${PACOTE[k]})`).join(', ')}`);

  // o ambiente de cada worktree: as dependências (cache-deps) e o preflight do perfil, que pode devolver o ambiente dela (projeto anterior #570); `entra(w)` põe-no em
  // process.env (o executor e o isolado leem-no) e o fim devolve o do chamador
  const envDe = new Map(), base = {};
  const entra = (w) => {
    for (const [k, v] of Object.entries(base)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    for (const [k, v] of Object.entries(envDe.get(w) ?? {})) { if (!(k in base)) base[k] = process.env[k]; process.env[k] = v; }
  };
  const preparadas = new Set(); // P19: as worktrees já preparadas (dependências + preflight); a entrada da fila prepara a sua se ninguém o fez
  const prepara = async (w, suites) => {
    if (!o.semDeps) { try { prepararDependencias(w, { escrever: saida, erro: saida }); } catch (e) { throw new Uso(`cache-deps falhou: ${e.message}`); } }
    const m = manifestoJson(w);
    if (m.ambiente?.length) {
      const r = await preflightCompleto({ raiz: w, suites, manifesto: m, gancho: preflight ?? undefined });
      if (r.problemas.length) throw new Ambiente(`o preflight do ambiente de testes falhou na worktree descartável ${w}:\n${r.problemas.map((p) => `preflight AMBIENTE: ${p}`).join('\n')}`);
      if (Object.keys(r.env).length) envDe.set(w, r.env);
    }
    preparadas.add(w); entra(w);
  };
  const fluxoCi = usaCi ? o.ciFluxo ?? s.ci.fluxoDaMain(raiz) : null;
  const executarEf = usaCi ? async (a, p) => {
    try { return await s.ci.executaCi(a, { ...ci, ...p, executaLocal: local, forcado: o.modo === 'ci', fluxo: fluxoCi, complementoEnv: (w, su) => envIsolado(w, su), preparaLocal: (w, ss) => prepara(w, ss),
      repeteComplemento: (w, c, u) => repeteComplemento(w, c, u, { isolar, registaFlaky, saida }) }); }
    catch (e) { throw e instanceof s.ci.CiIndisponivel ? new Uso(`--ci: ${e.message}`) : e; }
  } : local;
  if (o.lotePronto) { try { s.lotes.lerEstado(raiz); } catch (e) { throw new Uso(e.message); } } // um estado ilegível falha já, antes das horas de testes
  if (git(raiz, 'merge-base', '--is-ancestor', B, A).status === 0) { saida(`merge-verificado: ${o.origem} já está contida em ${o.destino}: nada a verificar`); return 0; }
  exigeFechoDoLote(raiz, o, R, gh);
  // v2.1.0 (L2): as checagens baratas são as do pre-entrega.mjs (o mesmo que o implementador corre antes de entregar), todas de uma vez, antes de qualquer
  // worktree; sem a ponta do lote (o lote avança enquanto o ticket espera) nem o merge-tree (o conflito vê-se já a seguir, com a prova)
  const pre = problemasDaEntrega(raiz, o, { R, A, B, saida, entrega: s.entrega, gh, pontaDoLote: false, conflito: false });
  if (pre.length) throw new Uso(pre.join('\n'));
  const uniao = uniaoDeFicheiros(raiz, A, B), dirs = [];
  const prova = { origem: { ref: o.origem, sha: B }, destino: { ref: o.destino, sha: A }, uniao, suites: [], falhas: [], conflitos: [], commit_verificado: null };
  const grava = (codigo) => gravaProva(raiz, id, prova, codigo, inicio);
  const listaCaminho = R.config.manifesto.falhas;
  try {
    const w = worktreeDescartavel(raiz, A); dirs.push(w);
    const conhecidas = lerConhecidas(raiz, A, B, R); // lê-se já: uma lista estragada não pode esperar pelas horas de testes
    const m = git(w, ...IDENT, 'merge', '--no-edit', '-m', `merge-verificado: ${o.origem} em ${o.destino}`, B);
    if (m.status !== 0) {
      const ficheiros = git(w, 'diff', '--name-only', '--diff-filter=U').stdout.split(/\r?\n/).filter(Boolean);
      prova.conflitos = ficheiros;
      saida(`CONFLITO ao juntar ${o.origem} em ${o.destino}: ${ficheiros.join(', ') || (m.stderr || m.stdout).trim()}`);
      return grava(1);
    }
    const V = gitOk(w, 'rev-parse', 'HEAD');
    // projeto anterior #457: a lista só encolhe; falha já, antes das horas de testes
    const cresceu = problemasDeCrescimento(lerListaDe(raiz, A, listaCaminho), lerListaDe(raiz, V, listaCaminho));
    if (cresceu.length) { for (const c of cresceu) saida(`LISTA CRESCEU ${c}`); saida(`merge-verificado: REPROVADO, a lista de falhas conhecidas cresceu; ${o.destino} não mudou`); return grava(1); }
    const ctx = await preparar(w);
    const afetadasNaUniao = afetadas(uniao, ctx).suites, sel = await selecaoIncremental(raiz, o, A, B, w, ctx);
    let suites = sel ? [...sel.nomes] : o.so ? afetadasNaUniao.filter((n) => o.so.includes(n)) : afetadasNaUniao;
    if (!suites.length) throw new Uso(o.so ? `nenhuma das suítes de --so (${o.so.join(', ')}) está entre as afetadas: ${afetadasNaUniao.join(', ')}` : 'nenhuma suíte afetada pela união dos dois lados: o mapa não tem suítes `sempre` nem sem grupo');
    if (usaCi) { // projeto anterior #546/#710: o que o CI salta corre também no PC, mas só se a união toca em código sensível ao Windows
      const compl = s.ci.complementosLocais(w, suites.flatMap((n) => [n, `${n}@windows`]));
      if (compl.length) {
        const caminho = lerConfig(w).manifesto.windows_sensivel, d = decideWindows(uniao, comSensiveisDoPerfil(lerLista(w, caminho), formatosDe(w).perfil), compl, caminho);
        prova.windows = d; saida(`merge-verificado: complemento Windows ${d.corre ? 'CORRE no PC' : 'SALTADO'} (#710): ${d.motivo}`);
        if (d.corre) suites.push(...compl.map((c) => c.nome));
      }
    }
    // projeto anterior #550: uma sub-corrida do grupo não repete o que passou na corrida-mãe e que os ficheiros dos tickets retirados não afetam
    if (reaproveitar) {
      const tocadas = new Set(reaproveitar.retirados.length ? afetadas(reaproveitar.retirados, ctx).suites : []);
      prova.reaproveitadas = suites.filter((x) => reaproveitar.verdes.has(x) && !tocadas.has(x));
      suites = suites.filter((x) => !prova.reaproveitadas.includes(x));
      if (prova.reaproveitadas.length) saida(`merge-verificado: REAPROVEITADAS (#550): ${prova.reaproveitadas.join(', ')} passaram na corrida do grupo e os ficheiros retirados não as afetam; correm só ${suites.join(', ') || 'nenhuma'}`);
    }
    prova.suites = suites;
    saida(`merge-verificado: ${o.origem} (${curto(B)}) → ${o.destino} (${curto(A)}): ${uniao.length} ficheiros na união, ${afetadasNaUniao.length} suítes afetadas: ${afetadasNaUniao.join(', ')}`);
    if (sel) { prova.selecao = { base: curto(sel.base.B), ficheiros: sel.ficheiros, vermelhas: sel.base.vermelhas }; saida(`merge-verificado: RE-CORRIDA SELETIVA (#478): ${sel.ficheiros.length} ficheiro(s) novos desde a corrida completa de ${curto(sel.base.B)}; corre ${suites.length} de ${afetadasNaUniao.length} suítes (afetadas pelo diff incremental + vermelhas da corrida anterior: ${sel.base.vermelhas.join(', ') || 'nenhuma'}): ${suites.join(', ')}; as outras ficaram verdes nessa corrida e o diff não as toca (--completo força a corrida completa)`); }
    if (o.so) saida(`merge-verificado: ENSAIO PARCIAL (--so): corre só ${suites.join(', ')}; não vale como verde de junção e não se aplica`);
    if (!usaCi && suites.length) await prepara(w, suites); // no CI a instalação e o ambiente são do runner
    // projeto anterior #549 (P11): a entrada da fila, só ticket → lote; um `executar` injetado (os testes) salta-a, salvo `entrada` explícito
    const entradaEf = entrada === undefined ? (executar ? null : s.entrada?.entradaFila ?? null) : entrada;
    if (R.eLote(o.destino) && !R.eLote(o.origem) && !R.ePrincipal(o.origem) && !o.so && entradaEf) {
      if (o.semEntrada) saida('merge-verificado: ENTRADA SALTADA (--sem-entrada): a entrada da fila (#549) não correu; a verificação completa segue');
      else {
        const pn = s.entrada?.blocosComNode?.(w) ?? []; // os testes da entrada correm no PC, também no modo CI
        if (!preparadas.has(w)) await prepara(w, pn); // P19 (seguimento do P11): sem suítes afetadas ou no modo CI sem blocos com node, a junção ainda não foi preparada e o env do preflight não chegava à entrada
        const e = await entradaEf({ raiz, w, A, B, saida, env: envDe.get(w) ?? {} }); // P19: o env do preflight chega à entrada
        prova.entrada = e;
        if (e.estado !== 'ok') { prova.nao_corridas = [...prova.suites]; saida(`merge-verificado: REPROVADO na entrada da fila (#549); a corrida longa não arrancou e ${o.destino} não mudou (o ticket volta ao implementador; --sem-entrada força a corrida completa)`); return grava(1); }
      }
    }
    // projeto anterior #548 (P10b): a ordem vem do histórico das provas (no CI as unidades correm em paralelo: a ordem não conta)
    const ordem = usaCi || !suites.length || !s.historico ? null : s.historico.ordemDeSuites(s.historico.lerHistorico(pastaProva(raiz)), suites, new Map(manifestoJson(w).suites.map((x) => [x.nome, x.limite_s])));
    if (ordem) { prova.ordem = ordem; saida(`merge-verificado: ORDEM (#548, histórico dos merges verificados: taxa de NOVA desc, duração asc): ${ordem.join(', ')}`); }
    // projeto anterior #484 (P10b): a retoma pelas unidades já acabadas numa corrida anterior da MESMA árvore
    const retomaDe = (wx, Vx, ss, rotulo) => {
      if (usaCi || !s.retoma) return null;
      const chave = s.retoma.chaveDeRetoma(wx, ss), pasta = join(pastaProva(raiz), 'retoma');
      s.retoma.limpaAntigas(pasta);
      const dir = join(pasta, chave), feitas = o.semRetoma ? 0 : s.retoma.semeia(dir, wx, Vx, chave);
      if (feitas) saida(`merge-verificado: RETOMA (#484, ${rotulo}): a mesma árvore e as mesmas suítes de uma corrida anterior (.forge/merge-verificado/retoma/${chave}); ${feitas} unidade(s) já acabadas não voltam a correr (--sem-retoma força tudo)`);
      return { semeado: feitas > 0, espelha: () => { try { s.retoma.espelha(dir, wx, Vx, { chave, suites: ss }); } catch { /* melhor esforço */ } } };
    };

    const principalSha = git(raiz, 'rev-parse', '--verify', '-q', `${R.MAIN}^{commit}`).stdout.trim();
    const listaMain = R.eLote(o.destino) && principalSha ? lerListaDe(raiz, principalSha, listaCaminho) : null; // sem a origin/<principal> tudo fica «só no lote»
    const listaMainIds = new Map((listaMain?.falhas ?? []).map((f) => [f.teste, f]));
    // T6: a unidade (ficheiro, bloco, contagens) em que cada vermelho por confirmar falhou, e a árvore da junção de antes da 1.ª corrida (K11).
    // Ronda 2 (reprovação K5 da crítica): a unidade fica presa ao PRÓPRIO vermelho, não a (suíte, id). Numa suíte `node-test` o id é `<suíte>::<título>`,
    // sem o ficheiro; com «carga» a falhar sempre em a1.test.mjs e outro «carga», flaky de carga, em z2.test.mjs, a última unidade lida ficava com a
    // chave, o isolado e o conjunto corriam os dois só no z2 e o vermelho do a1 saía CARGA sem a sequência dele voltar a correr. Cada vermelho é
    // classificado na unidade dele: a chave é (suíte, id, ficheiro, bloco).
    const unidadeDe = new WeakMap(), comUnidade = (p, u) => { unidadeDe.set(p, u.unidade); return p; };
    const chaveDe = (p) => { const u = unidadeDe.get(p); return [p.suite, p.id, u?.ficheiro ?? '', u?.bloco ?? ''].join('\0'); };
    const comRotulo = (p) => { const rotulo = unidadeDe.get(p)?.rotulo; return rotulo ? { ...p, unidade: rotulo } : p; };
    let fotoDaJuncao = null;
    const confirmaCarga = async (p) => {
      if (process.env.FORGE_REPETIR === '0') return false;
      // T6 (K6, resposta 3 do orquestrador): no modo CI não há CARGA, e a recusa diz porquê
      if (usaCi) {
        const porque = baseDe(p.suite) !== p.suite ? 'falhou no complemento local, que já repetiu a sequência completa e continuou vermelho' : 'falhou num conjunto que correu num runner remoto, e uma repetição neste PC não prova o que lá correu';
        saida(`merge-verificado: CARGA não avaliada no modo CI: ${p.id} (${p.suite}) ${porque}; conta como NOVA FALHA (dentro de uma unidade, o repetidor do perfil já repete o bloco inteiro; --local corre e confirma a junção no PC)`);
        return false;
      }
      entra(w);
      const u = unidadeDe.get(p), s = manifestoDe(w).get(p.suite);
      const sozinho = s?.tipo === 'node-test' ? linhaDaUnidade(w, s, u, { semBloco: true })?.comando ?? null : null;
      // K11: antes de cada repetição (cada isolado e o conjunto) a árvore volta ao estado de antes da 1.ª corrida; se não voltar, não há prova.
      // Quando é o executor a instalar as dependências (--preparar, a mesma condição do `corre`), a fotografia é a que ele tirou depois de as instalar
      const limpa = () => repoeArvore(w, semDependencias(w) ? lerFotoPreparada(w) : fotoDaJuncao);
      return await passaIsolado3(w, p.suite, p.id, async (...a) => limpa() && isolar(...a), sozinho) && limpa() && confirmaConjunto(w, p.suite, p.id, u);
    };
    prova.intermitentes = [];
    // Classifica os vermelhos que não estão na lista (reproduzidos no destino, só as suítes deles; senão CARGA ou NOVA). Cada (suíte, id, unidade) só uma
    // vez: o mesmo id noutra unidade é outro vermelho, também quando chega numa chamada posterior (o vigia confirma uma unidade antes de a outra acabar).
    const classificadas = new Set();
    let w2 = null, nLog = 0;
    const classifica = async (lista) => {
      const porVer = lista.filter((p) => !classificadas.has(chaveDe(p)));
      if (!porVer.length) return;
      if (!w2) { w2 = worktreeDescartavel(raiz, A); dirs.push(w2); }
      const doDestino = manifestoDe(w2), suites2 = [...new Set(porVer.filter((p) => !p.id.startsWith('unidade:')).map((p) => p.suite))].filter((x) => doDestino.has(baseDe(x)));
      let no = [];
      if (suites2.length) {
        saida(`merge-verificado: a reproduzir no destino ${o.destino} (${curto(A)}) as suítes vermelhas: ${suites2.join(', ')}`);
        if (!usaCi) await prepara(w2, suites2);
        const r2 = await corre(w2, suites2, (l) => saida(`  [destino] ${l}`), executarEf, retomaDe(w2, A, suites2, 'destino'));
        guardaLogs(raiz, w2, id, 'destino');
        if (r2.resultado?.ci) (prova.ci ??= []).push({ onde: 'destino', ...r2.resultado.ci });
        if (r2.codigo === 3 || (r2.resultado && !r2.resultado.completo)) { saida('merge-verificado: incompleto na reprodução no destino; repetir'); throw new Incompleto(); }
        if (r2.codigo === 2 || !r2.resultado) throw new Uso(`o executor não correu no destino (saída ${r2.codigo})`);
        no = vermelhos(w2, r2.resultado);
        prova.intermitentes.push(...listaIntermitentes(r2.resultado, 'destino', saida));
      }
      for (const p of porVer) {
        classificadas.add(chaveDe(p));
        // T9: o destino só conta para este vermelho na unidade dele (o mesmo id noutra unidade é outro vermelho: nem o torna pré-existente nem o tira da CARGA)
        const un = unidadeDe.get(p), reproduz = reproduzNoDestino(p, no, un), noDestino = vermelhosNoDestino(p, no, un).length > 0;
        if (reproduz) {
          const log = `${id}-destino-${++nLog}.log`;
          mkdirSync(pastaProva(raiz), { recursive: true });
          writeFileSync(join(pastaProva(raiz), log), reproduz.texto);
          prova.falhas.push({ ...comRotulo(p), classe: 'pre-existente', prova: 'reproduzida no destino', log, onde: origemDoPreExistente(o.destino, p.id, listaMainIds, R.eLote) });
        } else if (!noDestino && !p.id.startsWith('unidade:') && suites2.includes(p.suite) && await confirmaCarga(p)) prova.falhas.push({ ...comRotulo(p), classe: 'carga' }); // #479
        else prova.falhas.push({ ...comRotulo(p), classe: 'nova' });
      }
    };
    // projeto anterior #548: o vigia da junção vê os vermelhos já acabados (só ids lidos pelo nome) que nem a lista absolve nem já foram classificados
    const pendentesDe = (unidades) => vermelhos(w, { unidades: unidades.filter((u) => u.estado === 'fail') })
      .flatMap((u) => u.ids.filter((x) => !x.startsWith('unidade:') && !conhecidas.has(x)).map((x) => comUnidade({ id: x, suite: u.suite, falhados: u.falhados }, u)))
      .filter((p) => !classificadas.has(chaveDe(p)));
    const confirma = async (pend) => { const antes = prova.falhas.length; await classifica(pend); entra(w); return prova.falhas.slice(antes).some((f) => f.classe === 'nova'); };
    let pendentes = [];
    const vigia = o.semFailFast || o.so ? null : usaCi ? { aoFalhar: async (unidades) => { const pend = pendentesDe(unidades); return pend.length > 0 && confirma(pend); } } : {
      haPorConfirmar() { const r = ultimoResultado(w); pendentes = !r || r.valido === false ? [] : pendentesDe(r.unidades ?? []); return pendentes.length > 0; },
      confirma: () => confirma(pendentes),
    };

    if (!usaCi && suites.length) fotoDaJuncao = fotografaArvore(w); // T6 (K11): antes da 1.ª corrida da junção
    const { codigo, resultado, parado } = !suites.length ? { codigo: 0, parado: false, resultado: { completo: true, unidades: [], suites: {} } } : await corre(w, suites, (l) => saida(`  [junção] ${l}`), executarEf, retomaDe(w, V, suites, 'junção'), { ordem, vigia });
    guardaLogs(raiz, w, id, 'juncao');
    if (resultado?.ci) (prova.ci ??= []).push({ onde: 'junção', ...resultado.ci });
    if (codigo === 2 || (!resultado && codigo !== 0)) throw new Uso(`o executor não correu (saída ${codigo})`);
    if (!parado && (codigo === 3 || (resultado && !resultado.completo))) { saida('merge-verificado: incompleto (o executor não acabou); repetir'); return 3; }
    if (resultado.valido === false) throw new Uso(`resultado invalidado: ${resultado.motivo ?? 'a árvore mudou'}`);

    const falhadas = vermelhos(w, resultado), porVer = [];
    const naoCorridas = suitesNaoCorridas(suites, resultado, parado); // ficam na prova e entram sempre na re-corrida seguinte, nunca verdes sem correr
    if (!o.so) gravaUltima(raiz, o, { A, B, V, vermelhas: [...new Set([...falhadas.map((u) => u.suite), ...naoCorridas])], base: sel?.base });
    prova.intermitentes.push(...listaIntermitentes(resultado, 'junção', saida));
    for (const u of falhadas) for (const f of u.ids) {
      if (conhecidas.has(f)) prova.falhas.push({ id: f, suite: u.suite, classe: 'pre-existente', prova: 'lista', entrada: conhecidas.get(f), onde: origemDoPreExistente(o.destino, f, listaMainIds, R.eLote) });
      else porVer.push(comUnidade({ id: f, suite: u.suite, falhados: u.falhados }, u));
    }
    await classifica(porVer);
    const novas = prova.falhas.filter((f) => f.classe === 'nova'), cargas = prova.falhas.filter((f) => f.classe === 'carga'), doLote = R.eLote(o.origem) && R.ePrincipal(o.destino);
    prova.carga = cargas.length;
    const ondeDe = (f) => `(${f.suite}${f.unidade ? `, ${f.unidade}` : ''})`; // T6, ronda 2: com a unidade, quando ela não é a suíte inteira
    for (const f of prova.falhas) {
      if (f.classe === 'carga') saida(`CARGA ${f.id} ${ondeDe(f)}: falhou na junção, passa no destino ${curto(A)} e 3/3 isolado e no conjunto completo; não reprova (métrica carga)`);
      else if (f.classe === 'pre-existente') saida(`PRÉ-EXISTENTE${f.onde === 'so-no-lote' ? ' SÓ NO LOTE' : R.eLote(o.destino) ? ' NA PRINCIPAL' : ''} ${f.id} (${f.prova === 'lista' ? `${listaCaminho}: ${f.entrada.issue}, ${f.entrada.motivo}` : `reproduzida em ${curto(A)} (${o.destino}); prova: .forge/merge-verificado/${f.log}`})`);
      else saida(`${doLote && !f.id.startsWith('unidade:') ? 'FALHA DO LOTE' : 'NOVA FALHA'} ${f.id} ${ondeDe(f)}: ${f.id.startsWith('unidade:') ? 'falha na junção (unidade inteira: não se reproduz no destino)' : `passa em ${o.destino} (${curto(A)}) e falha na junção`}${o.jaFalhava.includes(f.id) ? '; a nota «já falhava» não se confirma' : ''}`);
    }
    if (R.eLote(o.destino)) { const n = prova.falhas.filter((f) => f.onde === 'so-no-lote').length; saida(`merge-verificado: pré-existentes na principal ${prova.falhas.filter((f) => f.onde === 'main').length}; pré-existentes só no lote ${n}${n ? ' (defeitos do próprio lote: o ensaio lote → principal reprova-os como FALHA DO LOTE)' : ''}`); }
    if (cargas.length) {
      saida(`merge-verificado: carga ${cargas.length}`);
      // T6, ronda 2: uma issue por id. O mesmo id CARGA em duas unidades (dois ficheiros de uma suíte `node-test` com um flaky de carga do mesmo título) é
      // um só título de issue; com um registo por unidade o registarFlaky criava duas issues iguais. O registo leva o log de cada unidade, com o nome dela.
      const logDe = (f) => ((falhadas.find((u) => u.suite === f.suite && u.ids.includes(f.id) && (u.unidade.rotulo ?? undefined) === f.unidade) ?? falhadas.find((u) => u.suite === f.suite))?.texto ?? '').slice(0, 3000);
      const porId = [...Map.groupBy(cargas, (f) => f.id).values()].map((fs) => [...new Map(fs.map((f) => [ondeDe(f), f])).values()]);
      try { registaFlaky(porId.map((fs) => ({ ...partesDoId(fs[0].id), log: `CARGA (merge verificado ${o.origem} → ${o.destino}): falhou na junção, passou 3/3 isolado, no conjunto completo e no destino.\n${fs.length === 1 ? logDe(fs[0]) : fs.map((f) => `--- ${ondeDe(f)} ---\n${logDe(f)}`).join('\n')}` })), { aviso: (x) => saida(`  ${x}`), registo: (f, r) => saida(`  flaky ${r.estado} #${r.numero}: ${f.ficheiro} › ${f.titulo}`) }); } catch (e) { saida(`  flaky não registado: ${e.message}`); }
    }
    for (const j of o.jaFalhava) if (!prova.falhas.some((f) => f.id === j)) saida(`nota «já falhava» ${j}: este teste não ficou vermelho na junção (nada a confirmar)`);
    if (parado) { // projeto anterior #548: uma paragem sem NOVA confirmada nunca acaba verde
      if (!novas.length) { saida('merge-verificado: a junção parou mas nenhuma NOVA FALHA ficou confirmada: incompleto, repetir (nunca verde)'); return 3; }
      prova.parado = { suite: novas[0].suite, id: novas[0].id }; prova.nao_corridas = naoCorridas;
      saida(`merge-verificado: FAIL-FAST (#548): ${novas[0].id} (${novas[0].suite}) é NOVA FALHA confirmada (reprodução no destino e isolado 3×); a junção parou com ${suites.length - naoCorridas.length} de ${suites.length} suítes acabadas; ${naoCorridas.length ? `não correram: ${naoCorridas.join(', ')}; ` : ''}as que não correram entram na re-corrida seguinte (#478)`);
    }
    if (novas.length) { saida(`merge-verificado: REPROVADO, ${novas.length} NOVA(S) FALHA(S); ${o.destino} não mudou`); return grava(1); }
    prova.commit_verificado = V;
    if (o.aplicar) aplica(raiz, R.semPrefixo(o.destino), A, V, w, saida);
    if (o.lotePronto) { const completa = sel ? sel.base.completaV : V; s.lotes.marcaPronto(raiz, o.destino, V, new Date().toISOString(), { completa, ...(sel ? { seletiva: V } : {}) }); saida(`merge-verificado: ${o.destino} marcado como pronto em ${curto(V)} (.forge/lotes-prontos.json; completa em ${curto(completa)}${sel ? `, seletiva em ${curto(V)}` : ''})`); }
    saida(`merge-verificado: VERDE (${falhadas.length ? `${prova.falhas.length - cargas.length} vermelho(s) pré-existente(s)` : 'sem vermelhos'}${cargas.length ? `, ${cargas.length} carga` : ''}${prova.intermitentes.length ? `, ${prova.intermitentes.length} intermitente(s) listado(s)` : ''}); commit verificado ${curto(V)}${o.aplicar ? `; ${o.destino} avançou para ele` : '; ensaio (sem --aplicar): nada mudou'}`);
    const verde = grava(0);
    if (s.dora && R.ePrincipal(o.destino) && R.eLote(o.origem)) { // projeto anterior #547 (P15): o fecho de um lote escreve as métricas DORA dele
      try { const d = s.dora.correr(R.semPrefixo(o.origem), { raiz }); saida(`merge-verificado: métricas DORA de ${d.lote} escritas (#547)`); } catch (e) { saida(`merge-verificado: métricas DORA não escritas (${e.message})`); }
    }
    return verde;
  } catch (e) { if (e instanceof Incompleto) return 3; throw e; } finally {
    for (const [k, v] of Object.entries(base)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    for (const d of dirs) limpaWorktree(raiz, d);
  }
}

// T9: a parte da suíte em que um vermelho ficou, para a comparar entre a junção e o destino. Só existe quando a unidade não é a suíte inteira (o `rotulo`
// do vermelhos(): uma suíte `node-test`, com o ficheiro e o bloco); null numa suíte `comando`, num job da CI e num complemento, que são uma só unidade.
const parteDe = (unidade) => (unidade?.rotulo ? `${unidade.ficheiro}\0${unidade.bloco ?? ''}` : null);
// Os vermelhos do destino que são o vermelho `p` da junção: a mesma suíte, o mesmo id e a MESMA unidade (`unidade` = a de `p` na junção).
// Caso de origem (T9, achado F9 da crítica 2 do T6): numa suíte `node-test` o id é `<suíte>::<título>`, sem o ficheiro, e a comparação era só por
// (suíte, id). Com «carga» já vermelho no destino em z2.test.mjs, um «carga» NOVO, que falha sempre, em a1.test.mjs saía PRÉ-EXISTENTE, a junção saía 0
// e, com --aplicar, o destino avançava. O mesmo id noutra unidade é outro vermelho (a regra que o T6 deu à CARGA).
// Limite: quando um dos lados só tem a suíte inteira (suíte `comando`, job da CI, complemento) não há unidade para comparar e vale o id, como antes.
function vermelhosNoDestino(p, no, unidade) {
  const parte = parteDe(unidade);
  return no.filter((u) => { const dele = parteDe(u.unidade); return u.suite === p.suite && u.ids.includes(p.id) && (parte === null || dele === null || parte === dele); });
}
// O vermelho `p` da junção reproduz-se no destino se uma unidade da mesma suíte tem o mesmo id, é a unidade de `p` (T9) E deixou prova (texto não
// vazio). Um `unidade:<suíte>` nunca se reproduz: duas falhas «iguais» ao nível da unidade podem ter causas diferentes, por isso só a lista as absolve.
export function reproduzNoDestino(p, no, unidade) {
  return p.id.startsWith('unidade:') ? undefined : vermelhosNoDestino(p, no, unidade).find((u) => u.texto?.trim());
}

function gravaProva(raiz, id, prova, codigo, inicio) {
  mkdirSync(pastaProva(raiz), { recursive: true });
  writeFileSync(join(pastaProva(raiz), `${id}.json`), JSON.stringify({ ...prova, codigo, inicio, quando: new Date().toISOString() }, null, 1));
  return codigo;
}

// o destino avança ao commit verificado, sempre por fast-forward: na worktree onde o ramo está em checkout, ou pelo ref
function aplica(raiz, destino, A, V, descartavel, saida) {
  if (git(raiz, 'rev-parse', '--verify', '-q', `refs/heads/${destino}`).stdout.trim() !== A) throw new Uso(`${destino} mudou durante a verificação: repetir`);
  const onde = checkoutDe(raiz, destino, descartavel);
  if (onde) { const r = git(onde, 'merge', '--ff-only', '-q', V); if (r.status !== 0) throw new Uso(`fast-forward em ${onde}: ${(r.stderr || r.stdout).trim()}`); }
  else gitOk(raiz, 'update-ref', `refs/heads/${destino}`, V, A);
  saida(`merge-verificado: ${destino} → ${curto(V)}`);
}

export const SAIDAS = { verde: 0, nova: 1, uso: 2, incompleto: 3, ambiente: 4, ocupado: 5 };
export const codigoDoErro = (e) => (e instanceof Ambiente ? 4 : e instanceof Ocupado ? 5 : 2);

if (ehPrincipal(import.meta.url)) {
  const args = process.argv.slice(2);
  // o filho de um --destacado escreve o fim e o código no seu registo em TODAS as saídas (quem o vigia nunca espera para sempre)
  const sai = async (c) => { if (args.includes('--execucao')) { try { (await carregaSeams()).destacado?.registaFim(args, c); } catch { /* melhor esforço */ } } process.exit(c); };
  mergeVerificado(args).then(sai, (e) => {
    console.error(`merge-verificado: ${e instanceof Uso || e instanceof Ambiente || e instanceof Ocupado ? e.message : e.stack}`);
    return sai(codigoDoErro(e));
  });
}
