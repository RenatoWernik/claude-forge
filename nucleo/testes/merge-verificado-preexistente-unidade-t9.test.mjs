// T9 · o PRÉ-EXISTENTE por reprodução no destino compara-se na unidade, não só pelo id.
// Caso de origem (achado F9 da crítica 2 do T6, anterior ao T6): numa suíte `node-test` cada ficheiro (e cada bloco) é uma unidade, mas o id de um teste é
// `<suíte>::<título>`, sem o ficheiro. O merge verificado dava um vermelho como PRÉ-EXISTENTE quando o destino tinha vermelho um teste com a mesma chave
// (suíte, id). Com «carga» já vermelho no destino em z2.test.mjs e um «carga» NOVO, que falha sempre, em a1.test.mjs, saíam dois PRÉ-EXISTENTE, a junção
// saía 0 e, com --aplicar, o destino avançava.
// Classe de entradas: suítes em que a unidade não é a suíte inteira (um ficheiro, um bloco) com o mesmo id vermelho na junção numa unidade e no destino
// noutra.
// Regra: um vermelho só é PRÉ-EXISTENTE por reprodução quando o destino tem vermelho o mesmo id NA MESMA unidade (suíte, ficheiro, bloco). O mesmo id
// noutra unidade é outro vermelho. A lista de falhas conhecidas continua a valer pelo id, com ou sem unidade.
// Oráculo fechado: uma linha por combinação «unidade do vermelho novo × unidade do vermelho do destino» (P1 a P4 do ticket), com os controlos (P2, P3, P5)
// ao lado. A linha PRÉ-EXISTENTE da saída não diz a unidade: os vereditos por unidade leem-se da prova (.forge/merge-verificado/<id>.json).
// Repositório sintético (apoio/mv-repo.mjs), o executor e o git reais.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { executa } from '../motor/executor.mjs';
import { reproduzNoDestino } from '../motor/merge-verificado.mjs';
import { LISTA, MANIFESTO, emProcesso, entradaDaLista, lista, repo } from './apoio/mv-repo.mjs';

const SUITE = { nome: 'unit', tipo: 'node-test', grupo: 'frontend', ficheiros: ['web/lib/*.test.mjs'] };
const NODE_TEST = { ...MANIFESTO, suites: [SUITE] };
const CABECA = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync, writeFileSync } from 'node:fs';\n";
// um «carga» que falha sempre; a mensagem diz o ficheiro, para a prova mostrar de que unidade veio o log
const falha = (onde, titulo = 'carga') => `${CABECA}test('${titulo}', () => assert.fail('falha sempre em ${onde}'));\n`;
const passa = (titulo) => `${CABECA}test('${titulo}', () => assert.ok(true));\n`;
// o mesmo, dentro de um grupo (`describe`): o id passa a `<suíte>::grupo > carga`
const emGrupo = (onde) => `import { describe, test } from 'node:test';\nimport assert from 'node:assert/strict';\ndescribe('grupo', () => { test('carga', () => assert.fail('falha sempre em ${onde}')); });\n`;
const fora = (r, nome) => join(r.d, nome).replace(/\\/g, '/'); // fora da worktree da junção: a reposição da árvore limpa não lhe toca
const u = (nome) => `web/lib/${nome}.test.mjs`;

