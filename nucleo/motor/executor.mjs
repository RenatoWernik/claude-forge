#!/usr/bin/env node
// Executor do Forge v2 (pacote P04; porta do executor do projeto anterior em versão anterior, que veio do Forge v1 fb08180, V-01 #125). Corre as suítes do manifesto
// (o caminho vem do forge.config.json: manifesto.suites), cada uma num filho com home e tmp próprios (o `env` do manifesto pode devolver o home real),
// limite de tempo que mata só a árvore do PID lançado, vagas partilhadas pelos executores (ver pastaDasVagas) e resultados ligados ao sha e à árvore em
// .forge/resultados/. O `env` do manifesto vale para todas as suítes (a do próprio ganha); as suítes `comando` têm os formatos `codigo`, `tap`
// ou um formato `resumo` declarado no perfil de stack instalado (formatos.mjs, ADR-0020: conta passados, falhados e pulados do texto). Só biblioteca padrão.
// Ganchos do perfil, no manifesto (desligados sem eles), ligados pelos atributos do formato e nunca pelo nome: `repetidor` (um script que corre um bloco de
// um formato `repetivel` e, se houver vermelhos, volta a correr o bloco inteiro: T6, só a mesma sequência absolve; FORGE_REPETIR=0 desliga-o) e `flaky` (um script que lê o relatório JSON de um bloco de um formato com
// `relatorio` no modo lote, FORGE_MODO_LOTE=1).
//   node forge/motor/executor.mjs (--todas | --suites a,b | --afetadas [--base <ref>]) [--passe 1|2] [--continuar] [--selecao-gravada] [--preparar] [--paralelo N] [--orcamento <s>] [--ordem a,b,c] [--raiz <dir>]
//   node forge/motor/executor.mjs --parar [--raiz <dir>]   (projeto anterior #548) pede ao motor desta raiz que pare: mata só as unidades em curso, não as grava como finais e sai; espera pela morte dele
// Um MOTOR destacado (o próprio script com --motor-interno; PID em .forge/motor/<sha>-<árvore>-p<passe>.json) corre a fila inteira até ao fim e
// grava cada unidade logo que acaba. A chamada só espera pelo motor até orcamento_s e nunca mata unidades; --continuar volta a ligar-se ao
// motor vivo ou, se ele morreu, lança outro só com as unidades sem estado final. O limite_s é só o kill de uma unidade.
// Saída: 0 tudo verde; 1 falha, limite ou erro; 2 erro de uso; 3 incompleto (o motor ainda corre ou morreu: repetir com --continuar);
// 4 ambiente (#482: disco abaixo do mínimo ou motor morto por ENOSPC; nunca é uma falha de teste: liberte espaço e repita com --continuar).
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, globSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig, lerConfig } from '../config.mjs';
import { exigirGanchos } from '../ganchos.mjs';
import { lerPerfil } from '../perfil.mjs';
import { discoLivreGB, minDiscoGB } from './disco.mjs';
import { ErroFormato, contagensResumo, lerFormatos, resolverFormato } from './formatos.mjs';
import { ehPrincipal } from '../principal.mjs';

// Todo processo lançado passa por aqui: no Windows um filho de um motor destacado (sem consola) sem windowsHide abre uma consola por spawn. O
// contador vai nos resultados (`processos`) para um teste provar que o número de spawns não cresce com o tempo.
let processos = 0;
const lancaProc = (cmd, args, o) => { processos++; return spawn(cmd, args, { ...o, windowsHide: true }); };
const lancaProcSync = (cmd, args, o) => { processos++; return spawnSync(cmd, args, { ...o, windowsHide: true }); };

export const TENTATIVAS = 3; // o repetidor (gancho do perfil): a corrida do bloco e até 2 repetições
export const LIMITE_PADRAO_S = 240; // unidade de uma suíte sem limite_s (a ordem do merge verificado usa-o como duração pior-caso, mv-historico.mjs)
const PASSO_MS = 100; // varredura do agendador e da carga global
const FINAIS = ['pass', 'fail', 'limite', 'erro'];
const PREPARA_LIMITE_S = 900; // o `prepara` do manifesto (V-08): uma instalação de dependências
const NAO_ENCONTRADO = process.platform === 'win32' ? 9009 : 127; // a saída do shell para um comando que não existe
// P04c: em POSIX cada unidade corre pelo lançador (unidade.mjs), que vigia este motor e aplica o limite sozinho; o limite dele é o limite_s mais esta folga, para que
// o temporizador do motor (o que marca «limite») chegue primeiro
const LANCADOR = fileURLToPath(new URL('./unidade.mjs', import.meta.url));
const FOLGA_LANCADOR_S = 5;
const ESPERA_TERM_MS = 2000; // recolha das órfãs: entre o SIGTERM e o SIGKILL ao grupo
export const TOKENS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']; // nenhuma unidade os herda, mesmo numa chamada direta
class Uso extends Error {}

// V-08: um `comando` (e o `prepara`) é um texto, que vai ao shell como está, ou uma lista (o primeiro elemento é o executável).
export function validaComando(c) {
  if (typeof c === 'string' ? c.trim() : Array.isArray(c) && c.length && c.every((x) => typeof x === 'string' && x)) return;
  throw new Error('comando tem de ser um texto ou uma lista de textos');
}
// P19c-2 (E2): a `pasta` de uma suíte ou de um prepara é o cwd dela, relativa à raiz e dentro dela
export function validaPasta(p) {
  if (typeof p === 'string' && p && !isAbsolute(p) && !/^[A-Za-z]:/.test(p) && !p.split(/[\\/]/).includes('..')) return;
  throw new Error(`pasta ${JSON.stringify(p)} tem de ser um caminho relativo à raiz, sem «..»`);
}
export const cwdDe = (raiz, pasta) => (!pasta || pasta === '.' ? raiz : join(raiz, pasta));

