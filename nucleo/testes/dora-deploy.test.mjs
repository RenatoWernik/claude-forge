// P20, critério 2: cada entrega grava a fonte que a DORA lê (frequência de entrega, tempo de recuperação de uma entrega falhada;
// https://dora.dev/guides/dora-metrics/). Oráculo: os registos são os que o `entregar` ESCREVEU (comandos falsos, relógio fixo), nunca uma fixture à
// mão; os números conferidos à mão no comentário de cada teste. Sem registos, «sem dados» (null), nunca 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PASTA_REGISTOS, entregar, lerAdaptador } from '../entrega/entrega.mjs';
import { calcular, calcularEntregas, colherEntregas, renderSecao } from '../motor/dora.mjs';

const PERFIL = { nome: 'x', entrega: { imagem: { dockerfile: 'Dockerfile' } } };

// Uma entrega com o relógio a começar em `inicio` (cada leitura do relógio avança 1 min) e as fases em `falha` com código 1.
function entrega(raiz, inicio, falha = {}) {
  const a = lerAdaptador(raiz, 'fly');
  const env = { ...Object.fromEntries([...a.precisa.variaveis, ...a.precisa.segredos].map((n) => [n, 'v'])), GITHUB_REPOSITORY: 'd/p', GITHUB_SHA: `sha${inicio}`, [a.ativacao]: '1' };
  let t = Date.parse(inicio);
  const r = entregar({ raiz, perfil: PERFIL, adaptador: 'fly', env, agora: () => new Date((t += 60000) - 60000), correr: (_c, _e, fase) => ({ status: falha[fase] ?? 0, stdout: fase === 'atual' ? 'anterior:1\n' : '' }) });
  return r;
}
const comRaiz = (f) => () => { const raiz = mkdtempSync(join(tmpdir(), 'p20-dora-')); try { return f(raiz); } finally { rmSync(raiz, { recursive: true, force: true }); } };

test('cada entrega escreve um registo em .forge/entregas/ com o que a DORA precisa (quando, resultado, versão), e o colherEntregas lê-os', comRaiz((raiz) => {
  assert.equal(PASTA_REGISTOS, '.forge/entregas');
  const r = entrega(raiz, '2026-12-01T10:00:00Z');
  assert.equal(r.codigo, 0);
  assert.equal(dirname(r.registo), join(raiz, '.forge', 'entregas'));
  const reg = JSON.parse(readFileSync(r.registo, 'utf8'));
  // fly tem atual: 5 leituras do relógio (início + 4 fases) → início 10:00, fim 10:04 (a última leitura é o fim da última fase)
  assert.equal(reg.inicio, '2026-12-01T10:00:00.000Z');
  assert.equal(reg.resultado, 'sucesso');
  assert.equal(reg.versao_app, 'sha2026-12-01T10:00:00Z');
  assert.deepEqual(reg.fases.map((f) => [f.fase, f.codigo]), [['atual', 0], ['construir', 0], ['publicar', 0], ['verificar', 0]]);
  const lidos = colherEntregas([join(raiz, PASTA_REGISTOS)]);
  assert.equal(lidos.length, 1);
  assert.equal(lidos[0].quando, reg.quando);
}));

