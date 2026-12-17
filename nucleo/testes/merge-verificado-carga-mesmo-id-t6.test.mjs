// T6, ronda 2 · a CARGA do merge verificado quando o MESMO id fica vermelho em duas unidades da mesma suíte.
// Caso de origem (reprovação K5 da crítica da ronda 1): numa suíte `node-test` cada ficheiro (e cada bloco) é uma unidade, mas o id de um teste é
// `<suíte>::<título>`, sem o ficheiro. O merge verificado guardava a unidade de cada vermelho por (suíte, id), e a última unidade lida ficava com a chave.
// Com «carga» a falhar SEMPRE em a1.test.mjs e outro «carga», flaky de carga, em z2.test.mjs, o isolado e a confirmação do conjunto corriam os dois só no
// z2: o vermelho do a1 saía CARGA sem a sequência dele voltar a correr, a junção saía 0 e, com --aplicar, o destino avançava. Antes do T6 dava NOVA FALHA.
// Classe de entradas: suítes em que a unidade não é a suíte inteira (um ficheiro, um bloco) com o mesmo id vermelho em mais de uma unidade.
// Regra: cada vermelho é classificado na PRÓPRIA unidade (suíte, ficheiro, bloco, id), também quando as duas unidades chegam à classificação em
// chamadas diferentes (o vigia do fail-fast confirma a 1.ª antes de a 2.ª acabar).
// Oráculo fechado: a tabela de verdade do ticket em cada uma das duas posições, com a outra unidade a ser um flaky de carga genuíno. A junção só sai 0
// quando os DOIS são flaky de carga (linha 2); nas linhas 1, 3 e 4 sai NOVA FALHA na unidade certa, qualquer que seja a ordem dos ficheiros.
// Repositório sintético (apoio/mv-repo.mjs), o executor, o git e o isolamento reais.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { executa } from '../motor/executor.mjs';
import { MANIFESTO, emProcesso, repo } from './apoio/mv-repo.mjs';

const SUITE = { nome: 'unit', tipo: 'node-test', grupo: 'frontend', ficheiros: ['web/lib/*.test.mjs'] };
const CABECA = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync, readFileSync, writeFileSync } from 'node:fs';\n";
const fora = (r, nome) => join(r.d, nome).replace(/\\/g, '/'); // fora da worktree da junção: a reposição da árvore limpa não lhe toca
// falha só na 1.ª vez que corre
const soNaPrimeira = (marca) => `if (!existsSync('${marca}')) { writeFileSync('${marca}', ''); assert.fail('só na 1.ª corrida'); }`;
// as quatro linhas da tabela de verdade (falha na sequência original / passa isolado / passa quando a sequência volta a correr), para o teste «carga»
const LINHAS = {
  'linha 1 (dependente de ordem)': () => `${CABECA}let estado = 'original';\ntest('muta o estado', () => { estado = 'mudado'; });\ntest('carga', () => assert.equal(estado, 'original'));\n`,
  'linha 2 (flaky de carga)': (marca) => `${CABECA}test('carga', () => { ${soNaPrimeira(marca)} });\n`,
  'linha 3 (falha sempre)': () => `${CABECA}test('carga', () => assert.fail('falha sempre: defeito real que a junção traz'));\n`,
  'linha 4 (só passa na sequência)': (marca) => `${CABECA}let estado = 'original';\ntest('prepara', () => { estado = 'pronto'; });\ntest('carga', () => { ${soNaPrimeira(marca)} assert.equal(estado, 'pronto'); });\n`,
};
const FLAKY = 'linha 2 (flaky de carga)';

async function junta(ficheiros, { manifesto = { ...MANIFESTO, suites: [SUITE] }, opcoes = () => ({}) } = {}) {
  const r = repo({ manifesto: { ...MANIFESTO, suites: [SUITE] } });
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
    r.ramo('lado-b', () => { for (const [nome, corpo] of Object.entries(ficheiros(r))) r.escreve(`web/lib/${nome}`, corpo); r.escreve('forge/suites.json', JSON.stringify(manifesto, null, 2)); });
    const antes = r.g('rev-parse', 'lado-a'), flakies = [];
    const o = await emProcesso(r, ['lado-b', 'lado-a', '--aplicar'], { registaFlaky: (f) => { flakies.push(...f); return []; }, ...opcoes(r) });
    return { ...o, flakies, mudou: r.g('rev-parse', 'lado-a') !== antes };
  } finally { r.limpa(); }
}
// as linhas «<classe> <id> (<suíte>, <unidade>)» de um id, só até ao parêntese que fecha (o resto é a explicação)
const linhasDe = (o, classe, id = 'unit::carga') => o.texto.split('\n').filter((l) => l.startsWith(`${classe} ${id} (`)).map((l) => l.slice(0, l.indexOf(')') + 1));

