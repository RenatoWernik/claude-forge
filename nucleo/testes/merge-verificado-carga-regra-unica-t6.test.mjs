// T6 · regra única dos intermitentes, no caminho da CARGA do merge verificado (merge-verificado.mjs): um vermelho da junção só é CARGA quando passa
// 3/3 isolado E a MESMA sequência (a suíte inteira) volta a correr na junção e ele passa nela, em QUALQUER formato de suíte e também no modo CI.
// Caso de origem (achado A3 da revisão de código de 13/12): a confirmação do conjunto só aceitava `comando` + `tap` em lista e só no modo local. Um teste
// de uma suíte de outro formato (os do perfil entregue são um resumo com gancho `isolar`, um deles com o comando em texto) que falhava por carga na
// junção, passava no destino e passava 3/3 isolado deixou de ser CARGA e passou a reprovar a junção como NOVA FALHA (recusa falsa).
// Oráculo fechado da palavra «nunca» (passar isolado nunca basta): a tabela de verdade do ticket, uma linha por teste (as colunas são: falha na sequência
// original / passa isolado / passa quando a sequência volta a correr):
//   linha 1 (K5)  sim / sim / não → NOVA FALHA          linha 2 (K4)  sim / sim / sim → CARGA, com issue
//   linha 3       sim / não / não → NOVA FALHA          linha 4       sim / não / sim → NOVA FALHA (a CARGA exige também o isolado, como hoje)
// Respostas do orquestrador de 13/12 (fazem parte do contrato): o K4 afirma exatamente o que o teste positivo de CARGA do merge-verificado-mv afirma
// (saída 0 e a linha «CARGA <id>»); alcançam a CARGA todos os tipos de suíte com caminho de isolamento (comando em lista ou em texto, `tap`, `linhas`,
// `node-test`, formatos com gancho `isolar`); testes saltados ou `todo` não a impedem se as contagens forem iguais na corrida que falhou e na que confirma;
// no modo CI não há CARGA (K6: NOVA FALHA com uma linha que contém «CARGA» e «modo CI»); a confirmação corre em árvore limpa (K11).
// Repositórios sintéticos, o executor e o git reais, o isolamento real (isolarPadrao e os ganchos `isolar` do perfil de teste); nenhuma ferramenta de
// stack: a suíte é o corredor falso de apoio/corredor-de-casos.mjs, que responde conforme corre a suíte inteira ou só um caso.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CMD, MANIFESTO, comCorpo, emProcesso, emProcessoOuErro, espera, juncaoVermelha, repo } from './apoio/mv-repo.mjs';
import { ladoA, ladoB, repoComCi } from './apoio/ci-repo.mjs';

