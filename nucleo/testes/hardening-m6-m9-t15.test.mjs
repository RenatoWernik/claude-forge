// Ataques e controlos do ticket T15 (M6, M9 e normalização em casa()) em nucleo/motor/entrega-e2e.mjs e nucleo/motor/risco.mjs.
// Só biblioteca padrão do Node; português europeu (ADR-0012).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { casa, exige } from '../motor/entrega-e2e.mjs';
import { gerar, lerProva } from '../motor/prova-e2e.mjs';
import { desafio, verificar } from '../motor/risco.mjs';

const SPEC = 'web/e2e/checkout.spec.mjs';
const SUITE = 'checkout';

const SECAO_E2E = {
  ligado: true,
  pasta: 'entregas',
  specs: ['web/e2e/**/*.spec.mjs'],
  apoios: ['web/e2e/apoio/**'],
  exercita: ['web/app/**'],
  cobertura: [{ caminhos: ['web/app/checkout/**'], spec: SPEC, suite: SUITE }],
};

const configE2E = (secao = SECAO_E2E) => ({
  versao: 1,
  projeto: { nome: 't15' },
  perfil_stack: 't',
  entrega_e2e: secao,
});

const manifestoSuites = (suites) => ({
  versao: 1,
  paralelo: 1,
  vagas_globais: 1,
  carga_sensivel: 1,
  orcamento_s: 120,
  suites,
});

const suiteReal = (nome = SUITE, spec = SPEC) => ({
  nome,
  tipo: 'comando',
  grupo: 'frontend',
  formato: 'tap',
  limite_s: 30,
  comando: ['node', '--test', '--test-reporter=tap', spec],
});

function criaRepoE2E(t, baseFicheiros) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t15-e2e-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'user.name=Dev', '-c', 'user.email=dev@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (ficheiros, msg = 'c') => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const forjaProva = (sha, spec = SPEC, suite = SUITE, { passou = 1, falhou = 0 } = {}) => {
    const prova = JSON.stringify({
      versao: 1,
      sha,
      corridos: [{ spec, suite, passou, falhou }],
      manifesto: 'x',
      fim: '2026-12-15T10:00:00.000Z',
    });
    const id = createHash('sha256').update(prova).digest('hex');
    const pasta = join(raiz, '.git', 'forge', 'provas-e2e');
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, `${id}.json`), prova);
    return id;
  };
  g('init', '-q', '-b', 'main');
  commit(baseFicheiros, 'base');
  return { raiz, g, gravar, commit, forjaProva };
}

function criaRepoRisco(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t15-risco-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Sys', '-c', 'user.email=sys@example.invalid', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gIdent = (autorNome, autorEmail, ...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', `user.name=${autorNome}`, '-c', `user.email=${autorEmail}`, ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: autorNome,
        GIT_AUTHOR_EMAIL: autorEmail,
        GIT_COMMITTER_NAME: autorNome,
        GIT_COMMITTER_EMAIL: autorEmail,
      },
    },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (ficheiros, { autorNome = 'Dev', autorEmail = 'dev@example.invalid', msg = 'c' } = {}) => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    gIdent(autorNome, autorEmail, 'commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const adicionaIndice = (caminho, conteudo) => {
    const tmp = join(raiz, '.git', 't15-obj.tmp');
    writeFileSync(tmp, conteudo);
    const blob = g('hash-object', '-w', tmp);
    g('update-index', '--add', '--cacheinfo', `100644,${blob},${caminho}`);
  };
  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });
  g('init', '-q', '-b', 'main');
  return { raiz, g, gIdent, gravar, commit, adicionaIndice, chaves, pem };
}

// ---- C1 (M6): definição da suíte para prova_local tem de bater com o destino ----

