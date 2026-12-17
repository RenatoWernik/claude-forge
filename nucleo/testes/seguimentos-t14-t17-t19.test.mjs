// Ataques e controlos pré-código do ticket T19 (seguimentos T17#1 em risco.mjs, T14#1 em config.mjs/entrega-e2e.mjs e T14#2 em entrega-e2e.mjs).
// Só biblioteca padrão do Node; português europeu (ADR-0012).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ErroConfig, validarConfig } from '../config.mjs';
import { casa, especsAfetadas, exige, forma, problemasDeEntrega } from '../motor/entrega-e2e.mjs';
import { decidir, desafio, verificar } from '../motor/risco.mjs';

const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function criaRepoRisco(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t19-risco-'));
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
      msg = 'obra',
    } = {},
  ) => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    gIdent(autorNome, autorEmail, committerNome, committerEmail, 'commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });
  g('init', '-q', '-b', 'main');
  return { raiz, g, gIdent, gravar, commit, chaves, pem };
}

function criaRepoE2E(t, baseFicheiros) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t19-e2e-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Dev', '-c', 'user.email=dev@example.invalid', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const commit = (ficheiros, msg = 'obra') => {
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

const configE2E = (secao) => ({ versao: 1, projeto: { nome: 'loja-t19' }, perfil_stack: 't', entrega_e2e: secao });

// ---- C1 (T17#1): from . import mod e inicializadores em nucleo/motor/risco.mjs ----

test('C1 (T17#1) ataque 1: from . import apoio e from . import apoio as a, util protegem apoios em desafio e verificar', async (t) => {
  await t.test('from . import apoio protege apoio.mjs contra alteração conjunta com código crítico', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
      'e2e/apoio.mjs': 'export const apoio = () => 1;\n',
      'e2e/checkout.spec.mjs': 'from . import apoio\nassert apoio.apoio() == 1\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-c1-1a');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
      'e2e/apoio.mjs': 'export const apoio = () => 2;\n',
    });

    const rota = decidir('padrao', ['app/checkout/pagar.mjs', 'e2e/apoio.mjs'], JSON.parse(r.g('show', `${destino}:forge.risco.json`)));
    assert.equal(rota.fluxo, 'critico');
    assert.deepEqual(rota.cenarios, ['finalizar compra']);
    assert.throws(() => desafio(r.raiz, destino, 'fix-c1-1a'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-c1-1a'), /alterou código e teste de aceitação/);
  });

  await t.test('from . import apoio as a, util (com comentário e continuação \\) protege ambos os módulos', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
      'e2e/apoio.mjs': 'export const a = 1;\n',
      'e2e/util.mjs': 'export const u = 1;\n',
      'e2e/checkout.spec.mjs': 'from . import apoio as a, \\\n  util # nota\nassert a and util\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-c1-1b-apoio');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
      'e2e/apoio.mjs': 'export const a = 2;\n',
    });
    assert.throws(() => desafio(r.raiz, destino, 'fix-c1-1b-apoio'), /alterou código e teste de aceitação/);

    r.g('checkout', '-q', '-b', 'fix-c1-1b-util', destino);
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 3;\n',
      'e2e/util.mjs': 'export const u = 3;\n',
    });
    assert.throws(() => desafio(r.raiz, destino, 'fix-c1-1b-util'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-c1-1b-util'), /alterou código e teste de aceitação/);
  });
});

test('C1 (T17#1) ataque 2: bloco multi-linha from .. import (apoio, # nota\\n util as u,) protege ambos no diretório pai', (t) => {
  const r = criaRepoRisco(t);
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/sub/checkout.spec.mjs'] }],
    }),
    'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
    'e2e/apoio.mjs': 'export const a = 1;\n',
    'e2e/util.mjs': 'export const u = 1;\n',
    'e2e/sub/checkout.spec.mjs': [
      'from .. import (',
      '  apoio, # nota',
      '  util as u,',
      ')',
      'assert apoio and u',
      '',
    ].join('\n'),
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

  r.g('checkout', '-q', '-b', 'fix-c1-2-apoio');
  r.commit({
    'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
    'e2e/apoio.mjs': 'export const a = 2;\n',
  });
  assert.throws(() => desafio(r.raiz, destino, 'fix-c1-2-apoio'), /alterou código e teste de aceitação/);

  r.g('checkout', '-q', '-b', 'fix-c1-2-util', destino);
  r.commit({
    'app/checkout/pagar.mjs': 'export const pagar = () => 3;\n',
    'e2e/util.mjs': 'export const u = 3;\n',
  });
  assert.throws(() => desafio(r.raiz, destino, 'fix-c1-2-util'), /alterou código e teste de aceitação/);
  assert.throws(() => verificar(r.raiz, destino, 'fix-c1-2-util'), /alterou código e teste de aceitação/);
});

