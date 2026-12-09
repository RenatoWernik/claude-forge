// P15 (porta do entrega-e2e-591 do ADS e das partes «entrega: ci_run» e «exigeEntregaE2E» do testes-ci-632): a entrega do implementador traz o campo E2E (specs
// afetados corridos, lista e contagens, ou «nao_aplicavel» com motivo); sem ele, a junção ticket → lote recusa (saída 2). A forma (pasta, specs, apoios, o que o
// E2E exercita, relativo_a) vem da secção entrega_e2e do forge.config.json; aqui a do projeto sintético (web/ = o front-end, api/ = o backend que o E2E conduz).
// Casos de origem do ADS: só scripts sem registo, uma página nova sem E2E, E2E de sucesso só com mocks. Nunca Playwright, banco nem rede; o gh é falso.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ErroConfig, validarConfig } from '../config.mjs';
import * as entrega from '../motor/entrega-e2e.mjs';
import { exigeEntregaE2E as exigeDoMv, regrasDe } from '../motor/merge-verificado.mjs';

const { especsAfetadas, forma, problemasDeEntrega } = entrega;
const SECAO = {
  ligado: true, pasta: 'entregas', relativo_a: 'web/', specs: ['web/e2e/**/*.spec.ts'], apoios: ['web/e2e/**/*.ts', 'web/e2e-support/**/*.ts'],
  exercita: ['web/app/**', 'web/components/**', 'web/lib/**', 'web/scripts/**', 'web/*.config.*', 'web/package.json', 'web/package-lock.json', 'web/tsconfig*.json', 'api/app/**', 'api/migrations/**'],
};
const config = (secao = SECAO) => ({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', entrega_e2e: secao });
const F = forma(validarConfig(config()).entrega_e2e);
// o pré-check do merge verificado do Forge (os guardas ticket → lote e a junção da principal), com o seam real
const exigeEntregaE2E = (raiz, o, main = 'main', deps = {}) => exigeDoMv(raiz, o, { ...regrasDe(validarConfig(config())), MAIN: main }, { entrega, ...deps });

const FE = 'web/';
const ARVORE = {
  [`${FE}e2e/pacote.spec.ts`]: "import { entrar } from '../e2e-support/sessao';\n",
  [`${FE}e2e/outro.spec.ts`]: "import { menu } from '../e2e-support/menu';\n",
  [`${FE}e2e/sozinho.spec.ts`]: "import { test } from '@playwright/test';\n",
  [`${FE}e2e-support/sessao.ts`]: "import { base } from './base';\nexport const entrar = base;\n",
  [`${FE}e2e-support/base.ts`]: 'export const base = 1;\n',
  [`${FE}e2e-support/menu.ts`]: 'export const menu = 1;\n',
  [`${FE}app/pacote/page.tsx`]: 'export default function P() { return null; }\n',
  'api/app/x.py': 'x = 1\n',
  'scripts/y.mjs': 'export const y = 1;\n',
  'forge.config.json': JSON.stringify(config()),
};
const reg = (e2e, n = 591) => JSON.stringify({ ticket: n, e2e });
const corrido = (spec, passou = 3, falhou = 0) => ({ spec, passou, falhou });

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'entrega-e2e-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  for (const [f, t] of Object.entries(ARVORE)) escreve(f, t);
  g('add', '.'); g('commit', '-q', '-m', 'base'); g('branch', 'lote-x'); g('checkout', '-q', '-b', 'fix-591');
  return { d, g, ticket: (ficheiros) => { for (const [f, t] of Object.entries(ficheiros)) escreve(f, t); g('add', '.'); g('commit', '-q', '-m', 'ticket'); }, limpa: () => rmSync(d, { recursive: true, force: true }) };
}
const corre = (r) => exigeEntregaE2E(r.d, { origem: 'fix-591', destino: 'lote-x' });

// ---- o gerador de specs afetados (oráculo: o diff do ticket → os specs que ele pode partir) ----
const lista = Object.keys(ARVORE).filter(F.eTs);
const ler = (f) => ARVORE[f] ?? null;
test('specs afetados: o spec tocado e os specs que importam, direta ou transitivamente, um apoio tocado', () => {
  assert.deepEqual(especsAfetadas([`${FE}e2e/sozinho.spec.ts`], { lista, ler, F }), [`${FE}e2e/sozinho.spec.ts`]);
  assert.deepEqual(especsAfetadas([`${FE}e2e-support/menu.ts`], { lista, ler, F }), [`${FE}e2e/outro.spec.ts`]);
  assert.deepEqual(especsAfetadas([`${FE}e2e-support/base.ts`], { lista, ler, F }), [`${FE}e2e/pacote.spec.ts`], 'apoio que um apoio importa: transitivo');
  assert.deepEqual(especsAfetadas(['api/app/x.py', `${FE}app/pacote/page.tsx`], { lista, ler, F }), [], 'páginas e backend não mapeiam para specs');
});

// ---- os casos de origem, por git ----
test('#549 (só scripts, sem registo): recusa; com «nao_aplicavel» e motivo: aceita', () => {
  const r = repo();
  try {
    r.ticket({ 'scripts/y.mjs': 'export const y = 2;\n' });
    assert.throws(() => corre(r), /entrega E2E \(#591\)[\s\S]*falta o registo de entrega/);
    r.ticket({ 'entregas/591.json': reg({ nao_aplicavel: 'só scripts de plataforma, sem front-end nem specs' }) });
    assert.doesNotThrow(() => corre(r));
    r.ticket({ 'entregas/591.json': reg({ nao_aplicavel: 'curto' }) });
    assert.throws(() => corre(r), /precisa de um motivo/);
  } finally { r.limpa(); }
});

test('#588 («Gerar pacote» no front-end sem E2E): «nao_aplicavel» recusado; os specs corridos aceitos', () => {
  const r = repo();
  try {
    r.ticket({ [`${FE}app/pacote/page.tsx`]: 'export default function P() { return 1; }\n', 'entregas/591.json': reg({ nao_aplicavel: 'a mudança é só de texto, sem E2E' }) });
    assert.throws(() => corre(r), /toca no que o E2E exercita/);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/pacote.spec.ts')] }) });
    assert.doesNotThrow(() => corre(r));
    r.ticket({ 'entregas/591.json': reg({ corridos: [] }) });
    assert.throws(() => corre(r), /lista não vazia/);
  } finally { r.limpa(); }
});

test('#576/#521 (E2E de sucesso com mocks): o spec tocado tem de estar corrido, verde e com testes passados', () => {
  const r = repo();
  try {
    r.ticket({ [`${FE}e2e/sozinho.spec.ts`]: "import { test } from '@playwright/test';\n// sucesso com mocks\n", 'entregas/591.json': reg({ nao_aplicavel: 'o spec é só de mocks, não corre' }) });
    assert.throws(() => corre(r), /specs do E2E que têm de ser corridos: .*sozinho\.spec\.ts/);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/outro.spec.ts')] }) });
    assert.throws(() => corre(r), /spec afetado pelo diff e não corrido: e2e\/sozinho\.spec\.ts/);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/sozinho.spec.ts', 2, 1)] }) });
    assert.throws(() => corre(r), /1 teste\(s\) vermelho/);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/sozinho.spec.ts', 0, 0)] }) });
    assert.throws(() => corre(r), /0 testes passados/);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/sozinho.spec.ts', 4, 0)] }) });
    assert.doesNotThrow(() => corre(r));
  } finally { r.limpa(); }
});

test('um apoio do E2E tocado leva os specs que o importam; um spec inexistente nos corridos não conta', () => {
  const r = repo();
  try {
    r.ticket({ [`${FE}e2e-support/base.ts`]: 'export const base = 2;\n', 'entregas/591.json': reg({ corridos: [corrido('e2e/inventado.spec.ts')] }) });
    assert.throws(() => corre(r), /não existe na árvore[\s\S]*não corrido: e2e\/pacote\.spec\.ts/);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('web/e2e/pacote.spec.ts')] }) });
    assert.doesNotThrow(() => corre(r), 'o caminho com o prefixo relativo_a (web/) também vale');
  } finally { r.limpa(); }
});