test('C1 (M6) ataque 1: exige() recusa prova_local quando o ticket altera a definição da suíte provada em forge/suites.json', async (t) => {
  const r = criaRepoE2E(t, {
    'forge.config.json': JSON.stringify(configE2E()),
    'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal()])),
    '.gitignore': '.forge/\n',
    'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
    [SPEC]: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { cobrar } from '../app/checkout/pagar.mjs';",
      "test('checkout exige valor positivo', () => { assert.ok(cobrar() > 0); });",
      '',
    ].join('\n'),
  });
  r.g('branch', 'lote-x');
  r.g('checkout', '-q', '-b', 'fix-15');

  const suiteFalsa = {
    ...suiteReal(),
    comando: ['node', '-e', "console.log('TAP version 13\\n1..1\\nok 1 - falso')", SPEC],
  };
  r.commit({
    'web/app/checkout/pagar.mjs': 'export const cobrar = () => -5;\n',
    'forge/suites.json': JSON.stringify(manifestoSuites([suiteFalsa])),
  }, 'altera pagar e troca comando da suite por TAP verde falso');

  const reg = await gerar(r.raiz, '15', [SUITE]);
  const dados = JSON.parse(readFileSync(reg, 'utf8'));
  assert.ok(lerProva(r.raiz, dados.e2e.corridos[0].prova_local), 'a prova local foi emitida para a árvore do ticket');
  r.commit({}, 'registo da prova');

  const problemas = exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' });
  assert.ok(
    problemas.some((x) => x.includes(SUITE) && x.includes('forge/suites.json')),
    `esperava recusa por suíte alterada em forge/suites.json; obteve: ${problemas.join(' | ') || 'em ordem'}`,
  );
});

test('C1 (M6) ataque 2: exige() recusa prova_local quando forge/suites.json é criado no ticket, apagado ou inválido (origem ou destino)', async (t) => {
  // Subcaso A: destino sem forge/suites.json e ticket cria forge/suites.json
  await t.test('ticket cria forge/suites.json inexistente no destino', async (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E()),
      '.gitignore': '.forge/\n',
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
      [SPEC]: "import test from 'node:test';\ntest('checkout', () => {});\n",
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-15');
    r.commit({
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 20;\n',
      'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal()])),
    }, 'cria forge/suites.json no ticket');
    await gerar(r.raiz, '15', [SUITE]);
    r.commit({}, 'registo');

    const problemas = exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' });
    assert.ok(
      problemas.some((x) => x.includes(SUITE) && x.includes('forge/suites.json')),
      `esperava recusa ao criar forge/suites.json no ticket; obteve: ${problemas.join(' | ') || 'em ordem'}`,
    );
  });

  // Subcaso B: destino tinha forge/suites.json e ticket apaga-o
  await t.test('ticket apaga forge/suites.json existente no destino', (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E()),
      'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal()])),
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
      [SPEC]: "import test from 'node:test';\ntest('checkout', () => {});\n",
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-15');
    r.g('rm', '-q', 'forge/suites.json');
    const sha = r.commit({ 'web/app/checkout/pagar.mjs': 'export const cobrar = () => 20;\n' }, 'apaga forge/suites.json');
    const id = r.forjaProva(sha);
    r.commit({
      'entregas/15.json': JSON.stringify({ ticket: 15, e2e: { corridos: [{ spec: SPEC, passou: 1, falhou: 0, prova_local: id }] } }),
    }, 'registo');

    const problemas = exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' });
    assert.ok(
      problemas.some((x) => x.includes(SUITE) && x.includes('forge/suites.json')),
      `esperava recusa ao apagar forge/suites.json no ticket; obteve: ${problemas.join(' | ') || 'em ordem'}`,
    );
  });

  // Subcaso C: JSON inválido em forge/suites.json da origem
  await t.test('JSON inválido no forge/suites.json da origem falha fechado', (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E()),
      'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal()])),
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
      [SPEC]: "import test from 'node:test';\ntest('checkout', () => {});\n",
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-15');
    const sha = r.commit({
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 20;\n',
      'forge/suites.json': '{ "suites": [',
    }, 'json invalido na origem');
    const id = r.forjaProva(sha);
    r.commit({
      'entregas/15.json': JSON.stringify({ ticket: 15, e2e: { corridos: [{ spec: SPEC, passou: 1, falhou: 0, prova_local: id }] } }),
    }, 'registo');

    const problemas = exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' });
    assert.ok(
      problemas.some((x) => x.includes(SUITE) && x.includes('forge/suites.json')),
      `esperava recusa fechada com JSON inválido na origem; obteve: ${problemas.join(' | ') || 'em ordem'}`,
    );
  });

  // Subcaso D: JSON inválido em forge/suites.json do destino
  await t.test('JSON inválido no forge/suites.json do destino falha fechado', (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E()),
      'forge/suites.json': '{ "suites": [',
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
      [SPEC]: "import test from 'node:test';\ntest('checkout', () => {});\n",
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-15');
    const sha = r.commit({
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 20;\n',
      'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal()])),
    }, 'corrige no ticket');
    const id = r.forjaProva(sha);
    r.commit({
      'entregas/15.json': JSON.stringify({ ticket: 15, e2e: { corridos: [{ spec: SPEC, passou: 1, falhou: 0, prova_local: id }] } }),
    }, 'registo');

    const problemas = exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' });
    assert.ok(
      problemas.some((x) => x.includes(SUITE) && x.includes('forge/suites.json')),
      `esperava recusa fechada com JSON inválido no destino; obteve: ${problemas.join(' | ') || 'em ordem'}`,
    );
  });
});

