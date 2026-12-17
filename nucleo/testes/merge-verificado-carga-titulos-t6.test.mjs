// T6, ronda 2 · a CARGA num `tap` com o comando em TEXTO não depende dos caracteres do título do teste.
// Caso de origem (reprovação K4 da crítica da ronda 1): o padrão do isolamento ia à letra, entre aspas, para a linha que o shell lê, e um título com «"»,
// «%», crase, «$», «\», «!» ou quebra de linha não era isolado. O flaky de carga «cobre 100% dos casos» saía NOVA FALHA, quando a resposta 4 do
// orquestrador manda este formato alcançar a CARGA (recusa falsa); com o comando em lista o mesmo título já era CARGA.
// Classe de entradas: títulos com caracteres que o cmd ou o sh interpretam dentro de aspas duplas, e por arrasto todos os que não são letras ou
// algarismos ASCII. Regra: padraoDoTitulo escreve um padrão que casa exatamente com o título e só leva à letra o que é seguro nos dois shells.
// A quebra de linha tem uma segunda causa, que não é do shell e vale também para o comando em lista: o TAP do node escreve um controlo (\n, \t, …) e
// uma barra invertida seguida dessa letra da mesma maneira, por isso o título lido do TAP traz «\n» à letra e o padrão antigo nunca achava o teste.
// O padrão aceita as duas origens.
// Oráculo fechado: o corpus abaixo (cada unidade UTF-16 de 0x00 a 0x7F dentro de um título, mais acentos, um emoji, separadores de linha Unicode,
// os controlos como o TAP os devolve e títulos compostos), com três propriedades por título: o alfabeto do padrão, a correspondência exata, e a ida
// e volta pelo shell real da plataforma.
// Depois, de ponta a ponta com o executor, o git e o isolamento reais: linha 2 da tabela de verdade (CARGA) para cada um dos sete caracteres, e a
// linha 1 (dependente de ordem → NOVA FALHA) para o padrão novo não absolver o que não deve.
// Fica de fora, por ser da leitura do TAP e não do shell (igual com o comando em lista, e anterior ao T6): um título com « > », que o id usa para separar
// os grupos, e um título com U+2028 ou U+2029, que o leitor do TAP não lê.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { comandoIsolado, isolarPadrao, padraoDoTitulo } from '../motor/merge-verificado.mjs';
import { MANIFESTO, emProcesso, repo } from './apoio/mv-repo.mjs';

// os sete caracteres da reprovação
const SETE = { 'aspas duplas': '"', 'percentagem': '%', 'crase': '`', 'cifrão': '$', 'barra invertida': '\\', 'exclamação': '!', 'quebra de linha': '\n' };
const COMPOSTOS = [
  'cobre 100% dos casos', '%PATH% e %OS%', 'diz "olá" entre aspas', 'usa `crases` e $(subcomando)', 'custa $5 e ${HOME}', 'pasta\\temp\\x\\', 'funciona!', '!HOME!',
  'duas\nlinhas', 'retorno\r\ne avanço', 'soma (1+1) dá 2. [caso a|b] ^x$ {2}*?', 'a & b < c > d ; e \'f\' #g ~h', 'çã 😀 «aspas» › seta', 'separador\u2028de linha', '', ' ', '-x', '/um/dois/',
];
// um controlo tal como o TAP do node o devolve: a barra invertida e a letra, à letra
const CONTROLOS = { b: '\b', f: '\f', t: '\t', n: '\n', r: '\r', v: '\v' };
const LIDOS_DO_TAP = [...Object.keys(CONTROLOS).map((l) => `a\\${l}b`), 'pasta\\temp\\new\\', 'a\\\\nb', '\\n', 'fim\\n'];
const CORPUS = [...Array.from({ length: 0x80 }, (_, i) => `a${String.fromCharCode(i)}b`), ...['é', 'ç', '«', '›', '\u2028', '\u2029', '\u00a0', '😀'].map((c) => `a${c}b`), ...LIDOS_DO_TAP, ...COMPOSTOS];
// letras e algarismos ASCII, espaço, «_», «-», `\uXXXX`, e a alternativa das duas origens de um controlo: `(?:\u005c<letra>|\u00XX)`
const ALFABETO = /^\^(?:[A-Za-z0-9 _-]|\\u[0-9a-f]{4}|\(\?:\\u005c[bftnrv]\|\\u00[0-9a-f]{2}\))*\$$/;