test('C1 (T17#1) ataque 3: from .pkg import helper protege pkg/helper.<ext> e pkg/__init__.<ext> (e __init__.<ext> na raiz)', async (t) => {
  await t.test('from .pkg import helper protege e2e/pkg/helper.mjs e e2e/pkg/__init__.mjs', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
      'e2e/pkg/__init__.mjs': 'export const base = 1;\n',
      'e2e/pkg/helper.mjs': 'export const helper = () => 1;\n',
      'e2e/checkout.spec.mjs': 'from .pkg import helper\nassert helper.helper() == 1\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-c1-3-helper');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
      'e2e/pkg/helper.mjs': 'export const helper = () => 2;\n',
    });
    assert.throws(() => desafio(r.raiz, destino, 'fix-c1-3-helper'), /alterou código e teste de aceitação/);

    r.g('checkout', '-q', '-b', 'fix-c1-3-init', destino);
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 3;\n',
      'e2e/pkg/__init__.mjs': 'export const base = 3;\n',
    });
    assert.throws(() => desafio(r.raiz, destino, 'fix-c1-3-init'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-c1-3-init'), /alterou código e teste de aceitação/);
  });

  await t.test('from . import simbolo com base === "." protege __init__.<ext> na raiz do repositório', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
      '__init__.mjs': 'export const simbolo = 1;\n',
      'checkout.spec.mjs': 'from . import simbolo\nassert simbolo == 1\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-c1-3-raiz');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
      '__init__.mjs': 'export const simbolo = 2;\n',
    });
    assert.throws(() => desafio(r.raiz, destino, 'fix-c1-3-raiz'), /alterou código e teste de aceitação/);
  });
});

test('C1 (T17#1) ataque 4: transitividade de 2 saltos (teste -> from . import a -> from . import b -> b) protege b', (t) => {
  const r = criaRepoRisco(t);
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
    }),
    'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
    'e2e/b.mjs': 'export const valor = 1;\n',
    'e2e/a.mjs': 'from . import b\nexport const ler = () => b.valor\n',
    'e2e/checkout.spec.mjs': 'from . import a\nassert a.ler() == 1\n',
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

  r.g('checkout', '-q', '-b', 'fix-c1-4');
  r.commit({
    'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
    'e2e/b.mjs': 'export const valor = 2;\n',
  });

  assert.throws(() => desafio(r.raiz, destino, 'fix-c1-4'), /alterou código e teste de aceitação/);
  assert.throws(() => verificar(r.raiz, destino, 'fix-c1-4'), /alterou código e teste de aceitação/);
});

