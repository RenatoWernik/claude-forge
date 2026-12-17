// P15 (porta do dora-fecho-547 do projeto anterior, #547 critério 4): o fecho do lote (merge verificado de um lote na principal, verde) escreve as métricas DORA sem
// ninguém as pedir, pelo seam `dora` real (motor/dora.mjs); um merge de ticket não escreve. Repositório sintético (apoio/mv-repo.mjs), o executor e o git
// reais, o gh falso (só lista a issue do achados.md do fecho). Era no projeto anterior o merge verificado do projeto anterior; aqui é o do Forge.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { emProcesso, ghFalso, repo, tabelaDoFecho } from './apoio/mv-repo.mjs';

test('lote → principal verde escreve a secção DORA e o JSON; ticket → lote não escreve; as provas levam o início', async () => {
  const r = repo();
  const gh = ghFalso(mkdtempSync(join(tmpdir(), 'gh-dora-')), 470);
  try {
    r.comOrigin(); r.g('branch', 'main', 'origin/main'); // a principal vem da origin (o lote tem de a conter)
    r.ramo('lote-z', () => r.escreve('web/lib/extra.txt', 'x'));
    r.ramo('fix-9', () => r.escreve('web/lib/extra2.txt', 'y'), 'lote-z');
    r.ramo('lote-z-mais', () => r.escreve('web/lib/extra3.txt', 'z'), 'lote-z'); r.g('branch', '-f', 'lote-z', 'lote-z-mais'); // o lote avançou: a junção é um merge (o fast-forward está no teste seguinte)
    const fecho = join(r.d, '.forge', 'fechos', 'fecho-lote-z'); mkdirSync(fecho, { recursive: true }); writeFileSync(join(fecho, 'achados.md'), tabelaDoFecho(470));
    const velo = join(r.d, 'docs', 'agents', 'velocidade.md');
    let o = await emProcesso(r, ['fix-9', 'lote-z', '--aplicar'], { gh });
    assert.equal(o.codigo, 0, o.texto);
    assert.equal(existsSync(velo), false, 'um merge de ticket não escreve a DORA');
    assert.equal(existsSync(join(r.d, 'docs', 'agents', 'dora')), false);
    o = await emProcesso(r, ['lote-z', 'main'], { gh });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /métricas DORA de lote-z escritas/);
    assert.match(readFileSync(velo, 'utf8'), /## DORA: lote-z \(gerado por forge\/motor\/dora\.mjs; 1 tickets\)/);
    const json = JSON.parse(readFileSync(join(r.d, 'docs', 'agents', 'dora', 'lote-z.json'), 'utf8'));
    assert.equal(json.lote, 'lote-z');
    assert.equal(json.merge_verificado.provas, 1, 'a prova do fix-9 → lote-z');
    const pasta = join(r.d, '.forge', 'merge-verificado');
    const provas = readdirSync(pasta).filter((x) => x.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(pasta, f), 'utf8')));
    assert.equal(provas.length, 2);
    assert.ok(provas.every((p) => p.inicio), 'cada prova leva a hora de início da junção');
  } finally { r.limpa(); rmSync(dirname(gh), { recursive: true, force: true }); }
});

test('P15b: o ticket que entra no lote por fast-forward (sem commit de merge) conta na DORA do fecho, pela prova verde do merge verificado', async () => {
  const r = repo();
  const gh = ghFalso(mkdtempSync(join(tmpdir(), 'gh-dora-')), 470);
  try {
    r.comOrigin(); r.g('branch', 'main', 'origin/main');
    r.ramo('lote-z', () => r.escreve('web/lib/extra.txt', 'x'));
    r.ramo('fix-9', () => r.escreve('web/lib/extra2.txt', 'y'), 'lote-z'); // o lote não avança: a junção é um avanço direto
    const fecho = join(r.d, '.forge', 'fechos', 'fecho-lote-z'); mkdirSync(fecho, { recursive: true }); writeFileSync(join(fecho, 'achados.md'), tabelaDoFecho(470));
    let o = await emProcesso(r, ['fix-9', 'lote-z', '--aplicar'], { gh });
    assert.equal(o.codigo, 0, o.texto);
    assert.equal(r.g('log', '--merges', '--format=%s', 'lote-z'), '', 'nenhum commit de merge no lote');
    o = await emProcesso(r, ['lote-z', 'main'], { gh });
    assert.equal(o.codigo, 0, o.texto);
    const json = JSON.parse(readFileSync(join(r.d, 'docs', 'agents', 'dora', 'lote-z.json'), 'utf8'));
    assert.equal(json.tickets, 1);
    assert.equal(json.detalhe[0].ticket, 'fix-9');
    assert.notEqual(json.lead_time.lancado_a_lote_mediana_ms, null);
  } finally { r.limpa(); rmSync(dirname(gh), { recursive: true, force: true }); }
});