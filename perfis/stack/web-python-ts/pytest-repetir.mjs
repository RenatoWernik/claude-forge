// Gancho `repetidor` do perfil web-python-ts (porta do pytest-repetir.mjs do ADS, INFRA-01 C4 e #452): corre um bloco do pytest e repete só as
// falhas (até 2 vezes) pelos node ids do JUnit da corrida anterior. O executor do núcleo chama-o quando o manifesto o declara (`repetidor`) e o
// formato da suíte é `repetivel`:
//   node forge/perfis/web-python-ts/pytest-repetir.mjs '<comando em JSON: ["node","forge/perfis/web-python-ts/pytest-bloco.mjs", ...opções]>'   (cwd = raiz)
// FORGE_REPETIR=0 desliga a repetição (no executor). Nunca usa `--lf`: o manifesto desliga o cacheprovider e os blocos em paralelo partilhariam as
// falhas. Passou numa repetição → flaky: issue `flaky` (abre ou atualiza, flaky-issues.mjs do núcleo) e a linha «forge-repetir: flaky …» que o
// executor lê; falhou nas 3 → saída 1. Uma repetição que não corre o teste pedido (ex.: saída 5) não prova nada: a falha fica falha.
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
const eAlvo = (a) => /^tests[\\/]/.test(a) || a.startsWith('--ignore=');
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
  const texto = readFileSync(xml, 'utf8'), todos = new Set(), falhas = new Map();
  for (const m of texto.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const classname = /classname="([^"]*)"/.exec(m[1])?.[1], nome = /\bname="([^"]*)"/.exec(m[1])?.[1];
    if (classname === undefined || nome === undefined) continue;
    const falhou = /<(failure|error)\b/.test(m[2] ?? '');
    const id = idDe(desescapa(classname), desescapa(nome));
    if (!id && falhou) return null; // não sei nomear um teste que falhou: sem prova (nunca se repete o bloco inteiro)
    todos.add(id ?? `${desescapa(classname).replaceAll('.', '/')}.py::${desescapa(nome)}`);
    if (falhou) falhas.set(id, desescapa((m[2] ?? '').replace(/<[^>]+>/g, '')));
  }
  return { todos, falhas };
}
const resumo = (texto) => { const ultimo = texto.split(/\r?\n/).filter((l) => / in [\d.]+s/.test(l)).at(-1) ?? ''; const n = (p) => Number(new RegExp(`(\\d+) ${p}`).exec(ultimo)?.[1] ?? 0); return { passed: n('passed'), skipped: n('skipped'), segundos: /in ([\d.]+)s/.exec(ultimo)?.[1] ?? '0.00' }; };

// o código de saída por process.exitCode e não por process.exit: a saída que ainda está num pipe (Windows) não se perde
process.exitCode = await (async () => {
  const primeira = await correr(comando, true);
  const j1 = lerJunit();
  if (primeira.rc !== 1 || !j1 || !j1.falhas.size) return primeira.rc; // verde, erro de coleta/uso ou sem JUnit: nunca se repete o bloco inteiro

  const base = comando.filter((a) => !eAlvo(a));
  const inicial = resumo(primeira.out);
  let pendentes = [...j1.falhas.keys()], semProva = false;
  const flakies = [];
  for (let volta = 1; volta <= 2 && pendentes.length; volta++) {
    console.log(`forge-repetir: repetição ${volta}/2 de ${pendentes.length} teste(s) pelos node ids do JUnit`);
    const r = await correr([...base, ...pendentes]);
    const j = lerJunit();
    if (!j || pendentes.some((id) => !j.todos.has(id))) { semProva = true; process.stdout.write(r.out); break; }
    for (const id of pendentes.filter((x) => !j.falhas.has(x))) {
      const [ficheiro, ...resto] = id.split('::');
      flakies.push({ ficheiro, titulo: resto.join('::'), tentativa: volta + 1, log: `${j1.falhas.get(id) || primeira.out.slice(-4000)}\n\n(passou na repetição ${volta})` });
    }
    pendentes = pendentes.filter((x) => j.falhas.has(x));
  }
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