test('um registo ilegível, sem o campo, ou com os dois campos, recusa; dois registos recusam', () => {
  const r = repo();
  try {
    r.ticket({ 'entregas/591.json': '{ não é json' });
    assert.throws(() => corre(r), /não é JSON legível/);
    r.ticket({ 'entregas/591.json': JSON.stringify({ ticket: 591 }) });
    assert.throws(() => corre(r), /exatamente um de/);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/pacote.spec.ts')], nao_aplicavel: 'os dois, o que não vale' }) });
    assert.throws(() => corre(r), /exatamente um de/);
    r.ticket({ 'entregas/591.json': reg({ nao_aplicavel: 'só scripts, nenhum front-end tocado' }), 'entregas/592.json': reg({ nao_aplicavel: 'outro ticket qualquer' }) });
    assert.throws(() => corre(r), /há 2 registos/);
  } finally { r.limpa(); }
});

test('só ticket → lote com a checagem ligada (no ticket ou no destino): principal → lote, lote → lote, ticket → principal e desligado nos dois lados não se verificam', () => {
  const r = repo();
  try {
    r.ticket({ 'scripts/y.mjs': 'export const y = 3;\n' });
    assert.throws(() => corre(r));
    assert.doesNotThrow(() => exigeEntregaE2E(r.d, { origem: 'main', destino: 'lote-x' }));
    assert.doesNotThrow(() => exigeEntregaE2E(r.d, { origem: 'lote-x', destino: 'lote-y' }));
    assert.doesNotThrow(() => exigeEntregaE2E(r.d, { origem: 'fix-591', destino: 'main' }));
    const desligado = JSON.stringify(config({ ...SECAO, ligado: false }));
    r.ticket({ 'forge.config.json': desligado });
    assert.throws(() => corre(r), 'ligado só no destino ainda exige');
    r.g('checkout', '-q', 'lote-x'); r.ticket({ 'forge.config.json': desligado }); r.g('checkout', '-q', 'fix-591');
    assert.doesNotThrow(() => corre(r), 'desligado no ticket e no destino (um lote anterior ao P15, ou um projeto sem E2E)');
    r.ticket({ 'forge.config.json': JSON.stringify(config()) });
    assert.throws(() => corre(r), 'ligado só no ticket também exige');
  } finally { r.limpa(); }
});

