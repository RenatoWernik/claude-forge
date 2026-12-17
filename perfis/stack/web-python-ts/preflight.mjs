// Preflight do perfil web-python-ts: o gancho `preflight` do perfil de stack (ADR-0004), corrido pelo forge/motor/preflight.mjs DEPOIS do do núcleo
// (variáveis do manifesto, disco, vagas e node ficam lá). P14a: porta do específico do preflight-testes.mjs do projeto anterior (versão anterior, D-0108), nascido da
// noite de 28 para 29/11 em que três falhas de ambiente custaram corridas inteiras: contentor com max_connections=100 (um teste pendurado), o nome
// da base do E2E e o Python de outro lock (#570, 06/12). O compose e a leitura real pelo psql, com o perfil.json, são do P19.
//   export function preflight({ raiz, suites, manifesto, env, nucleo }) → { problemas, env }   (nucleo = as funções da cache do forge/motor/cache-deps.mjs)
// Variáveis do perfil (as FORGE_TEST_* substituem as ADS_* do projeto anterior): FORGE_TEST_CONTAINER (o contentor de testes desta worktree), FORGE_TEST_DATABASE_URL
// (= DATABASE_URL), FORGE_TEST_PYTHON (o Python dos testes; o da cache do lock desta worktree), E2E_PYTHON, E2E_DB (prefixo FORGE_E2E_PREFIXO, padrão
// `e2e_`), FORGE_LIVE (nunca ligado na suíte), FORGE_PREVIEW_CONTAINER (o contentor da preview, que os testes nunca usam).
// As dependências vêm do perfil (`dependencias` do tipo `node` e `python`; caminhos e `exige` de lá), na cache do núcleo: <cache>/<tipo>-<hash do lock>/<pasta da ligação>.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

export const MIN_LIGACOES = 300; // o serviço do banco de testes do compose do perfil (P19)
export const VAR = Object.freeze({ contentor: 'FORGE_TEST_CONTAINER', url: 'FORGE_TEST_DATABASE_URL', python: 'FORGE_TEST_PYTHON', e2ePython: 'E2E_PYTHON', live: 'FORGE_LIVE' });
const COMO = 'prepare o ambiente e corra nele: node forge/motor/suite.mjs --so-ambiente -- <o seu comando>';
const EXIGE_PYTHON = ['Scripts/python.exe', 'bin/python'];

// O prefixo dos bancos do E2E: FORGE_E2E_PREFIXO quando definido; senão segue o FORGE_TEST_PREFIXO (sem os _ do fim, como o e2e-servidor.mjs
// nomeia o banco: <prefixo>_e2e_<hex>); sem nenhum, e2e_.
export function prefixoDoE2e(env) {
  if (env.FORGE_E2E_PREFIXO) return env.FORGE_E2E_PREFIXO;
  const p = (env.FORGE_TEST_PREFIXO ?? '').replace(/_+$/, '');
  return p ? `${p}_e2e_` : 'e2e_';
}

