// P26a: o que a prova do lote (testes/ci/prova-lote/) usa e um `node --test` prova sem suítes nem Docker: o gh falso com estado, as edições dos
// implementadores falsos sobre o exemplo (aplicam-se, juntam-se sem conflito e a correção aplica-se depois da junção), o oráculo fechado da DORA
// contra o renderizador real (nucleo/motor/dora.mjs) e o job do workflow com todos os passos do condutor. O fluxo inteiro corre no job prova-lote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gh } from './ci/prova-lote/gh-falso.mjs';
import { aplicaEdicao } from './ci/prova-lote/prova-lote.mjs';
import { EXATAS, PREENCHIDAS, SEM_DADOS_ACEITE, verificaDora } from './ci/prova-lote/oraculo.mjs';
import { renderSecao } from '../../../../nucleo/motor/dora.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '..', '..', '..', '..');
const F = JSON.parse(readFileSync(join(AQUI, 'ci', 'prova-lote', 'fixtures', 'falsos.json'), 'utf8'));
const temp = (t) => { const d = mkdtempSync(join(tmpdir(), 'p26a-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test('gh falso: issues numeradas pela ordem, listagem por rótulo e estado, fecho e PR; o que não emula sai 1', (t) => {
  const estado = temp(t);
  assert.match(gh(['issue', 'create', '--title', 'a', '--body', 'x', '--label', 'ready-for-agent'], { estado }).saida, /\/issues\/1\n$/);
  assert.match(gh(['issue', 'create', '--title', 'b', '--body', 'y', '--label', 'virar-checagem'], { estado }).saida, /\/issues\/2\n$/);
  const lista = (...a) => JSON.parse(gh(['issue', 'list', ...a, '--json', 'number'], { estado }).saida).map((i) => i.number);
  assert.deepEqual(lista('--label', 'virar-checagem', '--state', 'all'), [2]);
  assert.equal(gh(['issue', 'close', '1'], { estado }).codigo, 0);
  assert.deepEqual(lista(), [2]);
  assert.deepEqual(lista('--state', 'all'), [1, 2]);
  assert.match(gh(['pr', 'create', '--draft', '--base', 'main', '--head', 'lote-x', '--title', 't', '--body', 'b'], { estado }).saida, /\/pull\/1\n$/);
  assert.equal(gh(['pr', 'ready', 'lote-x'], { estado }).codigo, 0);
  assert.equal(JSON.parse(readFileSync(join(estado, 'prs.json'), 'utf8'))[0].draft, false);
  assert.equal(gh(['auth', 'status'], { estado }).codigo, 1);
  assert.equal(gh(['repo', 'clone', 'x'], { estado }).codigo, 1);
  assert.equal(readFileSync(join(estado, 'chamadas.jsonl'), 'utf8').trim().split('\n').length, 10);
});

test('implementadores falsos: os dois tickets juntam-se sem conflito sobre o exemplo, e a correção do #2 aplica-se depois da junção', (t) => {
  const d = temp(t);
  cpSync(join(RAIZ, 'exemplos', 'projeto-minimo-web', 'backend'), join(d, 'backend'), { recursive: true });
  const git = (...a) => { const r = spawnSync('git', ['-c', 'user.email=t@forge.invalid', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...a], { cwd: d, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout; };
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base');
  const ronda = (chave, i) => { for (const c of F.tickets.find((x) => x.chave === chave).rondas[i]) { for (const e of c.edicoes) writeFileSync(join(d, e.ficheiro), aplicaEdicao(d, e)); git('add', '-A'); git('commit', '-qm', c.mensagem); } };
  git('checkout', '-qb', 't1'); ronda('t1', 0);
  git('checkout', '-q', 'main'); git('checkout', '-qb', 't2'); ronda('t2', 0);
  git('checkout', '-q', 't1'); git('merge', '--no-edit', 't2'); // a junção que o merge verificado faz (t1 no lote, t2 por cima): sem conflito textual
  const main = readFileSync(join(d, 'backend', 'app', 'main.py'), 'utf8');
  assert.match(main, /strip\(\)\.lower\(\)/);
  assert.match(main, /WHERE nome LIKE %s/);
  git('checkout', '-q', 't2'); git('merge', '--no-edit', 't1'); ronda('t2', 1);
  const fim = readFileSync(join(d, 'backend', 'app', 'main.py'), 'utf8');
  assert.match(fim, /WHERE nome ILIKE %s/);
  assert.match(readFileSync(join(d, 'backend', 'tests', 'test_pesquisa.py'), 'utf8'), /"FORMA"/);
  assert.throws(() => aplicaEdicao(d, { ficheiro: 'backend/app/main.py', troca: ['não existe', 'x'] }), /exatamente uma vez/);
});

// as métricas que o fluxo da prova produz, pelo renderizador real
const metricas = (extra = {}) => ({
  lote: 'lote-pesquisa', tickets: 2,
  lead_time: { lancado_a_lote_mediana_ms: 300000, entregue_a_lote_mediana_ms: 120000, lancado_a_main_mediana_ms: 900000 },
  fila_mediana_ms: null, merge_verificado: { provas: 3, recusadas: 1, causas: { 'NOVA FALHA': 1 }, duracao_mediana_ms: 40000 },
  change_fail_rate_merges_pct: 33.3, change_fail_rate_depois_pct: 0, rework_pct: 50, recuperacao_mediana_ms: 200000,
  ci: { minutos_jobs: null, minutos_equiv_standard2: null, custo_usd: null }, janela: { janela: 10, provas: 3, falhas: 1, taxa_falha_pct: 33.3 },
  entregas: { entregas: null, janela_dias: 30 }, ...extra,
});

test('oráculo DORA: a secção do fluxo da prova passa; cada linha da lista fechada é exigida', () => {
  assert.deepEqual(verificaDora(renderSecao(metricas()), 'lote-pesquisa'), []);
  // F2: a coluna de recuperação pendente expôs a contagem fixa. Confira nomes, duplicatas e a remoção de cada linha.
  const esperadas = [...PREENCHIDAS, ...Object.keys(EXATAS), ...Object.keys(SEM_DADOS_ACEITE)];
  const linhas = renderSecao(metricas({})).split('\n');
  const chaves = linhas.filter(l => l.startsWith('| ') && !l.startsWith('| Métrica |')).map(l => l.split('|')[1].trim());
  assert.equal(new Set(esperadas).size, esperadas.length);
  assert.deepEqual(chaves.sort(), esperadas.sort());
  for (const k of esperadas) {
    const sem = linhas.filter(l => !l.startsWith(`| ${k} |`)).join('\n');
    assert.ok(verificaDora(sem, 'lote-pesquisa').some(m => m.includes(k)), k);
  }
  const semLancadoMain = verificaDora(renderSecao(metricas({ lead_time: { lancado_a_lote_mediana_ms: 1, entregue_a_lote_mediana_ms: 1, lancado_a_main_mediana_ms: null } })), 'lote-pesquisa');
  assert.deepEqual(semLancadoMain, ['«Lead time lançado → na principal (mediana)» está «sem dados»']);
  assert.match(verificaDora(renderSecao(metricas({ rework_pct: 0 })), 'lote-pesquisa').join(), /Rework/);
  assert.match(verificaDora(renderSecao(metricas({ tickets: 1 })), 'lote-pesquisa').join(), /2 tickets/);
  assert.deepEqual(verificaDora('nada', 'lote-pesquisa'), ['a saída não tem a secção <!-- dora:lote-pesquisa -->']);
});

test('o job prova-lote do workflow corre todos os passos do condutor, pela ordem, e guarda a evidência', () => {
  const yml = readFileSync(join(RAIZ, '.github', 'workflows', 'forge.yml'), 'utf8').replace(/\r\n/g, '\n');
  const job = /\n  prova-lote:\n([\s\S]*?)(?=\n  [\w-]+:\n|$)/.exec(yml)?.[1] ?? '';
  const passos = [...job.matchAll(/prova-lote\.mjs (\S+)/g)].map((m) => m[1]);
  assert.deepEqual(passos, ['preparar', 'deps', 'spec', 'implementar', 'juntar-1', 'juntar-2', 'corrigir-2', 'juntar-2b', 'fecho', 'principal', 'prova']);
  assert.match(job, /runs-on: \$\{\{ .*\|\| vars\.FORGE_RUNNER \|\| 'ubuntu-latest' \}\}/);
  assert.match(job, /if: always\(\)\n\s+uses: actions\/upload-artifact@[0-9a-f]{40} # v4/);
  const uso = spawnSync(process.execPath, [join(AQUI, 'ci', 'prova-lote', 'prova-lote.mjs'), 'nada'], { encoding: 'utf8', windowsHide: true });
  assert.equal(uso.status, 2);
  assert.deepEqual(/uso: prova-lote\.mjs (\S+)/.exec(uso.stderr)[1].split('|'), passos);
});