// ---------- a tabela de verdade nas duas posições ----------
for (const [nome, corpo] of Object.entries(LINHAS).filter(([n]) => n !== FLAKY)) {
  for (const [vermelho, flaky] of [['a1.test.mjs', 'z2.test.mjs'], ['z2.test.mjs', 'a1.test.mjs']]) {
    test(`T6 mesmo id em duas unidades, ${nome} em ${vermelho} e flaky de carga em ${flaky} → NOVA FALHA na unidade de ${vermelho}, saída 1, destino inalterado`, async () => {
      const o = await junta((r) => ({ [vermelho]: corpo(fora(r, 'marca-v')), [flaky]: LINHAS[FLAKY](fora(r, 'marca-f')) }));
      assert.equal(o.codigo, 1, `a junção ficou verde com um teste que não é flaky de carga na unidade dele\n${o.texto}`);
      assert.equal(o.mudou, false, `o destino avançou\n${o.texto}`);
      const novas = linhasDe(o, 'NOVA FALHA'), cargas = linhasDe(o, 'CARGA');
      assert.deepEqual(novas, [`NOVA FALHA unit::carga (unit, web/lib/${vermelho})`], `a NOVA FALHA é uma só e diz a unidade em que o teste falhou\n${o.texto}`);
      // o flaky de carga da outra unidade continua a ser CARGA na unidade dele: uma coisa não leva a outra
      assert.deepEqual(cargas, [`CARGA unit::carga (unit, web/lib/${flaky})`], o.texto);
      // a issue flaky é a do flaky de carga e leva o log da unidade DELE, não o da outra unidade com o mesmo id
      assert.deepEqual(o.flakies.map((x) => [x.ficheiro, x.titulo]), [['unit', 'carga']]);
      assert.match(o.flakies[0].log, /só na 1\.ª corrida/, o.flakies[0].log);
    });
  }
}

test('T6 mesmo id em duas unidades, os dois flaky de carga (linha 2 nas duas) → duas CARGA, uma por unidade, saída 0 (sem recusa falsa)', async () => {
  const o = await junta((r) => ({ 'a1.test.mjs': LINHAS[FLAKY](fora(r, 'marca-a')), 'z2.test.mjs': LINHAS[FLAKY](fora(r, 'marca-z')) }));
  assert.equal(o.codigo, 0, `recusa falsa: dois flaky de carga com o mesmo título reprovaram a junção\n${o.texto}`);
  assert.deepEqual(linhasDe(o, 'CARGA').sort(), ['CARGA unit::carga (unit, web/lib/a1.test.mjs)', 'CARGA unit::carga (unit, web/lib/z2.test.mjs)'], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), [], o.texto);
  assert.match(o.texto, /^merge-verificado: carga 2$/m);
  assert.equal(o.mudou, true, `com --aplicar e tudo CARGA, o destino avança\n${o.texto}`);
  // uma issue por id: as duas CARGA têm o mesmo título de issue (o id não leva o ficheiro), e dois registos iguais davam duas issues com esse título.
  // O registo é um só e leva o log de cada unidade, com o nome dela
  assert.deepEqual(o.flakies.map((x) => [x.ficheiro, x.titulo]), [['unit', 'carga']], 'um registo de issue por id, não um por unidade');
  for (const u of ['a1', 'z2']) assert.ok(o.flakies[0].log.includes(`--- (unit, web/lib/${u}.test.mjs) ---`), o.flakies[0].log);
});