// `destino` escreve o lado-a e `origem` o lado-b (a partir da base, ou do lado-a com `deDestino`, para a origem poder mexer num ficheiro que só o destino
// tem). Devolve o código, o texto, se o destino avançou e os vereditos da prova, cada um com a unidade e com o log que o prova.
async function junta({ destino, origem, deDestino = false, manifesto = NODE_TEST, args = ['--sem-fail-fast'], opcoes = () => ({}) }) {
  const r = repo({ manifesto });
  try {
    r.ramo('lado-a', () => destino(r));
    r.ramo('lado-b', () => origem(r), deDestino ? 'lado-a' : 'base');
    const antes = r.g('rev-parse', 'lado-a');
    const o = await emProcesso(r, ['lado-b', 'lado-a', '--aplicar', ...args], opcoes(r));
    const pasta = join(r.d, '.forge', 'merge-verificado');
    const provas = (existsSync(pasta) ? readdirSync(pasta) : []).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(readFileSync(join(pasta, n), 'utf8'))).filter((p) => Array.isArray(p.falhas));
    assert.equal(provas.length, 1, `uma prova por corrida\n${o.texto}`);
    const falhas = provas[0].falhas.map((f) => ({ classe: f.classe, id: f.id, unidade: f.unidade ?? null, prova: f.prova ?? null, log: f.log ? readFileSync(join(pasta, f.log), 'utf8') : null }));
    return { ...o, falhas, mudou: r.g('rev-parse', 'lado-a') !== antes };
  } finally { r.limpa(); }
}
// os vereditos da prova, «<classe> <id> @ <unidade>», por ordem estável
const vereditos = (o) => o.falhas.map((f) => `${f.classe} ${f.id} @ ${f.unidade}`).sort();
// as linhas «<classe> <id> (<suíte>, <unidade>)» de um id, só até ao parêntese que fecha (o resto é a explicação)
const linhasDe = (o, classe, id = 'unit::carga') => o.texto.split('\n').filter((l) => l.startsWith(`${classe} ${id} (`)).map((l) => l.slice(0, l.indexOf(')') + 1));
const reprovou = (o) => { assert.equal(o.codigo, 1, `a junção ficou verde com um vermelho novo dado como pré-existente\n${o.texto}`); assert.equal(o.mudou, false, `o destino avançou\n${o.texto}`); };
const passou = (o) => { assert.equal(o.codigo, 0, `recusa falsa: um pré-existente legítimo reprovou a junção\n${o.texto}`); assert.equal(o.mudou, true, `com --aplicar e sem nada novo, o destino avança\n${o.texto}`); };

// ---------- P1: o cenário da reprodução de origem, com os argumentos dela ----------
test('T9 P1: o destino tem «carga» vermelho em z2 e a origem traz um «carga» NOVO, que falha sempre, em a1 → NOVA FALHA na unidade de a1, saída 1, destino inalterado', async () => {
  const o = await junta({ destino: (r) => r.escreve(u('z2'), falha('z2')), origem: (r) => r.escreve(u('a1'), falha('a1')), args: [] });
  reprovou(o);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), ['NOVA FALHA unit::carga (unit, web/lib/a1.test.mjs)'], `a NOVA FALHA é uma só e diz a unidade em que o teste falhou\n${o.texto}`);
  assert.deepEqual(o.falhas.filter((f) => f.classe === 'pre-existente' && f.unidade !== u('z2')), [], `só o vermelho de z2 pode ser pré-existente\n${o.texto}`);
});

// ---------- P2 e P3: os controlos (o pré-existente legítimo continua pré-existente) ----------
test('T9 P2, controlo: o mesmo teste, na mesma unidade, vermelho no destino e na junção → PRÉ-EXISTENTE, saída 0', async () => {
  const o = await junta({ destino: (r) => r.escreve(u('z2'), falha('z2')), origem: (r) => r.escreve('web/lib/n.txt', 'b\n') });
  passou(o);
  assert.deepEqual(vereditos(o), [`pre-existente unit::carga @ ${u('z2')}`], o.texto);
  assert.equal(o.falhas[0].prova, 'reproduzida no destino');
  assert.match(o.falhas[0].log, /falha sempre em z2/);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), [], o.texto);
});

const DOIS_NO_DESTINO = { destino: (r) => { r.escreve(u('a1'), falha('a1')); r.escreve(u('z2'), falha('z2')); }, origem: (r) => r.escreve('web/lib/n.txt', 'b\n') };
test('T9 P3, controlo: o mesmo título vermelho em dois ficheiros, os dois já vermelhos no destino → os dois PRÉ-EXISTENTE, saída 0', async () => {
  const o = await junta(DOIS_NO_DESTINO);
  passou(o);
  assert.deepEqual(vereditos(o), [`pre-existente unit::carga @ ${u('a1')}`, `pre-existente unit::carga @ ${u('z2')}`], o.texto);
  assert.match(o.texto, /^merge-verificado: VERDE \(2 vermelho\(s\) pré-existente\(s\)\)/m);
});

test('T9 P3: a prova de cada PRÉ-EXISTENTE é o log da unidade dele no destino, não o de outra unidade com o mesmo id', async () => {
  const o = await junta(DOIS_NO_DESTINO);
  for (const n of ['a1', 'z2']) {
    const f = o.falhas.find((x) => x.unidade === u(n));
    assert.ok(f?.log.includes(`falha sempre em ${n}`), `o log do pré-existente de ${n} não é o da unidade dele:\n${f?.log}`);
    assert.ok(!f.log.includes(`falha sempre em ${n === 'a1' ? 'z2' : 'a1'}`), `o log do pré-existente de ${n} é o da outra unidade:\n${f.log}`);
  }
});