const CORREDOR = readFileSync(new URL('./apoio/corredor-de-casos.mjs', import.meta.url), 'utf8');
// o formato `linhas` e o seu gancho `isolar`, como no complemento-repetir-745 (o perfil de teste já traz os outros dois, com os ganchos isolar-*.mjs)
const LINHAS = { tipo: 'resumo', modo: 'ultima', expressoes: ['(?<passados>\\d+) ok\\b', '(?<falhados>\\d+) maus\\b'], falha_id: { expressao: '^MAU (?<id>\\S+)$' }, isolar: 'isolar-linhas.mjs' };
const ISOLAR_LINHAS = "let t = ''; process.stdin.on('data', (d) => { t += d; }).on('end', () => { const { comando, id } = JSON.parse(t); console.log(JSON.stringify({ comando: [...comando, '--so', id] })); });\n";
// cada formato: a linha da unidade e o id que o formato lê para o caso `n`
const FORMATOS = {
  'comando em lista + formato `linhas`': { formato: 'linhas', comando: ['node', 'web/ferr/corredor.mjs'], id: (n) => n },
  'comando em lista + formato com gancho `isolar` do perfil': { formato: 'pytest', comando: ['node', 'web/ferr/corredor.mjs', 'tests/test_*.py', '-n', '2'], id: (n) => `tests/test_t6.py::${n}` },
  'comando em texto + formato com gancho `isolar` do perfil': { formato: 'playwright', comando: 'node web/ferr/corredor.mjs --shard=1/1', id: (n) => `[desktop] › t6.spec.ts › ${n}` },
};
const escapa = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// lado-a muda um ficheiro do grupo; lado-b traz os casos novos da suíte `alvo`: só existem na junção (no destino a suíte é verde)
function projeto(nomeDoFormato, casos) {
  const f = FORMATOS[nomeDoFormato], r = repo({ manifesto: { ...MANIFESTO, suites: [{ nome: 'alvo', tipo: 'comando', grupo: 'frontend', formato: f.formato, limite_s: 60, comando: f.comando }] } });
  const contador = mkdtempSync(join(tmpdir(), 'mv-t6-contador-'));
  const dados = (lista) => JSON.stringify({ estilo: f.formato, contador: contador.replace(/\\/g, '/'), casos: lista });
  const perfil = JSON.parse(readFileSync(join(r.d, 'forge', 'perfis', 't', 'perfil.json'), 'utf8'));
  perfil.formatos.linhas = LINHAS;
  r.escreve('forge/perfis/t/perfil.json', JSON.stringify(perfil)); r.escreve('forge/perfis/t/isolar-linhas.mjs', ISOLAR_LINHAS);
  r.escreve('web/ferr/corredor.mjs', CORREDOR); r.escreve('web/ferr/casos.json', dados([{ nome: 'base', modo: 'ok' }]));
  r.g('add', '.'); r.g('commit', '-q', '-m', 'corredor');
  r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
  r.ramo('lado-b', () => r.escreve('web/ferr/casos.json', dados([{ nome: 'base', modo: 'ok' }, ...casos])));
  const vezes = (chave) => (existsSync(join(contador, chave)) ? Number(readFileSync(join(contador, chave), 'utf8')) : 0);
  return { r, id: f.id, vezes, antes: r.g('rev-parse', 'lado-a'), limpa: () => { r.limpa(); rmSync(contador, { recursive: true, force: true }); } };
}
// o merge verificado no processo, com --aplicar, o isolamento real e as issues flaky recolhidas
async function junta(p) {
  const flakies = [];
  const o = await emProcesso(p.r, ['lado-b', 'lado-a', '--aplicar'], { registaFlaky: (f) => { flakies.push(...f); return []; } });
  return { ...o, flakies, depois: p.r.g('rev-parse', 'lado-a') };
}
const corridas = (p, n) => `corridas de «${n}»: ${p.vezes(`${n}.conjunto`)} na suíte inteira, ${p.vezes(`${n}.isolado`)} isolado`;
function novaFalha(p, o, nome) {
  assert.equal(o.codigo, 1, `${corridas(p, nome)}\n${o.texto}`);
  assert.match(o.texto, new RegExp(`^NOVA FALHA ${escapa(p.id(nome))} \\(alvo\\)`, 'm'));
  assert.doesNotMatch(o.texto, /^CARGA /m, o.texto);
  assert.deepEqual(o.flakies, [], 'registou uma issue flaky por um vermelho que não é CARGA');
  assert.equal(o.depois, p.antes, 'o destino mudou');
}

for (const nomeDoFormato of Object.keys(FORMATOS)) {
  // ---------- linha 2 da tabela (K4) ----------
  test(`T6 K4 (linha 2), ${nomeDoFormato}: vermelho na junção, verde no destino, 3/3 isolado e a suíte inteira volta a passar na junção → CARGA, saída 0`, async () => {
    const p = projeto(nomeDoFormato, [{ nome: 'carga', modo: 'carga' }]);
    try {
      // o que se afirma é o mesmo que no «#479 ponta a ponta» do merge-verificado-mv (comando + tap): a saída 0 e a linha da CARGA
      const o = await junta(p);
      assert.equal(o.codigo, 0, `recusa falsa: um flaky de carga reprovou a junção; ${corridas(p, 'carga')}\n${o.texto}`);
      assert.match(o.texto, new RegExp(`CARGA ${escapa(p.id('carga'))}`));
    } finally { p.limpa(); }
  });

  // ---------- linha 1 da tabela (K5) ----------
  test(`T6 K5 (linha 1), ${nomeDoFormato}: passa sozinho mas a suíte inteira volta a falhar no mesmo teste → NOVA FALHA, saída 1, destino inalterado`, async () => {
    // caso de origem do #745 e do A2: o primeiro caso altera o estado partilhado, o segundo espera o valor original
    const p = projeto(nomeDoFormato, [{ nome: 'muta_estado', modo: 'muta' }, { nome: 'espera_original', modo: 'espera' }]);
    try {
      const o = await junta(p);
      assert.ok(p.vezes('espera_original.conjunto') >= 1, `a suíte da junção não chegou a correr\n${o.texto}`);
      novaFalha(p, o, 'espera_original');
    } finally { p.limpa(); }
  });
}

