// P11 critério 1 (porta do entrada-fila-549 do projeto anterior, generalizado): a entrada da fila de merge. Antes da corrida longa, um filtro barato corre, na junção
// (ponta do lote + ticket), os testes que o ticket pode partir: as checagens fixas por classe (do perfil), os testes que o ticket mexe e os que importam o
// que ele mexe (gancho `grafo` do perfil). Cada teste corre pela unidade DONA do manifesto. Árvores sintéticas e um `correr` falso: nunca pytest aqui.
// Testes do projeto anterior que mudam de sítio: «importsDe» e a cadeia de importações Python são do gancho grafo do perfil web-python-ts (no fim deste ficheiro);
// os 2 do merge verificado (entrada reprovada sai 1 sem corrida longa; nunca substitui a corrida longa) → «seam real», no fim, com o merge verificado verdadeiro.
import './ambiente-executor.mjs'; // o seam real lança o executor: disco livre e vagas próprios, sempre (#615)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { blocosComNode, entradaFila, lerEntrada, lerResultado, selecao, donas } from '../motor/entrada-fila.mjs';
import { executa } from '../motor/executor.mjs';
import { MANIFESTO, emProcesso, repo } from './apoio/mv-repo.mjs';
import { PERFIL_TESTE } from './apoio/perfil-de-teste.mjs';

const GRAFO = new URL('../../perfis/stack/web-python-ts/entrada-fila-grafo.mjs', import.meta.url).href;
const CONFIG = {
  versao: 1, orcamento_s: 60, profundidade: 3, max_ficheiros: 3, raizes: ['api/app/main.py'], apoio_testes: ['api/tests/**'],
  python: { pasta: 'api', globs: ['app/**/*.py', 'tests/**/*.py'] },
  fixos: [
    { classe: 'listas fechadas/registos', quando: ['api/**'], ficheiros: ['api/tests/test_listas.py'] },
    { classe: 'manifesto', quando: ['forge/**'], ficheiros: ['api/tests/critico/test_manifesto.py'] },
  ],
};
const PYTEST = { nome: 'api-testes', formato: 'pytest', comando: ['python', '-m', 'pytest', 'tests'], ci_alvos: { ficheiros: ['api/tests/**/test_*.py'], relativo_a: 'api', comando: ['python', '-m', 'pytest', '{alvos}'] } };
const NODE = { nome: 'web-node', tipo: 'node-test', ficheiros: ['web/lib/*.test.mjs'] };
const ARVORE = {
  'app/__init__.py': '', 'app/fabrica/__init__.py': '', 'app/fabrica/criador.py': 'X = 1\n', 'app/fabrica/trabalho.py': 'Y = 1\n',
  'app/x.py': 'z = 1\n', 'app/y.py': 'from app.x import z\nq = z\n',
  'app/main.py': 'from app import x\nfrom app.fabrica import criador\napp = 1\n',
  'tests/__init__.py': '', 'tests/apoio.py': 'from app.x import z\na = z\n',
  'tests/test_fabrica_pedido.py': 'from app.fabrica import criador, trabalho\n\nfrom .apoio import a\n',
  'tests/test_via_apoio.py': 'from .apoio import a\n', 'tests/test_via_y.py': 'from app.y import q\n',
  'tests/test_so_main.py': 'from app.main import app\n', 'tests/test_outro.py': 'import os\n',
  'tests/test_listas.py': 'import os\n', 'tests/critico/test_manifesto.py': 'import os\n',
};