// #460/#591: a junção da main num lote (main → lote, pelo ramo `junta-*`) não é um ticket: os commits que a origem traz a mais são os da main (já verificados lá) e o merge que os junta.
// Caso de origem de 07/12: junta-velocidade-2 (lote-velocidade + main) recusada com «há 2 registos de entrega no diff», os dos tickets da main.
const pagina = (n) => `export default function P() { return ${n}; }\n`;
function juncao(r, { extra } = {}) {
  r.g('checkout', '-q', 'main');
  r.ticket({ [`${FE}app/pacote/page.tsx`]: pagina(1), 'entregas/a.json': reg({ nao_aplicavel: 'tocou só no scripts' }, 1), 'entregas/b.json': reg({ nao_aplicavel: 'tocou só no scripts' }, 2) });
  r.g('checkout', '-q', 'lote-x'); r.ticket({ 'scripts/y.mjs': 'export const y = 9;\n' });
  r.g('checkout', '-q', '-b', 'junta-x'); r.g('merge', '-q', '--no-ff', '-m', 'merge: main em lote-x', 'main');
  if (extra) { r.ticket(extra); }
}
const junta = (r) => exigeEntregaE2E(r.d, { origem: 'junta-x', destino: 'lote-x' }, 'main');

test('#460 junção da main: só commits da main mais o merge que os junta → sem registo de entrega; um commit próprio por cima, ou um merge de outro ramo, recusa', () => {
  let r = repo();
  try { juncao(r); assert.doesNotThrow(() => junta(r)); } finally { r.limpa(); }
  r = repo();
  try { juncao(r, { extra: { [`${FE}app/pacote/page.tsx`]: pagina(2) } }); assert.throws(() => junta(r), /registos|falta o registo/); } finally { r.limpa(); }
  r = repo();
  try { // um merge de um ramo que não é a main
    r.g('checkout', '-q', 'lote-x'); r.g('checkout', '-q', '-b', 'outro'); r.ticket({ [`${FE}app/pacote/page.tsx`]: pagina(3) });
    r.g('checkout', '-q', 'lote-x'); r.g('checkout', '-q', '-b', 'junta-x'); r.g('merge', '-q', '--no-ff', '-m', 'merge: outro', 'outro');
    assert.throws(() => junta(r), /falta o registo/);
  } finally { r.limpa(); }
});