test('C1 (T17#1) controlo negativo: from . import * e from .apoio import simbolo_nao_ficheiro protegem apoio sem falso positivo e risco.mjs mantém-se standalone', async (t) => {
  const r = criaRepoRisco(t);
  const destino = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
    }),
    'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
    'e2e/apoio.mjs': 'export const simbolo_nao_ficheiro = 1;\n',
    'e2e/alheio.mjs': 'export const alheio = 1;\n',
    'e2e/checkout.spec.mjs': 'from . import *\nfrom .apoio import simbolo_nao_ficheiro\nassert simbolo_nao_ficheiro == 1\n',
  }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

  // Continua a proteger e2e/apoio.mjs sem quebrar por causa do `*` nem do símbolo
  r.g('checkout', '-q', '-b', 'ctrl-c1-apoio');
  r.commit({
    'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
    'e2e/apoio.mjs': 'export const simbolo_nao_ficheiro = 2;\n',
  });
  assert.throws(() => desafio(r.raiz, destino, 'ctrl-c1-apoio'), /alterou código e teste de aceitação/);

  // Ficheiro alheio não gera falso positivo
  r.g('checkout', '-q', '-b', 'ctrl-c1-alheio', destino);
  r.commit({
    'app/checkout/pagar.mjs': 'export const pagar = () => 3;\n',
    'e2e/alheio.mjs': 'export const alheio = 3;\n',
  });
  const dAlheio = desafio(r.raiz, destino, 'ctrl-c1-alheio');
  assert.deepEqual(dAlheio.resultados.map((x) => x.cenario), ['finalizar compra']);

  // Alterar apenas apoio sem código crítico não lança
  r.g('checkout', '-q', '-b', 'ctrl-c1-so-apoio', destino);
  r.commit({ 'e2e/apoio.mjs': 'export const simbolo_nao_ficheiro = 4;\n' });
  const dSoApoio = desafio(r.raiz, destino, 'ctrl-c1-so-apoio');
  assert.deepEqual(dSoApoio.resultados, []);

  // nucleo/motor/risco.mjs continua 100% standalone fora do repositório
  const isolado = mkdtempSync(join(tmpdir(), 'forge-t19-risco-standalone-'));
  t.after(() => rmSync(isolado, { recursive: true, force: true }));
  const riscoCopia = join(isolado, 'risco.mjs');
  cpSync(join(RAIZ_FORGE, 'nucleo', 'motor', 'risco.mjs'), riscoCopia);
  const modIsolado = await import(pathToFileURL(riscoCopia).href);
  const dIsolado = modIsolado.desafio(r.raiz, destino, 'ctrl-c1-alheio');
  assert.deepEqual(dIsolado.resultados.map((x) => x.cenario), ['finalizar compra']);
});

// ---- C2 (T14#1): Globs/caminhos mal formados em entrega_e2e ----

test('C2 (T14#1) ataque 5: validarConfig() rejeita com ErroConfig corpus de entradas mal formadas em entrega_e2e', () => {
  const driveComBarra = ['C', ':\\web\\e2e\\**'].join('');
  const driveSimples = ['C', ':web/e2e/**'].join('');
  const globsInvalidos = [
    ' web/e2e/**',
    'web/e2e/** ',
    'web\\e2e/**',
    '/web/e2e/**',
    'web/e2e/',
    'web//e2e/**',
    './web/e2e/**',
    'web/../e2e/**',
    '../web/e2e/**',
    'web/e2e/\n*',
    'web/e2e/\t*',
    'web/e2e/\x00*',
    'web/e2e/\x7f*',
    driveComBarra,
    driveSimples,
    '.',
    '..',
  ];

  for (const g of globsInvalidos) {
    for (const campo of ['specs', 'apoios', 'exercita']) {
      const cfg = configE2E({ ligado: true, pasta: 'entregas', [campo]: [g] });
      assert.throws(
        () => validarConfig(cfg),
        (e) => e instanceof ErroConfig && e.message.includes(`forge.config.json: entrega_e2e.${campo}[0]:`),
        `validarConfig devia rejeitar ${campo}[0]=${JSON.stringify(g)}`,
      );
    }
  }

  // cobertura[0].caminhos
  assert.throws(
    () => validarConfig(configE2E({
      ligado: true,
      cobertura: [{ caminhos: ['web/./app/**'], spec: 'web/e2e/checkout.spec.mjs' }],
    })),
    (e) => e instanceof ErroConfig && e.message.includes('forge.config.json: entrega_e2e.cobertura[0].caminhos[0]:'),
  );

  // cobertura[0].spec (caminho exato, sem curingas nem dois pontos)
  for (const specMau of ['web/e2e/*.spec.mjs', 'web/e2e/?.spec.mjs', 'web/e2e/[a].spec.mjs', 'web/e2e/a:b.spec.mjs', 'web//e2e/a.spec.mjs', '../a.spec.mjs']) {
    assert.throws(
      () => validarConfig(configE2E({
        ligado: true,
        cobertura: [{ caminhos: ['web/app/**'], spec: specMau }],
      })),
      (e) => e instanceof ErroConfig && e.message.includes('forge.config.json: entrega_e2e.cobertura[0].spec:'),
      `validarConfig devia rejeitar cobertura[0].spec=${JSON.stringify(specMau)}`,
    );
  }

  // substituicoes[0].anterior e substituicoes[0].novo
  assert.throws(
    () => validarConfig(configE2E({
      ligado: true,
      substituicoes: [{ anterior: 'web//a.spec.mjs', novo: 'web/e2e/b.spec.mjs' }],
    })),
    (e) => e instanceof ErroConfig && e.message.includes('forge.config.json: entrega_e2e.substituicoes[0].anterior:'),
  );
  for (const novoMau of ['../x.spec.mjs', 'web/e2e/*.spec.mjs', './web/e2e/x.spec.mjs']) {
    assert.throws(
      () => validarConfig(configE2E({
        ligado: true,
        substituicoes: [{ anterior: 'web/e2e/a.spec.mjs', novo: novoMau }],
      })),
      (e) => e instanceof ErroConfig && e.message.includes('forge.config.json: entrega_e2e.substituicoes[0].novo:'),
      `validarConfig devia rejeitar substituicoes[0].novo=${JSON.stringify(novoMau)}`,
    );
  }
});

