// Testes do carregamento do perfil do responsável (ordem, erros, junção) e do padrão neutro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig } from '../config.mjs';
import { NEUTRO, ficheiroDoUtilizador, lerPerfil, main } from '../perfil.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '..', '..');
const EXEMPLO = JSON.parse(readFileSync(join(RAIZ, 'perfis', 'exemplo-responsavel', 'responsavel.json'), 'utf8'));

function pastas() {
  const base = mkdtempSync(join(tmpdir(), 'fv2-perfil-'));
  const home = join(base, 'home');
  mkdirSync(join(home, '.forge'), { recursive: true });
  return { base, home, limpar: () => rmSync(base, { recursive: true, force: true }) };
}

test('sem variável nem ficheiro do utilizador: o padrão neutro', () => {
  const p = pastas();
  try {
    const r = lerPerfil({ env: {}, home: p.home });
    assert.equal(r.origem, 'neutro');
    assert.equal(r.ficheiro, null);
    assert.deepEqual(r.perfil, NEUTRO);
  } finally {
    p.limpar();
  }
});

test('o ficheiro do utilizador vale quando não há FORGE_RESPONSAVEL; a variável ganha ao ficheiro', () => {
  const p = pastas();
  try {
    writeFileSync(ficheiroDoUtilizador(p.home), JSON.stringify({ versao: 1, lingua: 'pt-PT' }));
    const u = lerPerfil({ env: {}, home: p.home });
    assert.equal(u.origem, 'utilizador');
    assert.equal(u.perfil.lingua, 'pt-PT');
    const outro = join(p.base, 'outro.json');
    writeFileSync(outro, JSON.stringify({ versao: 1, lingua: 'en' }));
    const v = lerPerfil({ env: { FORGE_RESPONSAVEL: outro }, home: p.home });
    assert.equal(v.origem, 'FORGE_RESPONSAVEL');
    assert.equal(v.perfil.lingua, 'en');
  } finally {
    p.limpar();
  }
});

test('os campos em falta vêm do neutro; os objetos juntam-se campo a campo', () => {
  const p = pastas();
  try {
    writeFileSync(ficheiroDoUtilizador(p.home), JSON.stringify({ versao: 1, perguntas: { modo: 'formulario' }, pastas: { cache: 'cache-x' } }));
    const { perfil } = lerPerfil({ env: {}, home: p.home });
    assert.equal(perfil.perguntas.modo, 'formulario');
    assert.deepEqual(perfil.perguntas.excecoes_no_chat, [], 'o resto do objeto vem do neutro');
    assert.equal(perfil.pastas.cache, 'cache-x');
    assert.equal(perfil.pastas.validacao, null);
    assert.equal(perfil.teto_de_prova.usd_por_ticket, 0);
  } finally {
    p.limpar();
  }
});

test('nunca cai no neutro em silêncio: variável para ficheiro inexistente e perfil inválido são erros', () => {
  const p = pastas();
  try {
    assert.throws(() => lerPerfil({ env: { FORGE_RESPONSAVEL: join(p.base, 'nao-existe.json') }, home: p.home }), (e) => e instanceof ErroConfig && /FORGE_RESPONSAVEL aponta/.test(e.message));
    writeFileSync(ficheiroDoUtilizador(p.home), JSON.stringify({ versao: 1, perguntas: { modo: 'pombo' } }));
    assert.throws(() => lerPerfil({ env: {}, home: p.home }), (e) => e instanceof ErroConfig && /perguntas\.modo: devia ser um de .*Correção:/.test(e.message));
    writeFileSync(ficheiroDoUtilizador(p.home), JSON.stringify({ versao: 1, cor_favorita: 'azul' }));
    assert.throws(() => lerPerfil({ env: {}, home: p.home }), /cor_favorita: não é um campo conhecido/);
    writeFileSync(ficheiroDoUtilizador(p.home), '{ partido');
    assert.throws(() => lerPerfil({ env: {}, home: p.home }), /não é JSON válido/);
    let err = '';
    assert.equal(main([], { env: {}, home: p.home, escrever: () => {}, erro: (t) => (err += t) }), 1);
    assert.match(err, /não é JSON válido/);
  } finally {
    p.limpar();
  }
});

// Oráculo da regra «nenhuma preferência do responsável no núcleo»: as folhas com valor do perfil de exemplo (texto, número > 0,
// lista não vazia, verdadeiro) nunca aparecem iguais no neutro.
function folhas(obj, prefixo = '') {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? folhas(v, `${prefixo}${k}.`) : [[`${prefixo}${k}`, v]],
  );
}

test('o neutro não tem caminhos, contas, custos nem preferências do responsável', () => {
  const neutro = Object.fromEntries(folhas(NEUTRO));
  for (const [campo, v] of folhas(EXEMPLO)) {
    const comValor = typeof v === 'string' || (typeof v === 'number' && v > 0) || (Array.isArray(v) && v.length > 0) || v === true;
    if (campo === 'versao' || !comValor) continue;
    assert.notDeepEqual(neutro[campo], v, `o neutro tem o valor do responsável em ${campo}`);
  }
  assert.equal(NEUTRO.perguntas.modo, 'chat');
  assert.equal(NEUTRO.lingua, 'sistema');
  assert.ok(Object.values(NEUTRO.pastas).every((v) => v === null));
  assert.deepEqual(NEUTRO.portas_proibidas, []);
});

test('o código do núcleo não nomeia o responsável nem as suas preferências', () => {
  const PROIBIDO = /r[e]nato|explicar-para-r[e]nato|humanizer|ubicloud|pt-BR/i;
  const dir = join(RAIZ, 'nucleo');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.mjs'))) {
    const linhas = readFileSync(join(dir, f), 'utf8').split('\n');
    linhas.forEach((l, i) => assert.doesNotMatch(l, PROIBIDO, `nucleo/${f}:${i + 1}`));
  }
});
