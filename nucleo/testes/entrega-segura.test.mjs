// F2, auditoria de 12/12: a consulta anterior falhava, a publicação avançava e o reverter não comprovava saúde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { entregar, lerAdaptador } from '../entrega/entrega.mjs';
import { calcularEntregas, calcular, renderSecao } from '../motor/dora.mjs';
import { tabela } from '../motor/ci-resumo.mjs';

const sha = 'a'.repeat(40);
test('a suíte reutilizada inclui as unidades e não considera falha como sucesso', () => {
  const t = tabela([{ name: 'ci / unidade: x', conclusion: 'failure' }, { name: 'unidade: y', conclusion: 'success' }]);
  assert.equal(t.total, 2);
  assert.equal(t.falhas, 1);
});
test('aprovação exige SHA do checkout, CI verde e revisor independente desta execução em producao', async () => {
  const { validarAprovacao } = await import('../entrega/aprovacao.mjs');
  const aprovador = { state: 'approved', environments: [{ name: 'producao' }], user: { login: 'revisor' } };
  const env = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha, GITHUB_ACTOR: 'autor',
    GITHUB_RUN_ATTEMPT: '1', FORGE_ENTREGA_SHA: sha, FORGE_ENTREGA_CI: 'success' };
  const testar = (extra, aprovacoes = [aprovador], head = sha) => validarAprovacao({ ...env, ...extra }, head, 'main', aprovacoes);
  assert.doesNotThrow(() => testar({}));
  for (const extra of [{ GITHUB_EVENT_NAME: 'push' }, { GITHUB_REF: 'refs/tags/main' }, { GITHUB_RUN_ATTEMPT: '2' },
    { FORGE_ENTREGA_SHA: 'b'.repeat(40) }, { FORGE_ENTREGA_SHA: 'abc', GITHUB_SHA: 'abc' }, { FORGE_ENTREGA_CI: 'skipped' }, { FORGE_ENTREGA_CI: 'failure' }]) {
    assert.throws(() => testar(extra, [aprovador], extra.GITHUB_SHA ?? sha));
  }
  assert.throws(() => testar({}, [aprovador], 'b'.repeat(40)));
  for (const a of [[], [{ ...aprovador, environments: [{ name: 'teste' }] }], [{ ...aprovador, user: { login: 'Autor' } }],
    [{ ...aprovador, state: 'rejected' }], [aprovador, { ...aprovador, state: 'rejected' }]]) assert.throws(() => testar({}, a));
});
const perfil = { entrega: { imagem: { dockerfile: 'Dockerfile' } } };
function simular(t, { anterior = 'app:v1', falhas = {}, primeira = false, interfaceAtiva = false } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'prova-f2-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const a = lerAdaptador(raiz, 'cloud-run');
  const env = { ...Object.fromEntries([...a.precisa.variaveis, ...a.precisa.segredos].map(k => [k, 'teste'])),
    GITHUB_SHA: sha, FORGE_ENTREGA_ATIVA: '1', FORGE_ENTREGA_PRIMEIRA: primeira ? '1' : '0' };
  const fases = [];
  function correr(cmd, e, fase) {
    fases.push(fase);
    if (fase === 'verificar_reversao') {
      assert.equal(cmd, a.comandos.verificar);
      assert.equal(e.FORGE_ENTREGA_IMAGEM, anterior);
    }
    return { status: falhas[fase] ?? 0, stdout: fase === 'atual' ? anterior : '' };
  }
  const r = entregar({ raiz, perfil, env, correr, interfaceWeb: interfaceAtiva ? () => {
    fases.push('interface');
    return { status: falhas.interface ?? 0 };
  } : null });
  return { ...r, fases, registro: JSON.parse(readFileSync(r.registo, 'utf8')) };
}
test('consulta falha ou ambígua interrompe antes da construção, inclusive com primeira explícita', t => {
  for (const opt of [{ falhas: { atual: 1 } }, { anterior: '' }, { anterior: '   ', primeira: true },
    { anterior: 'linha1\nlinha2' }, { anterior: 'null' }, { anterior: 'erro' }, { anterior: '@ausente' }, { primeira: true }, { anterior: '@ausente', primeira: true, falhas: { atual: 2 } }]) {
    const r = simular(t, opt);
    assert.deepEqual(r.fases, ['atual']);
    assert.equal(r.resultado, 'abortado');
    assert.equal(r.codigo, 1);
    assert.equal(r.registro.anterior, null);
  }
});
test('primeira publicação requer ausência comprovada e autorização explícita', t => {
  const r = simular(t, { anterior: '@ausente', primeira: true });
  assert.equal(r.resultado, 'sucesso');
  assert.equal(r.registro.anterior, null);
  assert.equal(r.registro.primeira, true);
});
test('consulta de versão nos adaptadores prontos propaga erro', () => {
  for (const nome of ['cloud-run', 'fly', 'vps', 'railway', 'render']) {
    const atual = lerAdaptador(null, nome).comandos.atual;
    assert.doesNotMatch(atual, /\|\| true/, nome);
    if (atual.includes(' | ')) assert.match(atual, /pipefail/, nome);
  }
});
test('reverter só recupera o serviço depois de verificar a saúde da versão anterior', t => {
  for (const codigo of [0, 1]) {
    const r = simular(t, { falhas: { verificar: 1, verificar_reversao: codigo } });
    assert.deepEqual(r.fases.slice(-2), ['reverter', 'verificar_reversao']);
    assert.equal(r.codigo, 1);
    assert.equal(r.resultado, codigo ? 'falhou' : 'revertido');
    assert.equal(r.registro.fases.at(-1).codigo, codigo);
  }
});
test('serviço publicado e interface com erro não contam como sucesso conjunto nem recuperação confirmada', t => {
  for (const codigo of [0, 1]) {
    const r = simular(t, { interfaceAtiva: true, falhas: { interface: codigo } });
    assert.equal(r.codigo, codigo);
    assert.equal(r.registro.resultado, codigo ? 'falhou' : 'sucesso');
    assert.equal(r.registro.interface, codigo ? 'falhou' : 'sucesso');
    assert.equal(r.registro.servico, codigo ? 'revertido' : 'sucesso');
  }
  const erro = simular(t, { interfaceAtiva: true, falhas: { verificar: 1 } });
  assert.equal(erro.registro.interface, 'nao_executada');
  assert.equal(erro.fases.includes('interface'), false);
});
test('relatório de produção no minuto 5 não conhece o sucesso no minuto 12', () => {
  const tempo = m => new Date(Date.UTC(2026, 1, 1, 0, m)).toISOString();
  const dados = [{ inicio: tempo(0), quando: tempo(1), resultado: 'falhou' },
    { inicio: tempo(10), quando: tempo(12), resultado: 'sucesso' }];
  const ate = m => calcularEntregas(dados, { agora: Date.parse(tempo(m)) });
  for (const m of [1, 5, 11]) {
    assert.equal(ate(m).recuperacao_mediana_ms, null);
    assert.equal(ate(m).pendentes, 1);
  }
  assert.equal(ate(12).recuperacao_mediana_ms, 720000);
  assert.equal(ate(12).pendentes, 0);
  const texto = renderSecao({ ...calcular({ lote: 'x', merges: [], provas: [] }), entregas: ate(5) });
  assert.match(texto, /### Desenvolvimento e integração[\s\S]*### Produção[\s\S]*Falhas sem recuperação confirmada \| 1 \|/);
});
test('uma publicação apenas da API não confirma recuperação de falha na interface', () => {
  const inicio = '2026-02-01T10:00:00Z', quando = '2026-02-01T10:01:00Z';
  const registros = [{ inicio, quando, resultado: 'falhou', interface: 'falhou' },
    { inicio: '2026-02-01T11:00:00Z', quando: '2026-02-01T11:01:00Z', resultado: 'sucesso' }];
  const calcular = () => calcularEntregas(registros, { agora: Date.parse('2026-02-01T11:03:00Z') });
  assert.equal(calcular().pendentes, 1);
  registros[1].interface = 'sucesso';
  assert.equal(calcular().pendentes, 0);
});
