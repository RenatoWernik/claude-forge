// Gancho `repetidor` do perfil web-python-ts (porta do pytest-repetir.mjs do projeto anterior, INFRA-01 C4 e #452): corre um bloco do pytest e, se houver vermelhos,
// volta a correr o BLOCO INTEIRO (até 2 vezes). O executor do núcleo chama-o quando o manifesto o declara (`repetidor`) e o formato da suíte é `repetivel`:
//   node forge/perfis/web-python-ts/pytest-repetir.mjs '<comando em JSON: ["node","forge/perfis/web-python-ts/pytest-bloco.mjs", ...opções]>'   (cwd = raiz)
// FORGE_REPETIR=0 desliga a repetição (no executor). Nunca usa `--lf`: o manifesto desliga o cacheprovider e os blocos em paralelo partilhariam as
// falhas.
// T6 (regra única dos intermitentes; achado A2 da revisão de 13/12): um vermelho só é `flaky` quando a MESMA sequência em que falhou (o bloco inteiro)
// volta a correr e ele passa nela. Passar sozinho, pelo node id, nunca basta. Caso de origem: dois testes no mesmo bloco, o primeiro altera estado
// partilhado e o segundo espera o valor original; repetido só pelo node id o segundo passava, a unidade saía verde e a junção era aprovada.
// O JUnit de cada corrida diz que testes correram e quais falharam. Uma repetição só é prova se for a mesma sequência: os mesmos testes, os mesmos
// saltados e nenhum vermelho fora dos da 1.ª corrida; senão (ex.: saída 5, sem JUnit) não prova nada e a falha fica falha. O veredito de cada teste é o da
// última corrida do bloco: quem lá passa é flaky (issue `flaky`: abre ou atualiza, flaky-issues.mjs do núcleo; e a linha «forge-repetir: flaky …» que o
// executor lê, com a tentativa em que começou a passar); quem lá falha fica vermelho e a saída é 1. A unidade só sai 0 quando uma corrida do bloco
// inteiro passou toda.
// Limite: as repetições correm na mesma árvore (o gancho não tem worktree descartável); o que a 1.ª corrida deixou em disco continua lá.
// A última linha «… in <n>s» é a do resultado final (o executor lê essa), por isso um flaky resolvido mostra «N passed» e a saída 0.
// A pasta do backend (onde os node ids existem) é a `raiz` do grupo `backend` do mapa das suítes, como no pytest-bloco.mjs.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// o flaky-issues.mjs do núcleo: instalado em forge/motor/ (este gancho em forge/perfis/<perfil>/), ou no repositório do Forge em nucleo/motor/
const NUCLEO = ['../../motor/flaky-issues.mjs', '../../../nucleo/motor/flaky-issues.mjs'].map((r) => new URL(r, import.meta.url)).find((u) => existsSync(fileURLToPath(u)));
if (!NUCLEO) { console.error('forge-repetir: não encontro o flaky-issues.mjs do núcleo (forge/motor/); reinstale o Forge (forge init)'); process.exit(2); }
const { limpar, registarFlaky } = await import(NUCLEO.href);

const comando = JSON.parse(process.argv[2]);
const raiz = process.cwd();
function pastaDoBackend() {
  try {
    const config = JSON.parse(readFileSync(join(raiz, 'forge.config.json'), 'utf8'));
    return join(raiz, JSON.parse(readFileSync(join(raiz, config.manifesto?.mapa ?? 'forge/mapa-suites.json'), 'utf8')).grupos.backend.raiz);
  } catch { return null; }
}
const backend = pastaDoBackend();
const xml = resolve(raiz, comando.find((a) => a.startsWith('--junitxml='))?.slice(11) ?? '.forge/relatorios/pytest-repetir.xml');
const desescapa = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');

