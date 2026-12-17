// Ataques T12: suporte opt-in a modelo por rota de risco em forge.config.json (D1, D2 e D3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as configMod from '../config.mjs';

const { ErroConfig, validarConfig } = configMod;
const CONFIG_MJS = join(dirname(fileURLToPath(import.meta.url)), '..', 'config.mjs');

const PAPEIS = ['orquestrador', 'implementador', 'merge', 'revisores', 'observador'];
const ROTAS = ['rapido', 'padrao', 'completo', 'critico'];
const MINIMA = { versao: 1, projeto: { nome: 'loja-online' }, perfil_stack: 'web-python-ts' };
const comCampo = (extra) => ({ ...structuredClone(MINIMA), ...extra });

function obterModeloParaRota() {
  assert.equal(typeof configMod.modeloParaRota, 'function', 'nucleo/config.mjs deve exportar modeloParaRota');
  return configMod.modeloParaRota;
}

function correrCli(args) {
  return spawnSync(process.execPath, [CONFIG_MJS, ...args], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

// ---- Controlos verdes (linha de base antes da alteração de produção) ---------------------------------------------------------------

test('controlo (D1): configuração mínima sem modelos_por_rota continua válida e mantém modelos: {}', () => {
  const c = validarConfig(structuredClone(MINIMA));
  assert.equal(c.modo, 'lotes');
  assert.deepEqual(c.modelos, {});
});

test('controlo (D3): esquema continua a rejeitar campos inválidos existentes em modelos', () => {
  for (const [cfg, campo] of [
    [comCampo({ modelos: { tester: 'x' } }), 'modelos.tester'],
    [comCampo({ modelos: { implementador: '' } }), 'modelos.implementador'],
  ]) {
    assert.throws(
      () => validarConfig(cfg),
      (e) => e instanceof ErroConfig && e.message.includes(`forge.config.json: ${campo}: `) && /Correção: \S/.test(e.message),
    );
  }
});

test('controlo (CLI): config.mjs --raiz <dir> valida configuração mínima com saída 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fv2-rota-ctrl-'));
  try {
    writeFileSync(join(dir, 'forge.config.json'), JSON.stringify(MINIMA));
    const r = correrCli(['--raiz', dir]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).projeto.nome, 'loja-online');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- D1: opt-in estrito ------------------------------------------------------------------------------------------------------------

test('D1: configuração mínima sem modelos_por_rota valida com c.modelos_por_rota === {} e devolve c.modelos.implementador ?? null nas 4 rotas', () => {
  const c = validarConfig(structuredClone(MINIMA));
  assert.deepEqual(c.modelos_por_rota, {});
  const modeloParaRota = obterModeloParaRota();
  for (const rota of ROTAS) {
    assert.equal(modeloParaRota(c, 'implementador', rota), c.modelos.implementador ?? null);
  }
  for (const papel of PAPEIS) {
    for (const rota of ROTAS) {
      assert.equal(modeloParaRota(c, papel, rota), null);
    }
  }
});

test('D1: com modelos: { implementador: "sonnet" } e sem modelos_por_rota, modeloParaRota devolve "sonnet" nas 4 rotas e null nos outros papéis', () => {
  const c = validarConfig(comCampo({ modelos: { implementador: 'sonnet' } }));
  assert.deepEqual(c.modelos_por_rota, {});
  const modeloParaRota = obterModeloParaRota();
  for (const rota of ROTAS) {
    assert.equal(modeloParaRota(c, 'implementador', rota), 'sonnet');
    assert.equal(modeloParaRota(c, 'merge', rota), null);
  }
});

// ---- D2: por rota com fallback -----------------------------------------------------------------------------------------------------

test('D2: modelos_por_rota devolve o modelo da rota configurada e faz fallback para modelos.<papel> nas restantes rotas e papéis', () => {
  const c = validarConfig(
    comCampo({
      modelos: { implementador: 'sonnet', merge: 'sonnet' },
      modelos_por_rota: { implementador: { rapido: 'haiku', padrao: 'haiku' } },
    }),
  );
  const modeloParaRota = obterModeloParaRota();
  assert.equal(modeloParaRota(c, 'implementador', 'rapido'), 'haiku');
  assert.equal(modeloParaRota(c, 'implementador', 'padrao'), 'haiku');
  assert.equal(modeloParaRota(c, 'implementador', 'completo'), 'sonnet');
  assert.equal(modeloParaRota(c, 'implementador', 'critico'), 'sonnet');
  for (const rota of ROTAS) {
    assert.equal(modeloParaRota(c, 'merge', rota), 'sonnet');
  }
});

test('D2: modelos_por_rota aceita os 5 papéis conhecidos e as 4 rotas válidas, devolvendo null sem modelo por omissão nem rota', () => {
  const c = validarConfig(
    comCampo({
      modelos: { orquestrador: 'opus', revisores: 'sonnet' },
      modelos_por_rota: {
        orquestrador: { rapido: 'sonnet', padrao: 'opus', completo: 'opus', critico: 'opus' },
        implementador: { rapido: 'haiku' },
        merge: { critico: 'opus' },
        revisores: { padrao: 'haiku', critico: 'opus' },
        observador: { completo: 'sonnet' },
      },
    }),
  );
  const modeloParaRota = obterModeloParaRota();
  assert.equal(modeloParaRota(c, 'orquestrador', 'rapido'), 'sonnet');
  assert.equal(modeloParaRota(c, 'orquestrador', 'critico'), 'opus');
  assert.equal(modeloParaRota(c, 'implementador', 'rapido'), 'haiku');
  assert.equal(modeloParaRota(c, 'implementador', 'padrao'), null);
  assert.equal(modeloParaRota(c, 'merge', 'critico'), 'opus');
  assert.equal(modeloParaRota(c, 'merge', 'rapido'), null);
  assert.equal(modeloParaRota(c, 'revisores', 'padrao'), 'haiku');
  assert.equal(modeloParaRota(c, 'revisores', 'rapido'), 'sonnet');
  assert.equal(modeloParaRota(c, 'observador', 'completo'), 'sonnet');
  assert.equal(modeloParaRota(c, 'observador', 'rapido'), null);
});

// ---- D3: validação estrita (esquema, função e CLI) ---------------------------------------------------------------------------------

test('D3 (esquema): rejeita com ErroConfig (campo e Correção:) papel desconhecido, rota desconhecida, string vazia "" e tipos inválidos', () => {
  const invalidas = [
    [comCampo({ modelos_por_rota: { tester: { rapido: 'haiku' } } }), 'modelos_por_rota.tester'],
    [comCampo({ modelos_por_rota: { implementador: { urgente: 'haiku' } } }), 'modelos_por_rota.implementador.urgente'],
    [comCampo({ modelos_por_rota: { implementador: { rapido: '' } } }), 'modelos_por_rota.implementador.rapido'],
    [comCampo({ modelos_por_rota: { implementador: 'haiku' } }), 'modelos_por_rota.implementador'],
    [comCampo({ modelos_por_rota: { implementador: { rapido: 123 } } }), 'modelos_por_rota.implementador.rapido'],
    [comCampo({ modelos_por_rota: [] }), 'modelos_por_rota'],
  ];
  for (const [cfg, campo] of invalidas) {
    assert.throws(
      () => validarConfig(cfg),
      (e) => e instanceof ErroConfig && e.message.includes(`forge.config.json: ${campo}: `) && /Correção: \S/.test(e.message),
      `${campo}: ${JSON.stringify(cfg)}`,
    );
  }
});

test('D3 (função): modeloParaRota lança ErroConfig para papel ou rota inválidos', () => {
  const modeloParaRota = obterModeloParaRota();
  const c = validarConfig(structuredClone(MINIMA));
  for (const papelInvalido of ['tester', 'desenvolvedor', '', null, undefined]) {
    assert.throws(
      () => modeloParaRota(c, papelInvalido, 'rapido'),
      (e) => e instanceof ErroConfig,
      `papel inválido: ${String(papelInvalido)}`,
    );
  }
  for (const rotaInvalida of ['urgente', 'rápido', '', null, undefined]) {
    assert.throws(
      () => modeloParaRota(c, 'implementador', rotaInvalida),
      (e) => e instanceof ErroConfig,
      `rota inválida: ${String(rotaInvalida)}`,
    );
  }
});

test('D3 (CLI): node nucleo/config.mjs --modelo-para <papel> <rota> --raiz <dir> imprime o modelo e sai 0, e sai 1 ou 2 em papel/rota inválidos', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fv2-rota-cli-'));
  try {
    writeFileSync(
      join(dir, 'forge.config.json'),
      JSON.stringify(
        comCampo({
          modelos: { implementador: 'sonnet', merge: 'sonnet' },
          modelos_por_rota: { implementador: { rapido: 'haiku', padrao: 'haiku' } },
        }),
      ),
    );

    const rPorRota = correrCli(['--modelo-para', 'implementador', 'rapido', '--raiz', dir]);
    assert.equal(rPorRota.status, 0, rPorRota.stderr);
    assert.equal(rPorRota.stdout.trim(), 'haiku');

    const rFallback = correrCli(['--modelo-para', 'implementador', 'completo', '--raiz', dir]);
    assert.equal(rFallback.status, 0, rFallback.stderr);
    assert.equal(rFallback.stdout.trim(), 'sonnet');

    const rOutroPapel = correrCli(['--modelo-para', 'merge', 'critico', '--raiz', dir]);
    assert.equal(rOutroPapel.status, 0, rOutroPapel.stderr);
    assert.equal(rOutroPapel.stdout.trim(), 'sonnet');

    const rVazio = correrCli(['--modelo-para', 'observador', 'rapido', '--raiz', dir]);
    assert.equal(rVazio.status, 0, rVazio.stderr);
    assert.equal(rVazio.stdout.trim(), '');

    const rPapelInvalido = correrCli(['--modelo-para', 'tester', 'rapido', '--raiz', dir]);
    assert.ok([1, 2].includes(rPapelInvalido.status), `esperado saída 1 ou 2, obtido ${rPapelInvalido.status}`);
    assert.ok(rPapelInvalido.stderr.trim().length > 0);

    const rRotaInvalida = correrCli(['--modelo-para', 'implementador', 'urgente', '--raiz', dir]);
    assert.ok([1, 2].includes(rRotaInvalida.status), `esperado saída 1 ou 2, obtido ${rRotaInvalida.status}`);
    assert.ok(rRotaInvalida.stderr.trim().length > 0);

    const rSemRota = correrCli(['--modelo-para', 'implementador']);
    assert.ok([1, 2].includes(rSemRota.status), `esperado saída 1 ou 2, obtido ${rSemRota.status}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
