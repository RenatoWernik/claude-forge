#!/usr/bin/env node
// check-ticket (P15; porta do check-ticket.mjs do projeto anterior, #205, que veio do Forge v1, V-05 #129): a Ronda 0 mecânica. Corre antes de entregar um ticket e imprime
// sempre as 8 linhas, por esta ordem, também depois de um FAIL (um FAIL num passo não esconde os seguintes): `ok <passo>`, `FAIL <passo> (detalhe)` ou `pendente`.
//   1 árvore limpa  2 ambiente  3 âmbito  4 ficheiros  5 migrações  6 ataques  7 locks  8 afetadas no ramo
// Cada passo é uma falha mecânica que já custou uma ronda: variável ou dependência em falta, um caminho de outra worktree, ficheiro em UTF-16, migração com
// número repetido, ataque da Ronda −1 alterado, lock que já não diz o mesmo que o manifesto. O núcleo faz os passos 1, 3, 4 e 8, as variáveis do manifesto
// (passo 2) e a regra dos ataques (passo 6); o que é da linguagem vem do gancho `check_ticket` do perfil de stack instalado (forge/perfis/<perfil_stack>/perfil.json,
// um .mjs relativo à pasta do perfil), que exporta, todos opcionais:
//   ambiente(ctx) → [problemas]   migracoes(ctx) → [problemas]   locks(ctx) → [problemas]   ataques(ctx) → [globs dos ataques da Ronda −1]
//   ctx = { raiz, base, mb, ficheiros, perfil, git(...args) → spawnSync }
// Um passo que o perfil não tem imprime `ok <passo> (não se aplica: …)`. O passo 8 (decisão do orquestrador, 09/12) corre as suítes afetadas NA CI, pelo testes-ci,
// quando o projeto tem a CI configurada (o workflow do Forge em `ci.workflow`, com o runner `vars.FORGE_RUNNER`, o origin no GitHub e o gh a responder); as
// suítes `so_local` e um projeto sem CI correm no executor local, com um AVISO de que correram no PC. Seams `executar`/`executarCi`/`viavel` para os testes.
//   node forge/motor/check-ticket.mjs --ambito <glob>... [--base origin/<principal>] [--continuar] [--raiz <dir>]
// Saída: 0 tudo ok; 1 algum FAIL; 2 erro de uso; 3 incompleto (o orcamento_s do executor não chegou: repetir com --continuar).
// O relatório fica em <raiz>/.forge/check-ticket/<sha>.json. Só biblioteca padrão.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lerConfig } from '../config.mjs';
import { nomesDe, perfisDoProjeto } from '../perfis-stack.mjs';
import { afetadas, preparar } from './afetadas.mjs';
import { executa, fonteDe } from './executor.mjs';
import { MARCA_FLUXO, ciViavel } from './mv-ci.mjs';
import { testesCi } from './testes-ci.mjs';
import { ehPrincipal } from '../principal.mjs';

class Uso extends Error {}
const T0 = Date.now(); // o orcamento_s do executor conta desde o arranque do check-ticket: a chamada devolve 3 antes de a ferramenta a passar para segundo plano

function lerArgs(argv, principal) {
  const o = { ambito: [], base: `origin/${principal}`, continuar: false, raiz: process.cwd() };
  const valor = (i, nome) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Uso(`${nome} precisa de um valor`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ambito') { while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) o.ambito.push(argv[++i]); }
    else if (a === '--base') o.base = valor(i++, a);
    else if (a === '--continuar') o.continuar = true;
    else if (a === '--raiz') o.raiz = resolve(valor(i++, a));
    else throw new Uso(`argumento desconhecido: ${a}`);
  }
  if (!o.ambito.length) throw new Uso('indique --ambito <glob>...');
  return o;
}