test('um ramo que não existe é «não correu», nunca «sem problemas»', () => {
  const r = repo();
  try { assert.throws(() => exigeEntregaE2E(r.d, { origem: 'nao-existe', destino: 'lote-x' }), /não consegui ler o diff/); } finally { r.limpa(); }
});

test('problemasDeEntrega devolve as falhas todas de uma vez (não só a primeira)', () => {
  const fx = [`${FE}e2e/sozinho.spec.ts`, 'entregas/591.json'];
  const lerR = (f) => (f === 'entregas/591.json' ? reg({ corridos: [corrido('e2e/sozinho.spec.ts', 1, 2), corrido('e2e/nada.spec.ts')] }) : ler(f));
  const p = problemasDeEntrega(fx, { lista, ler: lerR, F });
  assert.equal(p.length, 2, p.join('\n'));
});

// #618: o que conta como «toca o que o E2E vê»: a config e as dependências do front-end, e o backend que o E2E conduz (entrega_e2e.exercita); os casos de origem #576 e #588 do ADS mudaram só o backend
test('#618: config e dependências do front-end e o backend que o E2E conduz (entrega_e2e.exercita) recusam «nao_aplicavel»; scripts do repositório e backend fora da lista não', () => {
  const nao = reg({ nao_aplicavel: 'sem efeito no que o E2E vê, só uma constante' });
  for (const f of [`${FE}next.config.ts`, `${FE}package.json`, `${FE}package-lock.json`, `${FE}playwright.config.ts`, `${FE}tsconfig.json`, `${FE}scripts/build.mjs`]) {
    const r = repo();
    try {
      r.ticket({ [f]: '// mudou\n', 'entregas/591.json': nao });
      assert.throws(() => corre(r), /toca no que o E2E exercita/, f);
    } finally { r.limpa(); }
  }
  for (const f of ['api/app/x.py', 'api/app/adapters/web/biblioteca.py', 'api/migrations/versions/0001.py']) { // #576 e #588 do ADS: só o backend que o E2E conduz
    const r = repo();
    try {
      r.ticket({ [f]: 'x = 2\n', 'entregas/591.json': nao });
      assert.throws(() => corre(r), /toca no que o E2E exercita/, f);
      r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/pacote.spec.ts')] }) });
      assert.doesNotThrow(() => corre(r), 'com um spec corrido passa');
    } finally { r.limpa(); }
  }
  const r = repo();
  try { // o que o E2E não vê continua «nao_aplicavel»: scripts do repositório, testes do backend, e um backend sem a lista (um lote anterior)
    r.ticket({ 'scripts/y.mjs': 'export const y = 4;\n', 'api/tests/test_x.py': 'def test_x():\n    assert 1\n', 'entregas/591.json': nao });
    assert.doesNotThrow(() => corre(r));
  } finally { r.limpa(); }
  const semBackend = forma({ ...F.cfg, exercita: F.cfg.exercita.filter((g) => !g.startsWith('api/')) });
  assert.deepEqual(problemasDeEntrega(['api/app/x.py', 'entregas/591.json'], { lista, ler: (f) => (f.endsWith('591.json') ? nao : ler(f)), F: semBackend }), [], 'sem o backend em exercita, o backend não conta');
});

// ---- o registo aceita `ci_run` como prova do E2E (#632 do ADS); o run é o do runDeCi genérico (P13c): { sha, conclusao, jobs: [{ nome, conclusao, alvos }] } ----
const ARVORE_E = { [`${FE}e2e/x.spec.ts`]: '// x\n', [`${FE}e2e/y.spec.ts`]: '// y\n', [`${FE}app/p/page.tsx`]: 'export default 1;\n' };
const listaE = Object.keys(ARVORE_E);
let REGISTO_ATUAL = '';
const lerE = (f) => (f.startsWith('entregas/') ? REGISTO_ATUAL : ARVORE_E[f] ?? null);
const registo = (corridos) => { REGISTO_ATUAL = JSON.stringify({ ticket: 632, e2e: { corridos } }); };
const verifica = (ficheiros, deps) => problemasDeEntrega(['entregas/632.json', ...ficheiros], { lista: listaE, ler: lerE, F, ...deps });
const job = (alvos, conclusao = 'success', nome = 'alvos-e2e') => ({ nome, conclusao, alvos });
const RUN_BOM = { sha: 'a'.repeat(40), conclusao: 'success', jobs: [job(['api/tests/test_a.py'], 'success', 'alvos-pytest'), job([`${FE}e2e/x.spec.ts`])] };

