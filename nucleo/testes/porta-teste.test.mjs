// Caso de origem: 03/12, depois do corte de energia das 16:55 — a porta gravada 50262 ficou dentro do intervalo reservado 50165–50264
// (antes, 02/12: 49932). O suite-completa.ps1 só escolhia a porta quando o estado não existia e nunca a voltava a verificar.
// P14a: os testes do projeto anterior passam `proibidas: []` (sem isso o `usavel` lê o perfil do responsável da máquina, a classe #594); no fim, as portas
// proibidas pelo perfil do responsável e a volta do .ps1 (`garantePorta`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { garantePorta, intervalosReservados, portasProibidas, reservada, usavel } from '../motor/porta-teste.mjs';

const NETSH_PT = '\r\nProtocolo tcp Intervalos de Exclusão de Porta\r\n\r\nPorta Inicial    Porta Final      \r\n----------    --------      \r\n     49685       49784      \r\n     50000       50059     *\r\n     50165       50264      \r\n\r\n* - Exclusões de porta administradas.\r\n';

test('lê os intervalos do netsh em português (e ignora cabeçalhos, a marca * e a legenda)', () => {
  assert.deepEqual(intervalosReservados(NETSH_PT), [[49685, 49784], [50000, 50059], [50165, 50264]]);
});

test('a porta 50262 do caso de origem está reservada; as bordas contam; fora do intervalo não', () => {
  const r = intervalosReservados(NETSH_PT);
  assert.equal(reservada(50262, r), true);
  assert.equal(reservada(50165, r), true);
  assert.equal(reservada(50264, r), true);
  assert.equal(reservada(50265, r), false);
  assert.equal(reservada(49932, r), false);
});

test('usavel: recusa a porta reservada e a porta cuja +1 (a que o compose interpola) está reservada, sem tentar abrir', async () => {
  const r = [[50165, 50264]];
  let abriu = 0; const tentaAbrir = async () => { abriu++; return true; };
  assert.equal(await usavel(50262, { reservas: r, tentaAbrir, proibidas: [] }), false);
  assert.equal(await usavel(50164, { reservas: r, tentaAbrir, proibidas: [] }), false); // a +1 = 50165 está reservada
  assert.equal(abriu, 0);
  assert.equal(await usavel(50300, { reservas: r, tentaAbrir, proibidas: [] }), true);
});

test('usavel: uma porta ocupada (não abre) não serve; valores absurdos também não', async () => {
  assert.equal(await usavel(50300, { reservas: [], proibidas: [], tentaAbrir: async (p) => p !== 50301 }), false);
  assert.equal(await usavel(80, { reservas: [], proibidas: [], tentaAbrir: async () => true }), false);
  assert.equal(await usavel(Number('abc'), { reservas: [], proibidas: [], tentaAbrir: async () => true }), false);
});

// ---- P14a ----
test('usavel: uma porta proibida pelo perfil do responsável (ou a +1 dela) nunca serve, sem tentar abrir', async () => {
  let abriu = 0; const tentaAbrir = async () => { abriu++; return true; };
  assert.equal(await usavel(49375, { reservas: [], proibidas: [49375], tentaAbrir }), false);
  assert.equal(await usavel(49374, { reservas: [], proibidas: [49375], tentaAbrir }), false, 'a +1 é a proibida');
  assert.equal(abriu, 0);
  assert.equal(await usavel(49376, { reservas: [], proibidas: [49375], tentaAbrir }), true);
});

test('portasProibidas lê as do perfil do responsável (FORGE_RESPONSAVEL); sem perfil ou ilegível, nenhuma', () => {
  const d = mkdtempSync(join(tmpdir(), 'porta-perfil-'));
  try {
    const f = join(d, 'responsavel.json');
    writeFileSync(f, JSON.stringify({ versao: 1, portas_proibidas: [49374, 49375] }));
    assert.deepEqual(portasProibidas({ env: { FORGE_RESPONSAVEL: f, HOME: d, USERPROFILE: d } }), [49374, 49375]);
    assert.deepEqual(portasProibidas({ env: { HOME: d, USERPROFILE: d } }), [], 'sem ficheiro: o perfil neutro');
    assert.deepEqual(portasProibidas({ env: { FORGE_RESPONSAVEL: join(d, 'nao-existe.json') } }), []);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('garantePorta (a volta do .ps1): a gravada que serve fica, sem gravar; uma que deixou de servir troca-se por uma efémera que sirva, que se grava; nenhuma em 20 → null', async () => {
  const gravadas = [], avisos = [];
  const opc = (boas, efemeras) => ({ usavel: async (p) => boas.includes(p), efemera: async () => efemeras.shift(), gravar: (p) => gravadas.push(p), aviso: (t) => avisos.push(t) });
  assert.equal(await garantePorta(50300, opc([50300], [])), 50300);
  assert.deepEqual(gravadas, []);
  assert.equal(await garantePorta(50262, opc([50410], [50400, 50410])), 50410, 'o caso de origem: 50262 reservada depois do reinício');
  assert.deepEqual(gravadas, [50410]);
  assert.match(avisos.join('\n'), /a porta 50262 já não se pode usar.*passa a 50410/);
  assert.equal(await garantePorta(undefined, opc([50500], [50500])), 50500, 'sem porta gravada: a primeira efémera que serve');
  let pedidas = 0;
  assert.equal(await garantePorta(50262, { usavel: async () => false, efemera: async () => { pedidas++; return 50000 + pedidas; }, gravar: () => assert.fail('gravou') }), null);
  assert.equal(pedidas, 20);
});