test('C1 (M6) controlos 1a/1b/1c: outra suíte alterada, ci_run e destino desligado passam', async (t) => {
  // Controlo 1a: alterar outra suíte mantendo a suíte provada idêntica ao destino
  await t.test('1a: alterar outra suíte mantendo checkout idêntica passa com prova_local', async (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E()),
      'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal(), suiteReal('outra', 'web/e2e/outra.spec.mjs')])),
      '.gitignore': '.forge/\n',
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
      [SPEC]: "import test from 'node:test';\ntest('checkout', () => {});\n",
      'web/e2e/outra.spec.mjs': "import test from 'node:test';\ntest('outra', () => {});\n",
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-15');
    r.commit({
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 20;\n',
      'forge/suites.json': JSON.stringify(manifestoSuites([
        suiteReal(),
        { ...suiteReal('outra', 'web/e2e/outra.spec.mjs'), limite_s: 60 },
      ])),
    }, 'altera apenas outra suite');
    await gerar(r.raiz, '15', [SUITE]);
    r.commit({}, 'registo');
    assert.deepEqual(exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' }), []);
  });

  // Controlo 1b: ci_run válido quando forge/suites.json mudou não é bloqueado por suiteConfiavel
  await t.test('1b: entrega com ci_run válido quando forge/suites.json mudou passa', (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E()),
      'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal()])),
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
      [SPEC]: "import test from 'node:test';\ntest('checkout', () => {});\n",
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-15');
    const sha = r.commit({
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 20;\n',
      'forge/suites.json': JSON.stringify(manifestoSuites([{ ...suiteReal(), limite_s: 90 }])),
    }, 'altera pagar e suite');
    r.commit({
      'entregas/15.json': JSON.stringify({ ticket: 15, e2e: { corridos: [{ spec: SPEC, passou: 1, falhou: 0, ci_run: 88 }] } }),
    }, 'registo com ci_run');
    const gh = (args) => (args[0] === 'run'
      ? { status: 0, stdout: JSON.stringify({ headSha: sha, conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
      : { status: 0, stdout: `forge-alvos: ${SPEC}\n` });
    assert.deepEqual(exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' }, { gh }), []);
  });

  // Controlo 1c: destino sem entrega_e2e.ligado: true permite suíte nova na origem com prova_local
  await t.test('1c: quando só a origem liga entrega_e2e.ligado, suíte nova com prova_local passa', async (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E({ ligado: false })),
      '.gitignore': '.forge/\n',
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 10;\n',
      [SPEC]: "import test from 'node:test';\ntest('checkout', () => {});\n",
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-15');
    r.commit({
      'forge.config.json': JSON.stringify(configE2E()),
      'forge/suites.json': JSON.stringify(manifestoSuites([suiteReal()])),
      'web/app/checkout/pagar.mjs': 'export const cobrar = () => 20;\n',
    }, 'liga entrega_e2e e cria suite na origem');
    await gerar(r.raiz, '15', [SUITE]);
    r.commit({}, 'registo');
    assert.deepEqual(exige(r.raiz, { origem: 'fix-15', destino: 'lote-x' }), []);
  });
});

// ---- C2 (M9): apoios transitivos importados por testes_aceitacao protegidos em risco.mjs ----

test('C2 (M9) ataque 3: alteração conjunta de código e apoio direto (1 salto) do teste de aceitação recusa em desafio()', (t) => {
  const r = criaRepoRisco(t);
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
    }),
    'app/checkout/pagar.mjs': 'export const pagar = () => 10;\n',
    'e2e/apoio.mjs': 'export const preparar = () => 1;\n',
    'e2e/checkout.spec.mjs': "import { preparar } from './apoio.mjs';\nimport { pagar } from '../app/checkout/pagar.mjs';\nexport const ok = () => preparar() + pagar();\n",
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

  r.g('checkout', '-q', '-b', 'fix-15');
  r.commit({
    'app/checkout/pagar.mjs': 'export const pagar = () => 20;\n',
    'e2e/apoio.mjs': 'export const preparar = () => 2;\n',
  }, 'altera pagar e apoio direto sem tocar no spec');

  assert.throws(() => desafio(r.raiz, destino, 'fix-15'), /alterou código e teste de aceitação/);
});