// ---------- P4: as variantes da classe ----------
test('T9 P4, três ficheiros: «carga» vermelho no destino em a1 e em z2, e um «carga» NOVO em m5 → NOVA FALHA em m5, os outros dois PRÉ-EXISTENTE, saída 1', async () => {
  const o = await junta({ destino: (r) => { r.escreve(u('a1'), falha('a1')); r.escreve(u('z2'), falha('z2')); }, origem: (r) => r.escreve(u('m5'), falha('m5')) });
  reprovou(o);
  assert.deepEqual(vereditos(o), [`nova unit::carga @ ${u('m5')}`, `pre-existente unit::carga @ ${u('a1')}`, `pre-existente unit::carga @ ${u('z2')}`], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), ['NOVA FALHA unit::carga (unit, web/lib/m5.test.mjs)'], o.texto);
});

test('T9 P4, id com grupo (`describe`): «grupo > carga» vermelho no destino em z2 e NOVO em a1 → NOVA FALHA em a1, saída 1', async () => {
  const o = await junta({ destino: (r) => r.escreve(u('z2'), emGrupo('z2')), origem: (r) => r.escreve(u('a1'), emGrupo('a1')) });
  reprovou(o);
  assert.deepEqual(vereditos(o), [`nova unit::grupo > carga @ ${u('a1')}`, `pre-existente unit::grupo > carga @ ${u('z2')}`], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA', 'unit::grupo > carga'), ['NOVA FALHA unit::grupo > carga (unit, web/lib/a1.test.mjs)'], o.texto);
});

test('T9 P4, ordem inversa: «carga» vermelho no destino no primeiro ficheiro (a1) e NOVO no último (z2) → NOVA FALHA em z2, saída 1', async () => {
  const o = await junta({ destino: (r) => r.escreve(u('a1'), falha('a1')), origem: (r) => r.escreve(u('z2'), falha('z2')) });
  reprovou(o);
  assert.deepEqual(vereditos(o), [`nova unit::carga @ ${u('z2')}`, `pre-existente unit::carga @ ${u('a1')}`], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), ['NOVA FALHA unit::carga (unit, web/lib/z2.test.mjs)'], o.texto);
});

// o «carga» de z2 está vermelho no destino; a origem tira-o de z2 (o ficheiro fica com outro teste, verde) e traz um «carga» que falha sempre em a1.
// Na junção o único vermelho é o de a1, e no destino não há nenhum vermelho nessa unidade.
test('T9 P4, o teste antigo deixou de existir no ficheiro dele: «carga» sai de z2 e aparece, a falhar sempre, em a1 → NOVA FALHA em a1, saída 1', async () => {
  const o = await junta({ deDestino: true, destino: (r) => r.escreve(u('z2'), falha('z2')), origem: (r) => { r.escreve(u('z2'), passa('outro')); r.escreve(u('a1'), falha('a1')); } });
  reprovou(o);
  assert.deepEqual(vereditos(o), [`nova unit::carga @ ${u('a1')}`], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), ['NOVA FALHA unit::carga (unit, web/lib/a1.test.mjs)'], o.texto);
});