test('entrega: ci_run válido (o run existe, o job que correu o spec passou, nada do E2E mudou desde o run) vale como prova do spec afetado', () => {
  registo([{ spec: 'e2e/x.spec.ts', passou: 3, falhou: 0, ci_run: 88 }]);
  const chamadas = [];
  const deps = { ciRun: (id) => { chamadas.push(id); return RUN_BOM; }, desdeRun: () => ['entregas/632.json', 'scripts/y.mjs'] };
  assert.deepEqual(verifica([`${FE}e2e/x.spec.ts`], deps), []);
  assert.deepEqual(chamadas, [88]);
  assert.deepEqual(verifica([`${FE}e2e/x.spec.ts`], { ...deps, ciRun: () => ({ ...RUN_BOM, conclusao: 'failure' }) }), [], 'conta o job do spec, não o run inteiro');
});

test('entrega: ci_run recusado: não existe, o job não passou, não correu o spec, o log não se leu, não é antepassado, ou o código do E2E mudou depois do run; sem como verificar também', () => {
  registo([{ spec: 'e2e/x.spec.ts', passou: 3, falhou: 0, ci_run: 88 }]);
  const alt = { desdeRun: () => [] };
  const um = (deps, re) => assert.match(verifica([`${FE}e2e/x.spec.ts`], { ...alt, ...deps }).join('\n'), re);
  um({ ciRun: () => null }, /ci_run 88: o run não existe/);
  um({ ciRun: () => ({ ...RUN_BOM, jobs: [job([`${FE}e2e/x.spec.ts`], 'failure')] }) }, /ci_run 88: o job alvos-e2e não passou \(failure\)/);
  um({ ciRun: () => ({ ...RUN_BOM, jobs: [job([`${FE}e2e/x.spec.ts`], null)] }) }, /ci_run 88: o job alvos-e2e não passou \(sem conclusão\)/);
  um({ ciRun: () => ({ ...RUN_BOM, jobs: [] }) }, /ci_run 88: o run não correu o spec e2e\/x\.spec\.ts \(correu: nenhum\)/);
  um({ ciRun: () => ({ ...RUN_BOM, jobs: [job([`${FE}e2e/y.spec.ts`])] }) }, /ci_run 88: o run não correu o spec e2e\/x\.spec\.ts \(correu: e2e\/y\.spec\.ts\)/);
  um({ ciRun: () => ({ ...RUN_BOM, jobs: [job(null)] }) }, /ci_run 88: não consegui verificar o run \(o log de alvos-e2e não se leu\)/); // falha fechada
  um({ ciRun: () => ({ ...RUN_BOM, jobs: [job([`${FE}e2e/x.spec.ts::um teste`])] }) }, /ci_run 88: o run correu só parte do spec \(e2e\/x\.spec\.ts::um teste\)/); // um ::<id> não prova o spec inteiro
  um({ ciRun: () => RUN_BOM, desdeRun: () => null }, /ci_run 88: o commit do run \(aaaaaaa\) não é antepassado/);
  um({ ciRun: () => RUN_BOM, desdeRun: () => [`${FE}app/p/page.tsx`] }, /o código do E2E mudou depois do run 88[\s\S]*web\/app\/p\/page\.tsx/);
  um({ ciRun: () => RUN_BOM, desdeRun: () => [`${FE}e2e/x.spec.ts`] }, /o código do E2E mudou depois do run 88/);
  um({}, /ci_run 88: não consegui verificar/);
  registo([{ spec: 'e2e/x.spec.ts', passou: 3, falhou: 0, ci_run: 'abc' }]);
  um({ ciRun: () => RUN_BOM }, /"ci_run" tem de ser o id \(inteiro\)/);
});

test('entrega: sem ci_run tudo se mantém (o registo local de sempre); ci_run não dispensa os inteiros passou/falhou nem o spec afetado', () => {
  registo([{ spec: 'e2e/x.spec.ts', passou: 3, falhou: 0 }]);
  assert.deepEqual(verifica([`${FE}e2e/x.spec.ts`], {}), []);
  registo([{ spec: 'e2e/y.spec.ts', passou: 3, falhou: 0, ci_run: 88 }]);
  assert.match(verifica([`${FE}e2e/x.spec.ts`], { ciRun: () => RUN_BOM, desdeRun: () => [] }).join('\n'), /spec afetado pelo diff e não corrido: e2e\/x\.spec\.ts/);
});