test('C2 (M9) ataque 4: alteração conjunta de código e apoio transitivo (2 saltos, import(), require() e caixa) recusa em desafio() e verificar()', async (t) => {
  await t.test('2 saltos com import estático (checkout.spec -> apoio -> valores)', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 10;\n',
      'e2e/valores.mjs': 'export const TOTAL = 100;\n',
      'e2e/apoio.mjs': "import { TOTAL } from './valores.mjs';\nexport const montar = () => TOTAL;\n",
      'e2e/checkout.spec.mjs': "import { montar } from './apoio.mjs';\nimport { pagar } from '../app/checkout/pagar.mjs';\nexport const ok = () => montar() + pagar();\n",
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-2saltos');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 20;\n',
      'e2e/valores.mjs': 'export const TOTAL = 200;\n',
    }, 'altera codigo e apoio a 2 saltos');

    assert.throws(() => desafio(r.raiz, destino, 'fix-2saltos'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-2saltos'), /alterou código e teste de aceitação/);
  });

  await t.test('2 saltos com import() dinâmico, require() e resolução de extensão e index', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 10;\n',
      'e2e/valores/index.mjs': 'export const TOTAL = 100;\n',
      'e2e/apoio.mjs': "const v = require('./valores');\nexport const montar = () => v.TOTAL;\n",
      'e2e/checkout.spec.mjs': "export async function ok() { const a = await import('./apoio'); return a.montar(); }\n",
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-dinamico');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 20;\n',
      'e2e/valores/index.mjs': 'export const TOTAL = 200;\n',
    }, 'altera codigo e apoio via import() e require()');

    assert.throws(() => desafio(r.raiz, destino, 'fix-dinamico'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-dinamico'), /alterou código e teste de aceitação/);
  });

  await t.test('normalização de caixa no apoio transitivo modificado no ticket', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 10;\n',
      'e2e/valores.mjs': 'export const TOTAL = 100;\n',
      'e2e/apoio.mjs': "import { TOTAL } from './valores.mjs';\nexport const montar = () => TOTAL;\n",
      'e2e/checkout.spec.mjs': "import { montar } from './apoio.mjs';\nexport const ok = () => montar();\n",
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-caixa');
    r.gravar('app/checkout/pagar.mjs', 'export const pagar = () => 30;\n');
    r.g('add', 'app/checkout/pagar.mjs');
    r.adicionaIndice('e2e/Valores.mjs', 'export const TOTAL = 300;\n');
    r.gIdent('Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'altera codigo e apoio com caixa diferente');

    assert.throws(() => desafio(r.raiz, destino, 'fix-caixa'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-caixa'), /alterou código e teste de aceitação/);
  });
});