// a dimensão do bloco: o mesmo ficheiro em duas unidades. No destino «carga x» falha no bloco «carga» (corre sozinho, sem o «prepara x») e passa no bloco
// «x». A origem muda o «prepara x», e na junção «carga x» falha nos dois blocos: o do bloco «x» é novo.
test('T9 P4, dois blocos do mesmo ficheiro: «carga x» vermelho no destino no bloco «carga» e NOVO no bloco «x» → NOVA FALHA no bloco «x», saída 1', async () => {
  const comBlocos = { ...MANIFESTO, suites: [{ ...SUITE, blocos: { [u('t2')]: ['x', 'carga'] } }] };
  const corpo = (valor) => `${CABECA}let estado = 'original';\ntest('prepara x', () => { estado = '${valor}'; });\ntest('carga x', () => assert.equal(estado, 'pronto'));\n`;
  const o = await junta({ deDestino: true, manifesto: comBlocos, destino: (r) => r.escreve(u('t2'), corpo('pronto')), origem: (r) => r.escreve(u('t2'), corpo('outro')) });
  reprovou(o);
  assert.deepEqual(vereditos(o), [`nova unit::carga x @ ${u('t2')} [x]`, `pre-existente unit::carga x @ ${u('t2')} [carga]`], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA', 'unit::carga x'), ['NOVA FALHA unit::carga x (unit, web/lib/t2.test.mjs [x])'], o.texto);
});

// ---------- o mesmo id noutra unidade é outro vermelho também para a CARGA ----------
// O «carga» novo de a1 é um flaky de carga (falha só na 1.ª vez que corre). O vermelho de z2 no destino é de outra unidade: não o torna pré-existente,
// e também não o impede de ser avaliado como CARGA na unidade dele.
test('T9, um «carga» NOVO em a1 que é flaky de carga, com «carga» vermelho no destino em z2 → CARGA em a1 e PRÉ-EXISTENTE em z2, saída 0', async () => {
  const o = await junta({ destino: (r) => r.escreve(u('z2'), falha('z2')),
    origem: (r) => r.escreve(u('a1'), `${CABECA}test('carga', () => { if (!existsSync('${fora(r, 'marca-a')}')) { writeFileSync('${fora(r, 'marca-a')}', ''); assert.fail('só na 1.ª corrida'); } });\n`) });
  passou(o);
  assert.deepEqual(vereditos(o), [`carga unit::carga @ ${u('a1')}`, `pre-existente unit::carga @ ${u('z2')}`], o.texto);
  assert.deepEqual(linhasDe(o, 'CARGA'), ['CARGA unit::carga (unit, web/lib/a1.test.mjs)'], o.texto);
});

// ---------- o caminho do vigia (fail-fast): as duas unidades chegam à classificação em chamadas diferentes ----------
// Como no merge-verificado-carga-mesmo-id-t6: as voltas da junção são curtas (2 s) e o portão só abre depois de o vigia ter mandado parar o motor e o laço
// o ter retomado. O «carga» de z2 espera pelo portão, por isso o de a1 (já vermelho no destino) é classificado ANTES de o de z2 acabar.
test('T9, caminho do vigia: o «carga» de a1 é confirmado PRÉ-EXISTENTE a meio da junção; o de z2, NOVO, acaba depois e é comparado na unidade dele → NOVA FALHA, saída 1', async () => {
  const visto = { paragens: 0 };
  const comPortao = (abre) => { let parou = false; return async (argv, op) => {
    if (argv.includes('--parar')) { parou = true; visto.paragens++; }
    if (parou && argv.includes('--continuar')) abre();
    const a = [...argv];
    if (a.includes('--orcamento')) a[a.indexOf('--orcamento') + 1] = '2';
    return executa(a, op);
  }; };
  const o = await junta({ args: [], destino: (r) => r.escreve(u('a1'), falha('a1')),
    origem: (r) => r.escreve(u('z2'), `${CABECA}test('carga', async () => { for (let i = 0; !existsSync('${fora(r, 'portao')}') && i < 300; i++) await new Promise((ok) => setTimeout(ok, 100)); assert.fail('falha sempre em z2'); });\n`),
    opcoes: (r) => ({ executar: comPortao(() => r.escreve('portao', '')) }) });
  // sem esta paragem as duas unidades chegavam juntas à classificação e o teste não exercitava o caminho do vigia
  assert.ok(visto.paragens >= 1, `o vigia não parou o motor a meio da junção\n${o.texto}`);
  reprovou(o);
  assert.deepEqual(vereditos(o), [`nova unit::carga @ ${u('z2')}`, `pre-existente unit::carga @ ${u('a1')}`], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), ['NOVA FALHA unit::carga (unit, web/lib/z2.test.mjs)'], o.texto);
});

// ---------- P5: a lista de falhas conhecidas vale pelo id, com ou sem unidade ----------
test('T9 P5: com `unit::carga` na lista do destino, o «carga» NOVO de a1 é PRÉ-EXISTENTE pela lista, como o de z2 (a lista não tem unidade), saída 0', async () => {
  const o = await junta({ destino: (r) => { r.escreve(u('z2'), falha('z2')); r.escreve(LISTA, lista(entradaDaLista('unit::carga'))); }, origem: (r) => r.escreve(u('a1'), falha('a1')) });
  passou(o);
  assert.deepEqual(o.falhas.map((f) => [f.classe, f.id, f.prova]), [['pre-existente', 'unit::carga', 'lista'], ['pre-existente', 'unit::carga', 'lista']], o.texto);
  assert.equal(o.texto.split('\n').filter((l) => l.startsWith('PRÉ-EXISTENTE unit::carga (forge/falhas-conhecidas.json: #999')).length, 2, o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), [], o.texto);
});

