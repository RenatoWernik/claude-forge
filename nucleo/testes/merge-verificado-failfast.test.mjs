// P10b critério 1 (porta do merge-verificado-failfast-548.test.mjs do projeto anterior, #548 A2): fail-fast no merge verificado local com a ordem do histórico
// (mv-historico.mjs). Repositório sintético com o layout instalado (apoio/mv-repo.mjs) e o executor real sobre três suítes de node --test; o que se falsifica
// é só «a 1.ª volta do executor corre a 1.ª suíte da ordem e diz 3» (o `executar` injetado), por isso nenhum teste depende de tempos: «a sb nunca correu» é
// um facto da construção, não uma corrida. Para a junção parar «a meio» sem relógios: as suítes sb e sc esperam por um portão (ficheiro MV_GATE) antes de
// escreverem a marca, por isso nunca acabam enquanto o portão estiver fechado e a unidade em curso só termina se o motor a matar.
// Oráculo do «Reprova» do P10b (o fail-fast nunca muda o veredito): o último teste corre cada classe (NOVA, pré-existente, CARGA, verde) com e sem
// --sem-fail-fast e compara a saída e as falhas classificadas da prova gravada. Do projeto anterior mudou só o layout (web/lib, forge/suites.json).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { executa } from '../motor/executor.mjs';
import { MANIFESTO as BASE, emProcesso, repo as repoMv } from './apoio/mv-repo.mjs';

const suite = (nome, ficheiro) => ({ ...BASE.suites[0], nome, comando: ['node', '--test', '--test-reporter=tap', `web/lib/${ficheiro}`] });
const MANIFESTO = { ...BASE, suites: [suite('sa', 'a.test.mjs'), suite('sb', 'b.test.mjs'), suite('sc', 'c.test.mjs')] };
// o teste da `a` só falha na JUNÇÃO (x.mjs e y.mjs juntos): passa no destino (só x) e passa isolado... se não houver x e y; é a NOVA FALHA típica de uma integração
const testeA = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { appendFileSync, existsSync } from 'node:fs';\nimport { dirname, join } from 'node:path';\nimport { fileURLToPath } from 'node:url';\nconst lib = dirname(fileURLToPath(import.meta.url));\n`
  + `test('a', () => { appendFileSync(process.env.MV_MARCA, 'a\\n'); assert.ok(!(existsSync(join(lib, 'x.mjs')) && existsSync(join(lib, 'y.mjs'))), 'x e y juntos'); });\n`;
const teste = (nome) => `import test from 'node:test';\nimport { appendFileSync } from 'node:fs';\ntest('${nome}', () => { appendFileSync(process.env.MV_MARCA, '${nome}\\n'); });\n`;
const testeGate = (nome) => `import test from 'node:test';\nimport { appendFileSync, existsSync } from 'node:fs';\ntest('${nome}', async () => { for (let i = 0; !existsSync(process.env.MV_GATE) && i < 300; i++) await new Promise((r) => setTimeout(r, 100)); appendFileSync(process.env.MV_MARCA, '${nome}\\n'); });\n`;
const testeFalha = (nome) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { appendFileSync } from 'node:fs';\ntest('${nome}', () => { appendFileSync(process.env.MV_MARCA, '${nome}\\n'); assert.fail('sempre vermelho'); });\n`;

