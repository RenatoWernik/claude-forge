// Oráculo do merge-verificado.mjs (P10a; porta de ads:…/testes/merge-verificado.test.mjs no ramo fix-win-seletivo): dois ramos sintéticos em
// que cada um sozinho passa e a junção parte o teste do outro lado; «pré-existente» só com lista ou reprodução no destino; a nota «já falhava» nunca vale
// por si; nenhum ramo real muda antes de verde. Saem deste ficheiro (motivo no PLANO, P10a «como ficou»): «classe 3: o preflight só pede node_modules…» e
// «classe 3: um bloco de backend com precisa_node» (o preflight real: estão em merge-verificado-preflight.test.mjs, P14a), «o mapa recusa à partida um
// leitor de catálogo» (é do afetadas, P05).
import './ambiente-executor.mjs'; // disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problemasDeForma } from '../motor/falhas-conhecidas.mjs';
import { executa } from '../motor/executor.mjs';
import { falhasDeSaida as falhasDoNucleo, reproduzNoDestino, uniaoDeFicheiros, vermelhos } from '../motor/merge-verificado.mjs';
import { FORMATOS } from './apoio/perfil-de-teste.mjs';
const falhasDeSaida = (s, texto) => falhasDoNucleo(s, texto, FORMATOS); // P19a: os formatos pytest e playwright vêm do perfil de teste
import { CMD, LISTA, MANIFESTO, emProcesso, emProcessoOuErro, entradaDaLista, espera, ghFalso, juncaoVermelha, lista, repo, tabelaDoFecho } from './apoio/mv-repo.mjs';

const MODELOS = fileURLToPath(new URL('../../modelos/', import.meta.url));

test('critério 1: cada lado sozinho passa e a junção parte o teste do outro lado: sai 1 com NOVA FALHA; o destino não muda', () => {
  const r = repo();
  try {
    juncaoVermelha(r);
    const antes = r.g('rev-parse', 'lado-a');
    const o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /NOVA FALHA front::versao um \(b\)/);
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'o destino real nunca muda antes de verde');
    assert.equal(r.g('worktree', 'list').split('\n').length, 1, 'a worktree descartável saiu');
  } finally { r.limpa(); }
});

test('critério 1: a junção verde sai 0; --aplicar avança o destino ao commit verificado', () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b\n'));
    const antes = r.g('rev-parse', 'lado-a');
    let o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'sem --aplicar nada muda');
    o = r.corre(['lado-b', 'lado-a', '--aplicar']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    const depois = r.g('rev-parse', 'lado-a');
    assert.notEqual(depois, antes);
    assert.deepEqual(r.g('rev-list', '--parents', '-1', depois).split(' ').slice(1).sort(), [antes, r.g('rev-parse', 'lado-b')].sort());
  } finally { r.limpa(); }
});

test('--aplicar com o destino em checkout: o fast-forward faz-se nessa worktree (a árvore de trabalho acompanha)', () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
    r.g('checkout', '-q', 'lado-a');
    const o = r.corre(['lado-b', 'lado-a', '--aplicar']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.ok(existsSync(join(r.d, 'web/lib/o.txt')), 'o ficheiro do outro lado chegou à árvore de trabalho');
    assert.equal(r.g('status', '--porcelain', '--untracked-files=no'), '');
  } finally { r.limpa(); }
});

test('conflito: sai 1 e diz quais ficheiros; nada muda', () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'));
    r.ramo('lado-b', () => r.escreve('web/lib/m.mjs', 'export const versao = 3;\n'));
    const antes = r.g('rev-parse', 'lado-a');
    const o = r.corre(['lado-b', 'lado-a', '--aplicar']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /CONFLITO.*m\.mjs/);
    assert.equal(r.g('rev-parse', 'lado-a'), antes);
  } finally { r.limpa(); }
});

test('critério 2: a nota «já falhava» não vale: um vermelho que passa no destino é NOVA FALHA, com a nota recusada', () => {
  const r = repo();
  try {
    juncaoVermelha(r);
    const o = r.corre(['lado-b', 'lado-a', '--ja-falhava', 'front::versao um (b)']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /NOVA FALHA .*versao um \(b\).*a nota «já falhava» não se confirma/);
  } finally { r.limpa(); }
});