// ---------- a comparação, diretamente: a tabela «unidade do vermelho da junção × unidade do vermelho do destino» ----------
// as unidades com a forma que o vermelhos() lhes dá: `rotulo` só quando a unidade não é a suíte inteira (uma suíte `node-test`, com o ficheiro lido)
const parte = (ficheiro, bloco = null) => ({ ficheiro, bloco, rotulo: `${ficheiro}${bloco ? ` [${bloco}]` : ''}` });
const INTEIRAS = { 'suíte `comando` no executor': { ficheiro: 'comando-unit', bloco: null, rotulo: null }, 'job da CI ou complemento (sem ficheiro)': { ficheiro: undefined, bloco: undefined, rotulo: null }, 'sem unidade': undefined };
const P = { id: 'unit::carga', suite: 'unit' }, vermelho = (unidade, texto = 'not ok 1 - carga') => ({ suite: 'unit', ids: ['unit::carga'], texto, unidade });

test('T9: reproduzNoDestino só casa o mesmo id na mesma unidade (ficheiro e bloco) quando os dois lados têm unidade', () => {
  const linhas = [ // [unidade na junção, unidade no destino, reproduz?]
    [parte('a1'), parte('a1'), true], [parte('a1'), parte('z2'), false], [parte('z2'), parte('a1'), false],
    [parte('t2', 'x'), parte('t2', 'x'), true], [parte('t2', 'x'), parte('t2', 'carga'), false], [parte('t2', 'x'), parte('t2'), false], [parte('t2'), parte('t2', 'x'), false],
    [parte('a1', 'x'), parte('z2', 'x'), false],
  ];
  for (const [j, d, esperado] of linhas) assert.equal(!!reproduzNoDestino(P, [vermelho(d)], j), esperado, `junção ${j.rotulo} × destino ${d.rotulo}`);
});

test('T9: entre vários vermelhos do destino com o mesmo id, reproduzNoDestino devolve o da MESMA unidade, e só com prova (texto não vazio)', () => {
  const no = [vermelho(parte('a1'), 'log de a1'), vermelho(parte('m5'), '  \n'), vermelho(parte('z2'), 'log de z2')];
  assert.equal(reproduzNoDestino(P, no, parte('z2'))?.texto, 'log de z2');
  assert.equal(reproduzNoDestino(P, no, parte('a1'))?.texto, 'log de a1');
  assert.ok(!reproduzNoDestino(P, no, parte('m5')), 'a prova vazia da própria unidade não reproduz, mesmo com prova noutra unidade');
  assert.ok(!reproduzNoDestino(P, no, parte('b3')), 'uma unidade que o destino não tem vermelha');
  assert.ok(!reproduzNoDestino({ ...P, suite: 'outra' }, no, parte('a1')), 'outra suíte');
  assert.ok(!reproduzNoDestino({ id: 'unidade:unit', suite: 'unit' }, [{ ...vermelho(parte('a1')), ids: ['unidade:unit'] }], parte('a1')), 'um id ao nível da unidade nunca se reproduz');
});

// P6: quando a unidade é a suíte inteira num dos lados (suíte `comando`, job da CI, complemento) não há ficheiro para comparar e vale o id, como antes
for (const [nome, inteira] of Object.entries(INTEIRAS)) {
  test(`T9 P6: unidade que é a suíte inteira (${nome}) → a comparação é pelo id, como antes`, () => {
    assert.ok(reproduzNoDestino(P, [vermelho(inteira)], inteira), 'suíte inteira nos dois lados');
    assert.ok(reproduzNoDestino(P, [vermelho(parte('z2'))], inteira), 'suíte inteira na junção, unidade no destino');
    assert.ok(reproduzNoDestino(P, [vermelho(inteira)], parte('a1')), 'unidade na junção, suíte inteira no destino');
    assert.ok(!reproduzNoDestino(P, [vermelho(inteira, '')], inteira), 'sem prova não reproduz');
    assert.ok(!reproduzNoDestino({ ...P, id: 'unit::outro' }, [vermelho(inteira)], inteira), 'outro id');
  });
}