test('C2 (T14#1) ataque 6: exige() falha fechado quando origem ou destino tem glob mal formado em entrega_e2e', async (t) => {
  await t.test('destino com glob mal formado em entrega_e2e.specs falha fechado', (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E({ ligado: true, pasta: 'entregas', specs: [' web/e2e/**'], exercita: ['web/app/**'] })),
      'scripts/neutro.mjs': 'export const ok = 1;\n',
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-19-dest');
    r.commit({
      'scripts/neutro.mjs': 'export const ok = 2;\n',
      'entregas/19.json': JSON.stringify({ ticket: 19, e2e: { nao_aplicavel: 'apenas script neutro sem impacto em E2E' } }),
    });

    const probs = exige(r.raiz, { origem: 'fix-19-dest', destino: 'lote-x' });
    assert.ok(probs.length > 0, 'exige devia recusar configuração E2E mal formada no destino');
    assert.ok(probs.some((x) => /entrega_e2e\.specs\[0\]/.test(x) && /configuração E2E/.test(x)), probs.join(' | '));
  });

  await t.test('origem com glob mal formado em entrega_e2e.exercita falha fechado', (st) => {
    const r = criaRepoE2E(st, {
      'forge.config.json': JSON.stringify(configE2E({ ligado: true, pasta: 'entregas', specs: ['web/e2e/**/*.spec.mjs'], exercita: ['web/app/**'] })),
      'scripts/neutro.mjs': 'export const ok = 1;\n',
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-19-orig');
    r.commit({
      'forge.config.json': JSON.stringify(configE2E({ ligado: true, pasta: 'entregas', specs: ['web/e2e/**/*.spec.mjs'], exercita: ['./web/app/**'] })),
      'scripts/neutro.mjs': 'export const ok = 2;\n',
      'entregas/19.json': JSON.stringify({ ticket: 19, e2e: { nao_aplicavel: 'apenas script neutro sem impacto em E2E' } }),
    });

    const probs = exige(r.raiz, { origem: 'fix-19-orig', destino: 'lote-x' });
    assert.ok(probs.length > 0, 'exige devia recusar configuração E2E mal formada na origem');
    assert.ok(probs.some((x) => /entrega_e2e\.exercita\[0\]/.test(x) && /configuração E2E/.test(x)), probs.join(' | '));
  });
});

test('C2 (T14#1) ataque 7: norm() em entrega-e2e.mjs normaliza barra final, // e /./ em casa()', () => {
  assert.equal(casa('web/app', ['web/app/']), true);
  assert.equal(casa('web/app/', ['web/app']), true);
  assert.equal(casa('web//./App', ['web/app']), true);
});

test('C2 (T14#1) controlo: validarConfig() aceita globs e caminhos válidos em entrega_e2e', () => {
  const valida = configE2E({
    ligado: true,
    pasta: 'entregas',
    relativo_a: 'web/',
    specs: ['**', '.github/**', 'web/e2e/**/*.spec.*'],
    apoios: ['web/e2e/apoio/**'],
    exercita: ['Makefile', 'web/app/**'],
    cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'web/e2e/checkout.spec.mjs', suite: 'checkout' }],
    substituicoes: [{ anterior: 'web/e2e/antigo.spec.mjs', novo: 'web/e2e/novo.spec.mjs' }],
  });
  const c = validarConfig(valida);
  assert.equal(c.entrega_e2e.ligado, true);
  assert.deepEqual(c.entrega_e2e.specs, ['**', '.github/**', 'web/e2e/**/*.spec.*']);
});