test('T6 títulos no shell, alfabeto: o padrão de qualquer título do corpus só leva letras e algarismos ASCII, espaço, «_», «-», `\\uXXXX` e a alternativa de um controlo; nenhum dos sete caracteres sobra', () => {
  for (const titulo of CORPUS) {
    const p = padraoDoTitulo(titulo);
    assert.match(p, ALFABETO, `título ${JSON.stringify(titulo)} → ${p}`);
    assert.doesNotMatch(p, /["%`!\r\n]/, `título ${JSON.stringify(titulo)} → ${p}`);
    assert.doesNotMatch(p.slice(0, -1), /\$/, `um «$» fora da âncora final: ${p}`);
    assert.doesNotMatch(p, /\\(?!u[0-9a-f]{4})/, `uma barra invertida que não é de \\uXXXX: ${p}`);
  }
});

test('T6 títulos no shell, correspondência exata: o padrão casa com o próprio título e com nenhum vizinho (um carácter trocado, a mais ou a menos)', () => {
  for (const titulo of CORPUS) {
    const re = new RegExp(padraoDoTitulo(titulo)); // sem flags, como o node o compila a partir de --test-name-pattern
    assert.ok(re.test(titulo), `não casa com o próprio título ${JSON.stringify(titulo)}`);
    const vizinhos = [`${titulo}x`, `x${titulo}`];
    for (let i = 0; i < titulo.length; i++) vizinhos.push(titulo.slice(0, i) + titulo.slice(i + 1), titulo.slice(0, i) + (titulo[i] === 'x' ? 'y' : 'x') + titulo.slice(i + 1)); // por unidade UTF-16
    for (const v of vizinhos) assert.ok(!re.test(v), `o padrão de ${JSON.stringify(titulo)} casa também com ${JSON.stringify(v)}`);
  }
});

// a ida e volta pelo shell real da plataforma (cmd no Windows, sh nos outros): o argumento chega ao processo tal como foi escrito
test('T6 títulos no shell, ida e volta: entre aspas duplas numa linha de shell, o padrão de cada título do corpus chega ao processo byte a byte', () => {
  const d = mkdtempSync(join(tmpdir(), 'mv-t6-eco-'));
  try {
    writeFileSync(join(d, 'eco.mjs'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n');
    const padroes = CORPUS.map((t) => padraoDoTitulo(t));
    for (let i = 0; i < padroes.length; i += 25) {
      const lote = padroes.slice(i, i + 25);
      const r = spawnSync(`node eco.mjs ${lote.map((p) => `"${p}"`).join(' ')}`, { cwd: d, shell: true, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), lote);
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---------- com o manifesto: a linha que o merge verificado lança ----------
const TEXTO = (...f) => `node --test --test-reporter=tap ${f.map((x) => `web/lib/${x}`).join(' ')}`;
const CABECA = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { appendFileSync, existsSync, writeFileSync } from 'node:fs';\n";
const fora = (r, nome) => join(r.d, nome).replace(/\\/g, '/'); // fora da worktree da junção
const repoEmTexto = () => repo({ manifesto: { ...MANIFESTO, suites: [{ ...MANIFESTO.suites[0], comando: TEXTO('m.test.mjs') }] } });

// o controlo lido do TAP: «a\nb» (barra invertida e letra) tanto pode ser um título com uma quebra de linha como um com a barra e a letra
test('T6 títulos lidos do TAP, as duas origens de um controlo: o padrão de «a\\<letra>b» casa com o título que tem o controlo e com o que tem a barra e a letra, nos dois modos de escrita', () => {
  const escapaRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [letra, controlo] of Object.entries(CONTROLOS)) for (const escapa of [undefined, escapaRegex]) {
    const lido = `a\\${letra}b`, re = new RegExp(padraoDoTitulo(lido, escapa));
    assert.ok(re.test(lido), `${re} não casa com a barra e a letra`);
    assert.ok(re.test(`a${controlo}b`), `${re} não casa com o controlo`);
    for (const v of ['ab', `a${letra}b`, `a\\b`.replace('b', letra === 'b' ? 'n' : 'b'), `a\\${controlo}b`]) assert.ok(v === lido || !re.test(v), `${re} casa também com ${JSON.stringify(v)}`);
  }
  // sem controlos, o modo da lista de argumentos escreve o padrão de sempre
  assert.equal(padraoDoTitulo('versao um (b)', escapaRegex), '^versao um \\(b\\)$');
});

test('T6 títulos no shell, a linha do isolado: com o comando em texto, um título com os sete caracteres é isolado e nenhum deles vai para a linha do shell', () => {
  const r = repoEmTexto();
  try {
    const titulo = `tudo junto: ${Object.values(SETE).join(' ')} fim`, c = comandoIsolado(r.d, 'front', `front::${titulo}`);
    assert.ok(c, 'o título com os sete caracteres não foi isolado (recusa falsa da CARGA)');
    assert.equal(c.comando, `node --test --test-name-pattern "${padraoDoTitulo(titulo)}" --test-reporter=tap web/lib/m.test.mjs`);
    assert.equal(c.titulo, titulo, 'o isolado confere este título exato na saída TAP');
    assert.doesNotMatch(c.comando, /[%`!\r\n]/);
  } finally { r.limpa(); }
});

// o padrão é exato: o isolado de «a%b» não corre o vizinho «a$b» (que falha sempre), e o do vizinho continua vermelho
test('T6 títulos no shell, isolado exato: com dois títulos que só diferem num carácter especial, cada isolado corre só o seu teste', () => {
  const r = repoEmTexto();
  try {
    r.escreve('web/lib/m.test.mjs', `${CABECA}test('a%b', () => {});\ntest('a$b', () => assert.fail('vizinho vermelho'));\n`);
    assert.equal(isolarPadrao(r.d, 'front', 'front::a%b'), true, 'o isolado de «a%b» correu também o vizinho, ou não achou o teste');
    assert.equal(isolarPadrao(r.d, 'front', 'front::a$b'), false, 'o vizinho que falha sempre passou isolado');
    assert.equal(isolarPadrao(r.d, 'front', 'front::a#b'), false, 'um título que não existe não prova nada');
  } finally { r.limpa(); }
});

// o título com um controlo, de facto corrido pelo node: o id traz «\n» e «\t» à letra (é o que o TAP devolve) e o isolado acha o teste nos dois modos
for (const [modo, novoRepo] of [['em lista', () => repo()], ['em texto', repoEmTexto]]) {
  test(`T6 títulos lidos do TAP, comando ${modo}: o isolado acha o teste que tem uma quebra de linha no título, e o que falha sempre com uma tabulação continua vermelho`, () => {
    const r = novoRepo();
    try {
      r.escreve('web/lib/m.test.mjs', `${CABECA}test('duas\\nlinhas', () => {});\ntest('falha\\tsempre', () => assert.fail('vermelho'));\n`);
      assert.equal(isolarPadrao(r.d, 'front', 'front::duas\\nlinhas'), true, 'o teste com a quebra de linha no título não foi achado pelo isolado (recusa falsa da CARGA)');
      assert.equal(isolarPadrao(r.d, 'front', 'front::falha\\tsempre'), false, 'o teste que falha sempre passou isolado');
    } finally { r.limpa(); }
  });
}

async function junta(corpo) {
  const r = repoEmTexto();
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
    r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', corpo(r)); r.novoManifesto(TEXTO('m.test.mjs', 't2.test.mjs')); });
    const antes = r.g('rev-parse', 'lado-a');
    const o = await emProcesso(r, ['lado-b', 'lado-a', '--aplicar']);
    return { ...o, mudou: r.g('rev-parse', 'lado-a') !== antes, corridas: existsSync(fora(r, 'corridas')) ? readFileSync(fora(r, 'corridas'), 'utf8') : '' };
  } finally { r.limpa(); }
}
// falha só na 1.ª vez que corre: o flaky de carga do ataque «T6 K4 (resposta 4), `tap` com o comando em texto», com outro título
const flakyDeCarga = (titulo, marca) => `test(${JSON.stringify(titulo)}, () => { if (!existsSync('${marca}')) { writeFileSync('${marca}', ''); assert.fail('só na 1.ª corrida'); } });\n`;

// linha 2 da tabela de verdade (K4), um teste por carácter e os compostos que o shell mais estraga, todos na mesma unidade
const DE_PONTA_A_PONTA = [...Object.entries(SETE).map(([nome, c]) => [nome, `${nome}: antes${c}depois`]),
  ...['cobre 100% dos casos', '%PATH% e %OS%', 'soma (1+1) dá 2. [caso a|b] ^x$ {2}*?', 'çã 😀 «aspas» › seta'].map((t) => [t, t])];
// o id traz o título como o TAP o devolve: a quebra de linha vem como «\n» à letra
const lido = (titulo) => titulo.replaceAll('\n', '\\n');
test('T6 K4 (resposta 4), `tap` com o comando em texto, títulos com cada um dos sete caracteres (e mais): flaky de carga → CARGA, saída 0', async () => {
  const o = await junta((r) => CABECA + DE_PONTA_A_PONTA.map(([, titulo], i) => flakyDeCarga(titulo, fora(r, `marca-${i}`))).join(''));
  for (const [nome, titulo] of DE_PONTA_A_PONTA) {
    assert.ok(o.texto.includes(`CARGA front::${lido(titulo)} (front)`), `recusa falsa: o flaky de carga com ${nome} no título não saiu CARGA\n${o.texto}`);
  }
  assert.doesNotMatch(o.texto, /^NOVA FALHA /m);
  assert.equal(o.codigo, 0, o.texto);
  assert.equal(o.mudou, true, o.texto);
});

// linha 1 (K5) na mesma classe: o título especial é mesmo isolado (corre sozinho 3 vezes e passa) e é o conjunto que o reprova
test('T6 K5 (linha 1), `tap` com o comando em texto, título com os sete caracteres: passa 3/3 isolado e falha quando a sequência volta a correr → NOVA FALHA, saída 1', async () => {
  const titulo = `igual a 100% do "original", com \`crase\`, $x, a\\y e fim!`;
  const o = await junta((r) => `${CABECA}let estado = 'original';\ntest('muta o estado', () => { estado = 'mudado'; });\n`
    + `test(${JSON.stringify(titulo)}, () => { appendFileSync('${fora(r, 'corridas')}', estado + '\\n'); assert.equal(estado, 'original'); });\n`);
  assert.equal(o.codigo, 1, o.texto);
  assert.ok(o.texto.includes(`NOVA FALHA front::${titulo} (front)`), o.texto);
  assert.doesNotMatch(o.texto, /^CARGA /m);
  assert.equal(o.mudou, false, o.texto);
  // a corrida da junção e a confirmação do conjunto (depois de «muta o estado»), e três corridas sozinho entre elas
  assert.deepEqual(o.corridas.trim().split('\n'), ['mudado', 'original', 'original', 'original', 'mudado'], 'o teste não foi isolado 3 vezes seguido da confirmação do conjunto');
});
