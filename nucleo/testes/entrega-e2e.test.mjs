// P15 (porta do entrega-e2e-591 do projeto anterior e das partes «entrega: ci_run» e «exigeEntregaE2E» do testes-ci-632): a entrega do implementador traz o campo E2E (specs
// afetados corridos, lista e contagens, ou «nao_aplicavel» com motivo); sem ele, a junção ticket → lote recusa (saída 2). A forma (pasta, specs, apoios, o que o
// E2E exercita, relativo_a) vem da secção entrega_e2e do forge.config.json; aqui a do projeto sintético (web/ = o front-end, api/ = o backend que o E2E conduz).
// Casos de origem do projeto anterior: só scripts sem registo, uma página nova sem E2E, E2E de sucesso só com mocks. Nunca Playwright, banco nem rede; o gh é falso.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ErroConfig, validarConfig } from '../config.mjs';
import * as entrega from '../motor/entrega-e2e.mjs';
import { exigeEntregaE2E as exigeDoMv, regrasDe } from '../motor/merge-verificado.mjs';
import { gerar } from '../motor/prova-e2e.mjs';

const { especsAfetadas, forma, problemasDeEntrega } = entrega;
const SECAO = {
  cobertura: [{ caminhos: ['web/app/pacote/**', 'api/app/**', 'api/migrations/**'], spec: 'web/e2e/pacote.spec.ts' }],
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
const corrido = (spec, passou = 3, falhou = 0) => ({ spec, passou, falhou, ci_run: 88 });

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'entrega-e2e-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  for (const [f, t] of Object.entries(ARVORE)) escreve(f, t);
  g('add', '.'); g('commit', '-q', '-m', 'base'); g('branch', 'lote-x'); g('checkout', '-q', '-b', 'fix-591');
  return { d, g, ticket: (ficheiros) => { for (const [f, t] of Object.entries(ficheiros)) escreve(f, t); g('add', '.'); g('commit', '-q', '-m', 'ticket'); }, limpa: () => rmSync(d, { recursive: true, force: true }) };
}
// O caso positivo precisa de uma fonte de prova. Simular o log do run na ponta do ticket.
const corre = (r) => exigeEntregaE2E(r.d, { origem: 'fix-591', destino: 'lote-x' }, 'main', {
  gh: (args) => args[0] === 'run'
    ? { status: 0, stdout: JSON.stringify({ headSha: r.g('rev-parse', 'fix-591').stdout.trim(), conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
    : { status: 0, stdout: 'forge-alvos: web/e2e/pacote.spec.ts web/e2e/sozinho.spec.ts web/e2e/outro.spec.ts\n' },
});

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

// #618: o que conta como «toca o que o E2E vê»: a config e as dependências do front-end, e o backend que o E2E conduz (entrega_e2e.exercita); os casos de origem #576 e #588 do projeto anterior mudaram só o backend
test('#618: config e dependências do front-end e o backend que o E2E conduz (entrega_e2e.exercita) recusam «nao_aplicavel»; scripts do repositório e backend fora da lista não', () => {
  const nao = reg({ nao_aplicavel: 'sem efeito no que o E2E vê, só uma constante' });
  for (const f of [`${FE}next.config.ts`, `${FE}package.json`, `${FE}package-lock.json`, `${FE}playwright.config.ts`, `${FE}tsconfig.json`, `${FE}scripts/build.mjs`]) {
    const r = repo();
    try {
      r.ticket({ [f]: '// mudou\n', 'entregas/591.json': nao });
      assert.throws(() => corre(r), /toca no que o E2E exercita/, f);
    } finally { r.limpa(); }
  }
  for (const f of ['api/app/x.py', 'api/app/adapters/web/biblioteca.py', 'api/migrations/versions/0001.py']) { // #576 e #588 do projeto anterior: só o backend que o E2E conduz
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
  const semBackend = forma({ ...F.cfg, cobertura: [], exercita: F.cfg.exercita.filter((g) => !g.startsWith('api/')) });
  assert.deepEqual(problemasDeEntrega(['api/app/x.py', 'entregas/591.json'], { lista, ler: (f) => (f.endsWith('591.json') ? nao : ler(f)), F: semBackend }), [], 'sem o backend em exercita, o backend não conta');
});

// ---- o registo aceita `ci_run` como prova do E2E (#632 do projeto anterior); o run é o do runDeCi genérico (P13c): { sha, conclusao, jobs: [{ nome, conclusao, alvos }] } ----
const ARVORE_E = { [`${FE}e2e/x.spec.ts`]: '// x\n', [`${FE}e2e/y.spec.ts`]: '// y\n', [`${FE}app/p/page.tsx`]: 'export default 1;\n' };
const listaE = Object.keys(ARVORE_E);
let REGISTO_ATUAL = '';
const lerE = (f) => (f.startsWith('entregas/') ? REGISTO_ATUAL : ARVORE_E[f] ?? null);
const registo = (corridos) => { REGISTO_ATUAL = JSON.stringify({ ticket: 632, e2e: { corridos } }); };
const verifica = (ficheiros, deps) => problemasDeEntrega(['entregas/632.json', ...ficheiros], { lista: listaE, ler: lerE, F, ...deps });
const job = (alvos, conclusao = 'success', nome = 'alvos-e2e') => ({ nome, conclusao, alvos });
const RUN_BOM = { sha: 'a'.repeat(40), conclusao: 'success', jobs: [job(['api/tests/test_a.py'], 'success', 'alvos-pytest'), job([`${FE}e2e/x.spec.ts`])] };

test('F1: checkout requer o próprio spec, login não prova checkout. Sem mapa exige a suíte ampla. Caminho mapeado nunca é neutro', () => {
  const codigo = 'web/app/checkout.ts', login = 'web/e2e/login.spec.ts', compra = 'web/e2e/checkout.spec.ts';
  const cobertura = [{ caminhos: [codigo], spec: compra }];
  const deps = { lista: [compra, login], ciRun: () => ({ ...RUN_BOM, jobs: [job([login, compra])] }), desdeRun: () => [] };
  const prova = (corridos, cfg, extra) => {
    registo(corridos);
    return verifica([codigo], { ...deps, F: forma({ ...F.cfg, cobertura, ...cfg }), ...extra });
  };
  assert.match(prova([corrido(login)]).join('\n'), /checkout.spec/);
  assert.deepEqual(prova([corrido(compra)]), []);
  assert.match(prova([corrido(compra)], {}, { desdeRun: () => ['outra/dependencia'] }).join('\n'), /mudou depois/);
  assert.match(prova([corrido(compra)], { cobertura: [] }).join('\n'), /login.spec/);
  assert.deepEqual(prova([corrido(compra), corrido(login)], { cobertura: [] }), []);
  assert.match(prova([corrido(login)], { exercita: [] }).join('\n'), /checkout.spec/);
  const nao = reg({ nao_aplicavel: 'sem efeito na ação' });
  assert.match(verifica([codigo], { ...deps, F: forma({ ...F.cfg, cobertura, exercita: [] }), ler: () => nao }).join('\n'), /recusado/);
});

test('F7: remover o spec de checkout não torna suficiente o de login, mesmo sem mapa ou com ficheiros ocultos', () => {
  const codigo = 'web/app/.interno/checkout', login = 'web/e2e/login.spec.ts', anterior = 'web/e2e/.interno/checkout.spec.ts';
  const novo = 'web/e2e/.novo/compra.spec.ts';
  const alvo = (ficheiros, specs, cfg, corridos) => {
    registo(corridos);
    return verifica(ficheiros, {
      lista: specs, F: forma({ ...F.cfg, cobertura: [], ...cfg }),
      ciRun: () => ({ ...RUN_BOM, jobs: [job(specs)] }), desdeRun: () => [],
    });
  };
  assert.match(alvo([codigo, anterior], [login], {}, [corrido(login)]).join('\n'), /spec removido/);
  assert.match(alvo([anterior], [login], {}, [corrido(login)]).join('\n'), /spec removido/);
  const cfg = { cobertura: [{ caminhos: ['web/app/**'], spec: anterior }] };
  assert.match(alvo([codigo], [login, anterior], cfg, [corrido(login)]).join('\n'), /checkout.spec/);
  assert.deepEqual(alvo([codigo], [login, anterior], cfg, [corrido(anterior)]), []);
  const troca = { ...cfg, substituicoes: [{ anterior, novo }] };
  assert.match(alvo([codigo, anterior, novo], [login, novo], troca, [corrido(login)]).join('\n'), /compra.spec/);
  assert.deepEqual(alvo([codigo, anterior, novo], [login, novo], troca, [corrido(novo)]), []);
  assert.match(alvo([codigo, anterior, novo], [login, novo], cfg, [corrido(novo)]).join('\n'), /spec removido/);
});

test('F7: renomeação no Git exige substituição já configurada no destino e prova do novo spec', () => {
  const r = repo();
  try {
    const anterior = 'web/e2e/sozinho.spec.ts', novo = 'web/e2e/renomeado.spec.ts';
    const cfg = JSON.stringify(config({ ...SECAO, substituicoes: [{ anterior, novo }] }));
    r.ticket({ 'forge.config.json': cfg });
    r.g('branch', 'lote-autorizado');
    assert.equal(r.g('mv', anterior, novo).status, 0);
    r.ticket({ 'entregas/591.json': reg({ corridos: [corrido(novo)] }) });
    const sha = r.g('rev-parse', 'HEAD').stdout.trim();
    const deps = { gh: (args) => args[0] === 'run'
      ? { status: 0, stdout: JSON.stringify({ headSha: sha, jobs: [{ databaseId: 7, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
      : { status: 0, stdout: 'forge-alvos: ' + novo + '\n' } };
    const validar = (destino) => exigeEntregaE2E(r.d, { origem: 'fix-591', destino }, 'main', deps);
    assert.throws(() => validar('lote-x'), /spec removido/, 'o próprio ticket não aprova a remoção');
    assert.doesNotThrow(() => validar('lote-autorizado'));
  } finally { r.limpa(); }
});

test('F1: ticket direto para a principal também exige E2E e rejeita contagens autodeclaradas', () => {
  const r = repo();
  try {
    r.ticket({ 'web/app/pacote/page.tsx': 'alteração', 'entregas/591.json': reg({ corridos: [{ spec: 'e2e/pacote.spec.ts', passou: 1, falhou: 0 }] }) });
    const R = regrasDe(validarConfig({ ...config(), modo: 'direto' }));
    assert.throws(() => exigeDoMv(r.d, { origem: 'fix-591', destino: 'main' }, R, { entrega }), /prova local/);
    assert.throws(() => corre(r), /prova local/);
  } finally { r.limpa(); }
});

// Ensaio de estoque: os testes do implementador e o código concordavam na precedência errada.
test('migração: a regra do destino recusa os campos antigos quando os dois formatos coexistem', async () => {
  const r = repo();
  try {
    const spec = 'web/e2e/estoque.spec.mjs';
    const suite = 'estoque';
    const cfg = config({ ...SECAO, specs: ['web/e2e/**/*.spec.mjs'], cobertura: [{ caminhos: ['web/app/**'], spec, suite }] });
    const manifesto = {
      versao: 1, paralelo: 1, vagas_globais: 1, carga_sensivel: 1, orcamento_s: 120,
      suites: [{ nome: suite, tipo: 'comando', grupo: 'frontend', formato: 'tap', limite_s: 30,
        comando: ['node', '--test', '--test-reporter=tap', spec] }],
    };
    const modulo = 'web/app/entrada.mjs';
    r.ticket({
      'forge.config.json': JSON.stringify(cfg),
      'forge/suites.json': JSON.stringify(manifesto),
      '.gitignore': '.forge/\n',
      [spec]: [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { ler } from '../app/entrada.mjs';",
        "test('sku e quantidade têm prioridade', () => {",
        "  const ambos = { id: 'A', q: 9, sku: 'B', quantidade: '-3' };",
        "  assert.deepEqual(ler(ambos), { id: 'B', q: -3 });",
        "  assert.deepEqual(ler({ id: 'A', q: 9 }), { id: 'A', q: 9 });",
        "});",
      ].join('\n'),
    });
    assert.equal(r.g('branch', 'lote-estoque').status, 0);
    r.ticket({ [modulo]: 'export const ler = x => ({ id: x.id ?? x.sku, q: Number(x.q ?? x.quantidade) });\n' });
    await assert.rejects(gerar(r.d, '591', [suite]), /executor 1\)/);
    assert.throws(() => readFileSync(join(r.d, 'entregas/591.json')), { code: 'ENOENT' });
    r.ticket({ [modulo]: 'export const ler = x => ({ id: x.sku ?? x.id, q: Number(x.quantidade ?? x.q) });\n' });
    await gerar(r.d, '591', [suite]);
    r.ticket({});
    assert.doesNotThrow(() => exigeEntregaE2E(r.d, { origem: 'fix-591', destino: 'lote-estoque' }));
  } finally { r.limpa(); }
});

test('F1: executor local gera a prova da versão exercitada, contagem adulterada e mudança posterior do código invalidam-na', async () => {
  const r = repo();
  try {
    const spec = 'web/e2e/checkout.spec.mjs', suite = 'checkout';
    const cfg = config({ ...SECAO, specs: ['web/e2e/**/*.spec.mjs'], cobertura: [{ caminhos: ['web/app/**'], spec, suite }] });
    const manifesto = { versao: 1, paralelo: 1, vagas_globais: 1, carga_sensivel: 1, orcamento_s: 120,
      suites: [{ nome: suite, tipo: 'comando', grupo: 'frontend', formato: 'tap', limite_s: 30, comando: ['node', '--test', '--test-reporter=tap', spec] }] };
    r.ticket({ 'forge.config.json': JSON.stringify(cfg), 'forge/suites.json': JSON.stringify(manifesto), '.gitignore': '.forge/\n',
      [spec]: "import test from 'node:test';test('checkout',()=>{});\n", 'web/app/checkout.mjs': 'export default 1;\n' });
    r.g('branch', 'lote-local');
    r.ticket({ 'web/app/checkout.mjs': 'export default 2;\n' });
    const ficheiro = await gerar(r.d, '591', [suite]);
    const dados = JSON.parse(readFileSync(ficheiro, 'utf8'));
    const verificaLocal = () => exigeEntregaE2E(r.d, { origem: 'fix-591', destino: 'lote-local' });
    r.ticket({});
    assert.doesNotThrow(verificaLocal);
    dados.e2e.corridos[0].passou = 2;
    r.ticket({ 'entregas/591.json': JSON.stringify(dados) });
    assert.throws(verificaLocal, /prova local/);
    dados.e2e.corridos[0].passou = 1;
    r.ticket({ 'entregas/591.json': JSON.stringify(dados), 'web/app/checkout.mjs': 'export default 3;\n' });
    assert.throws(verificaLocal, /prova local/);
  } finally { r.limpa(); }
});

test('entrega: ci_run válido (o run existe, o job que correu o spec passou, nada do E2E mudou desde o run) vale como prova do spec afetado', () => {
  registo([{ spec: 'e2e/x.spec.ts', passou: 3, falhou: 0, ci_run: 88 }]);
  const chamadas = [];
  const deps = { ciRun: (id) => { chamadas.push(id); return RUN_BOM; }, desdeRun: () => ['entregas/632.json'] };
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

test('F1: sem ci_run as contagens autodeclaradas não provam a execução; ci_run não dispensa o spec afetado', () => {
  registo([{ spec: 'e2e/x.spec.ts', passou: 3, falhou: 0 }]);
  assert.match(verifica([`${FE}e2e/x.spec.ts`], {}).join('\n'), /prova local/);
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

// ---- T5, critério V7 ----
// Caso de origem: revisão independente de 13/12 (achado A1; e2e-repro E1-prova-forjada). A prova local é um JSON em <git-common-dir>/forge/provas-e2e
// com o nome igual ao resumo do próprio texto: quem escreve na pasta gera um par (texto, id) válido sem correr spec nenhum. Num ficheiro coberto por
// um cenário crítico da política do destino isso deixa de bastar: exige-se um ci_run verificável. Fora deles a prova local continua a valer.
const CHECKOUT = 'web/e2e/checkout.spec.mjs', LOGIN = 'web/e2e/login.spec.mjs';
const SECAO_CRITICA = { ligado: true, pasta: 'entregas', specs: ['web/e2e/**/*.spec.mjs'], apoios: ['web/e2e/apoio/**'], exercita: ['web/app/**'],
  cobertura: [{ caminhos: ['web/app/checkout/**'], spec: CHECKOUT, suite: 'checkout' }, { caminhos: ['web/app/login/**'], spec: LOGIN, suite: 'login' }] };
function repoComPolitica() {
  const d = mkdtempSync(join(tmpdir(), 'entrega-e2e-critico-'));
  const g = (...a) => {
    const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (ficheiros) => {
    for (const [f, t] of Object.entries(ficheiros)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); }
    g('add', '-A'); g('commit', '-q', '-m', 'c');
    return g('rev-parse', 'HEAD');
  };
  g('init', '-q', '-b', 'main');
  commit({
    'forge.config.json': JSON.stringify(config(SECAO_CRITICA)),
    'forge.risco.json': JSON.stringify({ chave: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }),
      criticos: [{ cenario: 'finalizar compra e conferir o pedido', caminhos: ['web/app/checkout/**'] }] }),
    [CHECKOUT]: "import test from 'node:test';\ntest('checkout cobra', () => {});\n", [LOGIN]: "import test from 'node:test';\ntest('login', () => {});\n",
    'web/app/checkout/pagar.mjs': 'export const total = 10;\n', 'web/app/login/entrar.mjs': 'export const ok = 1;\n',
  });
  g('branch', 'lote-x'); g('checkout', '-q', '-b', 'fix-47');
  // a «prova» escrita à mão na pasta partilhada do git (o spec nunca correu); devolve o id que o registo de entrega cita
  const forja = (sha, spec, suite) => {
    const prova = JSON.stringify({ versao: 1, sha, corridos: [{ spec, suite, passou: 1, falhou: 0 }], manifesto: 'x', fim: '2026-12-13T10:00:00.000Z' });
    const id = createHash('sha256').update(prova).digest('hex'), pasta = join(d, '.git', 'forge', 'provas-e2e');
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, `${id}.json`), prova);
    return id;
  };
  return { d, g, commit, forja, limpa: () => rmSync(d, { recursive: true, force: true }) };
}
const registo47 = (spec, prova) => JSON.stringify({ ticket: 47, e2e: { corridos: [{ spec, passou: 1, falhou: 0, ...prova }] } });
const O47 = { origem: 'fix-47', destino: 'lote-x' };

test('T5 V7 (A1): uma prova local escrita à mão para um ficheiro de cenário crítico é recusada, e a recusa nomeia o spec', async () => {
  const r = repoComPolitica();
  try {
    const sha = r.commit({ 'web/app/checkout/pagar.mjs': 'export const total = 0; // defeito: o spec de checkout nunca correu\n' });
    r.commit({ 'entregas/47.json': registo47(CHECKOUT, { prova_local: r.forja(sha, CHECKOUT, 'checkout') }) });
    const p = await entrega.exige(r.d, O47);
    assert.ok(p.some((x) => x.includes(CHECKOUT)), `a prova forjada devia ser recusada para ${CHECKOUT}; a entrega disse: ${p.join(' | ') || 'em ordem (nenhum problema)'}`);
  } finally { r.limpa(); }
});

test('T5 V7 (controlo): fora de cenário crítico a mesma prova local continua aceite; no cenário crítico, um ci_run verificável é aceite', async () => {
  const fora = repoComPolitica();
  try {
    const sha = fora.commit({ 'web/app/login/entrar.mjs': 'export const ok = 2;\n' });
    fora.commit({ 'entregas/47.json': registo47(LOGIN, { prova_local: fora.forja(sha, LOGIN, 'login') }) });
    assert.deepEqual(await entrega.exige(fora.d, O47), []);
  } finally { fora.limpa(); }
  const critico = repoComPolitica();
  try {
    const sha = critico.commit({ 'web/app/checkout/pagar.mjs': 'export const total = 11;\n' });
    critico.commit({ 'entregas/47.json': registo47(CHECKOUT, { ci_run: 88 }) });
    const gh = (args) => (args[0] === 'run'
      ? { status: 0, stdout: JSON.stringify({ headSha: sha, conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
      : { status: 0, stdout: `forge-alvos: ${CHECKOUT}\n` });
    assert.deepEqual(await entrega.exige(critico.d, O47, { gh }), []);
  } finally { critico.limpa(); }
});