// Avalia o ambiente e devolve a lista de problemas (vazia = ok). Pura: tudo o que lê do mundo chega por argumento, para os testes.
export function avalia({ env, maxLigacoes, temNodeModules, exigeNodeModules = true, ligacaoNode = 'node_modules', pythonExiste = null, hashLock = null }) {
  const p = [];
  const preview = env.FORGE_PREVIEW_CONTAINER, prefixoE2e = prefixoDoE2e(env), cont = env[VAR.contentor], url = env[VAR.url];
  if (!cont) p.push(`${VAR.contentor} em falta: os testes têm de usar um contentor próprio (${COMO})`);
  else if (preview && cont === preview) p.push(`${VAR.contentor} aponta para o contentor da preview (${preview}): perda de dados; use o contentor de testes (${COMO})`);
  if (env.DATABASE_URL && url && env.DATABASE_URL !== url) p.push(`DATABASE_URL é diferente de ${VAR.url}: os testes leem as duas e têm de apontar para o mesmo banco de testes`);
  if (env.E2E_DB !== undefined && !env.E2E_DB.startsWith(prefixoE2e)) p.push(`E2E_DB=${env.E2E_DB} não começa por ${prefixoE2e}: o E2E recusa ou mistura bancos (${COMO})`);
  if (env[VAR.live] && env[VAR.live] !== '0') p.push(`${VAR.live} ligado: a suíte nunca corre contra contas reais`);
  if (maxLigacoes === null) p.push(`não consegui ler max_connections do contentor ${cont ?? '(sem nome)'}: está ligado? (${COMO})`);
  else if (maxLigacoes < MIN_LIGACOES) p.push(`o contentor ${cont} tem max_connections=${maxLigacoes} (mínimo ${MIN_LIGACOES}); com 100 a suíte pendura nos testes de rajadas. Recrie-o pelo compose (${COMO})`);
  if (exigeNodeModules && !temNodeModules) p.push(`${ligacaoNode} em falta: corra node forge/motor/cache-deps.mjs --raiz <worktree> (o ESLint, o tsc e o E2E precisam)`);
  if (pythonExiste === false) p.push('o Python do backend não existe (a cache do venv está vazia ou estragada: a ligação aponta para o nada). Apague a pasta python-* da cache e corra node forge/motor/cache-deps.mjs --raiz <worktree> para a reconstruir');
  const doCache = env[VAR.python] ? /[\\/]python-([0-9a-f]{16})(-[^\\/]*)?[\\/]/.exec(env[VAR.python]) : null; // só um caminho da cache de dependências (python-<hash>) é verificado
  if (doCache && doCache[2]) p.push(`o ${VAR.python} aponta para uma cache marcada ${doCache[0].slice(1, -1)} (estragada ou de lixo): nunca serve; apague o ${VAR.python} e deixe a suíte escolher a cache do lock`);
  else if (doCache && hashLock && doCache[1] !== hashLock) p.push(`o ${VAR.python} aponta para a cache de outro lock (python-${doCache[1]}; o lock desta worktree dá python-${hashLock}): faltam ou sobram pacotes (ex.: ModuleNotFoundError). Apague o ${VAR.python}; a suíte escolhe a cache do lock (${COMO})`);
  return p;
}

// a dependência de um tipo no perfil (caminhos absolutos), ou null
const alvo = (raiz, nucleo, tipo) => nucleo.alvosDoPerfil(raiz).alvos.find((a) => a.tipo === tipo) ?? null;

export function hashDoLockDe(raiz, nucleo) {
  const a = alvo(raiz, nucleo, 'python');
  try { return a ? nucleo.hashDoLock(a.lock) : null; } catch { return null; }
}

// O Python da cache do lock desta worktree, ou null se ainda não está construída (sem .pronto ou sem o executável). Escolhe só pela chave (a do
// cache-deps), nunca por data nem por uma pasta «-estragado-» (caso de origem 04/12: o mais recente era de um lock antigo, sem pypdf).
export function escolhePython(raiz, { nucleo, env = process.env } = {}) {
  const a = alvo(raiz, nucleo, 'python'), h = hashDoLockDe(raiz, nucleo);
  if (!a || !h) return null;
  const pasta = join(nucleo.pastaDaCache(raiz, { env }), `python-${h}`);
  if (!existsSync(join(pasta, '.pronto'))) return null;
  for (const e of a.exige.length ? a.exige : EXIGE_PYTHON) { const py = join(pasta, basename(a.ligacao), e); if (existsSync(py)) return py; }
  return null;
}

// #570: o Python de UMA worktree (a descartável do merge verificado: junção ou destino), pelo lock DELA, nunca pelo FORGE_TEST_PYTHON herdado do
// chamador (caso de origem 06/12: python-388213fc contra python-bcb4a15b, saída 4 em 4 merges). Devolve só o que muda no ambiente ({} = deixa como está):
//   FORGE_TEST_PYTHON vazio ou de uma cache de OUTRO lock (ou «-estragado-») → o da cache do lock da worktree (vazio e sem essa cache: fica vazio; de
//   outro lock e sem essa cache: `construir` instala-a);
//   E2E_PYTHON vazio, ou o mesmo caminho/uma cache de outro lock → o mesmo Python;
//   um que já é o do lock, um fora da cache (`python`, um venv próprio) e um lock ilegível não se mexem. Sem o Python do lock, lança.
export function pythonParaWorktree(raiz, atual, { nucleo, env = process.env, construir = (r) => nucleo.prepararDependencias(r, { env }) } = {}) {
  const h = hashDoLockDe(raiz, nucleo);
  if (!h) return {};
  const daCache = (p) => (p ? /[\\/]python-([0-9a-f]{16})(-[^\\/]*)?[\\/]/.exec(p) : null);
  const deOutro = (p) => { const m = daCache(p); return !!m && (!!m[2] || m[1] !== h); };
  const atualPy = atual[VAR.python], troca = !atualPy || deOutro(atualPy);
  if (!troca) return {};
  let py = escolhePython(raiz, { nucleo, env });
  if (!py && !atualPy) return {}; // sem Python pedido e sem cache do lock: não se constrói só por isto (uma junção de frontend não precisa dele)
  if (!py && construir) { construir(raiz); py = escolhePython(raiz, { nucleo, env }); }
  if (!py) throw new Error(`não há a cache de Python do lock de ${raiz} (python-${h}) e o cache-deps não a construiu: corra node forge/motor/cache-deps.mjs --raiz ${raiz}`);
  const e2e = atual[VAR.e2ePython], venv = alvo(raiz, nucleo, 'python').ligacao;
  const trocaE2e = e2e ? e2e === atualPy || deOutro(e2e) : !existsSync(venv);
  return { [VAR.python]: py, ...(trocaE2e ? { [VAR.e2ePython]: py } : {}) };
}