function repo({ a = testeA } = {}) {
  const r = repoMv({ manifesto: MANIFESTO });
  const marca = join(mkdtempSync(join(tmpdir(), 'mv-ff-marca-')), 'marca.txt'), gate = join(dirname(marca), 'gate');
  r.escreve('web/lib/a.test.mjs', a);
  r.escreve('web/lib/b.test.mjs', testeGate('b'));
  r.escreve('web/lib/c.test.mjs', testeGate('c'));
  r.g('add', '.'); r.g('commit', '-q', '-m', 'suítes a, b e c');
  r.ramo('lado-a', () => r.escreve('web/lib/x.mjs', 'export const x = 1;\n'));
  r.ramo('lado-b', () => r.escreve('web/lib/y.mjs', 'export const y = 1;\n'));
  const pasta = join(r.d, '.forge', 'merge-verificado'), limpa = r.limpa;
  return { ...r, marca, gate, abre: () => writeFileSync(gate, ''), ran: () => (existsSync(marca) ? readFileSync(marca, 'utf8').split('\n').filter(Boolean) : []),
    prova: () => readdirSync(pasta).filter((n) => /^[0-9a-f]+-[0-9a-f]+\.json$/.test(n)).sort().map((n) => JSON.parse(readFileSync(join(pasta, n), 'utf8'))),
    ultima: () => readdirSync(join(pasta, 'ultima')).map((n) => JSON.parse(readFileSync(join(pasta, 'ultima', n), 'utf8'))),
    historico: (id, quando, o) => { mkdirSync(pasta, { recursive: true }); writeFileSync(join(pasta, `${id}.json`), JSON.stringify({ suites: ['sa', 'sb', 'sc'], falhas: o.nova.map((s) => ({ id: `${s}::t`, suite: s, classe: 'nova' })), codigo: 1, quando })); },
    limpa: () => { limpa(); rmSync(dirname(marca), { recursive: true, force: true }); } };
}
async function chama(r, args, { executar = executa, isolar } = {}) {
  const antes = { m: process.env.MV_MARCA, g: process.env.MV_GATE };
  Object.assign(process.env, { MV_MARCA: r.marca, MV_GATE: r.gate });
  try { return await emProcesso(r, ['lado-b', 'lado-a', ...args], { executar, ...(isolar ? { isolar } : {}) }); }
  finally { for (const [k, v] of [['MV_MARCA', antes.m], ['MV_GATE', antes.g]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
// Em volta do executor real: as voltas da junção são curtas (2 s) e o portão só abre depois de o vigia ter mandado parar o motor e o laço o ter retomado (--continuar depois de --parar):
// uma paragem confirmada como NOVA nunca o abre, por isso a sb e a sc nunca chegam a escrever a marca.
const comPortao = (r, visto = []) => { let parou = false; return async (argv, o) => {
  visto.push(argv);
  if (argv.includes('--parar')) parou = true;
  if (parou && argv.includes('--continuar')) r.abre();
  const a = [...argv];
  if (a.includes('--ordem') && a.includes('--orcamento')) a[a.indexOf('--orcamento') + 1] = '2';
  return executa(a, o);
}; };

test('#548 critérios 3 e 4: o histórico põe a suíte que mais falhou primeiro; a 1.ª NOVA confirmada (reprodução no destino + isolado 3×) pára a junção: REPROVADO, as outras suítes nunca correm', async () => {
  const r = repo();
  try {
    r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sa'] });
    const visto = [], { codigo, texto } = await chama(r, [], { executar: comPortao(r, visto) });
    assert.equal(codigo, 1, texto);
    assert.match(visto.find((a) => a.includes('--ordem')).join(' '), /--ordem sa,sb,sc/, `a ordem vem do histórico (sa tem NOVA)`);
    assert.match(texto, /FAIL-FAST/);
    assert.match(texto, /NOVA FALHA sa::a/);
    assert.match(texto, /REPROVADO/);
    assert.doesNotMatch(texto, /VERDE/);
    assert.deepEqual(r.ran().filter((x) => x !== 'a'), [], 'sb e sc nunca correram');
    const p = r.prova().at(-1);
    assert.equal(p.codigo, 1);
    assert.deepEqual(p.nao_corridas?.sort(), ['sb', 'sc'], 'a prova diz o que não correu (o histórico só conta as suítes que correram)');
    assert.equal(p.parado?.suite, 'sa');
    // #478: a corrida parada nunca vale como «completa» para as que não correram: as suítes por correr voltam a entrar na re-corrida seguinte
    assert.deepEqual(r.ultima().at(-1).vermelhas.sort(), ['sa', 'sb', 'sc']);
  } finally { r.limpa(); }
});

test('#548: a ordem vem do histórico, não do manifesto: com a NOVA na sc, a sc corre primeiro', async () => {
  const r = repo({ a: teste('a') });
  try {
    r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sc'] });
    r.abre();
    const visto = [], { codigo, texto } = await chama(r, [], { executar: comPortao(r, visto) });
    assert.equal(codigo, 0, texto);
    assert.match(texto, /ORDEM \(#548.*\): sc, /);
    assert.match(visto.find((a) => a.includes('--ordem')).join(' '), /--ordem sc,/);
  } finally { r.limpa(); }
});

test('#548 critério 5 e #478: depois da paragem e de uma correção, a nova chamada corre as suítes que ficaram por correr (nada fica verde sem correr)', async () => {
  const r = repo();
  try {
    r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sa'] });
    assert.equal((await chama(r, [], { executar: comPortao(r) })).codigo, 1);
    r.g('checkout', '-q', 'lado-b'); r.escreve('web/lib/a.test.mjs', teste('a')); r.g('add', '.'); r.g('commit', '-q', '-m', 'corrige a');
    r.abre();
    const antes = r.ran().length, { codigo, texto } = await chama(r, []);
    assert.equal(codigo, 0, texto);
    assert.deepEqual(r.ran().slice(antes).sort(), ['a', 'b', 'c'], `as três correm: a sb e a sc nunca tinham corrido (${r.ran()})`);
  } finally { r.limpa(); }
});

test('#548 critério 4: um vermelho que também está no destino (pré-existente reproduzido) NÃO pára a junção: a corrida segue até ao fim e fica VERDE, sem reproduzir duas vezes', async () => {
  const r = repo({ a: testeFalha('a') });
  try {
    r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sa'] });
    const { codigo, texto } = await chama(r, [], { executar: comPortao(r) });
    assert.equal(codigo, 0, texto);
    assert.match(texto, /PRÉ-EXISTENTE sa::a/);
    assert.doesNotMatch(texto, /FAIL-FAST/);
    assert.deepEqual(r.ran().sort(), ['a', 'a', 'b', 'c'], 'a: uma vez na junção e uma no destino (a classificação feita a meio não se repete no fim); b e c correram');
  } finally { r.limpa(); }
});

test('F1 #548: um vermelho persistente na sequência original pára a junção, mesmo com 3/3 isolado', async () => {
  const r = repo();
  try {
    r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sa'] });
    const { codigo, texto } = await chama(r, [], { executar: comPortao(r), isolar: async () => true });
    assert.equal(codigo, 1, texto);
    assert.match(texto, /NOVA FALHA sa::a/);
    assert.match(texto, /FAIL-FAST/);
    assert.ok(!r.ran().includes('b') && !r.ran().includes('c'));
  } finally { r.limpa(); }
});

test('#548: --sem-fail-fast mantém a corrida completa (todas as NOVA FALHA à vista) e a ordem pelo histórico', async () => {
  const r = repo();
  try {
    r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sa'] });
    r.abre(); // sem vigia a chamada espera pelo motor todo: o portão tem de estar aberto
    const { codigo, texto } = await chama(r, ['--sem-fail-fast']);
    assert.equal(codigo, 1, texto);
    assert.doesNotMatch(texto, /FAIL-FAST/);
    assert.ok(['a', 'b', 'c'].every((n) => r.ran().includes(n)), 'tudo correu');
  } finally { r.limpa(); }
});

test('#548: sem nenhum vermelho a corrida é a de sempre (VERDE) e o histórico não muda o veredito', async () => {
  const r = repo({ a: teste('a') });
  try {
    r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sb'] });
    r.abre();
    const { codigo, texto } = await chama(r, []);
    assert.equal(codigo, 0, texto);
    assert.match(texto, /VERDE/);
    assert.deepEqual(r.ran().sort(), ['a', 'b', 'c']);
  } finally { r.limpa(); }
});

// Reprova do P10b: o fail-fast nunca muda o veredito de uma prova. Cada classe corre em dois repositórios iguais, com fail-fast e com --sem-fail-fast;
// a saída e as falhas classificadas da prova gravada (id e classe) têm de ser as mesmas.
const CLASSES = [
  ['NOVA', testeA, {}, 1],
  ['pré-existente', testeFalha('a'), {}, 0],
  ['F1 isolado verde, conjunto vermelho', testeA, { isolar: async () => true }, 1],
  ['verde', teste('a'), {}, 0],
];
for (const [classe, a, extra, esperado] of CLASSES) {
  test(`oráculo do Reprova (${classe}): o veredito e as falhas da prova são os mesmos com e sem --sem-fail-fast`, async () => {
    const vereditos = [];
    for (const comFailFast of [true, false]) {
      const r = repo({ a });
      try {
        r.historico('h1', '2026-12-01T00:00:00Z', { nova: ['sa'] });
        if (!comFailFast || classe === 'verde') r.abre(); // sem vigia nada abre o portão; no verde o vigia nunca pára o motor
        const { codigo, texto } = await chama(r, comFailFast ? [] : ['--sem-fail-fast'], { ...(comFailFast ? { executar: comPortao(r) } : {}), ...extra });
        const p = r.prova().at(-1);
        vereditos.push({ codigo, falhas: p.falhas.map((f) => `${f.id}:${f.classe}`).sort(), texto });
      } finally { r.limpa(); }
    }
    const [ff, tudo] = vereditos;
    assert.equal(ff.codigo, esperado, ff.texto);
    assert.equal(tudo.codigo, ff.codigo, `com fail-fast ${ff.codigo}, sem ${tudo.codigo}\n${tudo.texto}`);
    assert.deepEqual(tudo.falhas, ff.falhas);
  });
}