function arvore({ extra = {}, config = { ...CONFIG, grafo: 'grafo.mjs' }, perfil = { entrada_fila: 'entrada-fila.json' } } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'entrada-'));
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  for (const [f, t] of Object.entries(ARVORE)) escreve(`api/${f}`, t);
  escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
  escreve('forge/suites.json', JSON.stringify({ versao: 1, env: { DE_TESTE: '1' }, suites: [PYTEST, NODE] }));
  escreve('forge/perfis/t/perfil.json', JSON.stringify({ versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa.json', formatos: PERFIL_TESTE.formatos, ...perfil })); // P19a: os formatos do perfil de teste
  escreve('forge/perfis/t/entrada-fila.json', JSON.stringify(config));
  escreve('forge/perfis/t/grafo.mjs', `export { grafo } from ${JSON.stringify(GRAFO)};\n`);
  for (const [f, t] of Object.entries(extra)) escreve(f, t);
  return { d, escreve, limpa: () => rmSync(d, { recursive: true, force: true }) };
}
const nomes = (s) => s.testes.map((x) => x.ficheiro);
async function sel(a, ficheiros) {
  const e = await lerEntrada(a.d), m = donas(JSON.parse(readFileSync(join(a.d, 'forge/suites.json'), 'utf8')), a.d);
  return selecao(ficheiros, { raiz: a.d, config: e.config, grafo: e.grafo, eTeste: (f) => m.has(f) });
}

test('seleção, caso de origem: um ticket que mexe em .../fabrica/criador.py corre test_fabrica_pedido (importa-o) e a checagem fixa; não corre o que não o toca', async () => {
  const a = arvore();
  try {
    const s = await sel(a, ['api/app/fabrica/criador.py']);
    assert.deepEqual(nomes(s), ['api/tests/test_listas.py', 'api/tests/test_fabrica_pedido.py']);
    assert.equal(s.testes[0].razao, 'fixo: listas fechadas/registos');
    assert.equal(s.truncado, false);
  } finally { a.limpa(); }
});

test('seleção: a cadeia passa por apoios dos testes (salto grátis) e por outros módulos, mas nunca atravessa a raiz de composição nem passa da profundidade', async () => {
  const a = arvore({ config: { ...CONFIG, grafo: 'grafo.mjs', max_ficheiros: 10, profundidade: 1 } });
  try {
    const s = await sel(a, ['api/app/x.py']);
    assert.ok(nomes(s).includes('api/tests/test_via_apoio.py'), 'pelo apoio: o salto teste↔apoio não conta');
    assert.ok(!nomes(s).includes('api/tests/test_so_main.py'), 'a raiz (main.py) não arrasta');
    assert.ok(!nomes(s).includes('api/tests/test_via_y.py'), 'x → y → teste são 2 saltos: acima da profundidade 1');
  } finally { a.limpa(); }
});

test('seleção: acima do máximo ficam os mais próximos, com o nome do módulo alterado primeiro; determinística; `truncado` diz-o; as fixas nunca se cortam', async () => {
  const a = arvore({ config: { ...CONFIG, grafo: 'grafo.mjs', max_ficheiros: 1 } });
  try {
    const s1 = await sel(a, ['api/app/x.py', 'api/app/fabrica/criador.py']), s2 = await sel(a, ['api/app/fabrica/criador.py', 'api/app/x.py']);
    assert.equal(s1.truncado, true);
    assert.deepEqual(nomes(s1), nomes(s2));
    assert.deepEqual(nomes(s1), ['api/tests/test_listas.py', 'api/tests/test_fabrica_pedido.py']);
  } finally { a.limpa(); }
});

test('seleção: um teste que o ticket altera corre (distância 0); um ficheiro que não existe na junção não conta; um diff só de documentação não seleciona nada', async () => {
  const a = arvore();
  try {
    let s = await sel(a, ['api/tests/test_outro.py', 'api/tests/test_apagado.py']);
    assert.ok(nomes(s).includes('api/tests/test_outro.py'));
    assert.ok(!nomes(s).includes('api/tests/test_apagado.py'));
    assert.equal(s.testes.find((t) => t.ficheiro === 'api/tests/test_outro.py').razao, 'alterado pelo ticket');
    s = await sel(a, ['docs/x.md']);
    assert.deepEqual(nomes(s), []);
  } finally { a.limpa(); }
});

test('seleção: uma checagem fixa que já não existe na junção fica em `ausentes` (nunca se salta em silêncio)', async () => {
  const a = arvore();
  try {
    rmSync(join(a.d, 'api/tests/test_listas.py'));
    const s = await sel(a, ['api/app/x.py']);
    assert.deepEqual(s.ausentes, ['api/tests/test_listas.py']);
  } finally { a.limpa(); }
});

// ---------- entradaFila com um `correr` falso ----------
const A = '0a1b2c3d00000000000000000000000000000000', B = '4e5f6a7b00000000000000000000000000000000';
const VERDE = (n = 3) => ({ codigo: 0, texto: `${n} passed in 1.20s\n` });
const VERMELHO = (...ids) => ({ codigo: 1, texto: `${ids.map((i) => `FAILED ${i} - AssertionError: assert 202 == 409`).join('\n')}\n${ids.length} failed, 2 passed in 3.1s\n` });
const ID = 'tests/test_fabrica_pedido.py::test_recusa';
const FICH = ['api/app/fabrica/criador.py'];
function falso(respostas) {
  const chamadas = [], dirs = [];
  const correr = async (c) => { chamadas.push(c); const r = respostas[chamadas.length - 1] ?? VERDE(); return typeof r === 'function' ? r(c) : r; };
  return { chamadas, dirs, correr, worktreeEm: (sha) => { dirs.push(sha); return { dir: '/destino', limpa: () => {} }; } };
}
async function entra(a, respostas, extra = {}) {
  const f = falso(respostas), linhas = [];
  const r = await entradaFila({ raiz: a.d, w: a.d, A, B, ficheiros: extra.ficheiros ?? FICH, saida: (l) => linhas.push(l), correr: f.correr, worktreeEm: f.worktreeEm, conhecidas: extra.conhecidas ?? new Set() });
  return { r, f, texto: linhas.join('\n') };
}

test('tudo verde → ok; o log mostra o SHA da ponta do lote e do ticket; os testes correm pela DONA (comando dos alvos, relativo à dona, ambiente do manifesto)', async () => {
  const a = arvore();
  try {
    const { r, f, texto } = await entra(a, [VERDE(5)]);
    assert.equal(r.estado, 'ok', texto);
    assert.match(texto, /ponta do lote 0a1b2c3/); assert.match(texto, /ticket 4e5f6a7/);
    assert.equal(f.chamadas.length, 1);
    assert.equal(f.chamadas[0].dona.nome, 'api-testes');
    assert.deepEqual(f.chamadas[0].comando, ['python', '-m', 'pytest', 'tests/test_listas.py', 'tests/test_fabrica_pedido.py']);
    assert.equal(f.chamadas[0].env.DE_TESTE, '1');
    assert.deepEqual(r.selecao, { testes: 2, truncado: false });
  } finally { a.limpa(); }
});

test('um vermelho que passa na ponta do lote é NOVA: FAIL, diz o id e que a corrida longa não arranca; a repetição e a reprodução correm só o id', async () => {
  const a = arvore();
  try {
    const { r, f, texto } = await entra(a, [VERMELHO(ID), VERMELHO(ID), VERDE(1)]);
    assert.equal(r.estado, 'FAIL', texto);
    assert.deepEqual(r.vermelhos.map((v) => [v.id, v.classe]), [[ID, 'nova']]);
    assert.match(texto, /NOVA FALHA tests\/test_fabrica_pedido\.py::test_recusa/);
    assert.match(texto, /corrida longa não arranca/);
    assert.deepEqual(f.dirs, [A], 'a reprodução corre na ponta do lote');
    assert.deepEqual(f.chamadas[1].comando, ['python', '-m', 'pytest', ID]);
    assert.equal(f.chamadas[2].cwd, '/destino');
  } finally { a.limpa(); }
});

test('um vermelho que a ponta do lote também tem é pré-existente (ok); um da lista de falhas conhecidas nem precisa de o reproduzir', async () => {
  const a = arvore();
  try {
    let o = await entra(a, [VERMELHO(ID), VERMELHO(ID), VERMELHO(ID)]);
    assert.equal(o.r.estado, 'ok', o.texto);
    assert.equal(o.r.vermelhos[0].classe, 'pre-existente');
    o = await entra(a, [VERMELHO(ID), VERMELHO(ID)], { conhecidas: new Set([ID]) });
    assert.equal(o.r.estado, 'ok', o.texto);
    assert.match(o.texto, /PRÉ-EXISTENTE .*lista de falhas conhecidas/);
    assert.deepEqual(o.f.dirs, []);
  } finally { a.limpa(); }
});

test('um vermelho que passa à repetição isolada é INTERMITENTE: listado, não reprova', async () => {
  const a = arvore();
  try {
    const { r, texto } = await entra(a, [VERMELHO(ID), VERDE(1)]);
    assert.equal(r.estado, 'ok', texto);
    assert.deepEqual(r.intermitentes, [ID]);
  } finally { a.limpa(); }
});

test('«não correu» é falha: saída 5, 2, 4, tempo esgotado, 0 testes passados, saída 1 sem nenhum teste vermelho legível', async () => {
  const a = arvore();
  try {
    for (const [nome, resp] of [['saída 5', { codigo: 5, texto: 'no tests ran in 0.1s' }], ['saída 2', { codigo: 2, texto: 'falta o venv' }], ['saída 4', { codigo: 4, texto: 'file not found' }],
      ['tempo', { codigo: null, timeout: true, texto: '' }], ['0 passados', { codigo: 0, texto: '0 passed in 0.1s' }], ['saída 1 sem ids', { codigo: 1, texto: 'INTERNALERROR\n1 failed in 0.2s' }]]) {
      const { r, texto } = await entra(a, [resp]);
      assert.equal(r.estado, 'FAIL', `${nome}: ${texto}`);
      assert.match(texto, /NÃO CORREU/, nome);
    }
  } finally { a.limpa(); }
});

test('uma checagem fixa em falta (ou de nenhuma unidade) é «não correu» sem lançar nada; sem entrada_fila no perfil a entrada não se aplica (dito)', async () => {
  let a = arvore();
  try {
    rmSync(join(a.d, 'api/tests/test_listas.py'));
    const o = await entra(a, []);
    assert.equal(o.r.estado, 'FAIL'); assert.match(o.texto, /NÃO CORREU.*api\/tests\/test_listas\.py/); assert.equal(o.f.chamadas.length, 0);
  } finally { a.limpa(); }
  a = arvore({ config: { ...CONFIG, grafo: 'grafo.mjs', fixos: [{ classe: 'x', quando: ['api/**'], ficheiros: ['api/app/x.py'] }] } });
  try {
    const o = await entra(a, []);
    assert.equal(o.r.estado, 'FAIL'); assert.match(o.texto, /não é de nenhuma unidade/); assert.equal(o.f.chamadas.length, 0);
  } finally { a.limpa(); }
  a = arvore({ perfil: {} });
  try {
    const o = await entra(a, []);
    assert.deepEqual([o.r.estado, o.r.aplica], ['ok', false]); assert.match(o.texto, /não se aplica/);
    assert.deepEqual(blocosComNode(a.d), [], 'sem entrada no perfil, o merge verificado não prepara nada para ela');
  } finally { a.limpa(); }
});

test('um diff sem nada a verificar (só documentação) é ok e diz-o; não lança nada; entrada_fila declarada mas em falta é «não correu»', async () => {
  let a = arvore();
  try {
    const { r, f, texto } = await entra(a, [], { ficheiros: ['docs/decisoes.md'] });
    assert.equal(r.estado, 'ok'); assert.equal(f.chamadas.length, 0); assert.match(texto, /nada a verificar/);
    assert.deepEqual(blocosComNode(a.d), ['api-testes', 'web-node']);
  } finally { a.limpa(); }
  a = arvore({ perfil: { entrada_fila: 'nao-existe.json' } });
  try {
    const o = await entra(a, []);
    assert.equal(o.r.estado, 'FAIL'); assert.match(o.texto, /NÃO CORREU.*nao-existe\.json não existe/);
  } finally { a.limpa(); }
});

test('testes node (TAP): corrida pela dona node-test, vermelho legível com o id da corrida longa (<dona>::<teste>), reproduzido na ponta do lote; saída sem TAP é «não correu»', async () => {
  const a = arvore({ extra: { 'web/lib/a.test.mjs': '' } });
  const ficheiros = ['web/lib/a.test.mjs'];
  const TAP_VERDE = { codigo: 0, texto: 'TAP version 13\nok 1 - a\n1..1\n# pass 1\n# fail 0\n' };
  const TAP_VERMELHO = { codigo: 1, texto: 'TAP version 13\n# Subtest: grupo\n    not ok 1 - o teste\n    ok 2 - outro\nnot ok 1 - grupo\n1..1\n# pass 0\n# fail 1\n' };
  try {
    let o = await entra(a, [TAP_VERDE], { ficheiros });
    assert.equal(o.r.estado, 'ok', o.texto);
    assert.deepEqual(o.f.chamadas.map((c) => c.comando), [['node', '--test', '--test-reporter=tap', 'web/lib/a.test.mjs']]);
    o = await entra(a, [TAP_VERMELHO, TAP_VERMELHO, TAP_VERDE], { ficheiros }); // junção, repetição (os mesmos ficheiros), ponta do lote
    assert.equal(o.r.estado, 'FAIL', o.texto);
    assert.equal(o.r.vermelhos[0].id, 'web-node::grupo > o teste');
    o = await entra(a, [{ codigo: 1, texto: 'crash' }], { ficheiros });
    assert.match(o.texto, /NÃO CORREU/);
  } finally { a.limpa(); }
});

test('lerResultado: um formato sem contagem legível nunca é verde', () => {
  assert.ok(lerResultado({ nome: 'x', formato: 'codigo' }, { codigo: 0, texto: 'ok' }).nc);
});

// Reprova do contrato: «a entrada aprova um merge que a corrida longa reprovaria». Oráculo: as provas de fixture (as respostas da corrida longa abaixo).
// Para cada prova, se a corrida longa dos MESMOS testes tem uma NOVA FALHA (vermelho na junção, verde na ponta do lote), a entrada nunca dá ok.
test('Reprova (oráculo das provas de fixture): um vermelho novo da corrida longa nos testes que a entrada escolhe nunca passa na entrada', async () => {
  const a = arvore();
  const provas = [
    { nome: 'nova estável', juncao: [VERMELHO(ID), VERMELHO(ID)], lote: VERDE(1), longa: 'REPROVADO' },
    { nome: 'nova e pré-existente', juncao: [VERMELHO(ID, 'tests/test_listas.py::t'), VERMELHO(ID, 'tests/test_listas.py::t')], lote: VERMELHO('tests/test_listas.py::t'), longa: 'REPROVADO' },
    { nome: 'não correu', juncao: [{ codigo: 2, texto: 'erro de recolha' }], lote: VERDE(1), longa: 'REPROVADO' },
  ];
  try {
    for (const p of provas) {
      const { r, texto } = await entra(a, [...p.juncao, p.lote]);
      assert.equal(r.estado, 'FAIL', `${p.nome}: a corrida longa dá ${p.longa}, a entrada não pode aprovar\n${texto}`);
    }
  } finally { a.limpa(); }
});

// ---------- o gancho `grafo` do perfil web-python-ts (perfis/stack/web-python-ts/entrada-fila-grafo.mjs) ----------
test('perfil web-python-ts, importsDe: from absoluto e relativo, nomes entre parênteses, import com alias e import preguiçoso dentro de função', async () => {
  const { importsDe } = await import(GRAFO);
  const t = 'from app.fabrica import criador, trabalho\nfrom .apoio import a, b  # nota\nfrom . import x\nfrom ..p import (\n  c,\n  d as e,\n)\nimport app.z.w as k, os\ndef f():\n    from app.l import m\n';
  assert.deepEqual(importsDe(t), [
    { nivel: 0, modulo: 'app.fabrica', nomes: ['criador', 'trabalho'] }, { nivel: 1, modulo: 'apoio', nomes: ['a', 'b'] }, { nivel: 1, modulo: '', nomes: ['x'] },
    { nivel: 2, modulo: 'p', nomes: ['c', 'd'] }, { nivel: 0, modulo: 'app.z.w', nomes: [] }, { nivel: 0, modulo: 'os', nomes: [] }, { nivel: 0, modulo: 'app.l', nomes: ['m'] },
  ]);
});

test('seleção: com o corte, entre testes à mesma distância ficam primeiro os que têm o nome do módulo alterado (test_fabrica_* para .../fabrica/*)', async () => {
  const a = arvore({ config: { ...CONFIG, grafo: 'grafo.mjs', max_ficheiros: 2 }, extra: { 'api/tests/test_aaa_antes.py': 'from app.fabrica import trabalho\n', 'api/tests/test_fabrica_zzz.py': 'from app.fabrica import trabalho\n' } });
  try {
    const s = await sel(a, ['api/app/fabrica/trabalho.py']);
    assert.deepEqual(nomes(s).slice(1), ['api/tests/test_fabrica_pedido.py', 'api/tests/test_fabrica_zzz.py'], 'test_aaa_antes (antes por ordem alfabética) fica de fora');
    assert.equal(s.truncado, true);
  } finally { a.limpa(); }
});

test('seleção: um teste alcançável por um apoio alterado (2 saltos grátis) e também a importar diretamente o módulo alterado fica com o caminho de menos saltos', async () => {
  const a = arvore({ extra: { 'api/app/m.py': 'v = 1\n', 'api/tests/apoio_m.py': 'from app.m import v\n', 'api/tests/apoio_m2.py': 'from .apoio_m import v\n', 'api/tests/test_m.py': 'from app.m import v\nfrom .apoio_m2 import v as w\n' } });
  try {
    const s = await sel(a, ['api/app/m.py', 'api/tests/apoio_m.py']), t = s.testes.find((x) => x.ficheiro === 'api/tests/test_m.py');
    assert.equal(t.distancia, 1);
    assert.match(t.razao, /importa api\/app\/m\.py$/);
  } finally { a.limpa(); }
});

// ---------- o seam real: o merge verificado com a entradaFila verdadeira (correr, TAP, lista e ponta do lote reais) ----------
// O critério do P10a para o seam («o pacote que o entrega liga-o e acrescenta o teste real»). O executor da corrida longa é o real, contado.
const MANIFESTO_DONA = { ...MANIFESTO, suites: [{ ...MANIFESTO.suites[0], ci_alvos: { ficheiros: ['web/lib/*.test.mjs'], comando: ['node', '--test', '--test-reporter=tap', '{alvos}'] } }] };
function repoComEntrada() {
  const r = repo({ manifesto: MANIFESTO_DONA });
  r.comOrigin();
  r.ramo('lote-x', () => {
    r.escreve('forge/perfis/t/perfil.json', JSON.stringify({ versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa.json', entrada_fila: 'entrada-fila.json' }));
    r.escreve('forge/perfis/t/entrada-fila.json', JSON.stringify({ versao: 1, orcamento_s: 120, fixos: [{ classe: 'registos', quando: ['web/lib/registos/**'], ficheiros: ['web/lib/m.test.mjs'] }] }));
  });
  return r;
}
const semEntrega = { entrega: { exige: () => [] } };
const provasDe = (r) => readdirSync(join(r.d, '.forge', 'merge-verificado')).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(readFileSync(join(r.d, '.forge', 'merge-verificado', n), 'utf8')));

test('seam real (critério 1 e Reprova): a entrada reprova um ticket que parte a checagem fixa: o merge verificado sai 1, a corrida longa não arranca, o lote não muda e a prova guarda a entrada', async () => {
  const r = repoComEntrada();
  try {
    r.ramo('ticket', () => { r.escreve('web/lib/registos/r.txt', 'r'); r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'); }, 'lote-x');
    const antes = r.g('rev-parse', 'lote-x'), corridas = [];
    const o = await emProcesso(r, ['ticket', 'lote-x'], { executar: (a, x) => { corridas.push(a); return executa(a, x); }, entrada: entradaFila, seams: semEntrega });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /fixo: registos/);
    assert.match(o.texto, /NOVA FALHA front::versao um: falha na junção e passa na ponta do lote/);
    assert.match(o.texto, /REPROVADO na entrada da fila/);
    assert.equal(corridas.length, 0, 'a corrida longa nunca arrancou');
    assert.equal(r.g('rev-parse', 'lote-x'), antes, 'o lote não mudou');
    assert.equal(provasDe(r).find((p) => p.entrada)?.entrada.estado, 'FAIL');
  } finally { r.limpa(); }
});

test('seam real (nunca substitui o merge verificado): a entrada verde num ticket fora das classes não aprova; a corrida longa corre e reprova a NOVA FALHA', async () => {
  const r = repoComEntrada();
  try {
    r.ramo('ticket', () => r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'), 'lote-x');
    const antes = r.g('rev-parse', 'lote-x'), corridas = [];
    const o = await emProcesso(r, ['ticket', 'lote-x'], { executar: (a, x) => { corridas.push(a); return executa(a, x); }, entrada: entradaFila, seams: semEntrega });
    assert.match(o.texto, /entrada-fila: nada a verificar/);
    assert.ok(corridas.length > 0, 'a corrida longa correu');
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /NOVA FALHA/);
    assert.doesNotMatch(o.texto, /REPROVADO na entrada da fila/);
    assert.equal(r.g('rev-parse', 'lote-x'), antes, 'o lote não mudou');
  } finally { r.limpa(); }
});

// P19 (seguimento do P11, decisão do orquestrador de 09/12): o `env` do preflight do perfil (ex.: o Python do lock) chega a TODAS as corridas da
// entrada, na junção e na ponta do lote (sem ele uma dona que dependa desse ambiente dava «não correu»); o merge verificado passa-lho
test('o env do preflight chega a todas as corridas da entrada (junção, repetição e reprodução na ponta do lote)', async () => {
  const a = arvore();
  try {
    const f = falso([VERMELHO(ID), VERMELHO(ID), VERDE(1)]);
    await entradaFila({ raiz: a.d, w: a.d, A, B, ficheiros: FICH, saida: () => {}, correr: f.correr, worktreeEm: f.worktreeEm, conhecidas: new Set(), env: { FORGE_TEST_PYTHON: '/cache/py/bin/python' } });
    assert.equal(f.chamadas.length, 3);
    for (const c of f.chamadas) assert.equal(c.env.FORGE_TEST_PYTHON, '/cache/py/bin/python');
  } finally { a.limpa(); }
});
