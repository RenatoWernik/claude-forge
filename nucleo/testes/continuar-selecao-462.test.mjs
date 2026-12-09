// Oráculo da #462 (método da Lauren Tan: a correção vira checagem). Caso de origem, 30/11 ~16:04: a re-corrida do lote 4 arrancou com
// `suite-completa.ps1 -Suites '<lista>'`; o `-Continuar` seguinte (sem -Suites) passou `--todas` ao executor, que respondeu «o motor corre outra
// seleção de suítes; a esperar por ele» em cada chamada e, quando o motor acabasse, arrancaria a suíte COMPLETA em vez de continuar a seleção.
// Aqui: repositório sintético, suítes falsas (node -e), vagas e .forge próprios; nenhuma suíte real e nenhum .forge de outra worktree são tocados.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { limpo, registaRaiz } from './apoio/motor-robustez.mjs'; // R11: a limpeza do motor no fim de cada teste que monta um repositório

const SCRIPTS = fileURLToPath(new URL('..', import.meta.url));
const EXECUTOR = join(SCRIPTS, 'motor', 'executor.mjs');
const suiteLenta = (s) => ({ nome: s, tipo: 'comando', grupo: 'backend', formato: 'codigo', limite_s: 60, comando: ['node', '-e', 'setTimeout(() => {}, 10000)'] });
// R10: uma suíte lenta PRESA: espera que o teste crie o ficheiro `solta` (prazo próprio de 300 s, que falha alto; limite_s acima dele). Os testes que precisam do
// motor vivo na chamada seguinte usam-nas: com as de 10 s, a carga gastava os 10 s antes do --continuar e o motor já tinha acabado (critério 1: «0 !== 3», 1 em 9 com carga)
const suitePresa = (s, solta) => ({ ...suiteLenta(s), limite_s: 600, comando: ['node', '-e',
  `const { existsSync } = require('node:fs'); const f = ${JSON.stringify(solta)}, fim = Date.now() + 300000;
   (function v() { if (existsSync(f)) return; if (Date.now() > fim) { console.error('a suíte não foi solta em 300 s: ' + f); process.exit(1); } setTimeout(v, 100); })();`] });
const rapida = { nome: 'rapida', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['node', '-e', '0'] };
const manifesto = (lenta) => ({ versao: 1, paralelo: 3, vagas_globais: 3, carga_sensivel: 3, orcamento_s: 100, suites: [lenta('lenta'), lenta('lenta2'), rapida] });

// as chamadas que TÊM de acabar (saída 0) esperam muito: o orçamento de 1 s só serve às que esperam um motor parcial (saída 3). Com a máquina carregada pelos outros ficheiros de teste
// (a suíte `scripts` corre-os em paralelo) 1 s não chega para arrancar o motor e uma suíte de `node -e 0` (#462: o teste 4 falhava só em paralelo)
const ATE_ACABAR = ['--orcamento', '90'];
const dirs = [];
// { presas: true }: as lentas ficam presas até r.solta() (o ficheiro fica fora do repositório)
function repo({ presas = false } = {}) {
  const d = registaRaiz(mkdtempSync(join(tmpdir(), 'sel462-')));
  const fora = `${d}-fora`; // vagas e TEMP fora do repositório: dentro dele a árvore ficaria «suja» a meio da corrida
  mkdirSync(fora);
  dirs.push(d, fora);
  const solta = join(fora, 'solta');
  const MANIFESTO = manifesto(presas ? (s) => suitePresa(s, solta) : suiteLenta);
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); };
  g('init', '-q', '-b', 'base');
  mkdirSync(join(d, 'forge'), { recursive: true }); writeFileSync(join(d, 'forge.config.json'), '{"versao":1,"projeto":{"nome":"t"},"perfil_stack":"t"}');
  writeFileSync(join(d, 'forge', 'suites.json'), JSON.stringify(MANIFESTO));
  writeFileSync(join(d, '.gitignore'), '.forge/\n');
  g('add', '.'); g('commit', '-q', '-m', 'base');
  const ex = (...args) => spawnSync('node', [EXECUTOR, '--raiz', d, '--orcamento', '1', ...args], {
    encoding: 'utf8', timeout: 180000, env: { ...process.env, FORGE_VAGAS_DIR: join(fora, 'vagas'), TEMP: fora, TMP: fora }, windowsHide: true });
  const motores = () => { try { return readdirSync(join(d, '.forge', 'motor')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(d, '.forge', 'motor', f), 'utf8'))); } catch { return []; } };
  return { d, ex, motores, solta: () => writeFileSync(solta, '') };
}
const saida = (r) => `${r.stdout}${r.stderr}`;
// #594: a falha de uma chamada nunca chega sem o que o executor disse (o merge reprovou com «1 !== 3» e nada mais, sem se saber porquê)
const estado = (r, esperado) => assert.equal(r.status, esperado, `saída ${r.status} em vez de ${esperado}: ${saida(r)}${r.error ? ` (${r.error.message})` : ''}`);
// R10: espera pela condição (nenhum motor sem `fim`) com prazo generoso, e falha com o último estado visto em vez de seguir em silêncio
const esperaFim = (r, ms = 180000) => {
  for (const t = Date.now(); r.motores().some((m) => !m.fim); spawnSync('node', ['-e', 'setTimeout(() => {}, 500)'], { windowsHide: true })) {
    if (Date.now() - t > ms) assert.fail(`o motor não acabou em ${ms / 1000} s; motores: ${JSON.stringify(r.motores())}`);
  }
};
after(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* o motor ainda segura a pasta: fica no tmp */ } } });