// ---- C3 (T14#2): Consistência de caixa e ./ fora de casa() em nucleo/motor/entrega-e2e.mjs ----

test('C3 (T14#2) ataque 8: forma() (eRegisto e rel) e especsAfetadas() tratam caixa mista e ./ inicial', () => {
  const F = forma(validarConfig(configE2E({
    ligado: true,
    pasta: 'Entregas',
    relativo_a: 'Web/',
    specs: ['web/e2e/**/*.spec.mjs'],
    apoios: ['web/e2e/apoio/**'],
    exercita: ['web/app/**'],
  })).entrega_e2e);

  assert.equal(F.eRegisto('entregas/47.json'), true);
  assert.equal(F.eRegisto('Entregas/47.JSON'), true);
  assert.equal(F.eRegisto('./entregas/47.json'), true);
  assert.equal(F.eRegisto('./Entregas/47.JSON'), true);
  assert.equal(F.rel('./Web/E2E/Checkout.spec.mjs'), 'E2E/Checkout.spec.mjs');
  assert.equal(F.rel('Web/E2E/Checkout.spec.mjs'), 'E2E/Checkout.spec.mjs');

  const arvore = {
    'web/e2e/checkout.spec.mjs': "import { entrar } from './apoio/Sessao';\n",
    'web/e2e/apoio/sessao.mjs': "import { base } from './Base';\nexport const entrar = base;\n",
    'web/e2e/apoio/base.mjs': 'export const base = 1;\n',
  };
  const lista = Object.keys(arvore).filter(F.eTs);
  const ler = (f) => arvore[f] ?? null;
  assert.deepEqual(especsAfetadas(['./Web/E2E/Apoio/Base.mjs'], { lista, ler, F }), ['web/e2e/checkout.spec.mjs']);
});

