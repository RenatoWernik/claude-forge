// A regra do flaky para o E2E (P06; porta do flaky.mjs do projeto anterior em versão anterior, INFRA-01 C3): lê os relatórios JSON do Playwright (modo lote, retries=2).
// Desde o P19a (ADR-0020) é o gancho `flaky` do perfil web-python-ts, fora do núcleo (o flaky-issues.mjs fica no núcleo).
//   node forge/perfis/web-python-ts/flaky.mjs --relatorio <relatório.json> [<outro.json> …]     (a opção também se pode repetir; --playwright é o nome antigo)
// Um relatório por shard: é o gancho `flaky` do manifesto, que o executor chama no fim de cada bloco de um formato com `relatorio` no modo lote
// (FORGE_MODO_LOTE=1); à mão aceita todos de uma vez.
// Passou só na repetição → issue `flaky` (abre ou atualiza, ver flaky-issues.mjs) e a corrida continua verde.
// Saída 1: um teste falhou em todas as tentativas ou ficou interrompido (nunca fica escondido por um flaky nem por um `gh` em baixo).
// Saída 2: um relatório em falta, ilegível ou sem testes, ou com `errors` no topo (globalTimeout, teardown de um worker que rebentou, erro de config):
// o Playwright sai com 1 nesses casos e uma corrida que falhou nunca passa a verde aqui. Os restantes relatórios continuam a ser lidos.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// o flaky-issues.mjs do núcleo: instalado em forge/motor/ (este gancho em forge/perfis/<perfil>/), ou no repositório do Forge em nucleo/motor/
const NUCLEO = ['../../motor/flaky-issues.mjs', '../../../nucleo/motor/flaky-issues.mjs'].map((r) => new URL(r, import.meta.url)).find((u) => existsSync(fileURLToPath(u)));
if (!NUCLEO) { console.error('flaky: não encontro o flaky-issues.mjs do núcleo (forge/motor/); reinstale o Forge (forge init)'); process.exit(2); }
const { limpar, registarFlaky } = await import(NUCLEO.href);

const argv = process.argv.slice(2);
const ficheiros = [];
for (let i = 0, dentro = false; i < argv.length; i++) {
  if (argv[i] === '--relatorio' || argv[i] === '--playwright') dentro = true;
  else if (argv[i].startsWith('--')) dentro = false;
  else if (dentro) ficheiros.push(argv[i]);
}
if (!ficheiros.length) { console.error('flaky: indique os relatórios com --relatorio <relatório.json> […]'); process.exit(2); }

const logDe = (t) => t.results.map((r, n) => [`tentativa ${n + 1}: ${r.status}`, ...(r.errors ?? []).map((e) => e.message ?? ''), ...(r.stdout ?? []).map((s) => s.text ?? '')].join('\n')).join('\n\n');
const flakies = new Map(), falhas = [];
let problemas = 0;
const problema = (texto) => { problemas++; console.error(limpar(`flaky: ${texto}`)); };

for (const ficheiro of ficheiros) {
  let relatorio;
  try { relatorio = JSON.parse(readFileSync(ficheiro, 'utf8')); } catch { problema(`relatório do Playwright ausente ou ilegível: ${ficheiro}`); continue; }
  const testes = [];
  const andar = (suite, caminho) => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) testes.push({ ficheiro: spec.file ?? suite.file, titulo: [...caminho, spec.title].join(' › '), t });
    for (const filho of suite.suites ?? []) andar(filho, [...caminho, filho.title]); // o título do ficheiro não entra no caminho: é o `ficheiro`
  };
  for (const s of relatorio.suites ?? []) andar(s, []);
  if (!testes.length) problema(`o relatório não tem testes: ${ficheiro}`);
  for (const e of relatorio.errors ?? []) problema(`erro fora de qualquer teste em ${ficheiro}: ${String(e.message ?? e).split('\n')[0].slice(0, 300)}`);
  for (const x of testes) {
    if (x.t.status === 'flaky') {
      const chave = `${x.ficheiro}\0${x.titulo}`; // o mesmo teste em desktop e mobile é uma só issue
      if (!flakies.has(chave)) flakies.set(chave, { ficheiro: x.ficheiro, titulo: x.titulo, log: logDe(x.t) });
    } else if (x.t.status === 'unexpected' || (x.t.results ?? []).some((r) => r.status === 'interrupted')) {
      falhas.push(x);
    }
  }
}
registarFlaky([...flakies.values()]);

for (const x of falhas) console.error(limpar(`FALHOU em todas as tentativas: ${x.ficheiro} › ${x.titulo}`));
process.exit(falhas.length ? 1 : problemas ? 2 : 0);