// A lista como uma linha de shell, cada elemento entre aspas seguras. Só serve ao que o Windows corre pelo cmd (um .cmd ou .bat: o spawn recusa-os sem shell); um
// .exe ou o POSIX recebem a lista tal como está. No cmd um elemento com «"», «%» ou quebra de linha não se cita com segurança: é erro. Um elemento seguro nunca
// leva aspas: um `"x.cmd"` entre aspas perde o %~dp0 do próprio .cmd.
export function linhaDe(c) {
  validaComando(c);
  if (typeof c === 'string') return c;
  const win = process.platform === 'win32', seguro = win ? /^[\w.\-/\\:@=,+]+$/ : /^[\w.\-/:@=,+]+$/;
  return c.map((a) => {
    if (seguro.test(a)) return a;
    if (!win) return `'${a.replaceAll("'", "'\\''")}'`;
    if (/["%\r\n]/.test(a)) throw new Error(`o elemento ${JSON.stringify(a)} tem «"», «%» ou quebra de linha: um .cmd no Windows não o recebe com segurança (escreva o comando como texto)`);
    return `"${a.replace(/\\+$/, '$&$&')}"`;
  }).join(' ');
}

// o ficheiro do executável de uma lista, ou null: o PATH e o PATHEXT do ambiente da unidade (no Windows só um nome com extensão executável conta: um nome sem extensão
// ao lado do .cmd é um script de shell); um nome com caminho vale contra o cwd. Sem isto um comando inexistente só aparece como a saída ≠ 0 do shell
function achaExe(nome, env, cwd) {
  const win = process.platform === 'win32', chave = (n) => Object.keys(env).find((k) => (win ? k.toUpperCase() : k) === n);
  const pext = win ? (env[chave('PATHEXT')] ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  const exts = win && pext.some((e) => nome.toLowerCase().endsWith(e.toLowerCase())) ? [''] : pext;
  const dirs = /[\\/]/.test(nome) ? [isAbsolute(nome) ? '' : cwd] : [...(win ? [cwd] : []), ...(env[chave('PATH')] ?? '').split(delimiter).filter(Boolean)];
  for (const d of dirs) for (const e of exts) { const f = join(d, nome + e); try { if (statSync(f).isFile()) return f; } catch { /* não existe */ } }
  return null;
}

// como lançar um `comando`: um texto vai ao shell; uma lista vai direta ao executável que o PATH acha (os argumentos nunca passam por um shell), menos um .cmd ou .bat
// no Windows, que só corre pelo cmd
export function aLancar(comando, env, cwd) {
  if (typeof comando === 'string') return { exe: comando, args: [], shell: true };
  const f = achaExe(comando[0], env, cwd);
  if (!f) throw new Error(`comando não encontrado: ${comando[0]}`);
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(f) ? { exe: linhaDe(comando), args: [], shell: true } : { exe: f, args: comando.slice(1), shell: false };
}

export const escapaRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// o TAP do node escreve `\`, `#` e os controlos nos nomes (tap.js › tapEscape); isto desfaz-o
const TAP_ESC = { b: '\b', f: '\f', t: '\t', n: '\n', r: '\r', v: '\v', '\\': '\\', '#': '#' };
export const desfazTap = (s) => s.replace(/\\([bftnrv\\#])/g, (_, c) => TAP_ESC[c]);

// os testes de um TAP: [{ nome (completo, os grupos unidos por « > »), folha (o nome do próprio teste), estado: pass|fail|skip|todo, motivo }].
// Um grupo abre com `# Subtest: x` ao nível da indentação (4 espaços por nível) e fecha com o seu `ok N - x`, depois dos filhos.
export function testesDoTap(texto) {
  const pilha = [], testes = [];
  for (const l of texto.split(/\r?\n/)) {
    const h = /^( *)# Subtest: (.*)$/.exec(l);
    if (h) { pilha[h[1].length >> 2] = desfazTap(h[2]); pilha.length = (h[1].length >> 2) + 1; continue; }
    const ok = /^( *)(not )?ok \d+ - (.*?)(?: # (SKIP|TODO)\b ?(.*))?$/.exec(l);
    if (!ok || ok[1].length % 4) continue;
    const nivel = ok[1].length >> 2, folha = desfazTap(ok[3]);
    testes.push({ nome: [...pilha.slice(0, nivel), folha].join(' > '), folha, estado: ok[4] === 'SKIP' ? 'skip' : ok[4] === 'TODO' ? 'todo' : ok[2] ? 'fail' : 'pass', motivo: ok[5] ?? '' });
    pilha.length = nivel;
  }
  return testes;
}

// --- TAP do node --test: contagens das linhas `# pass|fail|skipped|todo` (a última de cada), motivos de `# SKIP`, duration_ms por teste ---
export function lerTap(texto) {
  const ult = (k) => { const m = [...texto.matchAll(new RegExp(`^# ${k} (\\d+)\\s*$`, 'gm'))]; return m.length ? +m[m.length - 1][1] : null; };
  const skips = [], duracoes = {};
  let nome = null;
  for (const l of texto.split(/\r?\n/)) {
    const ok = /^\s*(?:not )?ok \d+ - (.*?)(?: # (SKIP|TODO)\b ?(.*))?$/.exec(l);
    if (ok) { nome = ok[1]; if (ok[2] === 'SKIP') skips.push({ teste: ok[1], motivo: ok[3] ?? '' }); continue; }
    const d = nome !== null && /^\s+duration_ms: ([\d.]+)/.exec(l);
    if (d) { duracoes[nome] = Math.round(+d[1]); nome = null; }
  }
  return { pass: ult('pass'), fail: ult('fail'), skip: ult('skipped'), todo: ult('todo'), skips, duracoes };
}

// o estado de uma unidade que acabou sozinha: um filho sem contagens, ou que não correu nenhum teste, é um falso verde, por isso é «erro»
export function estadoDe(status, c) {
  if (c.pass === null || c.fail === null) return 'erro';
  if (c.fail > 0) return 'fail';
  return status === 0 && c.pass + c.skip + c.todo > 0 ? 'pass' : 'erro';
}

// o estado de uma suíte: o pior das unidades; «em_curso» enquanto faltar alguma por correr
export function estadoSuite(estados, faltam) {
  for (const e of ['invalidado', 'fail', 'limite', 'erro']) if (estados.includes(e)) return e;
  return faltam || estados.includes('em_curso') ? 'em_curso' : 'pass';
}

// o stdout de um git, ou um erro se o git não arranca ou sai com código ≠ 0 (raiz inexistente, repo estragado): nunca um resultado vazio
function git(raiz, ...a) {
  const r = lancaProcSync('git', a, { cwd: raiz, maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new Error(`git ${a[0]}: ${r.error?.message ?? `saída ${r.status}`}`);
  return r.stdout;
}

export function arvoreDe(raiz) {
  const diff = git(raiz, 'diff', 'HEAD', '--binary');
  const novos = git(raiz, 'ls-files', '-o', '--exclude-standard', '-z').toString().split('\0').filter((f) => f && !f.startsWith('.forge/')).sort();
  if (!diff.length && !novos.length) return 'limpa';
  const h = createHash('sha256').update(diff);
  for (const f of novos) {
    let conteudo = '';
    try { conteudo = createHash('sha256').update(readFileSync(join(raiz, f))).digest('hex'); } catch { /* pasta ou ligação: só o nome conta */ }
    h.update(`\0${f}\0${conteudo}`);
  }
  return `suja:${h.digest('hex')}`;
}

// --- T6 (K11): a «árvore limpa» das repetições do merge verificado (o complemento e a confirmação do conjunto) ---
// Caso de origem (achado M8 da revisão de 13/12): o teste B depende de um ficheiro que o teste A, que corre depois dele, deixa em disco. Numa árvore
// limpa o B falha sempre; repetido na pasta que a 1.ª corrida sujou, passava e saía como intermitente.
// `fotografaArvore` lê, ANTES da 1.ª corrida, o que na árvore já não é igual ao commit (`git status --porcelain --ignored`: os rastreados alterados, os
// não rastreados e os ignorados; uma pasta inteira por rastrear ou ignorada é uma só entrada). `repoeArvore` desfaz, antes de cada repetição, só o que
// apareceu DEPOIS da fotografia: apaga os ficheiros e as pastas novos e devolve ao commit os rastreados que mudaram. O que a fotografia já tinha nunca é
// tocado (as ligações das dependências, o trabalho por commitar de quem chamou), nem a pasta .forge/ (os resultados, os logs e a retoma do próprio Forge).
// Limites: o que a corrida muda DENTRO de uma pasta ou de um ficheiro que já estava na fotografia não se vê; e fora da raiz de uma árvore git não há com
// que comparar, por isso nada se repõe.
// A fotografia: { git: false } (não é a raiz de uma árvore git) | { git: true, caminhos: [...] } | null (o git falhou: sem fotografia não há prova).
const DO_FORGE = /^\.forge(\/|$)/;
function estadoGit(raiz) {
  const env = { ...process.env, LC_ALL: 'C' };
  const topo = lancaProcSync('git', ['rev-parse', '--show-prefix'], { cwd: raiz, encoding: 'utf8', env });
  if (topo.error) return null;
  if (topo.status !== 0) return /not a git repository/i.test(topo.stderr ?? '') ? { git: false } : null;
  if (topo.stdout.trim() !== '') return { git: false }; // uma subpasta de outro repositório: a árvore não é desta corrida
  const r = lancaProcSync('git', ['status', '--porcelain', '-z', '--ignored', '--untracked-files=normal', '--no-renames'], { cwd: raiz, encoding: 'utf8', maxBuffer: 1 << 30, env });
  if (r.error || r.status !== 0) return null;
  const campos = r.stdout.split('\0'), entradas = [];
  for (let i = 0; i < campos.length; i++) {
    if (campos[i].length < 4) continue;
    entradas.push({ xy: campos[i].slice(0, 2), caminho: campos[i].slice(3) });
    if (/[RC]/.test(campos[i].slice(0, 2))) i++; // uma mudança de nome traz o caminho antigo no campo seguinte
  }
  return { git: true, entradas };
}
export function fotografaArvore(raiz) {
  const e = estadoGit(raiz);
  return e?.git ? { git: true, caminhos: e.entradas.map((x) => x.caminho) } : e;
}
// apaga um ficheiro ou uma pasta nova; de uma ligação (junction ou symlink) sai só a ligação, nunca o alvo (projeto anterior #482: apagar através de uma ligação esvaziava a cache)
function apagaNovo(caminho) {
  try {
    const st = lstatSync(caminho);
    if (st.isSymbolicLink()) { try { rmdirSync(caminho); } catch { unlinkSync(caminho); } } else rmSync(caminho, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) { if (e.code !== 'ENOENT') return false; }
  return true;
}
// Quando é o motor a instalar as dependências (o `prepara` do manifesto, com --preparar), elas chegam à árvore já dentro da corrida do executor: o motor
// tira a fotografia logo DEPOIS de as instalar e antes da 1.ª unidade, e quem repõe a árvore lê essa (sem ela, repor a árvore apagava as dependências
// e um flaky de carga saía NOVA FALHA). null = o motor não a tirou (não preparou, ou o git falhou): sem fotografia não há prova.
const FOTO_PREPARADA = 'arvore-preparada.json';
export function lerFotoPreparada(raiz) { try { return JSON.parse(readFileSync(join(raiz, '.forge', 'motor', FOTO_PREPARADA), 'utf8')); } catch { return null; } }

// o ambiente de um filho: home e tmp próprios e nunca os tokens do gh (nem por um `env` da suíte, nem numa chamada direta)
function ambienteFilho(dir) {
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  mkdirSync(home, { recursive: true }); mkdirSync(tmp, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, TMP: tmp, TEMP: tmp, TMPDIR: tmp, DISABLE_AUTOUPDATER: '1' };
  delete env.NODE_TEST_CONTEXT;
  return env;
}
const semTokens = (env) => { for (const k of Object.keys(env)) if (TOKENS.includes(k.toUpperCase())) delete env[k]; return env; };

function preparaUmComando(x, sufixo, { raiz, raizTmp, marca, lanca, preparaSet, mata }) {
  return new Promise((fim) => {
    const tap = `.forge/resultados/logs/${marca}-prepara${sufixo}.tap`, r = { limite: false, out: '', err: '', saiu: false, pid: 0 };
    const acaba = (estado, motivo) => { writeFileSync(join(raiz, tap), r.out); if (r.err) writeFileSync(`${join(raiz, tap)}.err`, r.err); fim({ estado, motivo, tap }); };
    let p;
    try {
      const cwd = cwdDe(raiz, x.pasta), env = semTokens(ambienteFilho(join(raizTmp, `prepara${sufixo}`))), cmd = aLancar(x.comando, env, cwd);
      p = lanca(cmd, { env, cwd, limiteS: PREPARA_LIMITE_S, aoErro: (t) => { r.err += t; } });
    } catch (e) { r.err = String(e.message ?? e); return acaba('erro', `arranque falhado: ${r.err}`); }
    r.pid = p.pid; preparaSet?.add(r);
    p.stdout.on('data', (b) => { r.out += b; });
    p.stderr.on('data', (b) => { r.err += b; });
    const relogio = setTimeout(() => { r.limite = true; mata(r); }, PREPARA_LIMITE_S * 1000);
    let feito = false;
    const fecha = (status) => {
      if (feito) return;
      feito = true; clearTimeout(relogio); p.stdout.destroy(); p.stderr.destroy(); preparaSet?.delete(r);
      if (r.limite) acaba('erro', `passou o limite de ${PREPARA_LIMITE_S} s`); else if (status === 0) acaba('pass'); else acaba('erro', `saída ${status}`);
    };
    p.on('close', (status) => { r.saiu = true; fecha(status); });
    p.on('exit', (status) => { r.saiu = true; setTimeout(() => fecha(status), 2000); });
    p.on('error', (e) => { r.err += String(e); r.saiu = true; fecha(null); });
  });
}

async function executaPreparaLista(m, opts) {
  for (const [i, x] of m.preparas.entries()) {
    const r = await preparaUmComando(x, m.preparas.length > 1 ? `-${i + 1}` : '', opts);
    if (r.estado !== 'pass') return { ...r, motivo: m.preparas.length > 1 ? `${x.pasta ?? '.'}: ${r.motivo}` : r.motivo };
  }
  return { estado: 'pass' };
}

// Executa os comandos `prepara` do manifesto fora do motor daemon (usado pelo mv-ci antes de correr complementos @windows)
export async function prepararManifesto(raiz, { agora, saida = () => {} } = {}) {
  let m;
  try { m = lerManifesto(raiz); } catch (e) { return { ok: false, motivo: e.message }; }
  if (!m.temPrepara) return { ok: true, executados: 0 };
  mkdirSync(join(raiz, '.forge', 'resultados', 'logs'), { recursive: true });
  mkdirSync(join(raiz, '.forge', 'motor'), { recursive: true });
  const marca = (typeof agora === 'function' ? String(agora()) : agora ? String(agora) : `ci-${Date.now()}`).replace(/[^\w.-]/g, '_');
  const raizTmp = mkdtempSync(join(tmpdir(), 'forge-prep-'));
  try {
    const p = await executaPreparaLista(m, {
      raiz, raizTmp, marca,
      lanca: (cmd, { env, cwd }) => lancaProc(cmd.exe, cmd.args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: cmd.shell, detached: process.platform !== 'win32' }),
      mata: (r) => { if (!r.saiu && r.pid > 0) mataArvore(r.pid); },
    });
    if (p.estado !== 'pass') {
      saida(`PREPARA falhou (${p.motivo}) → ${p.tap}`);
      return { ok: false, motivo: p.motivo, tap: p.tap };
    }
    writeFileSync(join(raiz, '.forge', 'motor', FOTO_PREPARADA), JSON.stringify(fotografaArvore(raiz)));
    return { ok: true, executados: m.preparas.length };
  } finally {
    rm(raizTmp);
  }
}
// true = a árvore está como na fotografia (ou não há árvore git a repor); false = não ficou, ou não se conseguiu saber: quem chama não tem prova
export function repoeArvore(raiz, foto) {
  if (!foto) return false;
  if (!foto.git) return true;
  const antes = new Set(foto.caminhos);
  const comCaminhos = (args, caminhos) => lancaProcSync('git', ['--literal-pathspecs', ...args, '--pathspec-from-file=-', '--pathspec-file-nul'], { cwd: raiz, input: caminhos.join('\0'), encoding: 'utf8' });
  for (let passo = 0; passo < 4; passo++) { // cada passo volta a ler o estado: só a leitura que não encontra nada novo dá a árvore por reposta
    const agora = estadoGit(raiz);
    if (!agora?.git) return false;
    const novos = agora.entradas.filter((e) => !antes.has(e.caminho) && !DO_FORGE.test(e.caminho));
    if (!novos.length) return true;
    const soltos = novos.filter((e) => e.xy === '??' || e.xy === '!!'), rastreados = novos.filter((e) => e.xy !== '??' && e.xy !== '!!');
    const noIndice = rastreados.filter((e) => e.xy[0] !== ' ');
    // o índice volta ao commit primeiro (um ficheiro acrescentado ao índice passa a «por rastrear»); o passo seguinte trata do que sobrar
    if (noIndice.length) { comCaminhos(['reset', '-q'], noIndice.map((e) => e.caminho)); continue; }
    if (rastreados.length) comCaminhos(['checkout', '-q'], rastreados.map((e) => e.caminho));
    for (const e of soltos) if (!apagaNovo(join(raiz, e.caminho))) return false;
  }
  return false;
}

// --- vagas globais: <pasta das vagas>/<n> (mkdir atómico, info.json com o PID do executor); `x` é a exclusiva ---
// A pasta é comum a todas as worktrees e agentes (cada um tem o seu TEMP, por isso não pode ser o tmpdir) e fica fora do repositório:
// FORGE_VAGAS_DIR; senão `pastas.vagas` do perfil do responsável (a mesma para todos os projetos dele: duas suítes de projetos diferentes
// nunca disputam a CPU); senão <checkout principal>/.forge/vagas (partilhada só pelas worktrees deste repositório).
export function pastaDasVagas(raiz, { env = process.env } = {}) {
  if (env.FORGE_VAGAS_DIR) return env.FORGE_VAGAS_DIR;
  const doPerfil = lerPerfil({ env, home: (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir() }).perfil.pastas?.vagas;
  if (doPerfil) return doPerfil;
  return join(dirname(git(raiz, 'rev-parse', '--path-format=absolute', '--git-common-dir').toString().trim()), '.forge', 'vagas');
}
const vivoPid = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const lerInfo = (dir) => { try { return JSON.parse(readFileSync(join(dir, 'info.json'), 'utf8')); } catch { return null; } };
const rm = (d) => { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ocupada por outro processo: fica para a próxima recuperação */ } };
// um dono vivo, ou uma pasta acabada de criar (sem info.json há < 10 s)
function ocupada(dir) {
  const i = lerInfo(dir);
  if (i) return vivoPid(i.pid);
  try { return Date.now() - statSync(dir).mtimeMs < 10000; } catch { return false; }
}

class Vagas {
  constructor(dir, n, carga) {
    this.dir = dir;
    this.n = n; this.cargaSensivel = carga; this.minhas = new Set();
    mkdirSync(this.dir, { recursive: true });
  }
  slot(i) { return join(this.dir, i === 'x' ? 'x' : String(i)); }
  // só quem tem o `recupera` apaga pastas de donos mortos, por isso um dono vivo nunca perde a sua
  recupera(dir) {
    const lock = join(this.dir, 'recupera');
    try { mkdirSync(lock); } catch { try { if (Date.now() - statSync(lock).mtimeMs > 10000) rm(lock); } catch { /* outro executor */ } return; }
    try { if (!ocupada(dir)) rm(dir); } finally { rm(lock); }
  }
  toma(dir, info) {
    for (let t = 0; t < 2; t++) {
      try {
        mkdirSync(dir);
        try { writeFileSync(join(dir, 'info.json'), JSON.stringify(info)); } catch { rm(dir); return false; } // a pasta desapareceu a meio: tenta-se outra vez
        this.minhas.add(dir);
        return true;
      } catch (e) {
        if (['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) return false; // Windows: a pasta de outro executor está a ser apagada
        if (e.code === 'ENOENT') { mkdirSync(this.dir, { recursive: true }); continue; }
        if (e.code !== 'EEXIST') throw e;
        if (ocupada(dir)) return false;
        this.recupera(dir);
      }
    }
    return false;
  }
  larga(dirs) { for (const d of dirs) { this.minhas.delete(d); rm(d); } }
  largaTudo() { this.larga([...this.minhas]); }
  // as vagas vivas e o que dizem: a carga conta uma exclusiva uma só vez; o limite é o menor carga_sensivel de uma unidade sensível. A carga inclui as
  // tentativas (uma vaga que outro executor toma por um instante e larga se passar o limite: a admissão é conservadora); as `ativas` são só as
  // unidades reais, e é essa a contagem que se grava em concorrentes_max
  estado() {
    const infos = [];
    for (let i = 0; i < this.n; i++) { const d = this.slot(i); if (ocupada(d)) infos.push(lerInfo(d) ?? { pid: 0, estado: 'tentativa' }); } // sem info.json: outro executor está a tomá-la neste instante (conta na carga, não nas ativas)
    const conta = (is) => is.filter((i) => !i.exclusiva).length + new Set(is.filter((i) => i.exclusiva).map((i) => i.pid)).size;
    return { carga: conta(infos), ativas: conta(infos.filter((i) => i.estado !== 'tentativa')), limite: Math.min(Infinity, ...infos.filter((i) => i.sensivel).map((i) => i.carga_sensivel)) };
  }
  // uma vaga para a unidade, ou null; depois de escrever a info, relê-se tudo: quem chega por último vê os outros e desiste se passar o limite
  tenta(u) {
    const { sensivel, exclusiva } = u;
    if (exclusiva) return this.tentaExclusiva(u);
    if (ocupada(this.slot('x'))) return null;
    for (let i = 0; i < this.n; i++) {
      const d = this.slot(i);
      const info = { pid: process.pid, sensivel: !!sensivel, carga_sensivel: this.cargaSensivel };
      if (!this.toma(d, { ...info, estado: 'tentativa' })) continue;
      const { carga, limite } = this.estado();
      if (ocupada(this.slot('x')) || carga > limite) { this.larga([d]); return null; }
      try { writeFileSync(join(d, 'info.json'), JSON.stringify({ ...info, estado: 'ativa' })); } catch { this.larga([d]); return null; } // a pasta desapareceu: desiste
      return { dirs: [d], carga: this.estado().ativas };
    }
    return null;
  }
  // a exclusiva toma o `x` (ninguém mais arranca) e depois todas as vagas, à medida que se libertam
  tentaExclusiva(u) {
    u.dirs ??= [];
    if (!u.xTomado) { if (!this.toma(this.slot('x'), { pid: process.pid })) return null; u.xTomado = true; }
    for (let i = 0; i < this.n; i++) {
      const d = this.slot(i);
      if (!u.dirs.includes(d) && this.toma(d, { pid: process.pid, exclusiva: true })) u.dirs.push(d);
    }
    return u.dirs.length === this.n ? { dirs: [...u.dirs, this.slot('x')], carga: 1 } : null;
  }
}

// F-31: depois de o filho sair o PID já não é nosso (o Windows recicla-o em segundos) e um taskkill /T por ele já não alcança os netos;
// `r.saiu` (evento exit/close/error) vale até aos 2 s de folga em que o relógio, a limpa e o caminho fatal ainda veem a unidade em `correm`
// (P04c) uma unidade mata-se pelo lançador (`pgid`: o líder do grupo em POSIX, a raiz da árvore no Windows), não pelo PID do comando que ela grava
const mataUnidade = (r) => { if (!r.saiu) mataArvore(r.pgid ?? r.pid); };

// --- processos: só a árvore do PID que este executor lançou, nunca por nome ---
function mataArvore(pid) {
  if (process.platform === 'win32') lancaProcSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* já morreu */ } } }
}

function lerArgs(argv) {
  const o = { suites: null, afetadas: false, base: null, passe: 1, continuar: false, preparar: false, selecaoGravada: false, paralelo: null, orcamento: null, ordem: null, parar: false, raiz: process.cwd(), arvoreMotor: null };
  const valor = (i, nome) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Uso(`${nome} precisa de um valor`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--todas') o.suites = o.suites ?? '*';
    else if (a === '--suites') o.suites = valor(i++, a).split(',').filter(Boolean);
    else if (a === '--passe') { o.passe = +valor(i++, a); if (![1, 2].includes(o.passe)) throw new Uso('--passe: 1 ou 2'); }
    else if (a === '--continuar') o.continuar = true;
    else if (a === '--selecao-gravada') o.selecaoGravada = true; // #462: imprime a seleção da corrida deste HEAD (o suite-completa.ps1 -Continuar sem -Suites usa-a)
    else if (a === '--preparar') o.preparar = true; // corre o `prepara` do manifesto uma vez antes das suítes (o clone do pós-merge); o ramo não o pede
    else if (a === '--paralelo') { o.paralelo = +valor(i++, a); if (!Number.isInteger(o.paralelo) || o.paralelo < 1) throw new Uso('--paralelo: inteiro ≥ 1'); }
    else if (a === '--orcamento') { o.orcamento = +valor(i++, a); if (!(o.orcamento > 0)) throw new Uso('--orcamento: segundos > 0'); } // encurta o orcamento_s desta chamada (o check-ticket desconta o lint)
    else if (a === '--ordem') o.ordem = valor(i++, a).split(',').filter(Boolean); // #548: as suítes pela ordem em que correm (o merge verificado calcula-a do histórico); as que não estão na lista correm depois, pela ordem de sempre
    else if (a === '--parar') o.parar = true; // #548
    else if (a === '--raiz') o.raiz = resolve(valor(i++, a));
    else if (a === '--motor-interno') o.arvoreMotor = valor(i++, a); // só a chamada o passa ao motor: a árvore com que a chamada decidiu
    else if (a === '--nonce') o.nonce = valor(i++, a); // só a chamada o passa ao motor: fica na linha de comando dele (reconhece-se o processo) e em cada unidade que ele grava
    else if (a === '--afetadas') o.afetadas = true;
    else if (a === '--base') o.base = valor(i++, a);
    else throw new Uso(`argumento desconhecido: ${a}`);
  }
  if (o.afetadas && o.suites) throw new Uso('--afetadas não se combina com --todas nem --suites');
  if (o.base && !o.afetadas) throw new Uso('--base só vale com --afetadas');
  if (!o.suites && !o.afetadas && !o.selecaoGravada && !o.parar) throw new Uso('indique --todas, --suites a,b ou --afetadas');
  return o;
}

// o caminho do manifesto, relativo à raiz: o do forge.config.json (o check-ticket e as afetadas chamam esta mesma função)
export function fonteDe(raiz) {
  try {
    return lerConfig(raiz).manifesto.suites;
  } catch (e) {
    if (e instanceof ErroConfig) throw new Uso(e.message.split('\n').join('; '));
    throw e;
  }
}

export function lerManifesto(raiz) {
  const fonte = fonteDe(raiz), f = join(raiz, fonte);
  if (!existsSync(f)) throw new Uso(`falta ${f}`);
  const texto = readFileSync(f, 'utf8'), m = JSON.parse(texto);
  if (m.versao !== 1 || !Array.isArray(m.suites)) throw new Uso('suites.json: versao 1 com suites[] esperada');
  let formatos = null;
  if (!m.suites.length) throw new Uso('suites.json: suites está vazio: sem suítes nada corre, e «0/0 unidades» seria um verde sem testes');
  for (const k of ['paralelo', 'vagas_globais', 'carga_sensivel', 'orcamento_s']) if (!(m[k] > 0)) throw new Uso(`suites.json: ${k} inválido`);
  // `prepara` (opcional): um comando, corrido uma vez antes das suítes com --preparar; vazio ('' ou []) é «nada a preparar»
  // P19c-2 (E3): ou uma lista [{ pasta, comando }] (um por pasta de um perfil, corridos pela ordem, cada um na sua pasta)
  if (m.prepara != null && m.prepara !== '' && !(Array.isArray(m.prepara) && !m.prepara.length)) {
    const porPasta = Array.isArray(m.prepara) && m.prepara.every((x) => x && typeof x === 'object' && !Array.isArray(x));
    m.preparas = porPasta ? m.prepara : [{ pasta: '.', comando: m.prepara }];
    for (const [i, x] of m.preparas.entries()) {
      try { validaComando(x.comando); validaPasta(x.pasta ?? '.'); } catch (e) { throw new Uso(`suites.json: prepara${porPasta ? `[${i}]` : ''}: ${e.message}`); }
    }
    m.temPrepara = true;
  }
  // os ganchos do perfil: o caminho de um script, relativo à raiz
  for (const k of ['repetidor', 'flaky']) if (m[k] != null && !(typeof m[k] === 'string' && m[k].trim())) throw new Uso(`suites.json: ${k} é o caminho de um script (relativo à raiz)`);
  try { exigirGanchos(m, 'manifesto', 'suites.json'); } catch (e) { throw new Uso(e.message); } // P19c: a lista fechada dos ganchos (ADR-0020)
  for (const s of m.suites) {
    if (s.tipo === 'comando') { // um comando qualquer (texto ou lista, pelo shell) que acaba em 0 ou não, ou que escreve TAP
      // P19c-2 (E3): a suíte gerada de um perfil com o comando por preencher (null) não corre: saída 2 com a correção, nunca um verde sem testes
      if (s.comando === null) throw new Uso(`suite ${s.nome}: comando por preencher (null). Correção: escreva o comando da suíte em ${fonte} (o perfil de stack instalado declara-o em comandos.<variante>.testar)`);
      try { validaComando(s.comando); validaPasta(s.pasta ?? '.'); } catch (e) { throw new Uso(`suite ${s.nome}: ${e.message}`); }
      s.formato ??= 'codigo';
      // codigo e tap são do núcleo; outro nome é um formato `resumo` do perfil instalado (ADR-0020); a declaração fica na suíte, fora do JSON
      try { Object.defineProperty(s, 'leitor', { value: resolverFormato(s.formato, s.formato === 'codigo' || s.formato === 'tap' ? {} : (formatos ??= lerFormatos(raiz).formatos)) }); } catch (e) {
        if (e instanceof ErroFormato || e instanceof ErroConfig) throw new Uso(`suite ${s.nome}: ${e.message.split('\n').join('; ')}`);
        throw e;
      }
    } else if (s.tipo !== 'node-test') throw new Uso(`suite ${s.nome}: tipo ${s.tipo} não suportado (node-test ou comando)`);
    s.limite_s ??= LIMITE_PADRAO_S;
  }
  m.hash = createHash('sha256').update(texto).digest('hex');
  m.fonte = fonte;
  return m;
}

// as linhas `ok` de um TAP que são testes e não grupos (um grupo fecha com o seu `ok`, depois dos filhos, que vão 4 espaços mais fundo): é o que o `# pass` conta
function folhasOk(ls) {
  const filhos = {};
  let n = 0;
  for (const l of ls) {
    const m = /^( *)(not )?ok\b/.exec(l);
    if (!m) continue;
    const i = m[1].length;
    if (!m[2] && !filhos[i]) n++;
    filhos[i] = false;
    if (i >= 4) filhos[i - 4] = true;
  }
  return n;
}

// `formato: tap` numa suíte `comando` (V-08, R2): só dá pass com prova. Sem `Bail out!`; qualquer `not ok` é fail; e um plano `1..N` (N ≥ 1) ao nível 0 com N linhas
// ok/not ok ao nível 0, ou, sem plano, o sumário `# pass N` do node --test com as N linhas ok das folhas. Todo o resto é «erro» (pass e fail a null), com o `motivo`.
// Quem não escreve TAP usa `formato: codigo`.
export function contagensTap(out) {
  const c = lerTap(out), ls = out.split(/\r?\n/);
  const erro = (motivo) => ({ ...c, pass: null, fail: null, motivo });
  if (ls.some((l) => /^\s*Bail out!/i.test(l))) return erro('Bail out!');
  const topo = ls.filter((l) => /^(not )?ok\b/.test(l)), nao = topo.filter((l) => l.startsWith('not')).length;
  const marca = (re) => topo.filter((l) => !l.startsWith('not') && re.test(l)).length;
  const sumario = c.pass !== null && c.fail !== null;
  // A: pela especificação TAP a diretiva não distingue maiúsculas, o espaço depois do «#» é opcional e a palavra pode continuar (`# skip`, `#skip`, `# Skipped: x`, `#ToDo`)
  const sk = marca(/#\s*skip/i), td = marca(/^(?!.*#\s*skip).*#\s*todo/i);
  const contas = sumario ? c : { ...c, pass: topo.length - nao - sk - td, fail: nao, skip: sk, todo: td };
  if (nao || contas.fail > 0) return { ...contas, fail: Math.max(contas.fail, nao) };
  const plano = [...out.matchAll(/^1\.\.(\d+)\s*$/gm)].at(-1);
  if (plano) {
    if (+plano[1] < 1) return erro('plano 1..0: nenhum teste');
    if (topo.length !== +plano[1]) return erro(`plano ${plano[0]} mas ${topo.length} linhas ok`);
  } else if (!sumario) return erro('sem plano 1..N nem sumário # pass: não há prova de que correu um teste');
  else {
    const total = c.pass + (c.skip ?? 0) + (c.todo ?? 0), folhas = folhasOk(ls);
    if (total < 1 || folhas !== total) return erro(`sumário com ${total} testes mas ${folhas} linhas ok`);
  }
  // pelo menos um teste corrido: tudo em SKIP ou TODO seria um verde sem ter corrido nada (no `node-test` do forge o skip de âmbito é legítimo, e não passa por aqui)
  if (!(contas.pass >= 1)) return erro('nenhum teste correu: todos em SKIP ou TODO');
  return contas;
}

// #452: as linhas «forge-repetir: flaky <novo|conhecido|reaberto|sem-issue> (#N) tentativa=<k>: <id>» que o gancho `repetidor` do perfil escreve; texto de uma suíte é dado, por isso só a forma exata conta
export function flakiesDe(out) {
  const flakies = [...String(out).matchAll(/^forge-repetir: flaky (novo|conhecido|reaberto|sem-issue) \(#(\d+|\?)\) tentativa=(\d+): (.+)$/gm)].map((m) => ({ estado: m[1], numero: m[2], tentativa: +m[3], teste: m[4].trim() }));
  return flakies.length ? { flakies } : {};
}

// as contagens de uma unidade que acabou: o TAP do node --test; numa suíte `comando`, o TAP de outra ferramenta (contagensTap), só o código de saída, ou um formato
// `resumo` do perfil (a declaração resolvida pelo lerManifesto, ou pelos `formatos` dados). Sem nenhum teste provado a unidade é «erro» (estadoDe), nunca um falso verde
export function contagens(s, out, status, formatos = {}) {
  if (s.tipo !== 'comando') return lerTap(out);
  if (s.formato === 'codigo') return { pass: status === 0 ? 1 : 0, fail: status === 0 ? 0 : 1, skip: 0, todo: 0, skips: [], duracoes: {} };
  if (s.formato === undefined || s.formato === 'tap') return contagensTap(out);
  return contagensResumo(s.leitor ?? resolverFormato(s.formato, formatos), out);
}

// a duração (s) de cada unidade no último resultado com o mesmo manifesto; as unidades sem medida contam pelo limite_s (o pior caso)
function duracoesAnteriores(pasta, hash) {
  let melhor = null;
  const recentes = (existsSync(pasta) ? readdirSync(pasta) : []).filter((n) => n.endsWith('.json') || n.endsWith('.json.ant')) // .ant: o resultado que uma corrida nova da mesma árvore substituiu
    .map((n) => ({ n, t: statSync(join(pasta, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, 5); // só os 5 mais recentes: a pasta cresce com cada sha
  for (const { n } of recentes) {
    const r = lerJsonSeguro(join(pasta, n));
    if (r?.manifesto === hash && (!melhor || Date.parse(r.fim) > Date.parse(melhor.fim))) melhor = r;
  }
  return new Map((melhor?.unidades ?? []).filter((u) => u.estado === 'pass').map((u) => [`${u.ficheiro}\0${u.bloco ?? ''}`, u.duracao_s]));
}

// as unidades por correr, pela ordem do agendamento: as exclusivas primeiro (com a máquina vazia correm seguidas; no fim, cada uma esperava
// pelas outras), depois as normais e por fim as sensíveis ao tempo (cada uma prende a carga global a carga_sensivel enquanto corre); dentro
// de cada classe, as mais longas primeiro (a duração medida, ou o limite_s), para encurtar o fim do passe
export function planeia(m, escolha, raiz, medidas, ordem = null) {
  const nomes = m.suites.map((s) => s.nome);
  if (escolha !== '*') { const f = escolha.filter((n) => !nomes.includes(n)); if (f.length) throw new Uso(`suites desconhecidas: ${f.join(', ')}`); }
  const us = [];
  for (const s of m.suites.filter((x) => escolha === '*' || escolha.includes(x.nome))) {
    // uma suíte `comando` é uma só unidade; o «ficheiro» dela é só o nome (a chave, o nome do TAP e o que o check-ticket mostra)
    const ficheiros = s.tipo === 'comando' ? [`comando-${s.nome}`] : [...new Set(s.ficheiros.flatMap((g) => globSync(g, { cwd: raiz }).map((f) => f.replaceAll('\\', '/'))))].sort();
    if (!ficheiros.length) throw new Uso(`suite ${s.nome}: nenhum ficheiro casa`);
    // um bloco é o padrão (texto) ou {padrao, limite_s}: o limite_s do bloco, se houver, substitui o da suíte
    // sensivel_ao_tempo: true (a suíte toda) ou uma lista de globs (só esses ficheiros)
    const sensiveis = new Set(Array.isArray(s.sensivel_ao_tempo) ? s.sensivel_ao_tempo.flatMap((g) => globSync(g, { cwd: raiz }).map((f) => f.replaceAll('\\', '/'))) : []);
    // exclusiva: o mesmo (true, ou uma lista de globs de ficheiros)
    const exclusivos = new Set(Array.isArray(s.exclusiva) ? s.exclusiva.flatMap((g) => globSync(g, { cwd: raiz }).map((f) => f.replaceAll('\\', '/'))) : []);
    for (const ficheiro of ficheiros) for (const b of s.blocos?.[ficheiro] ?? [null]) {
      const bloco = b === null || typeof b === 'string' ? b : b.padrao, limite_s = b?.limite_s ?? s.limite_s, chave = `${ficheiro}\0${bloco ?? ''}`;
      us.push({ suite: s, ficheiro, bloco, chave, limite_s, sensivel: s.sensivel_ao_tempo === true || sensiveis.has(ficheiro),
        exclusiva: s.exclusiva === true || exclusivos.has(ficheiro), peso: medidas.get(chave) ?? limite_s });
    }
  }
  us.forEach((u, i) => { u.ordem = i; });
  const classe = (u) => (u.exclusiva ? 0 : u.sensivel ? 2 : 1);
  // #548: com `ordem`, as suítes listadas correm pela posição na lista (dentro de uma suíte, a unidade mais curta primeiro) e as outras depois, como sempre
  const pos = (u) => (ordem?.includes(u.suite.nome) ? ordem.indexOf(u.suite.nome) : ordem?.length ?? 0), listada = (u) => !!ordem?.includes(u.suite.nome);
  return us.toSorted((a, b) => pos(a) - pos(b) || (listada(a) ? a.peso - b.peso : classe(a) - classe(b) || b.peso - a.peso) || a.ordem - b.ordem);
}

export const shaDe = (raiz) => { try { return git(raiz, 'rev-parse', 'HEAD').toString().trim(); } catch { return null; } };
const lerJsonSeguro = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

const marcaDe = (sha, arvore, passe) => `${sha}-${arvore === 'limpa' ? 'limpa' : arvore.replace(':', '-')}-p${passe}`;
// #462: a seleção que o motor deste HEAD, árvore e passe recebeu ('*' ou a lista); o ficheiro do motor fica depois de ele acabar. null: ainda não correu nenhuma
const selecaoDoMotor = (motorFicheiro) => { const s = lerJsonSeguro(motorFicheiro)?.suites; return s === '*' || Array.isArray(s) ? s : null; };
const textoSelecao = (s) => (s === '*' ? 'todas as suítes (--todas)' : `--suites ${s.join(',')}`);

// o que a chamada e o motor partilham: manifesto, sha, árvore, plano e os caminhos do passe
async function prepara(argv) {
  const o = lerArgs(argv), raiz = o.raiz, m = lerManifesto(raiz);
  const sha = shaDe(raiz);
  if (!sha) throw new Uso(`${raiz} não é um repositório git com HEAD disponível (confira o primeiro commit)`);
  const arvore = o.arvoreMotor ?? arvoreDe(raiz);
  const pasta = join(raiz, '.forge', 'resultados');
  let afetadas = null;
  if (o.afetadas) {
    // as afetadas resolvem-se uma vez, na chamada: o motor recebe a lista como --suites e não volta a consultar o git
    const base = o.base ?? `origin/${lerConfig(raiz).ramos.principal}`;
    try {
      const a = await import('./afetadas.mjs');
      const ctx = await a.preparar(raiz);
      const d = a.diffDesde(base, raiz);
      afetadas = { ...d, ...a.afetadas(d.ficheiros, ctx) };
    } catch (e) { throw new Uso(e.message.split('\n')[0]); }
    // um diff vazio dá as suítes `sempre` e as sem grupo; se nem essas há, «correr nada» seria um falso verde: é um erro de uso
    if (!afetadas.suites.length) throw new Uso(`nenhuma suíte afetada contra ${base} (diff vazio e o mapa sem \`sempre\`)`);
    o.suites = afetadas.suites;
    argv = argv.filter((a, i) => a !== '--afetadas' && a !== '--base' && argv[i - 1] !== '--base').concat('--suites', afetadas.suites.join(','));
  }
  const plano = planeia(m, o.suites, raiz, duracoesAnteriores(pasta, m.hash), o.ordem);
  const marca = marcaDe(sha, arvore, o.passe);
  return { o, argv, afetadas, raiz, m, sha, arvore, plano, pasta, marca, ficheiro: join(pasta, `${marca}.json`), motorDir: join(raiz, '.forge', 'motor') };
}

// as unidades do ficheiro de resultados com estado final (só as deste sha e desta árvore)
function lerFeitas(c) {
  const feitas = new Map();
  const antigo = existsSync(c.ficheiro) ? lerJsonSeguro(c.ficheiro) : null;
  // um resultado invalidado (a árvore ou o HEAD mudaram com o motor vivo) nunca é reutilizado: as unidades dele correram sobre outro conteúdo
  if (antigo?.sha !== c.sha || antigo?.arvore !== c.arvore || antigo.valido === false) return { feitas, inicio: null };
  for (const u of antigo.unidades) if (FINAIS.includes(u.estado)) feitas.set(`${u.ficheiro}\0${u.bloco ?? ''}`, u);
  return { feitas, inicio: antigo.inicio };
}

// o motor morreu depois da última unidade final e antes do último escreve: as unidades estão todas finais mas o resultado diz «completo: false». Sem motor vivo e sem
// nada por correr fecha-se o resultado (completo: true), em vez de deixar quem lê a repetir --continuar para sempre
function reconcilia(c) {
  const r = existsSync(c.ficheiro) ? lerJsonSeguro(c.ficheiro) : null;
  if (!r || r.sha !== c.sha || r.arvore !== c.arvore || r.valido === false || r.completo || !r.unidades?.every((u) => FINAIS.includes(u.estado))) return;
  const suites = {};
  for (const nome of new Set(r.unidades.map((u) => u.suite))) {
    const us = r.unidades.filter((u) => u.suite === nome), soma = (k) => us.reduce((a, u) => a + u[k], 0);
    suites[nome] = { estado: estadoSuite(us.map((u) => u.estado), false), pass: soma('pass'), fail: soma('fail'), skip: soma('skip') };
  }
  writeFileSync(`${c.ficheiro}.tmp`, JSON.stringify({ ...r, completo: true, fase1_completa: true, suites, fim: new Date().toISOString() }, null, 2));
  renameSync(`${c.ficheiro}.tmp`, c.ficheiro);
}

// --- a chamada: liga-se ao motor (ou lança-o), espera até orcamento_s e devolve o código; nunca mata unidades ---
// quem é o processo `pid`: a hora de arranque e a linha de comando, ou null se não existe ou não se consegue ler
export function identidade(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === 'linux') {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      return { inicio: stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19], cmd: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ') };
    }
    const r = process.platform === 'win32'
      ? lancaProcSync('powershell', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { $p.CreationDate.ToUniversalTime().ToString('o'); $p.CommandLine }`], { encoding: 'utf8', timeout: 60000 })
      : lancaProcSync('sh', ['-c', `ps -o lstart= -p ${pid}; ps -o command= -p ${pid}`], { encoding: 'utf8', timeout: 20000 });
    if (r.error || r.status !== 0) return { desconhecida: true }; // o powershell/ps falhou ou esgotou o tempo (máquina carregada): não prova que o processo morreu
    const [inicio, ...cmd] = r.stdout.split(/\r?\n/);
    return inicio ? { inicio: inicio.trim(), cmd: cmd.join(' ') } : null;
  } catch { return null; }
}
// o motor está vivo se o ficheiro dele não tem `fim` e o PID existe; no modo estrito (decisões) a linha de comando tem de ter `--motor-interno`
// e o nonce: depois de um reinício o PID gravado pode ser de outro processo
const motorVivo = (f, estrito = false) => {
  const j = lerJsonSeguro(f);
  if (!j || j.fim || !(j.pid > 0) || !vivoPid(j.pid)) return null;
  if (!estrito) return j;
  // atalho: um batimento de há menos de 30 s com o PID existente basta (um PID reutilizado depois de um reinício tem o batimento do motor morto,
  // velho); o powershell/ps que lê a hora de arranque demora dezenas de segundos numa máquina carregada, por isso só se chama sem batimento recente
  const bat = lerJsonSeguro(`${f}.bat`);
  if (j.nonce && bat?.pid === j.pid && bat.nonce === j.nonce && Date.now() - bat.t < 30000) return j;
  const id = identidade(j.pid);
  if (id?.desconhecida) return j; // o PID existe e não se conseguiu ler quem é: fica vivo (lançar um 2.º motor seria pior que esperar)
  return id && j.nonce && id.cmd.includes('--motor-interno') && id.cmd.includes(j.nonce) ? j : null;
};
// O motor morreu (matar a árvore com /T mata as unidades primeiro): uma unidade em fail, limite ou erro desse motor (o nonce) que acabou nos 5 s
// antes do último batimento é arrasto da morte, não um resultado (T10, origem em T9-relatorio-dev-2.md e T9-relatorio-critica-1.md: uma unidade morta
// antes do motor fica sem resumo TAP e entra como erro): sai do ficheiro de resultados e volta a correr; o tap antigo fica como .morto. As pass e os
// resultados mais antigos ou de outro motor ficam finais.
const fimEmMs = (fim) => (typeof fim === 'number' ? fim : Date.parse(fim));
function reabreMortas(c, motorFicheiro) {
  const mot = lerJsonSeguro(motorFicheiro), bat = lerJsonSeguro(`${motorFicheiro}.bat`), r = existsSync(c.ficheiro) ? lerJsonSeguro(c.ficheiro) : null;
  if (!mot || mot.fim || !mot.nonce || bat?.nonce !== mot.nonce || !r || !Array.isArray(r.unidades) || r.sha !== c.sha || r.arvore !== c.arvore || r.valido === false) return;
  const corte = bat.t - 5000;
  const arrasto = (u) => (u.estado === 'fail' || u.estado === 'limite' || u.estado === 'erro') && u.nonce_motor === mot.nonce && fimEmMs(u.fim) >= corte;
  const mortas = r.unidades.filter(arrasto);
  if (!mortas.length) return;
  for (const u of mortas) { try { renameSync(join(c.raiz, u.tap), `${join(c.raiz, u.tap)}.morto`); } catch { /* sem tap */ } }
  r.unidades = r.unidades.filter((u) => !arrasto(u));
  writeFileSync(c.ficheiro, JSON.stringify(r, null, 2));
}
const cobre = (motor, pedido) => motor === '*' || (pedido !== '*' && pedido.every((n) => motor.includes(n)));

// P04c: as unidades `em_curso` de um motor morto (nos resultados desta marca: o ficheiro e o .ant que uma corrida nova pôs de lado) cujo grupo ainda corre.
// Só se mata um processo que ainda é o lançador dessa unidade (a linha de comando com unidade.mjs e o nonce do motor dono: nunca um PID reciclado, nem um
// que não se consegue ler) e só se o motor dono (o --motor do lançador) já não é um motor vivo com esse nonce. Em POSIX: SIGTERM ao grupo, até 2 s, SIGKILL;
// no Windows, taskkill /T. Devolve [{ suite, ficheiro, pgid }].
const ehLancador = (cmd, nonce) => /unidade\.mjs/.test(cmd) && new RegExp(`(^|\\s)--nonce ${escapaRegex(nonce)}(\\s|$)`).test(cmd);
// P04d: no Windows não há órfãs das unidades: o libuv põe cada filho não destacado (as unidades, detached: false) num job object com
// JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, por isso a unidade morre quando o motor morre, mesmo com um kill só ao PID dele (sem /T). Medido a 07/12 com um
// script (um node pai destacado com um filho node a dormir; process.kill(pai) → 1,5 s depois o filho está morto) e no executor-orfas.test.mjs.
// Por isso a recolha só reconhece o lançador (POSIX); no Windows não há recolha das unidades. Risco aceite: um neto que a unidade lance destacado
// (detached) sai do job e sobrevive à morte do motor; nada o cobre.
const grupoVivo = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function recolheOrfas(ficheiros, nonceProprio) {
  const vistos = new Set(), mortas = [];
  for (const f of ficheiros) for (const u of lerJsonSeguro(f)?.unidades ?? []) {
    const { pgid, nonce_motor: nonce } = u;
    if (u.estado !== 'em_curso' || !Number.isInteger(pgid) || pgid <= 0 || typeof nonce !== 'string' || !nonce || nonce === nonceProprio || vistos.has(pgid)) continue;
    vistos.add(pgid);
    if (!vivoPid(pgid)) continue; // já morreu (o taskkill /T do motor, ou o próprio lançador): nada a ler
    const id = identidade(pgid);
    if (!id || id.desconhecida || !ehLancador(id.cmd, nonce)) continue;
    const dono = +(/--motor (\d+)/.exec(id.cmd)?.[1] ?? 0), idDono = dono > 0 && vivoPid(dono) ? identidade(dono) : null;
    if (idDono && (idDono.desconhecida || (idDono.cmd.includes('--motor-interno') && idDono.cmd.includes(nonce)))) continue; // o dono vive (ou não se sabe): é dele
    if (process.platform === 'win32') mataArvore(pgid);
    else {
      try { process.kill(-pgid, 'SIGTERM'); } catch { /* o grupo acabou entretanto */ }
      for (const t = Date.now() + ESPERA_TERM_MS; Date.now() < t && grupoVivo(pgid);) await dorme(100);
      try { process.kill(-pgid, 'SIGKILL'); } catch { /* já não há ninguém no grupo */ }
    }
    mortas.push({ suite: u.suite, ficheiro: u.ficheiro, pgid });
  }
  return mortas;
}

// #548: `--parar`. A marca `.forge/motor/parar` diz ao motor desta raiz que deixe de lançar, mate as unidades em curso (só as dele) e saia sem as gravar como finais;
// espera pela morte dele (0), ou desiste ao fim de PARAR_ESPERA_S (1: o motor continua a correr). Quem lança o motor seguinte (a chamada sem motor vivo) apaga a marca.
const PARAR_ESPERA_S = 120;
async function pararMotor(raiz, saida) {
  const dir = join(raiz, '.forge', 'motor');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'parar'), new Date().toISOString());
  const vivo = () => readdirSync(dir).some((n) => n.endsWith('.json') && motorVivo(join(dir, n), true));
  for (const t0 = Date.now(); vivo(); await dorme(250)) {
    if (Date.now() - t0 > PARAR_ESPERA_S * 1000) { saida(`executor: o motor não parou em ${PARAR_ESPERA_S} s`); return 1; }
  }
  saida('executor: motor parado (--parar); as unidades em curso foram mortas e não ficaram gravadas');
  return 0;
}

async function chamada(argv, saida) {
  const pedido = lerArgs(argv);
  if (pedido.parar) return pararMotor(pedido.raiz, saida);
  if (pedido.selecaoGravada) { // #462: só lê; não precisa do manifesto nem do plano
    const sha = shaDe(pedido.raiz);
    if (!sha) throw new Uso(`${pedido.raiz} não é um repositório git com HEAD disponível (confira o primeiro commit)`);
    const s = selecaoDoMotor(join(pedido.raiz, '.forge', 'motor', `${marcaDe(sha, pedido.arvoreMotor ?? arvoreDe(pedido.raiz), pedido.passe)}.json`));
    if (!s) return 1;
    saida(s === '*' ? '*' : s.join(','));
    return 0;
  }
  const c = await prepara(argv), { o, raiz, m, plano, marca } = c, t0 = Date.now();
  if (c.afetadas) saida(`afetadas: ${c.afetadas.suites.length} suítes (${c.afetadas.ficheiros.length} ficheiros contra ${c.afetadas.base.slice(0, 7)}): ${c.afetadas.suites.join(', ')}`);
  const motorFicheiro = join(c.motorDir, `${marca}.json`), lock = join(c.motorDir, `${marca}.lock`);
  mkdirSync(join(c.pasta, 'logs'), { recursive: true });
  mkdirSync(c.motorDir, { recursive: true });
  // #462: o --continuar continua SEMPRE a seleção da corrida deste HEAD; trocá-la em silêncio (o -Continuar sem -Suites passava --todas) arrancaria a suíte completa quando o motor parcial acabasse
  const emCurso = o.continuar ? selecaoDoMotor(motorFicheiro) : null;
  if (emCurso && !cobre(emCurso, o.suites)) { // como o `cobre` da espera: pedir menos do que o motor corre (o check-ticket a ligar-se a um motor mais largo) continua a valer
    saida(`executor: --continuar com outra seleção de suítes: esta corrida é ${textoSelecao(emCurso)} e o pedido é ${textoSelecao(o.suites)}; repita com a seleção em curso (ou, para a trocar, uma corrida nova sem --continuar, depois de o motor acabar)`);
    return 2;
  }
  // por acabar: as unidades sem estado final
  const faltam = () => { const { feitas } = lerFeitas(c); return plano.filter((u) => !feitas.has(u.chave)).length; };
  const chegouVivo = !!motorVivo(motorFicheiro, true);
  if (!chegouVivo && o.continuar) reabreMortas(c, motorFicheiro); // antes do disco, do progresso e da reconciliação: um arrasto (fail/limite/erro) não é final
  // #482 (01/12): com o disco cheio o motor morria com ENOSPC e, relançado, as unidades saíam «unidade inteira» (16 NOVA FALHA numa corrida inválida): sem espaço não se lança nada
  const livre = discoLivreGB(raiz), minimo = minDiscoGB(); // P14a: o mesmo mínimo do preflight (FORGE_MIN_DISCO_GB → perfil do responsável → 30)
  if (livre !== null && livre < minimo && !(o.continuar && !faltam())) { // um --continuar que só vai ler um resultado já completo não precisa de espaço
    saida(`executor: AMBIENTE: só ${livre.toFixed(1)} GB livres no disco da worktree (mínimo ${minimo} GB); nenhum motor lançado. Liberte espaço (node forge/motor/limpar-testes.mjs --fechar-integradas) e repita com --continuar`);
    return 4;
  }

  // A saída 3 nunca é sem fim (V-08, R3): um só mecanismo.
  //  - reconciliação: sem motor vivo e com todas as unidades finais, o resultado fica completo (o motor morreu depois da última unidade e antes do último escreve);
  //  - contador: .forge/motor/<marca>.semprogresso (sem «.json»: os .json dali são os motores, e o v-01-r0 conta-os) conta as chamadas seguidas que chegam sem motor
  //    vivo e sem nenhuma unidade final nova desde a anterior; à 2.ª o executor sai com 1 e o motivo. Qualquer progresso, um motor vivo a trabalhar ou uma corrida
  //    nova (sem --continuar) põem-no a 0.
  const progressoAgora = () => lerFeitas(c).feitas.size;
  const contador = join(c.motorDir, `${marca}.semprogresso`), anterior = o.continuar ? lerJsonSeguro(contador) : null;
  const prog = progressoAgora();
  const semProgresso = chegouVivo || !anterior || prog > anterior.progresso ? 0 : anterior.n + 1;
  writeFileSync(contador, JSON.stringify({ n: semProgresso, progresso: prog }));
  if (!chegouVivo && o.continuar && !faltam()) reconcilia(c);
  else if (!chegouVivo && semProgresso >= 2) {
    const morte = lerJsonSeguro(c.ficheiro)?.motor_morreu ?? (existsSync(join(c.motorDir, `${marca}.log`)) ? readFileSync(join(c.motorDir, `${marca}.log`), 'utf8').trim().split(/\r?\n/).slice(-3).join(' | ') : 'sem log');
    saida(`executor: ${/ENOSPC/.test(morte) ? 'AMBIENTE: ' : ''}os 2 últimos motores morreram sem concluir nenhuma unidade nova (${morte}); a parar com ${/ENOSPC/.test(morte) ? '4' : '1'} em vez de repetir --continuar${existsSync(c.ficheiro) ? ` → ${c.ficheiro}` : ''}`);
    return /ENOSPC/.test(morte) ? 4 : 1;
  }

  // um só motor por sha, árvore e passe: quem toma o lock (mkdir atómico) decide e lança; os outros esperam e ligam-se ao que ele deixou
  let motor = null;
  for (let i = 0; !motor && i < 300; i++) {
    motor = motorVivo(motorFicheiro, true);
    if (!motor && o.continuar) reabreMortas(c, motorFicheiro); // antes de contar o que falta: um fail, limite ou erro de arrasto não é final
    if (motor || (o.continuar && !faltam())) break;
    try { mkdirSync(lock); } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 10000) rm(lock); } catch { /* o dono acabou de a apagar */ }
      await dorme(100);
      continue;
    }
    try {
      motor = motorVivo(motorFicheiro, true);
      if (!motor) {
        const nonce = randomBytes(8).toString('hex');
        rm(join(c.motorDir, 'parar')); // #548: a paragem pedida ao motor anterior não vale para este
        if (!o.continuar) { try { renameSync(c.ficheiro, `${c.ficheiro}.ant`); } catch { /* ainda não havia */ } } // uma corrida nova não herda o resultado antigo, mas o motor aproveita as durações dele
        const log = openSync(join(c.motorDir, `${marca}.log`), 'a');
        // o cwd do motor é a pasta deste script: uma pasta de teste apagada pelo utilizador nunca fica presa ao processo
        const p = lancaProc(process.execPath, [fileURLToPath(import.meta.url), ...c.argv, '--raiz', raiz, '--motor-interno', c.arvore, '--nonce', nonce], {
          cwd: dirname(fileURLToPath(import.meta.url)), stdio: ['ignore', log, log], detached: true });
        p.unref();
        closeSync(log);
        // shortcut: sem a hora de arranque do motor (o powershell que a lê levava 60-100 s numa máquina carregada e a chamada ficava presa, com o motor
        // sem o seu ficheiro); o nonce na linha de comando já distingue o motor de um PID reutilizado
        motor = { pid: p.pid, nonce, sha: c.sha, arvore: c.arvore, passe: o.passe, suites: o.suites, inicio: new Date().toISOString() };
        writeFileSync(motorFicheiro, JSON.stringify(motor));
      }
    } finally { rm(lock); }
  }

  if (motor && !cobre(motor.suites, o.suites)) saida(`executor: o motor ${motor.pid} corre outra seleção de suítes; a esperar por ele`);
  while (motorVivo(motorFicheiro) && Date.now() - t0 < Math.min(m.orcamento_s, o.orcamento ?? Infinity) * 1000) await dorme(250);
  const vivo = !!motorVivo(motorFicheiro, true);

  // a árvore ou o HEAD mudaram, ou o motor invalidou o resultado: nunca se devolve 0/1 nem se reutiliza (C3)
  const bruto = existsSync(c.ficheiro) ? lerJsonSeguro(c.ficheiro) : null;
  const orfas = bruto?.orfas_mortas ?? []; // P04c: o que o motor matou ao arrancar, à vista no resumo
  if (orfas.length) saida(`executor: ${orfas.length} unidade(s) órfã(s) de um motor morto mortas antes de relançar: ${orfas.map((x) => `${x.ficheiro} (grupo ${x.pgid})`).join(', ')}`);
  let agora = null; // um git que falha aqui conta como «mudou»: nunca se devolve 0/1 sem o confirmar
  try { agora = shaDe(raiz) === c.sha ? arvoreDe(raiz) : null; } catch { /* agora fica null */ }
  if (bruto?.valido === false || agora !== c.arvore) {
    saida(`executor: resultado invalidado: ${bruto?.valido === false ? bruto.motivo : `o HEAD ou a árvore mudaram durante a corrida (${c.arvore.slice(0, 12)} → ${(agora ?? 'outro HEAD').slice(0, 12)})`}; corra de novo na árvore atual`);
    return 2;
  }
  const { feitas } = lerFeitas(c);
  const sel = plano.map((u) => feitas.get(u.chave)).filter(Boolean), mau = sel.filter((u) => u.estado !== 'pass');
  const resto = plano.length - sel.length, seg = Math.round((Date.now() - t0) / 1000);
  const semPrepara = mau.find((u) => u.motivo?.startsWith('prepara')); // nenhuma suíte correu: o `prepara` do manifesto falhou
  if (semPrepara) saida(`executor: ${semPrepara.motivo}; as suítes não correram (${semPrepara.tap})`);
  if (resto && !vivo && /ENOSPC/.test(bruto?.motor_morreu ?? '')) { // #482: o disco encheu a meio; as unidades por correr continuam pendentes (nunca falhas)
    saida(`executor: AMBIENTE: o motor morreu por falta de disco (ENOSPC); ${sel.length}/${plano.length} unidades guardadas, nenhuma contada como falha. Liberte espaço e repita com --continuar`);
    return 4;
  }
  if (resto) {
    saida(`executor: ${sel.length}/${plano.length} unidades, ${mau.length} com falha, limite ou erro, ${resto} por acabar em ${seg} s`
      + (vivo ? `; o motor ${motor.pid} continua a correr: repita com --continuar` : '; o motor morreu antes de acabar: repita com --continuar para relançar o resto'));
    if (!vivo && existsSync(join(c.motorDir, `${marca}.log`))) saida(readFileSync(join(c.motorDir, `${marca}.log`), 'utf8').split(/\r?\n/).slice(-6).join('\n'));
    return 3;
  }
  for (const u of sel) for (const f of u.flakies ?? []) saida(`FLAKY ${f.estado} (#${f.numero}) ${u.ficheiro}${u.bloco ? ` [${u.bloco}]` : ''}: ${f.teste} (intermitente: passou à tentativa ${f.tentativa} de ${TENTATIVAS})`); // #452: um intermitente que passou na repetição, à vista no resumo
  saida(`executor: ${sel.length}/${plano.length} unidades, ${sel.length - mau.length} pass, ${mau.length} com falha, limite ou erro em ${seg} s → ${c.ficheiro}`);
  return mau.length ? 1 : 0;
}

// --- o motor: corre a fila inteira e sai sozinho; mata só a árvore das unidades que lançou ---
async function motorCorre(argv, saida) {
  const c = await prepara(argv), { o, raiz, m, plano, marca, ficheiro } = c;
  const motorFicheiro = join(c.motorDir, `${marca}.json`);
  const raizViva = () => existsSync(join(raiz, '.git')); // apagar uma pasta no Windows pode deixar a raiz (é o cwd das unidades) sem o repo
  mkdirSync(join(c.pasta, 'logs'), { recursive: true });

  // retoma: as unidades com estado final deste mesmo sha e árvore não voltam a correr
  const { feitas, inicio: inicioAntigo } = o.continuar ? lerFeitas(c) : { feitas: new Map(), inicio: null };
  const inicio = inicioAntigo ?? new Date().toISOString();
  const fila = plano.filter((u) => !feitas.has(u.chave));
  const ordemChave = new Map(plano.toSorted((a, b) => a.ordem - b.ordem).map((u, i) => [u.chave, i]));
  const correm = new Set(), preparando = new Set(); // o `prepara` em curso também morre com o motor
  // o nome do log nunca usa o `nome` da suíte nem o `ficheiro` em bruto: o que não for [\w.-] passa a «_» (um «test:unit» ou «unit/api» dava ENOENT e matava o motor),
  // e quando algo mudou (ou foi cortado) o índice da unidade impede que nomes parecidos colidam. Um nome já seguro fica como sempre foi.
  // (um nome com mais de 120 caracteres é cortado: o Windows corta os caminhos nos 260)
  // C: o nome seguro mais os 8 primeiros hex do sha256 de suite\0ficheiro\0bloco (sempre: a-b + c e a + b-c, ou Unit e unit no Windows, não podem partilhar um log)
  const limpo = (s, corte) => { const t = String(s).replace(/[^\w.-]/g, '_'); return t.length > 120 ? t.slice(0, corte) : t; };
  const tapDe = (u) => {
    const hash = createHash('sha256').update(`${u.suite.nome}\0${u.ficheiro}\0${u.bloco ?? ''}`).digest('hex').slice(0, 8);
    return `.forge/resultados/logs/${marca}-${limpo(u.suite.nome, 30)}-${limpo(u.ficheiro, 50)}-${hash}.tap`;
  };
  const emCurso = (r) => ({ suite: r.u.suite.nome, ficheiro: r.u.ficheiro, bloco: r.u.bloco, estado: 'em_curso', pass: 0, fail: 0, skip: 0, todo: 0, skips: [],
    duracoes: {}, duracao_s: 0, concorrentes_max: r.cmax, pid: r.pid, pgid: r.pgid, nonce_motor: o.nonce, inicio: r.inicio.toISOString(), tap: tapDe(r.u) }); // P04c: pgid e nonce_motor para a recolha das órfãs

  // o HEAD e a árvore são os do arranque; se mudarem, o motor deixa de lançar, as unidades em curso acabam como «invalidado» e o resultado fica
  // com valido: false (nunca dá 0 nem é reutilizado)
  // Se o git falhar (raiz inexistente, repo estragado) o resultado também fica inválido, e o motor sai (`fatal`): sem retry em ciclo.
  let invalido = null, fatal = false;
  // O motor nunca morre em silêncio: um erro não apanhado fica no resultado (`motor_morreu`) e no log, e o motor sai com 1 (a chamada para ao 2.º motor sem progresso)
  let motorMorreu = null, orfasMortas = [];
  const morre = (e) => {
    motorMorreu = String(e?.stack ?? e).split('\n').slice(0, 3).join(' | ');
    try { saida(`MOTOR MORREU: ${motorMorreu}`); escreve(false); } catch { /* a raiz desapareceu */ }
    process.exit(1);
  };
  process.on('uncaughtException', morre);
  process.on('unhandledRejection', morre);
  let ultimaOk = 0; // shortcut: uma verificação com menos de 250 ms vale (evita 3 git por unidade que acaba logo a seguir a outra)
  const confere = () => {
    if (invalido) return false;
    if (Date.now() - ultimaOk < 250) return true;
    const le = () => {
      try { const sha = git(raiz, 'rev-parse', 'HEAD').toString().trim(); return { sha, arvore: sha === c.sha ? arvoreDe(raiz) : null }; } catch (e) { return { erro: e.message }; }
    };
    let r = le();
    if (r.erro || r.sha !== c.sha || r.arvore !== c.arvore) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); r = le(); } // um git que falha por um lock não invalida
    if (!r.erro && r.sha === c.sha && r.arvore === c.arvore) { ultimaOk = Date.now(); return true; }
    fatal = !!r.erro;
    invalido = r.erro ? `não foi possível verificar o HEAD e a árvore (${r.erro})`
      : r.sha === c.sha ? `a árvore mudou durante a corrida (${c.arvore.slice(0, 12)} → ${r.arvore.slice(0, 12)})` : `o HEAD mudou durante a corrida (${c.sha.slice(0, 7)} → ${r.sha.slice(0, 7)})`;
    saida(`INVALIDADO: ${invalido}`);
    return false;
  };

  const escreve = (completo) => {
    const unidades = [...feitas.values(), ...[...correm].map(emCurso)].sort((a, b) => (ordemChave.get(`${a.ficheiro}\0${a.bloco ?? ''}`) ?? 1e9) - (ordemChave.get(`${b.ficheiro}\0${b.bloco ?? ''}`) ?? 1e9));
    const suites = {};
    for (const nome of new Set(unidades.map((u) => u.suite))) {
      const us = unidades.filter((u) => u.suite === nome), soma = (k) => us.reduce((a, u) => a + u[k], 0);
      const falta = plano.some((p) => p.suite.nome === nome && !feitas.has(p.chave));
      suites[nome] = { estado: estadoSuite(us.map((u) => u.estado), falta), pass: soma('pass'), fail: soma('fail'), skip: soma('skip') };
    }
    const cmd = argv.slice(0, argv.indexOf('--motor-interno')).join(' ');
    const dados = { versao: 1, sha: c.sha, arvore: c.arvore, node: process.version, comando: `node forge/motor/executor.mjs ${cmd}`.trim(), manifesto: m.hash,
      inicio, fim: new Date().toISOString(), completo: completo && !invalido, fase1_completa: plano.every((u) => feitas.has(u.chave)),
      ...(invalido ? { valido: false, motivo: invalido } : {}), ...(motorMorreu ? { motor_morreu: motorMorreu } : {}), ...(orfasMortas.length ? { orfas_mortas: orfasMortas } : {}), processos, unidades, suites };
    // Windows: renomear sobre um ficheiro que um leitor (a chamada, uma ferramenta) tem aberto dá EPERM/EBUSY/EACCES; tenta-se algumas vezes e,
    // se continuar preso, o próximo escreve grava o estado todo, por isso um leitor nunca deita o motor abaixo
    for (let i = 0; i < 20; i++) {
      try { writeFileSync(`${ficheiro}.tmp`, JSON.stringify(dados, null, 2)); renameSync(`${ficheiro}.tmp`, ficheiro); return; } catch (e) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
  };

  const vagas = new Vagas(pastaDasVagas(raiz), m.vagas_globais, m.carga_sensivel);
  const raizTmp = mkdtempSync(join(tmpdir(), 'forge-exec-'));
  const limpa = () => {
    for (const r of [...correm, ...preparando]) mataUnidade(r);
    vagas.largaTudo(); rm(raizTmp);
    const j = lerJsonSeguro(motorFicheiro);
    if (j?.pid === process.pid) { try { writeFileSync(motorFicheiro, JSON.stringify({ ...j, fim: new Date().toISOString() })); } catch { /* a pasta desapareceu */ } }
  };
  process.once('exit', limpa);
  for (const sinal of ['SIGINT', 'SIGTERM']) process.once(sinal, () => process.exit(130));

  // P04c: antes de lançar, as unidades que um motor morto deixou a correr (a mesma unidade correria duas vezes ao mesmo tempo)
  orfasMortas = await recolheOrfas([ficheiro, `${ficheiro}.ant`], o.nonce);
  if (orfasMortas.length) saida(`executor: ${orfasMortas.length} unidade(s) órfã(s) de um motor morto mortas: ${orfasMortas.map((x) => `${x.ficheiro} (grupo ${x.pgid})`).join(', ')}`);

  const t0 = Date.now(), paralelo = o.paralelo ?? m.paralelo;
  const lanca = (u, vaga) => {
    const env = ambienteFilho(join(raizTmp, `u${u.ordem}`));
    for (const [k, v] of Object.entries({ ...m.env, ...u.suite.env })) {
      if (v !== '@real') env[k] = String(v);
      else if (process.env[k] === undefined) delete env[k];
      else env[k] = process.env[k];
    }
    semTokens(env);
    const comando = u.suite.tipo === 'comando';
    // projeto anterior INFRA-01 C3: no modo lote, com o gancho `flaky` no manifesto, cada bloco de um formato com `relatorio` escreve o seu relatório JSON em .forge/e2e/ (fora
    // da pasta que a ferramenta esvazia no arranque de outro shard) e apagado antes (um relatório de uma corrida anterior nunca conta); `termina` passa-o ao gancho.
    u.relatorio = null;
    if (comando && m.flaky && u.suite.leitor?.relatorio && env.FORGE_MODO_LOTE === '1') {
      u.relatorio = join(raiz, '.forge', 'e2e', `relatorio-${limpo(u.suite.nome, 30)}.json`);
      mkdirSync(dirname(u.relatorio), { recursive: true }); rm(u.relatorio);
      env.E2E_RELATORIO = u.relatorio;
    }
    let exe = process.execPath, args = ['--test', '--test-reporter=tap'], shell = false;
    if (!comando) {
      if (u.suite.concorrencia) args.push(`--test-concurrency=${u.suite.concorrencia}`);
      if (u.bloco) args.push(`--test-name-pattern=${u.bloco}`);
      args.push(u.ficheiro);
    }
    const r = { u, vaga, cmax: vaga.carga, inicio: new Date(), limite: false, out: '', err: '' };
    let p;
    try {
      // projeto anterior INFRA-01 C4, #452: com o gancho `repetidor` no manifesto, um bloco de um formato `repetivel` corre pelo gancho, que volta a correr o bloco inteiro quando há vermelhos (flaky automático; T6: passar sozinho nunca absolve); sempre,
      // salvo FORGE_REPETIR=0
      const repete = comando && m.repetidor && env.FORGE_REPETIR !== '0' && u.suite.leitor?.repetivel && Array.isArray(u.suite.comando);
      const cwd = comando ? cwdDe(raiz, u.suite.pasta) : raiz; // P19c-2 (E2): a suíte de um perfil numa pasta corre nela
      if (comando) ({ exe, args, shell } = aLancar(repete ? ['node', resolve(raiz, m.repetidor), JSON.stringify(u.suite.comando)] : u.suite.comando, env, cwd));
      // P04c: em POSIX pelo lançador, líder do grupo (detached); o canal IPC traz o PID do comando ou o erro de arranque. No Windows não: o taskkill /T do
      // motor já leva a árvore, e um node a mais por unidade atrasava o arranque das unidades numa máquina carregada (as corridas da suíte inteira o mostraram)
      p = process.platform === 'win32' ? lancaProc(exe, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell })
        : lancaProc(process.execPath, [LANCADOR, '--motor', String(process.pid), '--nonce', o.nonce ?? '-', '--limite-ms', String((u.limite_s + FOLGA_LANCADOR_S) * 1000),
          '--cmd', JSON.stringify({ exe, args, shell })], { cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true });
    } catch (e) { // um arranque falhado (o spawn pode lançar na hora, p. ex. EINVAL) é o «erro» desta unidade: nunca deita o motor abaixo
      r.err = String(e.message ?? e); r.motivo = `arranque falhado: ${r.err}`; r.saiu = true; r.pid = 0;
      r.fim = Promise.resolve();
      correm.add(r);
      escreve(false);
      r.fim.then(() => termina(r));
      return;
    }
    r.pid = r.pgid = p.pid; // em POSIX o `pid` passa a ser o do comando quando o lançador o disser; no Windows o pgid é a raiz da árvore, o próprio comando
    p.on('message', (msg) => {
      if (Number.isInteger(msg?.pid) && msg.pid > 0) { r.pid = msg.pid; if (correm.has(r)) escreve(false); } // a unidade em curso grava o PID do comando, como antes
      if (typeof msg?.erro !== 'string') return;
      r.err += msg.erro; r.arranqueFalhou = true; // como quando o motor lançava o comando: sem estado de saída, a unidade é «erro»
      if (msg.sincrono) { r.motivo = `arranque falhado: ${msg.erro}`; r.pid = 0; }
    });
    p.stdout.on('data', (b) => { r.out += b; });
    p.stderr.on('data', (b) => { r.err += b; });
    r.relogio = setTimeout(() => { r.limite = true; mataUnidade(r); }, u.limite_s * 1000);
    r.fim = new Promise((resolver) => {
      let feito = false;
      const acaba = () => { if (!feito) { feito = true; clearTimeout(r.relogio); p.stdout.destroy(); p.stderr.destroy(); resolver(); } };
      p.on('close', () => { r.saiu = true; acaba(); });
      p.on('exit', (status) => { r.status = status; r.saiu = true; setTimeout(acaba, 2000); }); // um neto com o stdio herdado não prende a unidade
      p.on('error', (e) => { r.err += String(e); r.saiu = true; acaba(); });
    });
    correm.add(r);
    escreve(false);
    r.fim.then(() => flaky(r)).then(() => termina(r));
  };

  // P14a (item 4 do P04c): o `prepara` e o gancho `flaky` correm como as unidades: em POSIX pelo lançador (unidade.mjs, líder do grupo, que vigia este motor
  // e aplica o limite sozinho), para não ficarem órfãos se o motor morrer; no Windows diretos (o job object do libuv leva-os com o motor, P04d). O erro de
  // arranque que o lançador manda pelo IPC junta-se ao stderr; o código de saída é o do comando.
  const pelaUnidade = (cmd, { env, limiteS, aoErro = () => {}, cwd = raiz }) => {
    if (process.platform === 'win32') return lancaProc(cmd.exe, cmd.args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: cmd.shell });
    const p = lancaProc(process.execPath, [LANCADOR, '--motor', String(process.pid), '--nonce', o.nonce ?? '-', '--limite-ms', String((limiteS + FOLGA_LANCADOR_S) * 1000), '--cmd', JSON.stringify(cmd)],
      { cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true });
    p.on('message', (msg) => { if (typeof msg?.erro === 'string') aoErro(msg.erro); });
    return p;
  };

  // o gancho `flaky` sobre o relatório de um bloco do modo lote (async: um `gh` lento nunca pára o batimento do motor); a unidade continua «em curso» até acabar
  const FLAKY_LIMITE_S = 180;
  const flaky = (r) => new Promise((resolver) => {
    if (!r.u.relatorio) return resolver();
    let texto = '', feito = false, relogio, p;
    const fim = (status) => { if (!feito) { feito = true; clearTimeout(relogio); r.flaky = { status, texto }; resolver(); } };
    try { p = pelaUnidade({ exe: process.execPath, args: [resolve(raiz, m.flaky), '--relatorio', r.u.relatorio], shell: false }, { env: process.env, limiteS: FLAKY_LIMITE_S, aoErro: (t) => { texto += t; } }); } catch (e) { texto = String(e.message ?? e); return fim(null); }
    relogio = setTimeout(() => { mataUnidade({ pid: p.pid }); fim(null); }, FLAKY_LIMITE_S * 1000);
    p.stdout.on('data', (b) => { texto += b; });
    p.stderr.on('data', (b) => { texto += b; });
    p.on('close', (status) => fim(status));
    p.on('error', (e) => { texto += String(e); fim(null); });
  });

  const termina = (r) => {
    if (process.env.FORGE_TESTE_ENOSPC === '1') throw Object.assign(new Error('ENOSPC: no space left on device, write (injetado pelo teste, FORGE_TESTE_ENOSPC=1)'), { code: 'ENOSPC' }); // só os testes a definem
    if (process.env.FORGE_TESTE_MORTE_MOTOR === '1') throw new Error('morte forçada pelo teste (FORGE_TESTE_MORTE_MOTOR=1)'); // só os testes a definem
    if (!raizViva()) process.exit(1); // a raiz desapareceu: nada a gravar
    correm.delete(r);
    vagas.larga(r.vaga.dirs);
    if (r.parado) { escreve(false); return; } // #548: morta pelo --parar: não correu até ao fim, por isso não há resultado para gravar
    if (r.arranqueFalhou) r.status = undefined; // o comando não arrancou: a saída do lançador não é a dele
    const { u } = r;
    let cont = contagens(u.suite, r.out, r.status);
    const naoAchou = u.suite.tipo === 'comando' && r.status === NAO_ENCONTRADO; // o shell não achou o comando (texto)
    let estadoReal = r.limite ? 'limite' : r.status === null || r.status === undefined || naoAchou ? 'erro' : estadoDe(r.status, cont);
    let motivo = r.motivo ?? (naoAchou ? `comando não encontrado (saída ${r.status})` : estadoReal === 'erro' ? cont.motivo : undefined);
    const f = r.flaky; // o flaky nunca fica verde em silêncio: um flaky abre ou atualiza a issue; uma falha real, um `errors` no topo ou um relatório em falta vermelham o bloco
    if (f && f.status !== 0 && estadoReal === 'pass') {
      estadoReal = f.status === 1 ? 'fail' : 'erro';
      motivo = `o gancho flaky saiu com ${f.status}: ${f.texto.trim().split('\n').slice(0, 3).join(' | ').slice(0, 400)}`;
      if (f.status === 1) cont = { ...cont, fail: (cont.fail ?? 0) + 1 };
    }
    const formato = u.suite.tipo === 'comando' ? { formato: u.suite.formato } : {};
    const estado = confere() ? estadoReal : 'invalidado'; // a unidade correu (ou acabou) sobre outro conteúdo
    const tap = tapDe(u);
    writeFileSync(join(raiz, tap), r.out);
    if (r.err) writeFileSync(join(raiz, `${tap}.err`), r.err);
    acabadas.add(u.chave);
    feitas.set(u.chave, { suite: u.suite.nome, ficheiro: u.ficheiro, bloco: u.bloco, estado, pass: cont.pass ?? 0, fail: cont.fail ?? 0, skip: cont.skip ?? 0, todo: cont.todo ?? 0,
      skips: cont.skips, duracoes: cont.duracoes, duracao_s: Math.round((Date.now() - r.inicio) / 100) / 10, concorrentes_max: r.cmax, ...(u.suite.leitor?.repetivel ? flakiesDe(r.out) : {}), pid: r.pid, inicio: r.inicio.toISOString(),
      fim: new Date().toISOString(), nonce_motor: o.nonce, tap, ...formato, ...(motivo ? { motivo } : {}) });
    escreve(false);
    if (estado !== 'pass') saida(`${estado.toUpperCase()} ${u.ficheiro}${u.bloco ? ` [${u.bloco}]` : ''} (${cont.pass ?? 0} pass, ${cont.fail ?? 0} fail${motivo ? `; ${motivo}` : ''}) → ${tap}`);
  };

  // o agendador: lança o que cabe nas vagas e nas faixas (o limite_s não entra); a carga global de cada unidade que corre é medida a cada passo
  const acabadas = new Set();
  let ultimoBatimento = 0, parado = false;
  const roda = async (fila) => {
    const porLancar = () => (invalido || parado ? [] : fila.filter((u) => !feitas.has(u.chave) && !acabadas.has(u.chave) && ![...correm].some((r) => r.u === u)));
    while (!fatal && (porLancar().length || correm.size)) {
      // o batimento (1 s) diz até quando o motor viveu: uma unidade que falhou nos últimos 5 s antes dele é arrasto da morte do motor (ver reabreMortas)
      if (Date.now() - ultimoBatimento >= 1000) {
        // o batimento vai num ficheiro só do motor (PID e nonce dele): quem forja o PID do ficheiro do motor não o herda
        try { writeFileSync(`${motorFicheiro}.bat`, JSON.stringify({ pid: process.pid, nonce: o.nonce, t: Date.now() })); ultimoBatimento = Date.now(); } catch { /* um leitor tem-no aberto: o próximo batimento */ }
      }
      // a raiz ou o ficheiro do motor desapareceram (a pasta foi apagada): sai e mata a sua árvore; os primeiros 5 s dão tempo à chamada que o lançou de o gravar
      if (!raizViva() || (Date.now() - t0 > 5000 && !existsSync(motorFicheiro) && (Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500), !existsSync(motorFicheiro)))) process.exit(1); // duas leituras: o rename do batimento não conta
      if (!parado && existsSync(join(c.motorDir, 'parar'))) { // #548: não se lança mais nada e morre só o que este motor lançou
        parado = true;
        saida('executor: PARAR pedido (--parar): as unidades em curso são mortas e não ficam gravadas');
        for (const r of correm) { r.parado = true; mataUnidade(r); }
      }
      for (const u of porLancar()) {
        if (correm.size >= paralelo) break;
        let vaga = null;
        try { vaga = vagas.tenta(u); } catch { /* o sistema de ficheiros das vagas falhou neste passo: um erro a meio da corrida não deita abaixo as unidades que correm */ }
        if (!vaga) { if (u.exclusiva) break; continue; }
        if (!confere()) { vagas.larga(vaga.dirs); break; } // o HEAD ou a árvore mudaram: não se lança mais nada (o git só corre quando há vaga para lançar)
        lanca(u, vaga);
      }
      if (correm.size) { const { ativas } = vagas.estado(); for (const r of correm) r.cmax = Math.max(r.cmax, ativas); }
      await dorme(PASSO_MS + Math.floor(Math.random() * PASSO_MS));
    }
  };

  // `prepara` (V-08, R2): com --preparar, o comando do manifesto corre uma vez antes das suítes, no clone do pós-merge, que não traz as dependências ignoradas; a marca
  // em .forge/motor impede o --continuar de o repetir. Se falhar nenhuma suíte corre: todas ficam «erro», com o motivo.
  // P19c-2 (E3): um prepara por pasta, pela ordem do manifesto, cada um no seu cwd; o 1.º que falha pára os seguintes
  const preparaDependencias = () => executaPreparaLista(m, {
    raiz, raizTmp, marca,
    lanca: (cmd, { env, cwd, limiteS, aoErro }) => pelaUnidade(cmd, { env, cwd, limiteS, aoErro }), // P14a: em POSIX pelo lançador (não fica órfão)
    preparaSet: preparando,
    mata: mataUnidade,
  });
  const marcaPrep = join(c.motorDir, `${marca}.prepara`), fotoPrep = join(c.motorDir, FOTO_PREPARADA);
  if (!o.continuar) { rm(marcaPrep); rm(fotoPrep); }
  if (o.preparar && m.temPrepara && fila.length && !existsSync(marcaPrep)) {
    const p = await preparaDependencias();
    if (p.estado === 'pass') {
      writeFileSync(marcaPrep, JSON.stringify({ fim: new Date().toISOString() }));
      writeFileSync(fotoPrep, JSON.stringify(fotografaArvore(raiz))); // T6 (K11): a árvore de antes da 1.ª unidade, já com o que o `prepara` instalou (lerFotoPreparada)
    } else {
      saida(`PREPARA falhou (${p.motivo}) → ${p.tap}`);
      const agora = new Date().toISOString();
      for (const u of fila) feitas.set(u.chave, { suite: u.suite.nome, ficheiro: u.ficheiro, bloco: u.bloco, estado: 'erro', pass: 0, fail: 0, skip: 0, todo: 0, skips: [], duracoes: {},
        duracao_s: 0, concorrentes_max: 0, pid: 0, inicio: agora, fim: agora, nonce_motor: o.nonce, tap: p.tap, motivo: `prepara falhou: ${p.motivo}` });
    }
  }

  await roda(fila);

  if (+process.env.FORGE_TESTE_ATRASO_FINAL_MS > 0) await dorme(+process.env.FORGE_TESTE_ATRASO_FINAL_MS); // gancho só dos testes: abre a janela «última unidade final, escreve(true) por fazer»
  if (fatal) { for (const r of correm) mataUnidade(r); try { escreve(false); } catch { /* a raiz desapareceu */ } }
  else escreve(plano.every((u) => feitas.has(u.chave)));
  saida(`motor ${process.pid}: ${plano.length} unidades em ${Math.round((Date.now() - t0) / 1000)} s${invalido ? ` (invalidado: ${invalido})` : ''}`);
  return invalido ? 2 : 0;
}

export async function executa(argv, { saida = (l) => console.log(l) } = {}) {
  return argv.includes('--motor-interno') ? motorCorre(argv, saida) : chamada(argv, saida);
}

if (ehPrincipal(import.meta.url)) {
  executa(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    console.error(e instanceof Uso ? `executor: ${e.message}` : e);
    process.exit(e instanceof Uso ? 2 : 1);
  });
}