test('frequência e recuperação a partir dos registos escritos pelo entregar (números à mão)', comRaiz((raiz) => {
  // 01/12 10:00 sucesso; 03/12 09:00 verificar falha e o reverter repõe (revertido); 03/12 12:00 publicar falha sem reverter (falhou, o atual
  // devolve vazio? não: devolve «anterior:1», mas o reverter falha) → falhou; 03/12 13:00 sucesso; 05/12 08:00 construir falha (abortado: não conta).
  entrega(raiz, '2026-12-01T10:00:00Z');
  entrega(raiz, '2026-12-03T09:00:00Z', { verificar: 1 });
  entrega(raiz, '2026-12-03T12:00:00Z', { publicar: 1, reverter: 1 });
  entrega(raiz, '2026-12-03T13:00:00Z');
  entrega(raiz, '2026-12-05T08:00:00Z', { construir: 1 });
  const regs = colherEntregas([join(raiz, PASTA_REGISTOS)]);
  assert.deepEqual(regs.map((r) => r.resultado), ['sucesso', 'revertido', 'falhou', 'sucesso', 'abortado']);
  const e = calcularEntregas(regs, { agora: Date.parse('2026-12-09T00:00:00Z') });
  // janela de 30 dias até 09/12: 4 entregas que chegaram à produção (o abortado não), 2 com sucesso, 2 falhadas
  assert.equal(e.entregas, 4);
  assert.equal(e.sucessos, 2);
  assert.equal(e.falhadas, 2);
  assert.equal(e.por_semana, Math.round((2 / (30 / 7)) * 10) / 10); // 0,5 por semana
  assert.equal(e.change_fail_rate_pct, 50);
  // recuperação: o revertido de 09:00 (a saúde após reverter é confirmada às 09:06) → 6 min; o falhou de 12:00 só recupera com o
  // sucesso seguinte, que acaba às 13:04 → 64 min. Mediana de [6, 64] min = 35 min.
  assert.equal(e.recuperacao_mediana_ms, ((6 + 64) / 2) * 60000);
}));

test('sem registos: as linhas da DORA dizem «sem dados» (nunca 0 nem 0 %); a secção mostra-as quando há registos', comRaiz((raiz) => {
  const vazio = calcularEntregas(colherEntregas([join(raiz, PASTA_REGISTOS)]), { agora: Date.parse('2026-12-09T00:00:00Z') });
  assert.deepEqual(vazio, { entregas: null, sucessos: null, falhadas: null, por_semana: null, change_fail_rate_pct: null, recuperacao_mediana_ms: null, pendentes: null, janela_dias: 30 });
  const m = calcular({ lote: 'lote-x', merges: [], provas: [] });
  const s = renderSecao({ ...m, entregas: vazio });
  assert.match(s, /\| Frequência de entrega \(últimos 30 dias\) \| sem dados \|/);
  assert.match(s, /\| Recuperação de uma entrega falhada \(mediana\) \| sem dados \|/);
  assert.doesNotMatch(s, /\| 0 %|\| 0 entregas/);
  assert.match(renderSecao(m), /Frequência de entrega \(últimos 30 dias\) \| sem dados/, 'sem a recolha (m sem entregas) também «sem dados»');
  entrega(raiz, '2026-12-08T10:00:00Z');
  const um = calcularEntregas(colherEntregas([join(raiz, PASTA_REGISTOS)]), { agora: Date.parse('2026-12-09T00:00:00Z') });
  assert.match(renderSecao({ ...m, entregas: um }), /\| Frequência de entrega \(últimos 30 dias\) \| 1 \(0,2 por semana\) \|/);
  assert.match(renderSecao({ ...m, entregas: um }), /\| Recuperação de uma entrega falhada \(mediana\) \| sem dados \|/, 'nenhuma falhada: nada a recuperar');
}));

test('uma entrega desligada (sem a variável de ativação) não deixa registo: não conta para a frequência', comRaiz((raiz) => {
  const a = lerAdaptador(raiz, 'fly');
  const r = entregar({ raiz, perfil: PERFIL, adaptador: 'fly', env: {}, correr: () => assert.fail('correu um comando sem a ativação') });
  assert.equal(r.resultado, 'desligada');
  assert.equal(r.registo, null);
  assert.deepEqual(colherEntregas([join(raiz, PASTA_REGISTOS)]), []);
  assert.ok(a);
}));

test('um registo ilegível ou de outra forma ignora-se (nunca rebenta a DORA do fecho)', comRaiz((raiz) => {
  entrega(raiz, '2026-12-08T10:00:00Z');
  const pasta = join(raiz, PASTA_REGISTOS);
  writeFileSync(join(pasta, 'lixo.json'), '{ não é json');
  writeFileSync(join(pasta, 'outro.json'), '{"x":1}');
  assert.equal(colherEntregas([pasta, join(raiz, 'nao-existe')]).length, 1);
}));