// ---------- a dimensão do bloco: o mesmo ficheiro em duas unidades ----------
// «carga x» corre no bloco «x» (com «prepara x» antes: dependente de ordem, linha 1) e no bloco «carga» (sozinho: flaky, falha as 2 primeiras vezes que
// corre, uma em cada unidade). O mesmo id fica vermelho nas duas unidades do MESMO ficheiro.
test('T6 mesmo id em dois blocos do mesmo ficheiro: dependente de ordem no bloco «x», flaky de carga no bloco «carga» → NOVA FALHA no bloco «x», saída 1', async () => {
  const comBlocos = { ...MANIFESTO, suites: [{ ...SUITE, blocos: { 'web/lib/t2.test.mjs': ['x', 'carga'] } }] };
  const corpo = (conta) => `${CABECA}let estado = 'original';\nconst n = () => { const v = (existsSync('${conta}') ? Number(readFileSync('${conta}', 'utf8')) : 0) + 1; writeFileSync('${conta}', String(v)); return v; };\n`
    + "test('prepara x', () => { estado = 'mudado'; });\ntest('carga x', () => { assert.ok(n() > 2, 'falha nas 2 primeiras corridas'); assert.equal(estado, 'original'); });\n";
  const o = await junta((r) => ({ 't2.test.mjs': corpo(fora(r, 'conta')) }), { manifesto: comBlocos });
  assert.equal(o.codigo, 1, `a junção ficou verde com um dependente de ordem num dos blocos\n${o.texto}`);
  assert.equal(o.mudou, false, o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA', 'unit::carga x'), ['NOVA FALHA unit::carga x (unit, web/lib/t2.test.mjs [x])'], o.texto);
  assert.deepEqual(linhasDe(o, 'CARGA', 'unit::carga x'), ['CARGA unit::carga x (unit, web/lib/t2.test.mjs [carga])'], o.texto);
});

// ---------- o caminho do vigia (fail-fast): as duas unidades chegam à classificação em chamadas diferentes ----------
// Em volta do executor real, como no merge-verificado-failfast: as voltas da junção são curtas (2 s) e o portão só abre depois de o vigia ter mandado
// parar o motor e o laço o ter retomado. O teste do z2 espera pelo portão, por isso o a1 acaba (vermelho) e é classificado ANTES de o z2 acabar.
const comPortao = (abre, visto) => { let parou = false; return async (argv, o) => {
  if (argv.includes('--parar')) { parou = true; visto.paragens++; }
  if (parou && argv.includes('--continuar')) abre();
  const a = [...argv];
  if (a.includes('--orcamento')) a[a.indexOf('--orcamento') + 1] = '2';
  return executa(a, o);
}; };
const aposOPortao = (portao, corpo) => `${CABECA}test('carga', async () => { for (let i = 0; !existsSync('${portao}') && i < 300; i++) await new Promise((r) => setTimeout(r, 100)); ${corpo} });\n`;
async function noVigia(z2) {
  const visto = { paragens: 0 };
  const o = await junta((r) => ({ 'a1.test.mjs': LINHAS[FLAKY](fora(r, 'marca-a')), 'z2.test.mjs': aposOPortao(fora(r, 'portao'), z2(r)) }),
    { opcoes: (r) => ({ executar: comPortao(() => r.escreve('portao', ''), visto) }) });
  // sem esta paragem as duas unidades chegavam juntas à classificação e o teste não exercitava o caminho do vigia
  assert.ok(visto.paragens >= 1, `o vigia não parou o motor a meio da junção\n${o.texto}`);
  return o;
}

test('T6 mesmo id, caminho do vigia: o flaky de carga do a1 é confirmado CARGA a meio da junção; o «carga» do z2, que acaba depois e falha sempre, é classificado na unidade dele → NOVA FALHA, saída 1', async () => {
  const o = await noVigia(() => "assert.fail('falha sempre: defeito real que a junção traz');");
  assert.equal(o.codigo, 1, `o vermelho da 2.ª unidade ficou por classificar: a CARGA da 1.ª absolveu-o\n${o.texto}`);
  assert.equal(o.mudou, false, o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), ['NOVA FALHA unit::carga (unit, web/lib/z2.test.mjs)'], o.texto);
  assert.deepEqual(linhasDe(o, 'CARGA'), ['CARGA unit::carga (unit, web/lib/a1.test.mjs)'], o.texto);
});

test('T6 mesmo id, caminho do vigia, controlo: os dois flaky de carga, o do z2 a acabar depois → duas CARGA, saída 0', async () => {
  const o = await noVigia((r) => soNaPrimeira(fora(r, 'marca-z')));
  assert.equal(o.codigo, 0, `recusa falsa no caminho do vigia\n${o.texto}`);
  assert.deepEqual(linhasDe(o, 'CARGA').sort(), ['CARGA unit::carga (unit, web/lib/a1.test.mjs)', 'CARGA unit::carga (unit, web/lib/z2.test.mjs)'], o.texto);
  assert.deepEqual(linhasDe(o, 'NOVA FALHA'), [], o.texto);
});