const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true });
const nomes = (txt) => txt.split('\0').filter(Boolean);
const curto = (s, n = 300) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const ok = { estado: 'ok', detalhe: '' };
const falhas = (maus) => (maus.length ? { estado: 'FAIL', detalhe: curto(maus.join('; '), 600) } : ok);
const naoSeAplica = (o) => ({ estado: 'ok', detalhe: `não se aplica: ${o}` });
// matchesGlob não tem `dot`: `**` não casa com .gitignore nem com .forge. Um segmento que começa por ponto passa a começar por outro carácter, igual no ficheiro e no glob
const semPonto = (s) => s.replace(/(^|\/)\./g, '$1․');
export const casa = (f, globs) => globs.some((g) => { const p = g.replaceAll('\\', '/').replace(/^\.\//, ''); return f === p || posix.matchesGlob(semPonto(f), semPonto(p)); });

// o gancho `check_ticket` dos perfis de stack instalados; null sem perfil instalado ou sem o campo. P19c-2: com vários perfis com o gancho, cada passo
// corre o de cada um pela ordem da configuração (com o ctx.perfil desse perfil) e junta as listas; um perfil sem o passo fica de fora desse passo.
export async function ganchoDoPerfil(raiz, config) {
  const com = perfisDoProjeto(raiz, { config }).filter((p) => p.perfil.check_ticket);
  if (!com.length) return null;
  const mods = [];
  for (const p of com) mods.push({ perfil: p.perfil, m: await import(pathToFileURL(join(p.pasta, p.perfil.check_ticket)).href) });
  if (mods.length === 1) return { perfil: mods[0].perfil, modulo: mods[0].m, nomes: com[0].nome };
  const modulo = {};
  for (const passo of new Set(mods.flatMap((x) => Object.keys(x.m).filter((k) => typeof x.m[k] === 'function')))) {
    modulo[passo] = (ctx) => mods.filter((x) => typeof x.m[passo] === 'function').flatMap((x) => x.m[passo]({ ...ctx, perfil: x.perfil }) ?? []);
  }
  return { perfil: mods[0].perfil, modulo, nomes: com.map((p) => p.nome).join(', ') };
}

// 1: tudo commitado (o .forge/ é do executor e não conta)
function arvoreLimpa(raiz) {
  const r = git(raiz, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames');
  if (r.status !== 0) return { estado: 'FAIL', detalhe: curto(r.stderr.trim()) };
  return falhas([nomes(r.stdout).map((l) => l.slice(3)).filter((f) => !f.startsWith('.forge/')).join(', ')].filter(Boolean));
}

// 3: os ficheiros do diff contra o merge-base (sem deteção de renomeações: o nome antigo também conta) ⊆ os globs
function diffDoRamo(raiz, base) {
  const mb = git(raiz, 'merge-base', 'HEAD', base);
  if (mb.status !== 0 || !mb.stdout.trim()) throw new Error(`sem merge-base com ${base}`);
  const d = git(raiz, 'diff', '-z', '--name-only', '--no-renames', mb.stdout.trim());
  if (d.status !== 0) throw new Error(curto(d.stderr.trim()));
  return { mb: mb.stdout.trim(), ficheiros: nomes(d.stdout) };
}
const ambito = (ficheiros, globs) => falhas([ficheiros.filter((f) => !casa(f, globs)).join(', ')].filter(Boolean).map((f) => `fora do âmbito: ${f}`));

// 4: um ficheiro de texto do diff em UTF-16 (o PowerShell 5.1 escreve-o assim) ou com bytes NUL
const TEXTO = /\.(py|mjs|cjs|js|jsx|ts|tsx|json|md|sql|ya?ml|txt|css|ps1|toml|ini|cfg|lock|html|sh)$/i;
function codificacao(raiz, ficheiros) {
  const maus = [];
  for (const f of ficheiros.filter((x) => TEXTO.test(x))) {
    let b;
    try { b = readFileSync(join(raiz, f)); } catch { continue; } // apagado no diff
    const bom = (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff);
    if (bom || b.includes(0)) maus.push(`${f} (${bom ? 'UTF-16' : 'bytes NUL'}: guarde em UTF-8)`);
  }
  return falhas(maus);
}

// 6: os ataques da Ronda −1 nunca mudam (os globs vêm do perfil). Um ataque da base não pode ser alterado nem apagado; um que nasceu no ramo fica igual ao do commit onde nasceu
function ataques(raiz, mb, globs) {
  const maus = [], d = nomes(git(raiz, 'diff', '-z', '--name-status', '--no-renames', mb, 'HEAD').stdout);
  for (let i = 0; i + 1 < d.length; i += 2) {
    const [estado, f] = [d[i], d[i + 1]];
    if (!casa(f, globs)) continue;
    if (estado !== 'A') { maus.push(`${f} (${estado === 'D' ? 'apagado' : 'alterado'} em relação à base)`); continue; }
    const nasceu = git(raiz, 'log', '--no-renames', '--diff-filter=A', '--format=%H', `${mb}..HEAD`, '--', f).stdout.split('\n').filter(Boolean).at(-1);
    if (nasceu && git(raiz, 'rev-parse', `${nasceu}:${f}`).stdout !== git(raiz, 'rev-parse', `HEAD:${f}`).stdout) maus.push(`${f} (alterado depois de nascer em ${nasceu.slice(0, 7)})`);
  }
  // nasceu e foi apagado dentro do ramo: não deixa rasto no diff contra a base
  for (const f of nomes(git(raiz, 'log', '--no-renames', '--diff-filter=D', '--name-only', '-z', '--format=', `${mb}..HEAD`).stdout).map((x) => x.trim())) {
    if (casa(f, globs) && !maus.some((m) => m.startsWith(f))) maus.push(`${f} (apagado no ramo)`);
  }
  return falhas(maus);
}

// o fim do que uma unidade escreveu: o motivo real de uma falha («KeyError: 'X'», «AssertionError: ...») não pode ficar só num log
function cauda(raiz, tap) {
  for (const f of [`${tap}.err`, tap]) {
    try {
      const ls = readFileSync(join(raiz, f), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (ls.length) return ls.slice(-3).map((l) => curto(l, 160)).join(' | ');
    } catch { /* sem log */ }
  }
  return '';
}

// 8: onde correm as afetadas: null = na CI; senão o motivo de não ser na CI (o projeto não a tem configurada)
export function semCi(raiz, config, { viavel = ciViavel } = {}) {
  const f = join(raiz, config.ci.workflow);
  if (!existsSync(f) || !MARCA_FLUXO.test(readFileSync(f, 'utf8'))) return `sem o workflow do Forge em ${config.ci.workflow}`;
  return viavel(raiz);
}
// 8: as suítes afetadas por quem as corre (`lanca`: o executor local ou o testes-ci); só dá ok com o resultado completo, deste sha, e `pass` em cada suíte pedida
async function corre(raiz, suites, sha, continuar, orcamentoS, lanca, saida, quem) {
  const saidas = [], resto = Math.max(5, Math.floor(orcamentoS - (Date.now() - T0) / 1000));
  let codigo;
  try { codigo = await lanca(suites, resto, continuar, { saida: (l) => { saidas.push(l); saida(`  [ramo] ${l}`); } }); }
  catch (e) { return { estado: 'FAIL', detalhe: curto(`${quem}: ${e.message}`), suites: {} }; }
  const ficheiro = /→ (.+)$/.exec(saidas.at(-1) ?? '')?.[1];
  if (codigo === 3 && !(ficheiro && existsSync(ficheiro))) return { estado: 'pendente', detalhe: curto(`incompleto: repetir com --continuar (${suites.join(', ')})`), suites: {} };
  if (!ficheiro || !existsSync(ficheiro)) return { estado: 'FAIL', detalhe: curto(`o ${quem} não deixou resultados: ${saidas.at(-1) ?? ''}`), suites: {} };
  const res = lerJson(ficheiro);
  if (codigo === 1 && !res.completo) return { estado: 'FAIL', detalhe: curto(`o motor do executor morreu: ${res.motor_morreu ?? saidas.at(-1)}`), suites: {}, ficheiro };
  if (res.valido === false) return { estado: 'FAIL', detalhe: curto(`resultado invalidado: ${res.motivo ?? 'a árvore ou o HEAD mudaram'}`), suites: {}, ficheiro };
  const maus = res.unidades.filter((u) => u.estado !== 'pass').map((u) => `${u.suite}: ${u.estado} ${u.ficheiro}${u.motivo ? ` (${u.motivo})` : ''} [${cauda(raiz, u.tap)}]`);
  const estados = Object.fromEntries(Object.entries(res.suites).map(([n, s]) => [n, s.estado]));
  if (!res.completo) return { estado: 'pendente', detalhe: curto(`incompleto${maus.length ? `, com falhas até agora (${maus.join('; ')})` : ''}: repetir com --continuar`, 600), suites: estados, ficheiro };
  if (maus.length) return { estado: 'FAIL', detalhe: curto(maus.join('; '), 600), suites: estados, ficheiro };
  if (codigo === 3) return { estado: 'pendente', detalhe: curto(`incompleto: repetir com --continuar (${suites.filter((s) => estados[s] !== 'pass').join(', ')})`), suites: estados, ficheiro };
  const faltam = suites.filter((s) => estados[s] !== 'pass');
  if (codigo !== 0 || res.sha !== sha || faltam.length) return { estado: 'FAIL', detalhe: curto(`sem prova (código ${codigo}${res.sha !== sha ? ', outro sha' : ''}): ${faltam.join(', ')}`), suites: estados, ficheiro };
  return { estado: 'ok', detalhe: suites.join(', '), suites: estados, ficheiro };
}
const juntaPassos = (rs) => {
  const estado = rs.some((r) => r.estado === 'FAIL') ? 'FAIL' : rs.some((r) => r.estado === 'pendente') ? 'pendente' : 'ok';
  return { estado, detalhe: curto(rs.filter((r) => r.estado === estado).map((r) => r.detalhe).join('; '), 600), suites: Object.assign({}, ...rs.map((r) => r.suites ?? {})) };
};

// `executar` = o executor local, `executarCi` = o testes-ci, `viavel` = se a CI responde (os testes injetam falsos); `saida` = cada linha
export async function main(argv, { saida = (l) => console.log(l), executar = executa, executarCi = testesCi, viavel = ciViavel } = {}) {
  const raizArg = argv.includes('--raiz') ? resolve(argv[argv.indexOf('--raiz') + 1] ?? '.') : process.cwd();
  let config = null, erroConfig = null;
  try { config = lerConfig(raizArg); } catch (e) { erroConfig = e; }
  const o = lerArgs(argv, config?.ramos.principal ?? 'main'), raiz = o.raiz;
  const rev = git(raiz, 'rev-parse', 'HEAD');
  if (rev.status !== 0) throw new Uso(`${raiz} não é um repositório git com commits`);
  const sha = rev.stdout.trim();
  let manifesto = null;
  try { manifesto = lerJson(join(raiz, fonteDe(raiz))); } catch { /* o passo 8 diz o motivo */ }
  if (Array.isArray(manifesto?.suites) && !manifesto.suites.length) throw new Uso('suites.json: suites está vazio: sem suítes nada corre, e um VERDE seria sem testes');

  const passos = [];
  const diz = (passo, r) => { passos.push({ passo, ...r }); saida(r.estado === 'ok' ? `ok ${passo}${r.detalhe ? ` (${r.detalhe})` : ''}` : `${r.estado === 'FAIL' ? 'FAIL' : 'pendente'} ${passo} (${r.detalhe})`); };
  const falha = (e) => ({ estado: 'FAIL', detalhe: curto(e.message) });
  const semDiff = (e) => ({ estado: 'FAIL', detalhe: curto(`sem diff contra a base: ${e.message}`) });

  let ramo = null, erro;
  try { ramo = diffDoRamo(raiz, o.base); } catch (e) { erro = e; }
  let g = null, erroGancho = null;
  try { g = config ? await ganchoDoPerfil(raiz, config) : null; } catch (e) { erroGancho = e; }
  const ctx = { raiz, base: o.base, mb: ramo?.mb ?? null, ficheiros: ramo?.ficheiros ?? [], perfil: g?.perfil ?? null, git: (...a) => git(raiz, ...a) };
  // um passo do perfil: sem o gancho ou sem a função, não se aplica; um gancho que não carrega ou que lança é FAIL (nunca um ok calado)
  const doPerfil = (nome, precisaDiff = true) => {
    if (erroGancho) return { estado: 'FAIL', detalhe: curto(`o gancho check_ticket do perfil não carregou: ${erroGancho.message}`) };
    if (typeof g?.modulo[nome] !== 'function') return naoSeAplica(g ? `o gancho do perfil ${g.nomes} não tem o passo` : `sem o gancho check_ticket no perfil${config ? ` ${nomesDe(config.perfil_stack).join(', ')}` : ''}`);
    if (precisaDiff && !ramo) return semDiff(erro);
    try { return falhas(g.modulo[nome](ctx) ?? []); } catch (e) { return falha(e); }
  };
  const seguro = (f) => { try { return f(); } catch (e) { return falha(e); } };
  diz('árvore limpa', seguro(() => arvoreLimpa(raiz)));
  diz('ambiente', seguro(() => {
    const faltam = (manifesto?.ambiente ?? []).filter((v) => !process.env[v]);
    const extra = doPerfil('ambiente', false);
    const maus = [...(faltam.length ? [`variáveis em falta no ambiente: ${faltam.join(', ')}`] : []), ...(extra.estado === 'FAIL' ? [extra.detalhe] : [])];
    return maus.length ? falhas(maus) : ok;
  }));
  diz('âmbito', ramo ? ambito(ramo.ficheiros, o.ambito) : semDiff(erro));
  diz('ficheiros', ramo ? seguro(() => codificacao(raiz, ramo.ficheiros)) : semDiff(erro));
  diz('migrações', doPerfil('migracoes'));
  diz('ataques', (() => {
    if (erroGancho || typeof g?.modulo.ataques !== 'function') return doPerfil('ataques');
    if (!ramo) return semDiff(erro);
    return seguro(() => { const globs = g.modulo.ataques(ctx) ?? []; return globs.length ? ataques(raiz, ramo.mb, globs) : naoSeAplica('o perfil não declara ataques'); });
  })());
  diz('locks', doPerfil('locks', false));

  let p8; const onde = [];
  if (!ramo) p8 = semDiff(erro);
  else if (!config) p8 = falha(erroConfig);
  else {
    try {
      const r = afetadas(ramo.ficheiros, await preparar(raiz));
      if (!r.suites.length) throw new Error('nenhuma suíte afetada (erro de mapa?)');
      const motivo = semCi(raiz, config, { viavel }), soLocal = new Set((manifesto?.suites ?? []).filter((s) => s.so_local).map((s) => s.nome));
      const naCi = motivo ? [] : r.suites.filter((s) => !soLocal.has(s)), noPc = r.suites.filter((s) => !naCi.includes(s));
      const rs = [];
      if (naCi.length) {
        onde.push('ci');
        rs.push(await corre(raiz, naCi, sha, o.continuar, manifesto.orcamento_s, (ss, resto, cont, x) => executarCi([...ss, '--raiz', raiz, '--orcamento', String(resto), ...(cont ? ['--continuar'] : [])], x), saida, 'testes-ci'));
      }
      if (noPc.length) {
        onde.push('pc');
        saida(`check-ticket: AVISO: ${noPc.join(', ')} correu no PC (executor local), não na CI: ${motivo ?? 'suítes so_local do manifesto'}`);
        rs.push(await corre(raiz, noPc, sha, o.continuar, manifesto.orcamento_s, (ss, resto, cont, x) => executar(['--suites', ss.join(','), '--orcamento', String(resto), '--raiz', raiz, ...(cont ? ['--continuar'] : [])], x), saida, 'executor'));
      }
      p8 = juntaPassos(rs);
      if (onde.includes('pc') && p8.estado === 'ok') p8 = { ...p8, detalhe: `${p8.detalhe}; no PC: ${noPc.join(', ')}` };
    } catch (e) { p8 = falha(e); }
  }
  diz('afetadas no ramo', p8);

  const falhou = passos.some((p) => p.estado === 'FAIL'), pendente = passos.some((p) => p.estado === 'pendente');
  // enquanto o executor não acabou (3), um FAIL de outro passo não fecha a corrida: o resultado do passo 8 ainda pode mudar
  const codigo = pendente ? 3 : falhou ? 1 : 0;
  const pasta = join(raiz, '.forge', 'check-ticket'), rel = join(pasta, `${sha}.json`);
  mkdirSync(pasta, { recursive: true });
  writeFileSync(`${rel}.tmp`, JSON.stringify({ versao: 1, sha, base: o.base, ambito: o.ambito, ficheiros: ramo?.ficheiros ?? null, resultado: falhou ? 'VERMELHO' : pendente ? 'INCOMPLETO' : 'VERDE', afetadas_em: onde, passos, fim: new Date().toISOString() }, null, 2) + '\n');
  renameSync(`${rel}.tmp`, rel);
  if (pendente && !falhou) saida('check-ticket: incompleto; repetir com --continuar (o relatório fica para a chamada final)');
  return codigo;
}

if (ehPrincipal(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => {
    console.error(e instanceof Uso ? `check-ticket: ${e.message}` : e);
    process.exitCode = e instanceof Uso ? 2 : 1;
  });
}