test('critério 1: depois de uma seleção parcial, o --continuar da mesma seleção liga-se ao mesmo motor, sem «outra seleção»', limpo(() => {
  const r = repo({ presas: true }); // R10: o motor só acaba quando o teste o solta, depois do --continuar
  try {
    const a = r.ex('--suites', 'lenta,lenta2');
    assert.equal(a.status, 3, saida(a));
    const sel = r.ex('--selecao-gravada');
    assert.equal(sel.status, 0, saida(sel));
    assert.equal(sel.stdout.trim(), 'lenta,lenta2', 'a seleção gravada é a da 1.ª chamada');
    // o que o suite-completa.ps1 -Continuar (sem -Suites) passa a fazer: pedir a gravada e passá-la ao executor (a ordem não conta)
    const b = r.ex('--continuar', '--suites', sel.stdout.trim().split(',').reverse().join(','));
    assert.doesNotMatch(saida(b), /outra seleção/);
    assert.equal(b.status, 3, saida(b));
    assert.equal(r.motores().length, 1, 'um só motor');
  } finally { r.solta(); }
  esperaFim(r);
}));

test('critério 1 (a falha original): --continuar --todas sobre um motor parcial já não troca a seleção em silêncio: sai com 2 e diz qual é a seleção em curso', limpo(() => {
  const r = repo();
  estado(r.ex('--suites', 'lenta'), 3);
  const b = r.ex('--continuar', '--todas');
  assert.equal(b.status, 2, saida(b));
  assert.doesNotMatch(saida(b), /a esperar por ele/);
  assert.match(saida(b), /outra seleção/);
  assert.match(saida(b), /lenta/, 'diz a seleção em curso');
  assert.equal(r.motores().length, 1, 'não lançou um 2.º motor');
  esperaFim(r);
}));

test('critério 2: -Continuar -Suites X com X diferente da seleção em curso sai com 2 e uma mensagem clara (também com o motor já acabado)', limpo(() => {
  const r = repo();
  estado(r.ex('--suites', 'lenta'), 3);
  for (const x of ['rapida', 'lenta,rapida', 'lenta2']) {
    const b = r.ex('--continuar', '--suites', x);
    assert.equal(b.status, 2, `${x}: ${saida(b)}`);
    assert.match(saida(b), /--continuar[\s\S]*seleção[\s\S]*lenta/);
  }
  esperaFim(r);
  const c = r.ex('--continuar', '--suites', 'rapida');   // o motor acabou: a seleção gravada continua a ser a da corrida
  assert.equal(c.status, 2, saida(c));
}));

test('uma corrida nova (sem --continuar) com outra seleção continua a poder arrancar quando não há motor vivo, e a gravada passa a ser a nova', limpo(() => {
  const r = repo();
  estado(r.ex('--suites', 'rapida', ...ATE_ACABAR), 0);
  assert.equal(r.ex('--selecao-gravada').stdout.trim(), 'rapida');
  assert.equal(r.ex('--continuar', '--suites', 'rapida', ...ATE_ACABAR).status, 0, 'o --continuar da mesma seleção, já completa, dá o veredito');
  estado(r.ex('--todas', ...ATE_ACABAR), 0);
  assert.equal(r.ex('--selecao-gravada').stdout.trim(), '*');
}));

test('--selecao-gravada sem nenhuma corrida neste HEAD sai com 1 e não imprime nada (o ps1 recorre à suíte completa)', limpo(() => {
  const r = repo();
  const s = r.ex('--selecao-gravada');
  assert.equal(s.status, 1, saida(s));
  assert.equal(s.stdout.trim(), '');
}));


// P14a: o teste do bloco do suite-completa.ps1 que resolvia o -Continuar sem -Suites, agora sobre o suite.mjs (Node) com o executor real: o --continuar
// sem --suites continua a seleção parcial gravada (nunca a completa) e acaba verde; os casos «sem corrida», «com a completa» e «com --suites» estão em
// processo em suite.test.mjs
const SUITE = join(SCRIPTS, 'motor', 'suite.mjs');
test('suite.mjs: --continuar sem --suites passa a seleção parcial gravada ao executor (o caso do lote 4), que a acaba sem «outra seleção» nem a suíte completa', limpo(() => {
  const r = repo();
  estado(r.ex('--suites', 'lenta,lenta2'), 3);
  const fora = `${r.d}-fora`;
  const s = spawnSync('node', [SUITE, '--raiz', r.d, '--continuar'], { encoding: 'utf8', timeout: 180000, env: { ...process.env, FORGE_VAGAS_DIR: join(fora, 'vagas'), TEMP: fora, TMP: fora }, windowsHide: true });
  estado(s, 0);
  assert.match(saida(s), /--continuar continua a seleção gravada \(--suites lenta,lenta2\)/);
  assert.doesNotMatch(saida(s), /outra seleção/);
  assert.equal(r.motores().length, 1, 'um só motor: a completa não arrancou');
  const res = readdirSync(join(r.d, '.forge', 'resultados')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(r.d, '.forge', 'resultados', f), 'utf8')));
  assert.deepEqual([...new Set(res.flatMap((x) => x.unidades.map((u) => u.suite)))].sort(), ['lenta', 'lenta2'], 'a rapida (fora da seleção) não correu');
}));

test('um --continuar que pede MENOS do que o motor corre (o check-ticket a ligar-se a um motor da completa) continua a ligar-se: só uma seleção que o motor não cobre sai com 2', limpo(() => {
  const r = repo({ presas: true }); // R10: a mesma corrida do critério 1 (o --continuar espera 3 com o motor vivo)
  try {
    estado(r.ex('--todas'), 3);
    const b = r.ex('--continuar', '--suites', 'lenta2');
    assert.equal(b.status, 3, saida(b));
    assert.doesNotMatch(saida(b), /outra seleção/);
  } finally { r.solta(); }
  esperaFim(r);
}));