// ---------- linhas 3 e 4 da tabela, num formato que não é TAP ----------
const SO_LINHAS = 'comando em lista + formato `linhas`';
test('T6 linha 3, formato `linhas`, controlo: falha na suíte inteira e sozinho → NOVA FALHA, saída 1', async () => {
  const p = projeto(SO_LINHAS, [{ nome: 'sempre', modo: 'sempre' }]);
  try { novaFalha(p, await junta(p), 'sempre'); } finally { p.limpa(); }
});

test('T6 linha 4, formato `linhas`, controlo: falha sozinho, embora a suíte inteira volte a passar → NOVA FALHA (a CARGA exige também o isolado)', async () => {
  const p = projeto(SO_LINHAS, [{ nome: 'avesso', modo: 'avesso' }]);
  try {
    const o = await junta(p);
    novaFalha(p, o, 'avesso');
    assert.ok(p.vezes('avesso.isolado') >= 1, `o isolado não chegou a correr: o veredito não saiu da regra; ${corridas(p, 'avesso')}`);
  } finally { p.limpa(); }
});

test('T6 linha 4, formato tap, controlo: o conjunto volta a passar mas o isolado falha → NOVA FALHA (a CARGA exige também o isolado)', async () => {
  const r = repo();
  try {
    juncaoVermelha(r, flakyDeCarga(r));
    const { flakies, registaFlaky } = comRecolha();
    const o = await emProcesso(r, ['lado-b', 'lado-a'], { isolar: () => false, registaFlaky });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /^NOVA FALHA front::carga /m);
    assert.doesNotMatch(o.texto, /^CARGA /m);
    assert.deepEqual(flakies, []);
  } finally { r.limpa(); }
});

// ---------- K4 (resposta 4): os outros tipos de suíte com caminho de isolamento, em TAP ----------
// o teste do lado-b falha só na 1.ª vez que corre (a marca fica fora da worktree da junção): o flaky de carga do «#479 ponta a ponta»
const marcaDe = (r, nome = 'marca') => join(r.d, nome).replace(/\\/g, '/');
const flakyDeCarga = (r) => comCorpo('carga', `if (!existsSync('${marcaDe(r)}')) { writeFileSync('${marcaDe(r)}', ''); assert.fail('só na 1.ª corrida'); }`);
const comRecolha = () => { const flakies = []; return { flakies, registaFlaky: (f) => { flakies.push(...f); return []; } }; };

test('T6 K4 (resposta 4), suíte `node-test`: falha na 1.ª vez e passa isolado e na sequência → CARGA, saída 0', async () => {
  const r = repo({ manifesto: { ...MANIFESTO, suites: [{ nome: 'unit', tipo: 'node-test', grupo: 'frontend', ficheiros: ['web/lib/*.test.mjs'] }] } });
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
    r.ramo('lado-b', () => r.escreve('web/lib/t2.test.mjs', flakyDeCarga(r)));
    const o = await emProcesso(r, ['lado-b', 'lado-a']);
    assert.equal(o.codigo, 0, `recusa falsa: um flaky de carga reprovou a junção\n${o.texto}`);
    assert.match(o.texto, /CARGA unit::carga/);
  } finally { r.limpa(); }
});