// `eco`: a saída vai passando para a nossa à medida que chega (o executor mata esta árvore no limite_s: o que o pytest já escreveu tem de ficar no log)
function correr(cmd, eco = false) {
  rmSync(xml, { force: true });
  return new Promise((resolver) => {
    let out = '';
    const p = spawn(cmd[0], cmd.slice(1), { cwd: raiz, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    const dados = (b) => { out += b; if (eco) process.stdout.write(b); };
    p.stdout.on('data', dados); p.stderr.on('data', dados);
    p.on('error', (e) => { out += String(e); resolver({ rc: 1, out }); });
    p.on('close', (rc) => resolver({ rc: rc ?? 1, out }));
  });
}
// `classname="tests.test_x.TestY" name="test_z[a-1]"` → `tests/test_x.py::TestY::test_z[a-1]` (o ficheiro é o prefixo que existe na pasta do backend)
function idDe(classname, nome) {
  const p = classname.split('.');
  for (let n = p.length; n > 0; n--) {
    const ficheiro = `${p.slice(0, n).join('/')}.py`;
    if (backend && existsSync(join(backend, ficheiro))) return [ficheiro, ...p.slice(n), nome].join('::');
  }
  return null;
}
function lerJunit() {
  if (!existsSync(xml)) return null;
  const texto = readFileSync(xml, 'utf8'), todos = new Set(), saltados = new Set(), falhas = new Map();
  for (const m of texto.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const classname = /classname="([^"]*)"/.exec(m[1])?.[1], nome = /\bname="([^"]*)"/.exec(m[1])?.[1];
    if (classname === undefined || nome === undefined) continue;
    const falhou = /<(failure|error)\b/.test(m[2] ?? '');
    const id = idDe(desescapa(classname), desescapa(nome));
    if (!id && falhou) return null; // não sei nomear um teste que falhou: sem prova (sem saber quem falhou, um bloco que volta a passar não absolve ninguém)
    const chave = id ?? `${desescapa(classname).replaceAll('.', '/')}.py::${desescapa(nome)}`;
    todos.add(chave);
    if (falhou) falhas.set(id, desescapa((m[2] ?? '').replace(/<[^>]+>/g, '')));
    else if (/<skipped\b/.test(m[2] ?? '')) saltados.add(chave);
  }
  return { todos, saltados, falhas };
}
const mesmos = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const resumo = (texto) => { const ultimo = texto.split(/\r?\n/).filter((l) => / in [\d.]+s/.test(l)).at(-1) ?? ''; const n = (p) => Number(new RegExp(`(\\d+) ${p}`).exec(ultimo)?.[1] ?? 0); return { passed: n('passed'), skipped: n('skipped'), segundos: /in ([\d.]+)s/.exec(ultimo)?.[1] ?? '0.00' }; };

// o código de saída por process.exitCode e não por process.exit: a saída que ainda está num pipe (Windows) não se perde
process.exitCode = await (async () => {
  const primeira = await correr(comando, true);
  const j1 = lerJunit();
  if (primeira.rc !== 1 || !j1 || !j1.falhas.size) return primeira.rc; // verde, erro de coleta/uso ou sem JUnit que nomeie as falhas: não há repetição

  const inicial = resumo(primeira.out);
  const originais = [...j1.falhas.keys()];
  const passouEm = new Map(); // id → a tentativa em que começou a passar no bloco inteiro, sem voltar a falhar depois
  let pendentes = originais, semProva = false;
  for (let volta = 1; volta <= 2 && pendentes.length; volta++) {
    console.log(`forge-repetir: repetição ${volta}/2 do bloco inteiro (${pendentes.length} teste(s) por confirmar)`);
    const r = await correr(comando);
    const j = lerJunit();
    // só a MESMA sequência prova: os mesmos testes, os mesmos saltados, nenhum vermelho fora dos da 1.ª corrida e a saída a condizer com o JUnit
    const mesma = j && mesmos(j.todos, j1.todos) && mesmos(j.saltados, j1.saltados) && [...j.falhas.keys()].every((id) => j1.falhas.has(id)) && r.rc === (j.falhas.size ? 1 : 0);
    if (!mesma) { semProva = true; process.stdout.write(r.out); break; }
    // o veredito é o da última corrida do bloco: quem volta a falhar depois de ter passado deixa de estar absolvido (dois testes podem alternar falhas)
    for (const id of originais) { if (j.falhas.has(id)) passouEm.delete(id); else if (!passouEm.has(id)) passouEm.set(id, volta + 1); }
    pendentes = originais.filter((id) => j.falhas.has(id));
  }
  const flakies = [...passouEm].map(([id, tentativa]) => {
    const [ficheiro, ...resto] = id.split('::');
    return { ficheiro, titulo: resto.join('::'), tentativa, log: `${j1.falhas.get(id) || primeira.out.slice(-4000)}\n\n(passou quando o bloco inteiro voltou a correr, na repetição ${tentativa - 1})` };
  });
  // uma linha por flaky para o resumo do executor: «novo» (issue criada), «conhecido» (issue já aberta) ou «reaberto» (a issue estava fechada)
  const linha = (estado, numero, f) => console.log(limpar(`forge-repetir: flaky ${estado} (#${numero ?? '?'}) tentativa=${f.tentativa}: ${f.ficheiro}::${f.titulo}`));
  // «sem-issue»: passou na repetição mas o gh falhou (o aviso vai ao stderr); fica à vista no resumo em vez de passar em silêncio
  for (const f of registarFlaky(flakies, { registo: (f, { estado, numero }) => linha(estado, numero, f) })) linha('sem-issue', null, f);
  for (const id of pendentes) console.error(limpar(`FALHOU em todas as tentativas: ${id}`));

  const total = j1.falhas.size - pendentes.length; // os que passaram só à repetição contam como passados
  const falhou = pendentes.length || semProva;
  const nFalhas = semProva && !pendentes.length ? j1.falhas.size : pendentes.length;
  const partes = [falhou && `${nFalhas} failed`, `${inicial.passed + (falhou ? total : j1.falhas.size)} passed`, inicial.skipped && `${inicial.skipped} skipped`].filter(Boolean);
  console.log(`${partes.join(', ')} in ${inicial.segundos}s`);
  return falhou ? 1 : 0;
})();