// Usam as dependências node as suítes de grupo `frontend` e os blocos marcados `precisa_node` no manifesto (testes que correm o ESLint, o tsc ou um
// script do frontend). Sem lista (ou vazia) = suíte completa; um nome fora do manifesto exige-o (falha fechado).
export function precisaNodeModules(manifesto, suites) {
  if (!suites?.length) return true;
  const porNome = new Map((manifesto?.suites ?? []).map((s) => [s.nome, s]));
  return suites.some((n) => !porNome.has(n) || porNome.get(n).grupo === 'frontend' || porNome.get(n).precisa_node === true);
}

// false só quando há prova: um FORGE_TEST_PYTHON com caminho que não existe, ou a ligação do venv que existe sem nenhum `exige` lá dentro. Um nome
// simples (`python`) ou nenhum venv: sem medida.
export function pythonExiste(py, venv, exige = EXIGE_PYTHON) {
  if (py) return /[\\/]/.test(py) ? existsSync(py) : null;
  if (!venv || !existsSync(venv)) return null;
  return exige.some((e) => existsSync(join(venv, e)));
}

// FORGE_TESTE_MAX_LIGACOES injeta o valor nos testes (como o FORGE_TESTE_DISCO_LIVRE_GB do disco): o Docker só existe na CI
function lerMaxLigacoesReal(contentor, utilizador) {
  if (process.env.FORGE_TESTE_MAX_LIGACOES !== undefined) return Number(process.env.FORGE_TESTE_MAX_LIGACOES);
  if (!contentor) return null;
  const r = spawnSync('docker', ['exec', contentor, 'psql', '-U', utilizador || 'postgres', '-d', 'postgres', '-tAc', 'show max_connections'], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  const n = Number.parseInt((r.stdout ?? '').trim(), 10);
  return r.status === 0 && Number.isFinite(n) ? n : null;
}

function utilizadorDe(url) { try { return decodeURIComponent(new URL(url).username) || null; } catch { return null; } }

// o gancho
export function preflight({ raiz, suites, manifesto, env = process.env, nucleo, lerMaxLigacoes = lerMaxLigacoesReal }) {
  let novo;
  try { novo = pythonParaWorktree(raiz, env, { nucleo, env }); } catch (e) { return { problemas: [String(e.message ?? e)], env: {} }; }
  const efetivo = { ...env, ...novo }, node = alvo(raiz, nucleo, 'node'), py = alvo(raiz, nucleo, 'python');
  const problemas = avalia({
    env: efetivo,
    maxLigacoes: lerMaxLigacoes(efetivo[VAR.contentor], utilizadorDe(efetivo[VAR.url] ?? '')),
    temNodeModules: node ? existsSync(node.ligacao) : true,
    ligacaoNode: node ? relative(raiz, node.ligacao).replace(/\\/g, '/') : 'node_modules',
    exigeNodeModules: precisaNodeModules(manifesto, suites),
    pythonExiste: pythonExiste(efetivo[VAR.python], py?.ligacao, py?.exige?.length ? py.exige : EXIGE_PYTHON),
    hashLock: hashDoLockDe(raiz, nucleo),
  });
  return { problemas, env: novo };
}
