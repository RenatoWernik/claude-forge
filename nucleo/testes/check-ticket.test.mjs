// P15 (porta do check-ticket do projeto anterior, #205): a Ronda 0 mecânica imprime sempre as 8 linhas pela ordem, também depois de um FAIL, e apanha cada classe do corpus
// (fixtures/corpus-check-ticket.md: c00–c09). Os passos de linguagem vêm do gancho do perfil web-python-ts. Projeto sintético (apoio/check-ticket-projeto.mjs),
// git real, executor falso (o passo 8 só lê o ficheiro de resultados): nunca corre suítes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../motor/check-ticket.mjs';
import { MANIFESTO } from './apoio/mv-repo.mjs';
import { executorFalso, projeto, SCRIPT } from './apoio/check-ticket-projeto.mjs';

const PASSOS = ['árvore limpa', 'ambiente', 'âmbito', 'ficheiros', 'migrações', 'ataques', 'locks', 'afetadas no ramo'];
async function corre(p, { args = [], executor = {}, env = {}, ci = null } = {}) {
  const linhas = [], antes = {};
  for (const [k, v] of Object.entries(env)) { antes[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try {
    const extra = ci ? { executarCi: executorFalso(p.d, { ...ci, ci: true }), viavel: ci.viavel ?? (() => null) } : {};
    const codigo = await main([...(args.includes('--ambito') ? [] : ['--ambito', '**']), '--base', 'main', '--raiz', p.d, ...args], { saida: (l) => linhas.push(l), executar: executorFalso(p.d, executor), ...extra });
    const passos = linhas.filter((l) => !l.startsWith('  [ramo]') && !l.startsWith('check-ticket:'));
    return { codigo, passos, avisos: linhas.filter((l) => l.startsWith('check-ticket: AVISO')), linha: (nome) => passos.find((l) => new RegExp(`^(ok|FAIL|pendente) ${nome}\\b`).test(l)) ?? '' };
  } finally { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const naOrdem = (r) => assert.deepEqual(r.passos.map((l) => PASSOS.find((p) => l.replace(/^(ok|FAIL|pendente) /, '').startsWith(p))), PASSOS, r.passos.join('\n'));
const SEM_PYTHONPATH = { PYTHONPATH: undefined };

// ---- c00: sem falso positivo -------------------------------------------------------------------------------------------------------------------------------------------
test('c00: um ticket limpo dá as 8 linhas ok pela ordem, saída 0 e o relatório VERDE (0010 repetida da base, ataque novo, PNG, extras e nomes normalizados no requirements)', async () => {
  const p = projeto();
  try {
    p.escreve('web/lib/n.mjs', 'export const n = 1;\n');
    p.escreve('api/migrations/0011_ramo.sql');
    p.escreve('api/tests/critico/test_ataque_novo.py', 'def test_y():\n    assert 1\n');
    writeFileSync(join(p.d, 'web', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]));
    p.commita('o ticket');
    const r = await corre(p, { env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 0, r.passos.join('\n'));
    naOrdem(r);
    assert.ok(r.passos.every((l) => l.startsWith('ok ')), r.passos.join('\n'));
    const sha = p.git('rev-parse', 'HEAD'), rel = JSON.parse(readFileSync(join(p.d, '.forge', 'check-ticket', `${sha}.json`), 'utf8'));
    assert.equal(rel.resultado, 'VERDE'); assert.equal(rel.passos.length, 8);
    const s = await corre(p, { env: SEM_PYTHONPATH }); // a segunda corrida também
    assert.equal(s.codigo, 0, s.passos.join('\n'));
  } finally { p.limpa(); }
});

// ---- as 8 linhas, pela ordem, depois de um FAIL ----------------------------------------------------------------------------------------------------------------------
test('as 8 linhas saem pela ordem também com a árvore suja (FAIL no passo 1) e com uma base que não existe (os passos do diff dizem-no, nenhum some)', async () => {
  const p = projeto();
  try {
    p.escreve('web/lib/n.mjs', 'export const n = 1;\n'); p.commita('o ticket');
    p.escreve('web/lib/sujo.mjs', 'x\n');
    let r = await corre(p, { env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 1);
    naOrdem(r);
    assert.match(r.linha('árvore limpa'), /^FAIL árvore limpa \(web\/lib\/sujo\.mjs\)/);
    unlinkSync(join(p.d, 'web', 'lib', 'sujo.mjs'));
    r = await corre(p, { args: ['--base', 'nao-existe'], env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 1);
    naOrdem(r);
    for (const passo of ['âmbito', 'ficheiros', 'migrações', 'ataques', 'afetadas no ramo']) assert.match(r.linha(passo), /^FAIL .*sem diff contra a base/, passo);
  } finally { p.limpa(); }
});

// ---- c01, c04, c05: o ambiente -----------------------------------------------------------------------------------------------------------------------------------------
test('c01: uma variável do manifesto em falta é FAIL ambiente com o nome (nunca o valor); definida, ok', async () => {
  const p = projeto({ manifesto: { ...MANIFESTO, ambiente: ['CK_TESTE_VAR'] } });
  try {
    p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t');
    let r = await corre(p, { env: { ...SEM_PYTHONPATH, CK_TESTE_VAR: undefined } });
    assert.match(r.linha('ambiente'), /^FAIL ambiente \(variáveis em falta no ambiente: CK_TESTE_VAR\)/);
    r = await corre(p, { env: { ...SEM_PYTHONPATH, CK_TESTE_VAR: 'valor-secreto' } });
    assert.match(r.linha('ambiente'), /^ok ambiente/);
    assert.doesNotMatch(r.passos.join('\n'), /valor-secreto/);
  } finally { p.limpa(); }
});

test('c04 e c05: a instalação do node em falta e o PYTHONPATH noutra worktree são FAIL ambiente; o PYTHONPATH dentro da própria worktree não', async () => {
  const p = projeto(), outra = `${p.d}-outra`;
  try {
    p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t');
    rmSync(join(p.d, 'web', 'node_modules'), { recursive: true });
    let r = await corre(p, { env: SEM_PYTHONPATH });
    assert.match(r.linha('ambiente'), /^FAIL ambiente \(web\/node_modules em falta/);
    p.git('worktree', 'add', '-q', outra, 'main');
    r = await corre(p, { env: { PYTHONPATH: join(outra, 'api') } });
    assert.match(r.linha('ambiente'), /PYTHONPATH aponta para outra worktree/);
    assert.match(r.linha('ambiente'), /node_modules em falta/, 'as duas falhas aparecem');
    r = await corre(p, { env: { PYTHONPATH: join(p.d, 'api') } });
    assert.doesNotMatch(r.linha('ambiente'), /PYTHONPATH/);
  } finally { p.limpa(); rmSync(outra, { recursive: true, force: true }); }
});

// ---- c02: migrações (a ponta da base está em check-ticket-migracoes.test.mjs) ----------------------------------------------------------------------------------------
test('c02: uma migração nova com o número de uma existente, ou duas novas com o mesmo número, é FAIL a nomear os ficheiros', async () => {
  let p = projeto();
  try {
    p.escreve('api/migrations/0010_ramo.sql'); p.commita('nova contra existente');
    const r = await corre(p, { env: SEM_PYTHONPATH });
    assert.match(r.linha('migrações'), /^FAIL migrações \(migração 0010 repetida: .*0010_ramo\.sql/);
  } finally { p.limpa(); }
  p = projeto();
  try {
    p.escreve('api/migrations/0020_a.sql'); p.escreve('api/migrations/0020_b.sql'); p.commita('duas novas');
    const r = await corre(p, { env: SEM_PYTHONPATH });
    assert.match(r.linha('migrações'), /^FAIL migrações \(migração 0020 repetida: 0020_a\.sql, 0020_b\.sql\)/);
  } finally { p.limpa(); }
});

// ---- c03, c03b: os ataques da Ronda −1 ----------------------------------------------------------------------------------------------------------------------------------
test('c03: um ataque da base alterado ou apagado é FAIL; c03b: um ataque nascido no ramo e depois alterado, ou nascido e apagado no ramo, também', async () => {
  const casos = [
    [(p) => { p.escreve('api/tests/critico/test_ataque_base.py', 'def test_x():\n    assert 0\n'); p.commita('altera'); }, /test_ataque_base\.py \(alterado em relação à base\)/],
    [(p) => { unlinkSync(join(p.d, 'api/tests/critico/test_ataque_base.py')); p.commita('apaga'); }, /test_ataque_base\.py \(apagado em relação à base\)/],
    [(p) => { p.escreve('api/tests/critico/test_novo.py', 'a\n'); p.commita('nasce'); p.escreve('api/tests/critico/test_novo.py', 'b\n'); p.commita('muda'); }, /test_novo\.py \(alterado depois de nascer em [0-9a-f]{7}\)/],
    [(p) => { p.escreve('api/tests/critico/test_novo.py', 'a\n'); p.commita('nasce'); unlinkSync(join(p.d, 'api/tests/critico/test_novo.py')); p.escreve('web/lib/n.mjs', 'x\n'); p.commita('apaga'); }, /test_novo\.py \(apagado no ramo\)/],
    [(p) => { p.escreve('web/e2e/fluxo-critico.spec.ts', 'a\n'); p.commita('nasce'); p.escreve('web/e2e/fluxo-critico.spec.ts', 'b\n'); p.commita('muda'); }, /web\/e2e\/fluxo-critico\.spec\.ts \(alterado depois de nascer/],
  ];
  for (const [montar, re] of casos) {
    const p = projeto();
    try {
      montar(p);
      const r = await corre(p, { env: SEM_PYTHONPATH });
      assert.match(r.linha('ataques'), /^FAIL ataques/, String(re));
      assert.match(r.linha('ataques'), re);
    } finally { p.limpa(); }
  }
});

// ---- c06: a codificação dos ficheiros -----------------------------------------------------------------------------------------------------------------------------------
test('c06: um ficheiro de texto em UTF-16 ou com bytes NUL é FAIL ficheiros; um binário (PNG) não conta', async () => {
  const p = projeto();
  try {
    writeFileSync(join(p.d, 'web', 'lib', 'u16.mjs'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('x = 1\n', 'utf16le')]));
    writeFileSync(join(p.d, 'api', 'zero.py'), Buffer.from('x = 1\0\n'));
    writeFileSync(join(p.d, 'web', 'logo.png'), Buffer.from([0x89, 0x50, 0x00]));
    p.commita('codificações');
    const r = await corre(p, { env: SEM_PYTHONPATH });
    assert.match(r.linha('ficheiros'), /web\/lib\/u16\.mjs \(UTF-16: guarde em UTF-8\)/);
    assert.match(r.linha('ficheiros'), /api\/zero\.py \(bytes NUL/);
    assert.doesNotMatch(r.linha('ficheiros'), /logo\.png/);
  } finally { p.limpa(); }
});

// ---- c08: os locks ----------------------------------------------------------------------------------------------------------------------------------------------------
test('c08: o package-lock que diverge do package.json, um pacote do requirements em falta no .lock e uma versão que o requirements não aceita são FAIL locks', async () => {
  const p = projeto();
  try {
    const pacote = JSON.parse(readFileSync(join(p.d, 'web', 'package.json'), 'utf8'));
    p.escreve('web/package.json', JSON.stringify({ ...pacote, dependencies: { a: '^1.1.0' } }));
    p.escreve('api/requirements.txt', '-r requirements-base.txt\nhttpx>=0.29\nrequests==2.0\n');
    p.commita('locks');
    const r = await corre(p, { env: SEM_PYTHONPATH });
    const l = r.linha('locks');
    assert.match(l, /^FAIL locks/);
    assert.match(l, /package-lock\.json diverge do package\.json em a \(\^1\.1\.0 contra \^1\.0\.0\)/);
    assert.match(l, /requirements\.lock tem httpx==0\.28\.1, que requirements\.txt \(>=0\.29\) não aceita/);
    assert.match(l, /requirements\.lock sem requests \(pedido em requirements\.txt\)/);
  } finally { p.limpa(); }
});

// ---- c09 e o âmbito ---------------------------------------------------------------------------------------------------------------------------------------------------
test('c09: duas falhas na mesma corrida aparecem as duas (âmbito e ficheiros), saída 1 e relatório VERMELHO', async () => {
  const p = projeto();
  try {
    writeFileSync(join(p.d, 'api', 'zero.py'), Buffer.from('x\0'));
    p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t');
    const r = await corre(p, { args: ['--ambito', 'web/**'], env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 1);
    assert.match(r.linha('âmbito'), /^FAIL âmbito \(fora do âmbito: api\/zero\.py\)/);
    assert.match(r.linha('ficheiros'), /^FAIL ficheiros/);
    assert.equal(JSON.parse(readFileSync(join(p.d, '.forge', 'check-ticket', `${p.git('rev-parse', 'HEAD')}.json`), 'utf8')).resultado, 'VERMELHO');
  } finally { p.limpa(); }
});

// ---- passo 8: as afetadas pelo executor (c07: a lista exata desatualizada parte um teste da suíte afetada) -------------------------------------------------------------
test('passo 8: o executor recebe as suítes afetadas; ok só com o resultado completo deste sha; um vermelho (c07), outro sha ou um incompleto não', async () => {
  const p = projeto();
  try {
    p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t');
    const chamadas = [];
    let r = await corre(p, { executor: { chamadas }, env: SEM_PYTHONPATH });
    assert.match(r.linha('afetadas no ramo'), /^ok afetadas no ramo \(front; no PC: front\)/);
    assert.match(r.avisos.join('\n'), /AVISO: front correu no PC \(executor local\), não na CI: sem o workflow do Forge em \.github\/workflows\/suite\.yml/);
    assert.deepEqual(chamadas[0].slice(0, 2), ['--suites', 'front']);
    assert.ok(chamadas[0].includes('--orcamento'));
    r = await corre(p, { executor: { estado: 'fail', codigo: 1 }, env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 1); assert.match(r.linha('afetadas no ramo'), /^FAIL afetadas no ramo \(front: fail front\.tap/);
    r = await corre(p, { executor: { sha: 'f'.repeat(40) }, env: SEM_PYTHONPATH });
    assert.match(r.linha('afetadas no ramo'), /sem prova \(código 0, outro sha\)/);
    r = await corre(p, { executor: { completo: false, codigo: 3 }, env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 3); assert.match(r.linha('afetadas no ramo'), /^pendente afetadas no ramo \(incompleto/);
    naOrdem(r);
    r = await corre(p, { args: ['--continuar'], executor: { chamadas }, env: SEM_PYTHONPATH });
    assert.ok(chamadas.at(-1).includes('--continuar'));
  } finally { p.limpa(); }
});

// ---- o gancho do perfil -----------------------------------------------------------------------------------------------------------------------------------------------
test('sem o gancho check_ticket (ou sem perfil instalado), migrações, ataques e locks dizem «não se aplica» e as 8 linhas continuam; um gancho que lança é FAIL', async () => {
  for (const opcoes of [{ gancho: false }, { perfil: false }]) {
    const p = projeto(opcoes);
    try {
      p.escreve('api/migrations/0010_ramo.sql'); p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t'); // com o gancho, migrações seria FAIL
      const r = await corre(p, { env: SEM_PYTHONPATH });
      naOrdem(r);
      for (const passo of ['migrações', 'ataques', 'locks']) assert.match(r.linha(passo), new RegExp(`^ok ${passo} \\(não se aplica: `), JSON.stringify(opcoes));
      assert.equal(r.codigo, 0, r.passos.join('\n'));
    } finally { p.limpa(); }
  }
  const p = projeto();
  try {
    writeFileSync(join(p.d, 'forge', 'perfis', 'web-python-ts', 'check-ticket.mjs'), "export function locks() { throw new Error('lock ilegível'); }\n");
    p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t');
    const r = await corre(p, { env: SEM_PYTHONPATH });
    assert.match(r.linha('locks'), /^FAIL locks \(lock ilegível\)/);
    assert.match(r.linha('migrações'), /não se aplica: o gancho do perfil web-python-ts não tem o passo/);
    naOrdem(r);
  } finally { p.limpa(); }
});

test('a linha de comando: sem --ambito sai 2 com o uso; fora de um repositório também', () => {
  const p = projeto();
  try {
    let r = spawnSync(process.execPath, [SCRIPT, '--raiz', p.d], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 2); assert.match(r.stderr, /indique --ambito/);
    r = spawnSync(process.execPath, [SCRIPT, '--ambito', '**', '--raiz', join(p.d, 'nao-existe')], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(existsSync(join(p.d, '.forge', 'check-ticket')), false);
  } finally { p.limpa(); }
});

// ---- passo 8 na CI (decisão do orquestrador, 09/12): o testes-ci quando o projeto tem a CI; o PC só sem ela ou para as suítes so_local, com um aviso ----
const WORKFLOW = ['name: suite', 'on: workflow_dispatch', 'jobs:', '  u:', "    runs-on: ${{ vars.FORGE_RUNNER || 'ubuntu-latest' }}", ''].join('\n');
test('passo 8 na CI: com o workflow do Forge e a CI a responder, as afetadas vão ao testes-ci (nada no PC, nenhum aviso); com a CI sem responder, vão ao PC com o aviso e o motivo', async () => {
  const p = projeto();
  try {
    p.escreve('.github/workflows/suite.yml', WORKFLOW); p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t');
    const ci = [], local = [];
    let r = await corre(p, { ci: { chamadas: ci }, executor: { chamadas: local }, env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 0, r.passos.join('\n'));
    assert.match(r.linha('afetadas no ramo'), /^ok afetadas no ramo \(front\)$/);
    assert.deepEqual(ci[0].slice(0, 3), ['front', '--raiz', p.d]);
    assert.equal(local.length, 0, 'nada correu no PC');
    assert.deepEqual(r.avisos, []);
    assert.deepEqual(JSON.parse(readFileSync(join(p.d, '.forge', 'check-ticket', `${p.git('rev-parse', 'HEAD')}.json`), 'utf8')).afetadas_em, ['ci']);
    r = await corre(p, { ci: { chamadas: ci, estado: 'fail', codigo: 1 }, env: SEM_PYTHONPATH });
    assert.match(r.linha('afetadas no ramo'), /^FAIL afetadas no ramo \(front: fail/);
    r = await corre(p, { args: ['--continuar'], ci: { chamadas: ci, completo: false, codigo: 3 }, env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 3); assert.ok(ci.at(-1).includes('--continuar'));
    const n = ci.length;
    r = await corre(p, { ci: { chamadas: ci, viavel: () => 'o gh não responde (sem rede)' }, executor: { chamadas: local }, env: SEM_PYTHONPATH });
    assert.equal(ci.length, n, 'sem CI, o testes-ci não é chamado');
    assert.equal(local.length, 1);
    assert.match(r.avisos.join('\n'), /AVISO: front correu no PC \(executor local\), não na CI: o gh não responde \(sem rede\)/);
  } finally { p.limpa(); }
});

test('passo 8 na CI: uma suíte so_local afetada corre no PC (com o aviso) e as outras na CI; o passo só dá ok com as duas', async () => {
  const p = projeto({ manifesto: { ...MANIFESTO, suites: [MANIFESTO.suites[0], { ...MANIFESTO.suites[0], nome: 'front-pc', so_local: 'precisa do Windows' }] } });
  try {
    p.escreve('.github/workflows/suite.yml', WORKFLOW); p.escreve('web/lib/n.mjs', 'x\n'); p.commita('t');
    const ci = [], local = [];
    let r = await corre(p, { ci: { chamadas: ci }, executor: { chamadas: local }, env: SEM_PYTHONPATH });
    assert.equal(r.codigo, 0, r.passos.join('\n'));
    assert.deepEqual(ci[0].slice(0, 1), ['front']);
    assert.deepEqual(local[0].slice(0, 2), ['--suites', 'front-pc']);
    assert.match(r.avisos.join('\n'), /AVISO: front-pc correu no PC \(executor local\), não na CI: suítes so_local do manifesto/);
    r = await corre(p, { ci: { chamadas: ci }, executor: { estado: 'fail', codigo: 1 }, env: SEM_PYTHONPATH });
    assert.match(r.linha('afetadas no ramo'), /^FAIL afetadas no ramo \(front-pc: fail/);
  } finally { p.limpa(); }
});