test('C3 (T14#2) ataque 9: problemasDeEntrega e exige aceitam registo em caixa mista/./, spec ./ e caixa mista, substituicoes e ci_run (alvos em caixa mista)', (t) => {
  // Subcaso A: registo Entregas/47.JSON + spec ./E2E/Checkout.spec.mjs + ci_run com alvos em caixa mista + desdeRun em caixa diferente
  {
    const F = forma(validarConfig(configE2E({
      ligado: true,
      pasta: 'entregas',
      relativo_a: 'web/',
      specs: ['web/e2e/**/*.spec.mjs'],
      apoios: ['web/e2e/apoio/**'],
      exercita: ['web/app/**'],
      cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'Web/E2E/Checkout.spec.mjs', suite: 'checkout' }],
    })).entrega_e2e);
    const sha = 'a'.repeat(40);
    const arvore = {
      'web/e2e/checkout.spec.mjs': "import test from 'node:test';\n",
      'Entregas/47.JSON': JSON.stringify({
        ticket: 47,
        e2e: { corridos: [{ spec: './E2E/Checkout.spec.mjs', passou: 2, falhou: 0, ci_run: 88 }] },
      }),
    };
    const probs = problemasDeEntrega(['Entregas/47.JSON', 'web/App/checkout/pagar.mjs'], {
      lista: ['web/e2e/checkout.spec.mjs'],
      ler: (f) => arvore[f] ?? null,
      F,
      ciRun: () => ({ sha, conclusao: 'success', jobs: [{ nome: 'alvos-e2e', conclusao: 'success', alvos: ['Web/E2E/Checkout.spec.mjs'] }] }),
      desdeRun: () => ['entregas/47.json'],
    });
    assert.deepEqual(probs, []);
  }

  // Subcaso B: ./entregas/47.json + substituicoes e prova_local em caixa mista
  {
    const F = forma(validarConfig(configE2E({
      ligado: true,
      pasta: 'entregas',
      relativo_a: 'web/',
      specs: ['web/e2e/**/*.spec.mjs'],
      apoios: [],
      exercita: ['web/app/**'],
      cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'Web/E2E/Novo.spec.mjs', suite: 'checkout' }],
      substituicoes: [{ anterior: 'Web/E2E/Antigo.spec.mjs', novo: 'Web/E2E/Novo.spec.mjs' }],
    })).entrega_e2e);
    const sha = 'b'.repeat(40);
    const arvore = {
      'web/e2e/novo.spec.mjs': "import test from 'node:test';\n",
      './entregas/47.json': JSON.stringify({
        ticket: 47,
        e2e: { corridos: [{ spec: './E2E/Novo.spec.mjs', passou: 1, falhou: 0, prova_local: 'prova-47' }] },
      }),
    };
    const probs = problemasDeEntrega(['./entregas/47.json', 'web/e2e/antigo.spec.mjs', 'web/e2e/novo.spec.mjs', 'web/app/checkout/pagar.mjs'], {
      lista: ['web/e2e/novo.spec.mjs'],
      ler: (f) => arvore[f] ?? null,
      F,
      desdeRun: () => ['Entregas/47.JSON'],
      provaLocal: () => ({ sha, corridos: [{ spec: 'Web/E2E/Novo.spec.mjs', suite: 'checkout', passou: 1, falhou: 0 }] }),
    });
    assert.deepEqual(probs, []);
  }

  // Subcaso C: fluxo completo por git via exige() com import ./Apoio -> web/e2e/apoio.mjs, Entregas/47.JSON e alvos em caixa mista
  {
    const secao = {
      ligado: true,
      pasta: 'entregas',
      relativo_a: 'web/',
      specs: ['web/e2e/**/*.spec.mjs'],
      apoios: ['web/e2e/apoio/**'],
      exercita: ['web/app/**'],
      cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'web/e2e/checkout.spec.mjs', suite: 'checkout' }],
    };
    const r = criaRepoE2E(t, {
      'forge.config.json': JSON.stringify(configE2E(secao)),
      'web/e2e/checkout.spec.mjs': "import { helper } from './apoio/Helper';\nexport const x = helper;\n",
      'web/e2e/apoio/helper.mjs': 'export const helper = 1;\n',
      'web/app/checkout/pagar.mjs': 'export const pagar = 1;\n',
    });
    r.g('branch', 'lote-x');
    r.g('checkout', '-q', '-b', 'fix-47-c3');
    const sha = r.commit({ 'web/e2e/apoio/helper.mjs': 'export const helper = 2;\n' }, 'altera apoio');
    r.commit({
      'Entregas/47.JSON': JSON.stringify({
        ticket: 47,
        e2e: { corridos: [{ spec: './E2E/Checkout.spec.mjs', passou: 1, falhou: 0, ci_run: 88 }] },
      }),
    }, 'registo em caixa mista');
    const gh = (args) => (args[0] === 'run'
      ? { status: 0, stdout: JSON.stringify({ headSha: sha, conclusion: 'success', jobs: [{ databaseId: 6, name: 'unidade: alvos-e2e', conclusion: 'success' }] }) }
      : { status: 0, stdout: 'forge-alvos: Web/E2E/Checkout.spec.mjs\n' });
    assert.deepEqual(exige(r.raiz, { origem: 'fix-47-c3', destino: 'lote-x' }, { gh }), []);
  }
});