test('merge verificado (o seam real): o ticket com ci_run passa com um run bom (o gh falso dá o run e o log com forge-alvos) e é recusado com um job que não passou; com o código do E2E alterado depois do run também', () => {
  const r = repo();
  try {
    r.ticket({ [`${FE}e2e/x.spec.ts`]: '// novo teste\n' });
    const sha = r.g('rev-parse', 'HEAD').stdout.trim();
    r.ticket({ 'entregas/632.json': JSON.stringify({ ticket: 632, e2e: { corridos: [{ spec: 'e2e/x.spec.ts', passou: 3, falhou: 0, ci_run: 88 }] } }) });
    const gh = (conclusao, alvos = `${FE}e2e/x.spec.ts`) => (args) => (args[0] === 'run'
      ? { status: 0, stdout: JSON.stringify({ headSha: sha, conclusion: conclusao, jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: conclusao }] }) }
      : { status: 0, stdout: `2026-12-09T10:00:00.0000000Z forge-alvos: ${alvos}\n2026-12-09T10:00:01.0000000Z + npx playwright test e2e/x.spec.ts\n` });
    const corre = (deps) => exigeEntregaE2E(r.d, { origem: 'fix-591', destino: 'lote-x' }, 'main', deps);
    assert.doesNotThrow(() => corre({ gh: gh('success') }));
    assert.throws(() => corre({ gh: gh('failure') }), /ci_run 88: o job alvos-e2e não passou \(failure\)/);
    assert.throws(() => corre({ gh: gh('success', `${FE}e2e/y.spec.ts`) }), /o run não correu o spec e2e\/x\.spec\.ts/);
    r.ticket({ [`${FE}e2e/x.spec.ts`]: '// mudou depois do run\n' });
    assert.throws(() => corre({ gh: gh('success') }), /o código do E2E mudou depois do run 88/);
  } finally { r.limpa(); }
});

test('esquema: entrega_e2e desligada por omissão, com os padrões; pasta absoluta, «..» ou com glob e relativo_a sem a barra final recusados com a correção', () => {
  const base = { versao: 1, projeto: { nome: 't' }, perfil_stack: 't' };
  assert.deepEqual(validarConfig(base).entrega_e2e, { ligado: false, pasta: 'entregas', specs: [], apoios: [], exercita: [], relativo_a: '' });
  for (const entrega_e2e of [{ pasta: '/x' }, { pasta: '../x' }, { pasta: 'e/*' }, { relativo_a: 'web' }, { relativo_a: '/web/' }, { specs: [''] }, { ligado: 'sim' }, { outro: 1 }]) {
    assert.throws(() => validarConfig({ ...base, entrega_e2e }), (e) => e instanceof ErroConfig && /entrega_e2e/.test(e.message), JSON.stringify(entrega_e2e));
  }
});

test('um ticket não afrouxa a própria checagem: com o destino ligado, esvaziar specs/apoios/exercita ou mudar a pasta no forge.config.json do ticket não dispensa o spec que ele toca', () => {
  const r = repo();
  try {
    const frouxa = JSON.stringify(config({ ...SECAO, specs: [], apoios: [], exercita: [], pasta: 'outra' }));
    r.ticket({ 'forge.config.json': frouxa, [`${FE}e2e/sozinho.spec.ts`]: '// mudou\n', 'outra/591.json': reg({ nao_aplicavel: 'nada que o E2E veja aqui, juro' }) });
    assert.throws(() => corre(r), /falta o registo de entrega entregas\/<ticket>\.json/, 'a pasta é a do destino');
    r.ticket({ 'entregas/591.json': reg({ nao_aplicavel: 'nada que o E2E veja aqui, juro' }) });
    assert.throws(() => corre(r), /specs do E2E que têm de ser corridos: e2e\/sozinho\.spec\.ts/, 'os specs do destino continuam a contar');
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido('e2e/sozinho.spec.ts')] }) });
    assert.doesNotThrow(() => corre(r));
  } finally { r.limpa(); }
});