test('critério 2: um vermelho que se reproduz no destino é pré-existente e a prova fica gravada; sem nada novo sai 0', () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => { r.escreve('web/lib/t0.test.mjs', espera('ja vermelho', 99)); r.novoManifesto(CMD('m.test.mjs', 't0.test.mjs')); });
    r.ramo('lado-b', () => r.escreve('web/lib/n.txt', 'b\n'));
    const o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /PRÉ-EXISTENTE .*ja vermelho.*reproduzida em/);
    const pasta = join(r.d, '.forge', 'merge-verificado');
    const provas = readdirSync(pasta).filter((n) => n.endsWith('.json'));
    assert.equal(provas.length, 1);
    const p = JSON.parse(readFileSync(join(pasta, provas[0]), 'utf8'));
    assert.deepEqual(p.falhas.map((f) => [f.classe, f.id]), [['pre-existente', 'front::ja vermelho']]);
    assert.equal(p.falhas[0].prova, 'reproduzida no destino');
    assert.ok(existsSync(join(pasta, p.falhas[0].log)), 'o log do destino fica guardado');
  } finally { r.limpa(); }
});

test('critério 2: um vermelho que só está na lista do DESTINO é pré-existente (a lista que o ramo traz não conta)', () => {
  const r = repo();
  try {
    const entrada = entradaDaLista('front::versao um (b)');
    r.ramo('lado-a', () => { r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'); r.escreve('web/lib/m.test.mjs', espera('versao dois', 2)); });
    r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', espera('versao um (b)', 1)); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); r.escreve(LISTA, lista(entrada)); });
    let o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /NOVA FALHA/);
    r.g('checkout', '-q', 'lado-a'); r.escreve(LISTA, lista(entrada)); r.g('add', '.'); r.g('commit', '-q', '-m', 'lista');
    o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /PRÉ-EXISTENTE .*versao um \(b\).*forge\/falhas-conhecidas\.json: #999/);
  } finally { r.limpa(); }
});

// emenda 6 (decisão do orquestrador): --aplicar NUNCA avança a principal, em nenhum modo e em nenhuma grafia; oráculo: a principal `tronco` (nenhum
// `main` escrito no código sobrevive), as grafias `tronco`, `refs/heads/tronco` e as de outra caixa (num disco sem caixa são o mesmo ficheiro), os modos `lotes` e `direto`
for (const modo of ['lotes', 'direto']) {
  test(`emenda 6 (${modo}): --aplicar recusa a principal (saída 2) e ela não muda`, () => {
    const r = repo({ config: { modo, ramos: { principal: 'tronco' } } });
    try {
      r.g('branch', 'tronco', 'base');
      r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b\n'));
      const antes = r.g('rev-parse', 'tronco');
      for (const destino of ['tronco', 'refs/heads/tronco', 'TRONCO', 'refs/heads/Tronco']) {
        const o = r.corre(['lado-b', destino, '--aplicar']);
        assert.equal(o.status, 2, `${destino}: ${o.stdout}${o.stderr}`);
        // noutra caixa: no Windows o ref resolve-se (o mesmo ficheiro) e a guarda recusa-o; num disco com caixa o ramo nem existe (rev-parse: também 2)
        if (/tronco$/.test(destino)) assert.match(o.stderr, /--aplicar nunca avança a principal \(tronco\)/);
        else assert.match(o.stderr, /--aplicar nunca avança a principal \(tronco\)|git rev-parse/);
      }
      assert.equal(r.g('rev-parse', 'tronco'), antes);
      assert.equal(r.corre(['lado-b', 'tronco']).status, 0, 'o ensaio para a principal corre');
    } finally { r.limpa(); }
  });
}

test('--so é um ensaio parcial: recusa --aplicar e uma suíte que não está entre as afetadas; sozinho corre só essa suíte', () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
    assert.equal(r.corre(['lado-b', 'lado-a', '--so', 'front', '--aplicar']).status, 2);
    const fora = r.corre(['lado-b', 'lado-a', '--so', 'outra']);
    assert.equal(fora.status, 2);
    assert.match(fora.stderr, /nenhuma das suítes de --so/);
    const o = r.corre(['lado-b', 'lado-a', '--so', 'front']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /ENSAIO PARCIAL/);
  } finally { r.limpa(); }
});