test('C3 (T14#2) ataque 10 (falha fechada preservada com caixa mista): alteração pós-run, run parcial e cenário crítico mantêm recusa', () => {
  const F = forma(validarConfig(configE2E({
    ligado: true,
    pasta: 'entregas',
    relativo_a: 'web/',
    specs: ['web/e2e/**/*.spec.mjs'],
    apoios: [],
    exercita: ['web/app/**'],
    cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'web/e2e/checkout.spec.mjs', suite: 'checkout' }],
  })).entrega_e2e);
  const sha = 'c'.repeat(40);
  const ler = (reg) => (f) => (f === 'Entregas/47.JSON' ? reg : null);

  // 1) Código muda depois do ci_run
  const regCi = JSON.stringify({ ticket: 47, e2e: { corridos: [{ spec: './E2E/Checkout.spec.mjs', passou: 1, falhou: 0, ci_run: 88 }] } });
  const probsMudou = problemasDeEntrega(['Entregas/47.JSON', 'web/app/checkout/pagar.mjs'], {
    lista: ['web/e2e/checkout.spec.mjs'],
    ler: ler(regCi),
    F,
    ciRun: () => ({ sha, conclusao: 'success', jobs: [{ nome: 'alvos-e2e', conclusao: 'success', alvos: ['Web/E2E/Checkout.spec.mjs'] }] }),
    desdeRun: () => ['entregas/47.json', 'web/app/checkout/pagar.mjs'],
  });
  assert.ok(probsMudou.some((x) => /mudou depois do run 88/.test(x)), probsMudou.join(' | '));

  // 2) Run correu apenas parte do spec (::caso) com caixa mista
  const probsParcial = problemasDeEntrega(['Entregas/47.JSON', 'web/app/checkout/pagar.mjs'], {
    lista: ['web/e2e/checkout.spec.mjs'],
    ler: ler(regCi),
    F,
    ciRun: () => ({ sha, conclusao: 'success', jobs: [{ nome: 'alvos-e2e', conclusao: 'success', alvos: ['Web/E2E/Checkout.spec.mjs::caso 1'] }] }),
    desdeRun: () => ['entregas/47.json'],
  });
  assert.ok(probsParcial.some((x) => /correu só parte do spec/.test(x)), probsParcial.join(' | '));

  // 3) Cenário crítico não se contorna com caixa mista + prova_local
  const regLocal = JSON.stringify({ ticket: 47, e2e: { corridos: [{ spec: './E2E/Checkout.spec.mjs', passou: 1, falhou: 0, prova_local: 'p' }] } });
  const probsCritico = problemasDeEntrega(['Entregas/47.JSON', 'web/app/checkout/pagar.mjs'], {
    lista: ['web/e2e/checkout.spec.mjs'],
    ler: ler(regLocal),
    F,
    desdeRun: () => ['entregas/47.json'],
    provaLocal: () => ({ sha, corridos: [{ spec: 'Web/E2E/Checkout.spec.mjs', suite: 'checkout', passou: 1, falhou: 0 }] }),
    cenariosDe: (f) => (f.startsWith('web/app/checkout/') ? ['finalizar compra'] : []),
  });
  assert.ok(probsCritico.some((x) => /prova local não basta/.test(x)), probsCritico.join(' | '));
});

test('C3 (T14#2) controlo: falha fechada quando spec realmente falta na árvore com grafia canónica', () => {
  const F = forma(validarConfig(configE2E({
    ligado: true,
    pasta: 'entregas',
    relativo_a: 'web/',
    specs: ['web/e2e/**/*.spec.mjs'],
    apoios: [],
    exercita: ['web/app/**'],
    cobertura: [{ caminhos: ['web/app/checkout/**'], spec: 'web/e2e/checkout.spec.mjs', suite: 'checkout' }],
  })).entrega_e2e);

  const reg = JSON.stringify({ ticket: 47, e2e: { corridos: [{ spec: './e2e/ausente.spec.mjs', passou: 1, falhou: 0, ci_run: 88 }] } });
  const probs = problemasDeEntrega(['entregas/47.json', 'web/app/checkout/pagar.mjs'], {
    lista: ['web/e2e/checkout.spec.mjs'],
    ler: (f) => (f === 'entregas/47.json' ? reg : null),
    F,
    ciRun: () => ({ sha: 'd'.repeat(40), conclusao: 'success', jobs: [{ nome: 'alvos-e2e', conclusao: 'success', alvos: ['web/e2e/checkout.spec.mjs'] }] }),
    desdeRun: () => [],
  });
  assert.ok(probs.some((x) => /não existe na árvore/.test(x)), probs.join(' | '));
  assert.ok(probs.some((x) => /não corrido/.test(x)), probs.join(' | '));
});