test('T6 K4 (resposta 4), `tap` com o comando em texto: falha na 1.ª vez e passa isolado e na sequência → CARGA, saída 0', async () => {
  const TEXTO = (...f) => `node --test --test-reporter=tap ${f.map((x) => `web/lib/${x}`).join(' ')}`;
  const r = repo({ manifesto: { ...MANIFESTO, suites: [{ ...MANIFESTO.suites[0], comando: TEXTO('m.test.mjs') }] } });
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
    r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', flakyDeCarga(r)); r.novoManifesto(TEXTO('m.test.mjs', 't2.test.mjs')); });
    const o = await emProcesso(r, ['lado-b', 'lado-a']);
    assert.equal(o.codigo, 0, `recusa falsa: um flaky de carga reprovou a junção\n${o.texto}`);
    assert.match(o.texto, /CARGA front::carga/);
  } finally { r.limpa(); }
});

// uma suíte com um teste saltado: o que conta é a cobertura ser a mesma na corrida que falhou e na que confirma (a regra do repeteComplemento)
test('T6 K4 (resposta 4), suíte com um teste saltado, contagens iguais nas duas corridas → CARGA, saída 0', async () => {
  const r = repo();
  try {
    juncaoVermelha(r, `${flakyDeCarga(r)}test('saltado por desenho', { skip: 'por desenho' }, () => {});\n`);
    const o = await emProcesso(r, ['lado-b', 'lado-a']);
    assert.equal(o.codigo, 0, `recusa falsa: um teste saltado por desenho tirou a CARGA a um flaky de carga\n${o.texto}`);
    assert.match(o.texto, /CARGA front::carga/);
  } finally { r.limpa(); }
});

test('T6 K4 (resposta 4), controlo: suíte em que a corrida que confirma salta um teste que a 1.ª correu (contagens diferentes) → NOVA FALHA, saída 1', async () => {
  const r = repo();
  try {
    // «salta depois» corre na 1.ª corrida da suíte e salta-se nas seguintes: a confirmação não cobre o mesmo que a corrida que falhou
    const outra = marcaDe(r, 'marca-salto');
    juncaoVermelha(r, `${flakyDeCarga(r)}test('salta depois', (t) => { if (existsSync('${outra}')) return t.skip('só corre na 1.ª corrida'); writeFileSync('${outra}', ''); });\n`);
    const { flakies, registaFlaky } = comRecolha();
    const o = await emProcesso(r, ['lado-b', 'lado-a'], { registaFlaky });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /^NOVA FALHA front::carga /m);
    assert.doesNotMatch(o.texto, /^CARGA /m);
    assert.deepEqual(flakies, []);
  } finally { r.limpa(); }
});