// projeto anterior #461: o ensaio de um lote para a principal recusa (saída 2, antes de qualquer suíte) sem a tabela do fecho (achados.pasta da config); o `gh` é injetado
test('#461: lote → principal sem a tabela do fecho recusa antes de correr suítes; com a tabela (e um gh falso) passa à verificação', async () => {
  const r = repo(), fechos = join(r.d, '.forge', 'fechos'), gh = ghFalso(mkdtempSync(join(tmpdir(), 'gh-mv-')), 470);
  try {
    r.g('branch', 'main', 'base');
    r.ramo('lote-y', () => r.escreve('web/lib/o.txt', 'b\n'));
    let o = await emProcessoOuErro(r, ['lote-y', 'main'], { gh });
    assert.match(String(o.erro?.message), /lote-y: sem o achados.md do fecho/);
    mkdirSync(join(fechos, 'fecho-lote-y'), { recursive: true });
    writeFileSync(join(fechos, 'fecho-lote-y', 'achados.md'), tabelaDoFecho(471));
    o = await emProcessoOuErro(r, ['lote-y', 'main'], { gh });
    assert.match(String(o.erro?.message), /#471 não existe ou não tem o rótulo virar-checagem/);
    writeFileSync(join(fechos, 'fecho-lote-y', 'achados.md'), tabelaDoFecho(470));
    o = await emProcessoOuErro(r, ['lote-y', 'main'], { gh });
    assert.equal(o.erro, null, String(o.erro?.stack));
    assert.match(o.texto, /suítes afetadas/); // passou a recusa e arrancou a verificação
    r.ramo('ticket-z', () => r.escreve('web/lib/z.txt', 'z\n'));
    o = await emProcessoOuErro(r, ['ticket-z', 'main'], { gh }); // um ramo que não é lote nunca é afetado
    assert.equal(o.erro, null, String(o.erro?.stack));
  } finally { r.limpa(); rmSync(dirname(gh), { recursive: true, force: true }); }
});

// projeto anterior #460 critério 4: nenhum lote recebe trabalho novo sem ter a principal mais recente
function loteAtrasadoDaMain(r, lote = 'lote-x', conflito = false) {
  r.ramo('principal', () => r.escreve(`web/lib/${conflito ? 'c' : 'main'}.txt`, 'main\n'));
  r.comOrigin('principal');
  r.ramo(lote, () => r.escreve(`web/lib/${conflito ? 'c' : 'lote'}.txt`, 'lote\n')); // nasceu de `base`: não tem o commit novo da principal
  r.ramo('ticket', () => r.escreve('web/lib/ticket.txt', 'ticket\n'));
}

test('critério 2: um lote atrás da origin/main recusa um ramo sem a main e um com uma main ANTIGA; nada muda, nem corre suíte', () => {
  const r = repo();
  try {
    loteAtrasadoDaMain(r);
    r.g('checkout', '-q', '-b', 'antiga', 'principal'); r.escreve('web/lib/antiga.txt', 'a\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'antiga');
    r.g('checkout', '-q', 'principal'); r.escreve('web/lib/main2.txt', 'm2\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'main 2');
    r.g('push', '-q', 'origin', 'principal:main');
    const antes = r.g('rev-parse', 'lote-x');
    for (const origem of ['ticket', 'antiga']) {
      const o = r.corre([origem, 'lote-x', '--aplicar']);
      assert.equal(o.status, 2, origem + ': ' + o.stdout + o.stderr);
      assert.match(o.stderr, /junte primeiro a principal neste lote/, origem);
      assert.doesNotMatch(o.stdout, /suítes afetadas/, 'recusa antes de correr testes');
    }
    assert.equal(r.g('rev-parse', 'lote-x'), antes);
    assert.equal(r.g('worktree', 'list').split('\n').length, 1, 'nenhuma worktree descartável ficou');
  } finally { r.limpa(); }
});

test('critério 2 (opção B): um fix que contém a ponta da origin/main entra no lote atrás dela; o lote fica com a main', () => {
  const r = repo();
  try {
    loteAtrasadoDaMain(r);
    r.g('checkout', '-q', '-b', 'fix2', 'principal'); r.escreve('web/lib/fix.txt', 'f\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'fix2');
    const o = r.corre(['fix2', 'lote-x', '--aplicar']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    r.g('merge-base', '--is-ancestor', 'origin/main', 'lote-x');
  } finally { r.limpa(); }
});

test('critério 2 (opção B): main → lote com CONFLITO sai 1; a resolução (lote+main resolvido) entra no lote', () => {
  const r = repo();
  try {
    loteAtrasadoDaMain(r, 'lote-x', true);
    let o = r.corre(['origin/main', 'lote-x']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /CONFLITO.*c\.txt/);
    r.g('checkout', '-q', '-b', 'resolucao', 'lote-x');
    spawnSync('git', ['-C', r.d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '--no-edit', 'origin/main'], { encoding: 'utf8', windowsHide: true }); // pára no conflito
    r.escreve('web/lib/c.txt', 'resolvido\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'resolve o conflito main+lote');
    o = r.corre(['resolucao', 'lote-x', '--aplicar']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    r.g('merge-base', '--is-ancestor', 'origin/main', 'lote-x');
  } finally { r.limpa(); }
});

test('critério 2: juntar a própria origin/main ao lote atrás dela é permitido; depois o lote aceita o ticket', () => {
  const r = repo();
  try {
    loteAtrasadoDaMain(r);
    let o = r.corre(['origin/main', 'lote-x', '--aplicar']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    r.g('merge-base', '--is-ancestor', 'origin/main', 'lote-x');
    o = r.corre(['ticket', 'lote-x', '--aplicar']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.doesNotMatch(o.stderr, /junte primeiro/);
  } finally { r.limpa(); }
});

test('critério 2: o ensaio e o destino origin/lote-* também recusam; um destino que não é lote não é afetado; em modo direto nenhum ramo é lote', () => {
  const r = repo();
  try {
    loteAtrasadoDaMain(r);
    r.g('update-ref', 'refs/remotes/origin/lote-x', r.g('rev-parse', 'lote-x'));
    for (const destino of ['lote-x', 'origin/lote-x', 'refs/heads/lote-x']) {
      const o = r.corre(['ticket', destino]);
      assert.equal(o.status, 2, `${destino}: ${o.stdout}${o.stderr}`);
      assert.match(o.stderr, /junte primeiro a principal neste lote/);
    }
    r.g('branch', 'integracao', 'lote-x'); // atrás da main, mas não é lote: a regra é dos lotes
    assert.equal(r.corre(['ticket', 'integracao']).status, 0);
  } finally { r.limpa(); }
  const d = repo({ config: { modo: 'direto' } });
  try {
    loteAtrasadoDaMain(d);
    const o = d.corre(['ticket', 'lote-x']);
    assert.equal(o.status, 0, `modo direto: ${o.stdout}${o.stderr}`);
  } finally { d.limpa(); }
});

test('critério 2: a configuração das regras é a do DESTINO: um ticket que muda o prefixo dos lotes no seu forge.config.json não se absolve', () => {
  const r = repo();
  try {
    loteAtrasadoDaMain(r);
    r.g('checkout', '-q', 'ticket'); r.escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ramos: { prefixo_lote: 'outro-' } })); r.g('add', '.'); r.g('commit', '-q', '-m', 'muda o prefixo');
    const o = r.corre(['ticket', 'lote-x']);
    assert.equal(o.status, 2, o.stdout + o.stderr);
    assert.match(o.stderr, /junte primeiro a principal neste lote/);
  } finally { r.limpa(); }
});

test('critério 2: sem conseguir atualizar a origin/main (sem remoto) o lote não recebe nada (falha fechada)', () => {
  const r = repo();
  try {
    r.ramo('lote-x', () => r.escreve('web/lib/lote.txt', 'lote\n'));
    r.ramo('ticket', () => r.escreve('web/lib/ticket.txt', 'ticket\n'));
    const o = r.corre(['ticket', 'lote-x']);
    assert.equal(o.status, 2, o.stdout + o.stderr);
    assert.match(o.stderr, /não consegui atualizar origin\/main.*o lote não recebe nada/);
  } finally { r.limpa(); }
});

test('critério 2: um lote que já tem a origin/main aceita o ticket', () => {
  const r = repo();
  try {
    loteAtrasadoDaMain(r);
    r.g('checkout', '-q', 'lote-x'); r.g('merge', '-q', '--no-edit', 'principal');
    r.g('checkout', '-q', 'ticket'); r.g('merge', '-q', '--no-edit', 'lote-x');
    const o = r.corre(['ticket', 'lote-x']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
  } finally { r.limpa(); }
});

test('a união dos dois lados: git diff base..A ∪ base..B', () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => r.escreve('a.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('b.txt', 'b'));
    assert.deepEqual(uniaoDeFicheiros(r.d, 'lado-a', 'lado-b'), ['a.txt', 'b.txt']);
  } finally { r.limpa(); }
});

test('falhas por formato: pytest FAILED/ERROR, TAP not ok, Playwright, e a unidade quando nada se lê', () => {
  const py = 'x\n=== short test summary info ===\nFAILED tests/test_a.py::test_x - assert 1 == 2\nERROR tests/test_b.py::test_y - boom\n2 failed, 5 passed in 1.0s\n';
  assert.deepEqual(falhasDeSaida({ formato: 'pytest', nome: 'backend-01' }, py), ['tests/test_a.py::test_x', 'tests/test_b.py::test_y']);
  const tap = 'TAP version 13\n# Subtest: grupo\n    # Subtest: dentro\n    not ok 1 - dentro\n    ok 2 - fora\nnot ok 1 - grupo\n1..1\n# pass 1\n# fail 1\n';
  assert.deepEqual(falhasDeSaida({ formato: 'tap', nome: 'front' }, tap), ['front::grupo > dentro']);
  const pw = '  1) [chromium] › e2e/equipa.spec.ts:10:5 › lista a equipa ────────\n\n  2) [chromium] › e2e/x.spec.ts:3:1 › y ──\n  2 failed\n';
  assert.deepEqual(falhasDeSaida({ formato: 'playwright', nome: 'e2e-1' }, pw), ['[chromium] › e2e/equipa.spec.ts › lista a equipa', '[chromium] › e2e/x.spec.ts › y']);
  assert.deepEqual(falhasDeSaida({ formato: 'playwright', nome: 'e2e-1' }, '  1) [chromium] › e2e/a.spec.ts:99:7 › t ──\n'), ['[chromium] › e2e/a.spec.ts › t']);
  assert.deepEqual(falhasDeSaida({ formato: 'pytest', nome: 'b' }, 'FAILED tests/t.py::test_x[a b] - assert 0\nFAILED tests/t.py::test_y\n'), ['tests/t.py::test_x[a b]', 'tests/t.py::test_y']);
  assert.deepEqual(falhasDeSaida({ formato: 'codigo', nome: 'lint' }, 'erro qualquer'), ['unidade:lint']);
  assert.deepEqual(falhasDeSaida({ formato: 'pytest', nome: 'backend-01' }, 'nada legível'), ['unidade:backend-01']);
});

// emenda 11: o teste do projeto anterior lia a lista e o mapa do projeto anterior; aqui, a lista que o forge init escreve (o modelo do Forge)
test('a lista de falhas conhecidas que o forge init escreve tem a forma estrita (teste, motivo, issue #N, dono e data)', () => {
  const l = JSON.parse(readFileSync(join(MODELOS, 'falhas-conhecidas.json'), 'utf8'));
  assert.equal(l.versao, 1);
  assert.deepEqual(problemasDeForma(l), []);
});

test('classe 1: um id ao nível da unidade (`unidade:`) nunca é pré-existente por reprodução; um id lido continua a comparar-se pelo nome', () => {
  const no = [{ suite: 'b1', ids: ['unidade:b1'], falhados: 2, texto: 'erro' }];
  for (const falhados of [1, 2, 3]) assert.ok(!reproduzNoDestino({ id: 'unidade:b1', suite: 'b1', falhados }, no), `unidade:b1 com ${falhados} vermelhos`);
  assert.ok(reproduzNoDestino({ id: 'tests/x.py::t', suite: 'b1', falhados: 9 }, [{ suite: 'b1', ids: ['tests/x.py::t'], falhados: 1, texto: 'FAILED tests/x.py::t' }]));
  assert.ok(!reproduzNoDestino({ id: 'tests/x.py::t', suite: 'b2', falhados: 1 }, [{ suite: 'b1', ids: ['tests/x.py::t'], falhados: 1, texto: 'x' }]));
});

// uma pasta com a configuração e o manifesto (o vermelhos() lê o manifesto pelo forge.config.json)
function pastaComManifesto(prefixo) {
  const w = mkdtempSync(join(tmpdir(), prefixo));
  mkdirSync(join(w, 'forge'));
  writeFileSync(join(w, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
  writeFileSync(join(w, 'forge', 'suites.json'), JSON.stringify(MANIFESTO));
  return w;
}
test('classe 2: um log de prova vazio não reproduz nada; uma unidade «pass» com 0 testes é vermelha', () => {
  assert.ok(!reproduzNoDestino({ id: 'tests/x.py::t', suite: 'b1' }, [{ suite: 'b1', ids: ['tests/x.py::t'], texto: '' }]));
  assert.ok(!reproduzNoDestino({ id: 'tests/x.py::t', suite: 'b1' }, [{ suite: 'b1', ids: ['tests/x.py::t'], texto: '  \n' }]));
  const w = pastaComManifesto('mv-verm-');
  try {
    const v = vermelhos(w, { unidades: [{ suite: 'front', estado: 'pass', pass: 0, fail: 0, skip: 0 }, { suite: 'front', estado: 'pass', pass: 3, fail: 0 }] });
    assert.deepEqual(v.map((x) => x.ids), [['unidade:front']], 'só a que correu 0 testes');
  } finally { rmSync(w, { recursive: true, force: true }); }
});

// uma suíte `codigo` que sai ≠ 0 (um ambiente que não arranca) nos dois lados: era «PRÉ-EXISTENTE unidade:…» e VERDE (o 1.º merge verificado real do projeto anterior)
const FALHA_DE_AMBIENTE = ['node', '-e', 'process.stderr.write("sem banco"); process.exit(1)'];
function falhaNosDoisLados(r) {
  r.novoManifesto(FALHA_DE_AMBIENTE);
  r.g('add', '.'); r.g('commit', '-q', '-m', 'manifesto');
  r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
  r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
}
test('classes 1 e 4 ponta a ponta: uma falha de ambiente nos dois lados é NOVA FALHA (sai 1), nunca VERDE, e os logs da junção ficam em .forge/merge-verificado/', () => {
  const r = repo();
  try {
    falhaNosDoisLados(r);
    const antes = r.g('rev-parse', 'lado-a');
    const o = r.corre(['lado-b', 'lado-a', '--aplicar']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /NOVA FALHA unidade:front \(front\): falha na junção \(unidade inteira: não se reproduz no destino\)/);
    assert.doesNotMatch(o.stdout, /VERDE|PRÉ-EXISTENTE|passa em/);
    assert.equal(r.g('rev-parse', 'lado-a'), antes, 'o destino não avança');
    const pasta = join(r.d, '.forge', 'merge-verificado');
    const logs = readdirSync(pasta, { recursive: true }).map(String).filter((f) => /juncao.*\.(?:tap|err)$/.test(f));
    assert.ok(logs.some((f) => readFileSync(join(pasta, f), 'utf8').includes('sem banco')), `os logs da worktree descartável foram guardados: ${logs}`);
  } finally { r.limpa(); }
});

test('classe 1: uma falha ao nível da unidade só passa pela lista do destino', () => {
  const r = repo();
  try {
    falhaNosDoisLados(r);
    r.g('checkout', '-q', 'lado-a'); r.escreve(LISTA, lista(entradaDaLista('unidade:front', '#1', 'ambiente'))); r.g('add', '.'); r.g('commit', '-q', '-m', 'lista');
    const o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /PRÉ-EXISTENTE unidade:front \(forge\/falhas-conhecidas\.json/);
  } finally { r.limpa(); }
});

test('classe 2 ponta a ponta: uma suíte que corre 0 testes é erro (NOVA FALHA), nunca verde', () => {
  const r = repo();
  try {
    r.novoManifesto(['node', '-e', 'console.log("TAP version 13"); console.log("1..0")']);
    r.g('add', '.'); r.g('commit', '-q', '-m', 'manifesto');
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
    const o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.doesNotMatch(o.stdout, /VERDE/);
  } finally { r.limpa(); }
});

// classe 3 (emenda 3): com `ambiente` no manifesto o gancho `preflight` do perfil corre em cada worktree descartável antes de qualquer suíte; um ambiente
// partido sai 4 sem correr nada nem tocar no destino. O gancho aqui é um falso do perfil (o real é do P14a) que confere as variáveis do manifesto.
test('classe 3 ponta a ponta: com o ambiente de testes partido o preflight do perfil falha primeiro: sai 4, sem correr suíte nem tocar no destino', () => {
  const r = repo();
  try {
    r.escreve('forge/suites.json', JSON.stringify({ ...MANIFESTO, ambiente: ['MV_VARIAVEL_DE_TESTE_QUE_NAO_EXISTE'] }));
    r.escreve('forge/perfis/t/perfil.json', JSON.stringify({ versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa-suites.json', preflight: 'preflight.mjs' }));
    r.escreve('forge/perfis/t/preflight.mjs', 'export const preflight = ({ manifesto }) => { const f = manifesto.ambiente.filter((v) => !process.env[v]); return { problemas: f.length ? [`variáveis em falta: ${f.join(", ")}`] : [] }; };\n');
    r.g('add', '.'); r.g('commit', '-q', '-m', 'ambiente');
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
    const antes = r.g('rev-parse', 'lado-a');
    let o = r.corre(['lado-b', 'lado-a', '--aplicar'], { MV_VARIAVEL_DE_TESTE_QUE_NAO_EXISTE: '' });
    assert.equal(o.status, 4, o.stdout + o.stderr);
    assert.match(o.stdout + o.stderr, /preflight AMBIENTE: variáveis em falta: MV_VARIAVEL_DE_TESTE_QUE_NAO_EXISTE/);
    assert.doesNotMatch(o.stdout, /executor:|VERDE/);
    assert.equal(r.g('rev-parse', 'lado-a'), antes);
    assert.equal(r.g('worktree', 'list').split('\n').length, 1);
    o = r.corre(['lado-b', 'lado-a'], { MV_VARIAVEL_DE_TESTE_QUE_NAO_EXISTE: 'sim' });
    assert.equal(o.status, 0, `com o ambiente certo corre: ${o.stdout}${o.stderr}`);
  } finally { r.limpa(); }
});

test('o id de uma entrada da lista é o que o script imprime para um teste de node --test (formato TAP)', () => {
  const tap = 'TAP version 13\n# Subtest: um teste\nnot ok 1 - um teste\n# Subtest: outro\nok 2 - outro\n1..2\n# pass 1\n# fail 1\n';
  assert.deepEqual(falhasDeSaida({ formato: 'tap', nome: 'scripts' }, tap), ['scripts::um teste']);
});

test('projeto anterior #457 ponta a ponta: um ramo que acrescenta uma entrada na issue que já tem entradas no destino reprova antes dos testes; com issue nova passa', () => {
  const r = repo();
  try {
    const l = (...xs) => lista(...xs.map(([t, i]) => entradaDaLista(t, i, 'm')));
    r.escreve(LISTA, l(['x::a', '#441'])); r.g('add', '.'); r.g('commit', '-q', '-m', 'lista');
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve(LISTA, l(['x::a', '#441'], ['x::b', '#441'])));
    let o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /LISTA CRESCEU entrada nova sem issue nova.*x::b/);
    assert.doesNotMatch(o.stdout, /VERDE/);
    r.g('checkout', '-q', 'lado-b'); r.escreve(LISTA, l(['x::a', '#441'], ['x::b', '#500'])); r.g('add', '.'); r.g('commit', '-q', '-m', 'issue nova');
    o = r.corre(['lado-b', 'lado-a']);
    assert.doesNotMatch(o.stdout, /LISTA CRESCEU/, o.stdout);
  } finally { r.limpa(); }
});

test('skips: uma unidade que correu 0 testes mas saltou N>0 (shards com tudo `skipped` por desenho) é verde; 0 correram e 0 saltaram é erro', () => {
  const w = pastaComManifesto('mv-skips-');
  try {
    const u = (extra) => ({ suite: 'front', estado: 'pass', pass: 0, fail: 0, skip: 0, todo: 0, ...extra });
    assert.deepEqual(vermelhos(w, { unidades: [u({ skip: 118 })] }), [], '118 saltados por desenho: verde');
    assert.deepEqual(vermelhos(w, { unidades: [u({ todo: 2 })] }), [], 'só `todo`: o executor também o aceita');
    assert.deepEqual(vermelhos(w, { unidades: [u({ pass: 3 })] }), []);
    assert.deepEqual(vermelhos(w, { unidades: [u()] }).map((x) => x.ids), [['unidade:front']], 'nada correu nem saltou: erro');
    assert.deepEqual(vermelhos(w, { unidades: [{ suite: 'front', estado: 'pass' }] }).map((x) => x.ids), [['unidade:front']], 'sem contagens: erro');
  } finally { rmSync(w, { recursive: true, force: true }); }
});

test('skips ponta a ponta: um shard do Playwright com tudo saltado não reprova a junção', () => {
  const r = repo();
  try {
    r.escreve('forge/suites.json', JSON.stringify({ ...MANIFESTO, suites: [{ ...MANIFESTO.suites[0], nome: 'e2e-9', formato: 'playwright', comando: ['node', '-e', 'console.log("  118 skipped")'] }] }));
    r.g('add', '.'); r.g('commit', '-q', '-m', 'skips');
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
    const o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /VERDE \(sem vermelhos\)/);
  } finally { r.limpa(); }
});

// a lista da origin/main vale quando a ORIGEM é exatamente a ponta dela; a de um ramo de ticket nunca
test('lista da origin/main: com a origem exatamente na ponta da origin/main a lista dela vale; com outra origem (mesmo com a mesma lista) não', () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => { r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'); r.escreve('web/lib/m.test.mjs', espera('versao dois', 2)); });
    r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', espera('versao um (b)', 1)); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); r.escreve(LISTA, lista(entradaDaLista('front::versao um (b)', '#440', 'catálogo'))); });
    r.g('update-ref', 'refs/remotes/origin/main', 'lado-b');
    r.g('checkout', '-q', '-b', 'lado-c', 'lado-b'); r.escreve('web/lib/extra.txt', 'x'); r.g('add', '.'); r.g('commit', '-q', '-m', 'um ticket por cima da main');
    let o = r.corre(['origin/main', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /PRÉ-EXISTENTE front::versao um \(b\) \(forge\/falhas-conhecidas\.json: #440/);
    o = r.corre(['lado-c', 'lado-a']);
    assert.equal(o.status, 1, 'um ramo de ticket não pode trazer a sua lista, nem que seja igual à da main');
    assert.match(o.stdout, /NOVA FALHA front::versao um \(b\)/);
  } finally { r.limpa(); }
});

// emenda 9: os contratos com os outros pacotes: a worktree descartável em <tmp>/mv-XXXXXX (o portão, P07, reconhece-a), a mensagem do merge (o
// vigia-parados, P16, lê-a do git log) e as provas em .forge/merge-verificado/ (<id>.json, ultima/)
test('emenda 9: a worktree descartável é <tmp>/mv-*, a mensagem do merge é «merge-verificado: <origem> em <destino>» e as provas ficam nos nomes de sempre', async () => {
  const r = repo();
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
    const raizes = [];
    const o = await emProcesso(r, ['lado-b', 'lado-a', '--aplicar'], { executar: (argv, x) => { raizes.push(argv[argv.indexOf('--raiz') + 1]); return executa(argv, x); } });
    assert.equal(o.codigo, 0, o.texto);
    assert.ok(raizes.length && raizes.every((w) => resolve(dirname(w)) === resolve(tmpdir()) && /^mv-/.test(basename(w))), raizes.join(', '));
    assert.equal(r.g('log', '-1', '--format=%s', 'lado-a'), 'merge-verificado: lado-b em lado-a');
    const pasta = join(r.d, '.forge', 'merge-verificado');
    assert.ok(readdirSync(pasta).some((f) => /^[0-9a-f]{7}-[0-9a-f]{7}\.json$/.test(f)), 'a prova <origem>-<destino>.json');
    assert.ok(existsSync(join(pasta, 'ultima', 'lado-a--lado-b.json')), 'o registo da última corrida completa');
  } finally { r.limpa(); }
});

// projeto anterior #711: duas corridas na mesma worktree partiam-se uma à outra (o mesmo .forge e o mesmo contentor de testes). Oráculo: uma corrida viva (um processo
// à parte com o cadeado) → a segunda sai 5 sem tocar em nada; o cadeado de um processo morto recupera-se; nenhuma saída deixa o cadeado para trás.
test('#711: uma segunda corrida na mesma worktree sai 5 («ocupado»); o cadeado de um processo morto recupera-se; nenhuma saída o deixa ficar', async () => {
  const r = repo();
  const vivo = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true });
  try {
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'));
    const cadeado = join(r.d, '.forge', 'merge-verificado', 'cadeado.lock');
    mkdirSync(dirname(cadeado), { recursive: true });
    writeFileSync(cadeado, JSON.stringify({ pid: vivo.pid, token: 'outro', argv: ['main', 'lote-x'], inicio: '2026-12-08T10:00:00Z' }));
    let o = r.corre(['lado-b', 'lado-a', '--aplicar']);
    assert.equal(o.status, 5, o.stdout + o.stderr);
    assert.match(o.stderr, new RegExp(`outra corrida do merge verificado já corre nesta worktree.*pid ${vivo.pid}.*#711`));
    assert.doesNotMatch(o.stdout, /suítes afetadas/);
    vivo.kill();
    await new Promise((fim) => vivo.once('exit', fim));
    o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, `o cadeado do processo morto recupera-se: ${o.stdout}${o.stderr}`);
    assert.ok(!existsSync(cadeado), 'verde: o cadeado saiu');
    assert.equal(r.corre(['lado-b', 'lado-a', '--so', 'nenhuma']).status, 2);
    assert.ok(!existsSync(cadeado), 'saída 2: o cadeado saiu');
    assert.equal(r.corre(['base', 'lado-a']).status, 0, 'já contida');
    assert.ok(!existsSync(cadeado), 'saída antecipada: o cadeado saiu');
    // duas corridas no mesmo processo (a mesma pid): a segunda recusa enquanto a primeira corre. P10b: com a retoma instalada, a 3.ª corrida do mesmo par
    // semeava tudo e acabava antes de a segunda arrancar; --sem-retoma obriga a primeira a correr as suítes a sério
    const p1 = emProcesso(r, ['lado-b', 'lado-a', '--sem-retoma']);
    await new Promise((fim) => setTimeout(fim, 50));
    const p2 = await emProcessoOuErro(r, ['lado-b', 'lado-a']);
    assert.equal(p2.erro?.constructor.name, 'Ocupado', String(p2.erro));
    assert.equal((await p1).codigo, 0);
  } finally { vivo.kill(); r.limpa(); }
});

// P19a (revisão): os vermelhos de uma unidade de um formato `resumo` do perfil dão os ids do falha_id (não só a unidade); uma saída cortada, com mais
// falhados do que ids lidos, junta também o id da unidade
test('P19a: vermelhos lê os ids de um formato do perfil (falha_id) e junta unidade:<suíte> quando a saída está cortada', () => {
  const back = { nome: 'back', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 60, comando: ['node', 'x.mjs', 'tests/t.py'] };
  const r = repo({ manifesto: { ...MANIFESTO, suites: [...MANIFESTO.suites, back] } });
  try {
    r.escreve('log-back.txt', 'FAILED tests/t.py::test_a - assert 0\nFAILED tests/t.py::test_b\n2 failed, 1 passed in 0.1s\n');
    const u = { suite: 'back', estado: 'fail', pass: 1, fail: 2, skip: 0, todo: 0, formato: 'pytest', tap: 'log-back.txt' };
    assert.deepEqual(vermelhos(r.d, { unidades: [u] }).map((x) => x.ids), [['tests/t.py::test_a', 'tests/t.py::test_b']]);
    assert.deepEqual(vermelhos(r.d, { unidades: [{ ...u, fail: 3 }] }).map((x) => x.ids), [['tests/t.py::test_a', 'tests/t.py::test_b', 'unidade:back']]);
  } finally { r.limpa(); }
});
