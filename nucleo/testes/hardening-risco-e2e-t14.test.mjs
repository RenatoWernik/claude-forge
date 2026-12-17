// Ataques e controlos do ticket T14 (M1, M2, M7, M11 e B1) em nucleo/motor/risco.mjs e nucleo/motor/entrega-e2e.mjs.
// Só biblioteca padrão do Node; português europeu (ADR-0012).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validarConfig } from '../config.mjs';
import { casa, exige, forma, problemasDeEntrega } from '../motor/entrega-e2e.mjs';
import { decidir, desafio, validar, verificar } from '../motor/risco.mjs';

function criaRepoRisco(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t14-risco-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Sys', '-c', 'user.email=sys@example.invalid', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gIdent = (autorNome, autorEmail, committerNome, committerEmail, ...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', `user.name=${committerNome}`, '-c', `user.email=${committerEmail}`, ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: autorNome,
        GIT_AUTHOR_EMAIL: autorEmail,
        GIT_COMMITTER_NAME: committerNome,
        GIT_COMMITTER_EMAIL: committerEmail,
      },
    },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (
    ficheiros,
    {
      autorNome = 'Dev',
      autorEmail = 'dev@example.invalid',
      committerNome = autorNome,
      committerEmail = autorEmail,
      msg = 'c',
    } = {},
  ) => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    gIdent(autorNome, autorEmail, committerNome, committerEmail, 'commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const adicionaIndice = (caminho, conteudo) => {
    const tmp = join(raiz, '.git', 't14-obj.tmp');
    writeFileSync(tmp, conteudo);
    const blob = g('hash-object', '-w', tmp);
    g('update-index', '--add', '--cacheinfo', `100644,${blob},${caminho}`);
  };
  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });
  g('init', '-q', '-b', 'main');
  return { raiz, g, gIdent, gravar, commit, adicionaIndice, chaves, pem };
}

function assinarProva(raiz, destino, origem, privateKey, { revisor = 'Avaliadora', antes = 'antes', depois = 'depois', resultado = 'PASS' } = {}) {
  const prova = desafio(raiz, destino, origem);
  prova.revisor = revisor;
  for (const r of prova.resultados) Object.assign(r, { antes, depois, resultado });
  const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), privateKey).toString('base64');
  const f = join(raiz, '.git', 'parecer-t14.json');
  writeFileSync(f, JSON.stringify({ prova, assinatura }));
  return f;
}

function criaRepoE2E(t, baseFicheiros) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t14-e2e-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => {
    const r = execFileSync(
      'git',
      ['-C', raiz, '-c', 'user.name=Dev', '-c', 'user.email=dev@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
      { encoding: 'utf8', windowsHide: true },
    );
    return r.trim();
  };
  const commit = (ficheiros, msg = 'c') => {
    for (const [rel, txt] of Object.entries(ficheiros)) {
      const f = join(raiz, rel);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, txt);
    }
    g('add', '-A');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  g('init', '-q', '-b', 'main');
  commit(baseFicheiros, 'base');
  return { raiz, g, commit };
}