test('C2 (M9) controlos 2a/2b: alterar só código de produção ou só apoio transitivo não lança em desafio()', async (t) => {
  const baseArquivos = (pem) => ({
    'forge.risco.json': JSON.stringify({
      chave: pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
    }),
    'app/checkout/pagar.mjs': 'export const pagar = () => 10;\n',
    'e2e/valores.mjs': 'export const TOTAL = 100;\n',
    'e2e/apoio.mjs': "import { TOTAL } from './valores.mjs';\nexport const montar = () => TOTAL;\n",
    'e2e/nao-usado.mjs': 'export const x = 1;\n',
    'e2e/checkout.spec.mjs': "import { montar } from './apoio.mjs';\nimport { pagar } from '../app/checkout/pagar.mjs';\nexport const ok = () => montar() + pagar();\n",
  });

  await t.test('2a: alterar apenas código de produção importado pelo teste não lança', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit(baseArquivos(r.pem), { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
    r.g('checkout', '-q', '-b', 'fix-so-codigo');
    r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 25;\n' });
    assert.doesNotThrow(() => {
      const d = desafio(r.raiz, destino, 'fix-so-codigo');
      assert.deepEqual(d.resultados.map((x) => x.cenario), ['finalizar compra']);
      assert.deepEqual(d.testes_aceitacao, ['e2e/checkout.spec.mjs']);
    });
  });

  await t.test('2b: alterar apenas apoio direto ou apoio a 2 saltos sem mexer no código não lança', (st) => {
    const r1 = criaRepoRisco(st);
    const destino1 = r1.commit(baseArquivos(r1.pem), { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
    r1.g('checkout', '-q', '-b', 'fix-so-apoio');
    r1.commit({ 'e2e/apoio.mjs': "import { TOTAL } from './valores.mjs';\nexport const montar = () => TOTAL + 1;\n" });
    assert.doesNotThrow(() => desafio(r1.raiz, destino1, 'fix-so-apoio'));

    const r2 = criaRepoRisco(st);
    const destino2 = r2.commit(baseArquivos(r2.pem), { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
    r2.g('checkout', '-q', '-b', 'fix-so-valores');
    r2.commit({ 'e2e/valores.mjs': 'export const TOTAL = 101;\n' });
    assert.doesNotThrow(() => desafio(r2.raiz, destino2, 'fix-so-valores'));
  });

  await t.test('controlo extra: ficheiro auxiliar não importado pelo teste não bloqueia alteração do código', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit(baseArquivos(r.pem), { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
    r.g('checkout', '-q', '-b', 'fix-nao-usado');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 30;\n',
      'e2e/nao-usado.mjs': 'export const x = 2;\n',
    });
    assert.doesNotThrow(() => desafio(r.raiz, destino, 'fix-nao-usado'));
  });
});

// ---- C3 (T14 seguimento): normalização completa em casa() de entrega-e2e.mjs ----

test('C3 (T14 seguimento) ataque 5: casa() normaliza barras repetidas // e segmentos internos /./', () => {
  assert.equal(casa('web//app/./checkout/extra.mjs', ['web/app/**']), true);
  assert.equal(casa('web/app/checkout/extra.mjs', ['web//app/./**']), true);
  assert.equal(casa('.\\web\\\\app\\.\\checkout/extra.mjs', ['web/app/**']), true);
  assert.equal(casa('web//app/./.interno/extra.mjs', ['web/app/**']), true);
});

test('C3 (T14 seguimento) controlo 3: caminhos fora do glob continuam false mesmo com // ou /./', () => {
  assert.equal(casa('web/api/users.mjs', ['web/app/**']), false);
  assert.equal(casa('web//api/./users.mjs', ['web/app/**']), false);
  assert.equal(casa('web/appx/checkout/extra.mjs', ['web/app/**']), false);
});