// ---------- K11: a confirmação do conjunto corre em árvore limpa ----------
// Caso de origem (achado M8 da revisão de 13/12): o teste B depende de um ficheiro que o teste A, que corre depois dele, deixa em disco. Numa árvore
// limpa (um clone novo, a CI) o B falha SEMPRE; na worktree da junção, suja pela 1.ª corrida, o B passa isolado e passa quando a suíte volta a correr,
// e a falha saía como CARGA. Antes de cada repetição repõe-se o estado em disco que a 1.ª corrida mudou.
const B_ANTES_DE_A = (prepara, pronto) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync, readFileSync, writeFileSync } from 'node:fs';
const f = new URL('./cache-gerada.json', import.meta.url);
test('B usa a cache', () => assert.ok(${pronto}, 'cache em falta: o B depende de o A ter corrido antes'));
test('A gera a cache', () => { ${prepara} });\n`;
const GERA_A_CACHE = B_ANTES_DE_A("writeFileSync(f, '{}');", 'existsSync(f)');
// lado-b traz o teste (e, se `ignorada`, o .gitignore que esconde a cache gerada, como é costume com caches)
function juncaoComCache(r, { ignorada }) {
  r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
  r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', GERA_A_CACHE); if (ignorada) r.escreve('web/lib/.gitignore', 'cache-gerada.json\n'); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); });
}

test('T6 K11: o teste que só passa na repetição porque a 1.ª corrida deixou na worktree um ficheiro novo (ignorado pelo .gitignore) fica NOVA FALHA, saída 1; nunca CARGA', async () => {
  const r = repo();
  try {
    juncaoComCache(r, { ignorada: true });
    const antes = r.g('rev-parse', 'lado-a'), { flakies, registaFlaky } = comRecolha();
    const o = await emProcesso(r, ['lado-b', 'lado-a', '--aplicar'], { registaFlaky });
    assert.equal(o.codigo, 1, `a árvore suja pela 1.ª corrida absolveu um teste que falha sempre numa árvore limpa\n${o.texto}`);
    assert.match(o.texto, /^NOVA FALHA front::B usa a cache /m);
    assert.doesNotMatch(o.texto, /^CARGA /m);
    assert.deepEqual(flakies, [], 'registou uma issue flaky por uma falha determinística');
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'o destino mudou');
  } finally { r.limpa(); }
});

// Quando o ficheiro novo NÃO é ignorado, o executor já dá pela árvore suja («resultado invalidado: o HEAD ou a árvore mudaram durante a corrida») e o merge
// verificado sai 2 antes de classificar. Fica como controlo: este caso nunca chega a CARGA nem a verde, e o destino não muda.
test('T6 K11, controlo: com o ficheiro novo à vista do git (não ignorado), a junção nunca fica verde nem CARGA e o destino não muda', async () => {
  const r = repo();
  try {
    juncaoComCache(r, { ignorada: false });
    const antes = r.g('rev-parse', 'lado-a'), { flakies, registaFlaky } = comRecolha();
    const o = await emProcessoOuErro(r, ['lado-b', 'lado-a', '--aplicar'], { registaFlaky });
    assert.notEqual(o.codigo, 0, `a junção ficou verde\n${o.texto}`);
    assert.doesNotMatch(o.texto, /^CARGA |merge-verificado: VERDE/m);
    assert.deepEqual(flakies, []);
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'o destino mudou');
  } finally { r.limpa(); }
});

// ---------- K6: o modo CI ----------
// O seam é o que os testes da CI já usam (apoio/ci-repo.mjs): um `gh` falso corre a linha da suíte num clone do ramo empurrado, como o runner faria.
// Resposta 3 do orquestrador: não se devolve a CARGA ao modo CI (uma repetição no PC não prova o que correu num runner remoto). O flaky de carga sai
// NOVA FALHA, com uma linha que contém «CARGA» e «modo CI» a dizer porquê.
test('T6 K6: no modo CI o flaky de carga sai NOVA FALHA, saída 1, com uma linha na saída que contém «CARGA» e «modo CI»', async () => {
  const r = repoComCi();
  try {
    ladoA(r); ladoB(r, flakyDeCarga(r));
    const { flakies, registaFlaky } = comRecolha();
    const o = await r.corre(['lado-b', 'lado-a'], { registaFlaky });
    const texto = `${o.erro?.stack ?? ''}${o.texto}`;
    assert.match(texto, /CI: run 100/, `a junção não correu na CI: o ramo do modo CI não foi exercitado\n${texto}`);
    assert.equal(o.codigo, 1, texto);
    assert.match(o.texto, /^NOVA FALHA front::carga /m);
    const porque = o.texto.split('\n').filter((l) => l.includes('CARGA') && l.includes('modo CI'));
    assert.ok(porque.length > 0, `a recusa não diz porquê: nenhuma linha da saída contém «CARGA» e «modo CI»\n${texto}`);
    assert.deepEqual(flakies, []);
  } finally { r.limpa(); }
});

test('T6 K6 (linha 1), controlo: no modo CI, 3/3 isolado não absolve o teste que continua a falhar na suíte inteira → NOVA FALHA, saída 1', async () => {
  const r = repoComCi();
  try {
    ladoA(r); ladoB(r, espera('versao um (b)', 1)); // o lado-b espera a versão antiga: falha na junção sempre que a suíte corre
    const antes = r.g('rev-parse', 'lado-a'), flakies = [];
    const o = await r.corre(['lado-b', 'lado-a', '--aplicar'], { isolar: () => true, registaFlaky: (f) => { flakies.push(...f); return []; } });
    assert.equal(o.codigo, 1, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /^NOVA FALHA front::versao um \(b\) /m);
    assert.deepEqual(flakies, []);
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'o destino mudou');
  } finally { r.limpa(); }
});