const configE2E = (secao) => ({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', entrega_e2e: secao });

// ---- C1 (M1): comparação de caminhos sem distinção de caixa e normalização de ./ ----

test('C1 (M1) ataque: risco.mjs decide cenário crítico com caixa diferente e ./ em caminhos e testes_aceitacao', () => {
  const pem = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const p = {
    chave: pem,
    criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
  };
  for (const caminho of ['app/Checkout/desconto.js', './app\\Checkout\\desconto.js', 'e2e/Checkout.spec.mjs', './e2e\\Checkout.spec.mjs']) {
    const r = decidir('rapido', [caminho], p);
    assert.equal(r.fluxo, 'critico', `esperava fluxo critico para ${caminho}`);
    assert.ok(r.cenarios.includes('finalizar compra'), `esperava cenário finalizar compra para ${caminho}: ${JSON.stringify(r.cenarios)}`);
  }
  const pMaiuscula = {
    chave: pem,
    criticos: [{ cenario: 'finalizar compra', caminhos: ['APP/CHECKOUT/**'] }],
  };
  const rGlob = decidir('rapido', ['app/checkout/desconto.js'], pMaiuscula);
  assert.equal(rGlob.fluxo, 'critico');
  assert.ok(rGlob.cenarios.includes('finalizar compra'));

  const rPol = decidir('rapido', ['./forge.risco.json'], p);
  assert.equal(rPol.fluxo, 'critico');
  assert.ok(rPol.cenarios.includes('mudança da política'));
});

test('C1 (M1) ataque: risco.mjs desafio e testesProtegidos detetam caixa diferente e alteração conjunta código+teste', (t) => {
  const preparaBase = (ramo) => {
    const r = criaRepoRisco(t);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/desconto.js': 'export const d = 1;\n',
      'e2e/checkout.spec.mjs': 'export const esperado = 1;\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
    r.g('checkout', '-q', '-b', ramo);
    return { r, destino };
  };

  // 1) Código com caixa diferente na pasta (via índice git)
  {
    const { r, destino } = preparaBase('ticket-codigo-caixa');
    r.adicionaIndice('app/Checkout/desconto.js', 'export const d = 2;\n');
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'codigo caixa');
    const dCod = desafio(r.raiz, destino, 'ticket-codigo-caixa');
    assert.deepEqual(dCod.resultados.map((x) => x.cenario), ['finalizar compra']);
    assert.deepEqual(dCod.testes_aceitacao, ['e2e/checkout.spec.mjs']);
    assert.throws(() => verificar(r.raiz, destino, 'ticket-codigo-caixa'), /falta prova independente/);
  }

  // 2) Apenas teste de aceitação com caixa diferente (via índice git)
  {
    const { r, destino } = preparaBase('ticket-teste-caixa');
    r.adicionaIndice('e2e/Checkout.spec.mjs', 'export const esperado = 2;\n');
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'teste caixa');
    const dTeste = desafio(r.raiz, destino, 'ticket-teste-caixa');
    assert.deepEqual(dTeste.resultados.map((x) => x.cenario), ['finalizar compra']);
    assert.deepEqual(dTeste.testes_aceitacao, ['e2e/checkout.spec.mjs']);
  }

  // 3) Alteração conjunta: código com caixa normal + teste com caixa diferente
  {
    const { r, destino } = preparaBase('ticket-conjunto-1');
    r.gravar('app/checkout/desconto.js', 'export const d = 3;\n');
    r.g('add', 'app/checkout/desconto.js');
    r.adicionaIndice('e2e/Checkout.spec.mjs', 'export const esperado = 3;\n');
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'conjunto 1');
    assert.throws(() => desafio(r.raiz, destino, 'ticket-conjunto-1'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'ticket-conjunto-1'), /alterou código e teste de aceitação/);
  }

  // 4) Alteração conjunta: código com caixa diferente + teste com caixa diferente
  {
    const { r, destino } = preparaBase('ticket-conjunto-2');
    r.adicionaIndice('app/Checkout/extra.js', 'export const e = 1;\n');
    r.adicionaIndice('e2e/Checkout.spec.mjs', 'export const esperado = 4;\n');
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'conjunto 2');
    assert.throws(() => desafio(r.raiz, destino, 'ticket-conjunto-2'), /alterou código e teste de aceitação/);
  }
});

test('C1 (M1) ataque: entrega-e2e.mjs normaliza caixa, ./ e barras em casa, exercita, specs, apoios e cobertura', () => {
  assert.equal(casa('web/App/checkout/extra.mjs', ['web/app/**']), true);
  assert.equal(casa('./web\\App\\checkout\\extra.mjs', ['web/app/**']), true);
  assert.equal(casa('web/app/checkout/extra.mjs', ['WEB/APP/**']), true);

  const baseSecao = {
    ligado: true,
    pasta: 'entregas',
    specs: ['web/e2e/**/*.spec.mjs'],
    apoios: ['web/e2e-support/**'],
    exercita: ['web/app/**'],
    cobertura: [],
  };
  const F = forma(validarConfig(configE2E(baseSecao)).entrega_e2e);
  const naoAplicavel = JSON.stringify({ ticket: 14, e2e: { nao_aplicavel: 'apenas uma tentativa de contorno por maiúsculas' } });

  // exercita
  const probExercita = problemasDeEntrega(['web/App/checkout/extra.mjs', 'entregas/14.json'], {
    lista: ['web/e2e/checkout.spec.mjs'],
    ler: (f) => (f === 'entregas/14.json' ? naoAplicavel : null),
    F,
  });
  assert.ok(probExercita.some((x) => /toca no que o E2E exercita/.test(x)), probExercita.join(' | '));

  // specs
  assert.equal(F.eSpec('web/E2E/Checkout.spec.mjs'), true);
  const probSpec = problemasDeEntrega(['web/E2E/Checkout.spec.mjs', 'entregas/14.json'], {
    lista: ['web/E2E/Checkout.spec.mjs'],
    ler: (f) => (f === 'entregas/14.json' ? naoAplicavel : 'import test from "node:test";\n'),
    F,
  });
  assert.ok(probSpec.some((x) => /specs do E2E/.test(x)), probSpec.join(' | '));

  // apoios
  assert.equal(F.eTs('web/E2E-Support/Base.mjs'), true);
  const probApoio = problemasDeEntrega(['web/E2E-Support/Base.mjs', 'entregas/14.json'], {
    lista: ['web/e2e/checkout.spec.mjs', 'web/E2E-Support/Base.mjs'],
    ler: (f) => {
      if (f === 'entregas/14.json') return naoAplicavel;
      if (f === 'web/e2e/checkout.spec.mjs') return "import { base } from '../E2E-Support/Base.mjs';\n";
      return 'export const base = 1;\n';
    },
    F,
  });
  assert.ok(probApoio.some((x) => /specs do E2E/.test(x)), probApoio.join(' | '));

  // cobertura
  const FCob = forma(validarConfig(configE2E({
    ...baseSecao,
    exercita: [],
    cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'web/e2e/checkout.spec.mjs', suite: 'checkout' }],
  })).entrega_e2e);
  assert.deepEqual(FCob.mapeados('web/App/checkout/extra.mjs'), ['web/e2e/checkout.spec.mjs']);
  const probCob = problemasDeEntrega(['web/App/checkout/extra.mjs', 'entregas/14.json'], {
    lista: ['web/e2e/checkout.spec.mjs'],
    ler: (f) => (f === 'entregas/14.json' ? naoAplicavel : null),
    F: FCob,
  });
  assert.ok(probCob.some((x) => /toca no que o E2E exercita/.test(x)), probCob.join(' | '));
});

test('C1 (M1) controlo: caminhos fora dos padrões continuam a não disparar risco nem E2E', () => {
  const pem = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const p = {
    chave: pem,
    criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
  };
  for (const caminho of ['docs/Checkout.md', 'app/checkoutx/desconto.js', 'e2e/outro.spec.mjs']) {
    const r = decidir('rapido', [caminho], p);
    assert.equal(r.fluxo, 'rapido');
    assert.deepEqual(r.cenarios, []);
  }
  assert.equal(casa('web/appx/checkout/extra.mjs', ['web/app/**']), false);
  assert.equal(casa('docs/readme.md', ['web/app/**']), false);
  const F = forma(validarConfig(configE2E({
    ligado: true,
    pasta: 'entregas',
    specs: ['web/e2e/**/*.spec.mjs'],
    apoios: ['web/e2e-support/**'],
    exercita: ['web/app/**'],
    cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'web/e2e/checkout.spec.mjs', suite: 'checkout' }],
  })).entrega_e2e);
  assert.equal(F.eSpec('web/e2e/checkout.spec.ts'), false);
  assert.deepEqual(F.mapeados('web/login/entrar.mjs'), []);
});

// ---- C2 (M2): validar() recusa globs mal formados em criticos[*].caminhos ----

test('C2 (M2) ataque: validar() recusa todas as formas de globs mal formados', () => {
  const pem = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const invalidos = [
    ' app/checkout/**',
    'app/checkout/** ',
    '/app/checkout/**',
    'app/checkout/',
    'app\\checkout\\**',
    '\\app\\checkout',
    'app/checkout\\',
    'app//checkout/**',
    './app/checkout/**',
    '../app/checkout/**',
    'app/./checkout',
    'app/../checkout',
    'app/\ncheckout',
    'app/\tcheckout',
    'app/\x00checkout',
    'app/\x7fcheckout',
    '.',
    '..',
  ];
  for (const caminho of invalidos) {
    assert.throws(
      () => validar({ chave: pem, criticos: [{ cenario: 'finalizar', caminhos: [caminho] }] }),
      Error,
      `validar devia recusar ${JSON.stringify(caminho)}`,
    );
  }
});

test('C2 (M2) controlo: validar() continua a aceitar caminhos relativos e globs válidos', () => {
  const pem = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const validos = ['Makefile', 'app/checkout/pagar.js', 'app/checkout/**', 'app/checkout/*', '.github/workflows/**', '**'];
  for (const caminho of validos) {
    assert.doesNotThrow(
      () => validar({ chave: pem, criticos: [{ cenario: 'finalizar', caminhos: [caminho] }] }),
      `validar devia aceitar ${JSON.stringify(caminho)}`,
    );
  }
});

// ---- C3 (M7): apoios exclusivamente do destino quando destino tem entrega_e2e.ligado === true ----

test('C3 (M7) ataque: exige() ignora apoios acrescentados no forge.config.json do ticket e exige spec amplo para web/lib/moeda.mjs', (t) => {
  const secaoDestino = {
    ligado: true,
    pasta: 'entregas',
    specs: ['web/e2e/**/*.spec.mjs'],
    apoios: ['web/e2e/apoio/**'],
    exercita: ['web/app/**', 'web/lib/**'],
    cobertura: [],
  };
  const r = criaRepoE2E(t, {
    'forge.config.json': JSON.stringify(configE2E(secaoDestino)),
    'web/e2e/barato.spec.mjs': "import { taxa } from '../lib/moeda.mjs';\nexport const x = taxa;\n",
    'web/e2e/amplo.spec.mjs': "import test from 'node:test';\ntest('amplo', () => {});\n",
    'web/lib/moeda.mjs': 'export const taxa = 1;\n',
  });
  r.g('branch', 'lote-x');
  r.g('checkout', '-q', '-b', 'fix-7');
  const sha = r.commit({
    'forge.config.json': JSON.stringify(configE2E({ ...secaoDestino, apoios: ['web/e2e/apoio/**', 'web/lib/**'] })),
    'web/lib/moeda.mjs': 'export const taxa = 2;\n',
  }, 'ticket altera moeda e alarga apoios');
  r.commit({
    'entregas/7.json': JSON.stringify({
      ticket: 7,
      e2e: { corridos: [{ spec: 'web/e2e/barato.spec.mjs', passou: 1, falhou: 0, ci_run: 88 }] },
    }),
  }, 'registo so com barato');

  const gh = (args) => (args[0] === 'run'
    ? { status: 0, stdout: JSON.stringify({ headSha: sha, conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
    : { status: 0, stdout: 'forge-alvos: web/e2e/barato.spec.mjs web/e2e/amplo.spec.mjs\n' });

  const problemas = exige(r.raiz, { origem: 'fix-7', destino: 'lote-x' }, { gh });
  assert.ok(
    problemas.some((x) => x.includes('web/e2e/amplo.spec.mjs') && /não corrido/.test(x)),
    `esperava recusa por falta de web/e2e/amplo.spec.mjs; obteve: ${problemas.join(' | ') || 'em ordem'}`,
  );
});

test('C3 (M7) controlo: apoios válido no destino (ou na origem quando só ela liga) funciona; specs e exercita continuam a unir', (t) => {
  // Controlo 1: destino já declara web/lib/** em apoios
  const secaoComApoio = {
    ligado: true,
    pasta: 'entregas',
    specs: ['web/e2e/**/*.spec.mjs'],
    apoios: ['web/e2e/apoio/**', 'web/lib/**'],
    exercita: ['web/app/**', 'web/lib/**'],
    cobertura: [],
  };
  const r1 = criaRepoE2E(t, {
    'forge.config.json': JSON.stringify(configE2E(secaoComApoio)),
    'web/e2e/barato.spec.mjs': "import { taxa } from '../lib/moeda.mjs';\nexport const x = taxa;\n",
    'web/e2e/amplo.spec.mjs': "import test from 'node:test';\ntest('amplo', () => {});\n",
    'web/lib/moeda.mjs': 'export const taxa = 1;\n',
  });
  r1.g('branch', 'lote-x');
  r1.g('checkout', '-q', '-b', 'fix-7');
  const sha1 = r1.commit({ 'web/lib/moeda.mjs': 'export const taxa = 2;\n' });
  r1.commit({
    'entregas/7.json': JSON.stringify({
      ticket: 7,
      e2e: { corridos: [{ spec: 'web/e2e/barato.spec.mjs', passou: 1, falhou: 0, ci_run: 88 }] },
    }),
  });
  const gh1 = (args) => (args[0] === 'run'
    ? { status: 0, stdout: JSON.stringify({ headSha: sha1, conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
    : { status: 0, stdout: 'forge-alvos: web/e2e/barato.spec.mjs\n' });
  assert.deepEqual(exige(r1.raiz, { origem: 'fix-7', destino: 'lote-x' }, { gh: gh1 }), []);

  // Controlo 2: só a origem liga entrega_e2e
  const r2 = criaRepoE2E(t, {
    'forge.config.json': JSON.stringify(configE2E({ ligado: false })),
    'web/e2e/barato.spec.mjs': "import { taxa } from '../lib/moeda.mjs';\nexport const x = taxa;\n",
    'web/e2e/amplo.spec.mjs': "import test from 'node:test';\ntest('amplo', () => {});\n",
    'web/lib/moeda.mjs': 'export const taxa = 1;\n',
  });
  r2.g('branch', 'lote-x');
  r2.g('checkout', '-q', '-b', 'fix-7');
  const sha2 = r2.commit({
    'forge.config.json': JSON.stringify(configE2E(secaoComApoio)),
    'web/lib/moeda.mjs': 'export const taxa = 2;\n',
  });
  r2.commit({
    'entregas/7.json': JSON.stringify({
      ticket: 7,
      e2e: { corridos: [{ spec: 'web/e2e/barato.spec.mjs', passou: 1, falhou: 0, ci_run: 88 }] },
    }),
  });
  const gh2 = (args) => (args[0] === 'run'
    ? { status: 0, stdout: JSON.stringify({ headSha: sha2, conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
    : { status: 0, stdout: 'forge-alvos: web/e2e/barato.spec.mjs\n' });
  assert.deepEqual(exige(r2.raiz, { origem: 'fix-7', destino: 'lote-x' }, { gh: gh2 }), []);

  // Controlo 3: specs e exercita continuam a unir os dois lados quando o destino tem entrega_e2e ligado
  const secaoMinima = {
    ligado: true,
    pasta: 'entregas',
    specs: ['web/e2e/amplo.spec.mjs'],
    apoios: [],
    exercita: ['web/app/**'],
    cobertura: [],
  };
  const r3 = criaRepoE2E(t, {
    'forge.config.json': JSON.stringify(configE2E(secaoMinima)),
    'web/e2e/amplo.spec.mjs': "import test from 'node:test';\n",
    'web/e2e/extra.spec.mjs': "import test from 'node:test';\n",
    'web/extra/modulo.mjs': 'export const m = 1;\n',
  });
  r3.g('branch', 'lote-x');
  r3.g('checkout', '-q', '-b', 'fix-7');
  const sha3 = r3.commit({
    'forge.config.json': JSON.stringify(configE2E({
      ...secaoMinima,
      specs: ['web/e2e/extra.spec.mjs'],
      exercita: ['web/extra/**'],
    })),
    'web/extra/modulo.mjs': 'export const m = 2;\n',
  });
  r3.commit({
    'entregas/7.json': JSON.stringify({
      ticket: 7,
      e2e: { corridos: [{ spec: 'web/e2e/amplo.spec.mjs', passou: 1, falhou: 0, ci_run: 88 }] },
    }),
  });
  const gh3 = (args) => (args[0] === 'run'
    ? { status: 0, stdout: JSON.stringify({ headSha: sha3, conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
    : { status: 0, stdout: 'forge-alvos: web/e2e/amplo.spec.mjs\n' });
  const probUniao = exige(r3.raiz, { origem: 'fix-7', destino: 'lote-x' }, { gh: gh3 });
  assert.ok(probUniao.some((x) => x.includes('web/e2e/extra.spec.mjs')), probUniao.join(' | '));
});

// ---- C4 (M11): recusa incondicional de clone raso em verificar() ----

function criaCenarioCloneRaso(t) {
  const r = criaRepoRisco(t);
  r.commit({ 'README.md': 'base\n' }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/**'] }],
    }),
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
  const origem = r.commit({ 'app/pagar.mjs': 'export const v = 1;\n' }, { autorNome: 'Dev', autorEmail: 'dev@example.invalid' });
  const parecer = assinarProva(r.raiz, destino, origem, r.chaves.privateKey, { revisor: 'Avaliadora' });
  return { r, destino, origem, parecer };
}

test('C4 (M11) ataque: verificar() recusa clone raso (--depth=2) mesmo sem testes_aceitacao na política', (t) => {
  const { r, destino, origem, parecer } = criaCenarioCloneRaso(t);
  const parcial = mkdtempSync(join(tmpdir(), 'forge-t14-raso-'));
  t.after(() => rmSync(parcial, { recursive: true, force: true }));
  execFileSync('git', ['clone', '-q', '--depth=2', pathToFileURL(r.raiz).href, parcial], { encoding: 'utf8', windowsHide: true });
  assert.throws(() => verificar(parcial, destino, origem, parecer), /histórico completo/);
});

test('C4 (M11) controlo: a mesma prova sem testes_aceitacao passa no repositório completo', (t) => {
  const { r, destino, origem, parecer } = criaCenarioCloneRaso(t);
  assert.doesNotThrow(() => verificar(r.raiz, destino, origem, parecer));
});

// ---- C5 (B1): conferência de committer (%cn e %ce) em a..b e em --full-history de testes_aceitacao ----

test('C5 (B1) ataque: verificar() recusa quando revisor é committer (%cn/%ce) na mudança a..b', (t) => {
  const r = criaRepoRisco(t);
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/**'] }],
    }),
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
  const origem = r.commit({
    'app/pagar.mjs': 'export const total = 10;\n',
  }, {
    autorNome: 'Autora Real',
    autorEmail: 'autora@example.invalid',
    committerNome: 'Comitadora Mudanca',
    committerEmail: 'comitadora@example.invalid',
  });

  for (const id of [
    'Comitadora Mudanca',
    '  COMITADORA MUDANCA ',
    'Ｃｏｍｉｔａｄｏｒａ Mudanca',
    'comitadora@example.invalid',
    'ＣＯＭＩＴＡＤＯＲＡ@example.invalid',
  ]) {
    const parecer = assinarProva(r.raiz, destino, origem, r.chaves.privateKey, { revisor: id });
    assert.throws(
      () => verificar(r.raiz, destino, origem, parecer),
      /(autor|committer)/i,
      `esperava recusa por committer na mudança para ${id}`,
    );
  }
});

test('C5 (B1) ataque: verificar() recusa quando revisor é committer (%cn/%ce) em --full-history de testes_aceitacao', (t) => {
  const r = criaRepoRisco(t);
  r.commit({
    'specs/aceitacao.mjs': 'export const esperado = 1;\n',
  }, {
    autorNome: 'Autora Teste',
    autorEmail: 'autora-teste@example.invalid',
    committerNome: 'Comitador Teste',
    committerEmail: 'comitador-teste@example.invalid',
  });
  r.g('checkout', '-q', '-b', 'ramo-lateral');
  r.commit({
    'specs/aceitacao.mjs': 'export const esperado = 99;\n',
  }, {
    autorNome: 'Outro Autor',
    autorEmail: 'outro@example.invalid',
    committerNome: 'Comitador Lateral',
    committerEmail: 'comitador-lateral@example.invalid',
  });
  r.g('checkout', '-q', 'main');
  r.gIdent(
    'Integradora',
    'integradora@example.invalid',
    'Integradora',
    'integradora@example.invalid',
    'merge',
    '-q',
    '--no-ff',
    '-s',
    'ours',
    '-m',
    'merge lateral',
    'ramo-lateral',
  );
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'estoque', caminhos: ['app/**'], testes_aceitacao: ['specs/aceitacao.mjs'] }],
    }),
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
  const origem = r.commit({
    'app/estoque.mjs': 'export const atual = 2;\n',
  }, { autorNome: 'Dev', autorEmail: 'dev@example.invalid' });

  for (const id of [
    'Comitador Teste',
    'ｃｏｍｉｔａｄｏｒ-teste@example.invalid',
    'Comitador Lateral',
    'COMITADOR-LATERAL@example.invalid',
  ]) {
    const parecer = assinarProva(r.raiz, destino, origem, r.chaves.privateKey, { revisor: id });
    assert.throws(
      () => verificar(r.raiz, destino, origem, parecer),
      /(autor|committer)/i,
      `esperava recusa por committer nos testes_aceitacao para ${id}`,
    );
  }
});

test('C5 (B1) controlo: terceiro independente (nem autor nem committer) passa com e sem testes_aceitacao', (t) => {
  const r = criaRepoRisco(t);
  r.commit({
    'specs/aceitacao.mjs': 'export const esperado = 1;\n',
  }, {
    autorNome: 'Autora Teste',
    autorEmail: 'autora-teste@example.invalid',
    committerNome: 'Comitador Teste',
    committerEmail: 'comitador-teste@example.invalid',
  });
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'estoque', caminhos: ['app/**'], testes_aceitacao: ['specs/aceitacao.mjs'] }],
    }),
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
  const origem = r.commit({
    'app/estoque.mjs': 'export const atual = 2;\n',
  }, {
    autorNome: 'Autora Real',
    autorEmail: 'autora@example.invalid',
    committerNome: 'Comitadora Mudanca',
    committerEmail: 'comitadora@example.invalid',
  });
  const parecer = assinarProva(r.raiz, destino, origem, r.chaves.privateKey, { revisor: 'Terceira Independente' });
  assert.doesNotThrow(() => verificar(r.raiz, destino, origem, parecer));
});
