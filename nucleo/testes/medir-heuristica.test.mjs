// P11 critério 3 (porta do medir-heuristica-592 do projeto anterior): o corpus de validação das heurísticas vive FORA do repositório (pasta `pastas.validacao` do perfil do
// responsável, ou --dir), para o implementador que afina uma heurística não o ver; só o medir-heuristica.mjs o lê, e o relatório separa «afinar» de «validação».
// Aqui: corpos sintéticos e uma pasta injetada; nunca se lê um corpus real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NaoCorreu, escreveVelocidade, main, medir } from '../motor/medir-heuristica.mjs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

const AQUI = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(AQUI, '..', '..');
const GRAFO = new URL('../../perfis/stack/web-python-ts/entrada-fila-grafo.mjs', import.meta.url).href;
const escreve = (f, t) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof t === 'string' ? t : JSON.stringify(t)); };
const comDir = (fn) => async () => { const d = mkdtempSync(join(tmpdir(), 'validacao-')); try { await fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const corpus = (d, h, casos) => escreve(join(d, h, 'casos.json'), { versao: 1, casos });
const fx = (f) => readFileSync(join(AQUI, 'fixtures', 'floor-guard', f), 'utf8');

test('floor-guard: «afinar» e «validação» contam-se à parte; um veredito contrário ao esperado é um falhanço; os ids de validação nunca saem', comDir(async (d) => {
  const diff = fx('caso-cobertura-minima-10-para-3.diff'), mensagem = fx('caso-cobertura-minima-10-para-3.msg');
  corpus(d, 'floor-guard', [
    { id: 'a1', estado: 'afinar', mensagem, diff, esperado: { barrado: true } },
    { id: 'v1', estado: 'validacao', mensagem, diff, esperado: { barrado: true } },
    { id: 'v2', estado: 'validacao', mensagem, diff, esperado: { barrado: false } },
  ]);
  // P19b: os marcadores de stack vêm do perfil de teste, instalado num projeto à parte
  const r = await medir('floor-guard', { dir: d, raiz: instalaPerfilDeTeste(mkdirSync(join(d, 'projeto'), { recursive: true })) });
  assert.deepEqual([r.afinar, r.validacao], [{ n: 1, ok: 1 }, { n: 2, ok: 1 }]);
  assert.deepEqual(r.falhas_afinar, []);
  assert.equal('falhas_validacao' in r, false);
}));

test('vigia-parados: o limite vem do histórico do caso; o último efeito antigo é PARADO, o recente é ok', comDir(async (d) => {
  const min = (m) => new Date(Date.parse('2026-12-06T00:00:00Z') + m * 60e3).toISOString();
  const historico = [[0, 5, 10, 15, 20, 25, 30].map(min)];
  const base = { tipo: 'implementador', historico, agora: min(100), esperado: 'PARADO' };
  corpus(d, 'vigia-parados', [
    { id: 'p', estado: 'validacao', ...base, efeitos: [{ t: min(30), fonte: 'commit' }] },
    { id: 'o', estado: 'validacao', ...base, esperado: 'ok', efeitos: [{ t: min(95), fonte: 'push' }] },
    { id: 'texto', estado: 'afinar', ...base, efeitos: [{ t: min(30), fonte: 'commit' }, { t: min(99), fonte: 'texto' }] },
  ]);
  const r = await medir('vigia-parados', { dir: d, raiz: REPO });
  assert.deepEqual([r.afinar, r.validacao], [{ n: 1, ok: 1 }, { n: 2, ok: 2 }]);
}));

test('fail-fast: mede a simulação do mv-replay sobre as provas do corpus; uma prova em falta não correu', comDir(async (d) => {
  const p = join(d, 'fail-fast', 'provas');
  const prova = (id, quando, nova) => {
    escreve(join(p, `${id}.json`), { suites: ['a', 'c'], falhas: nova.map((x) => ({ id: x, suite: 'c', classe: 'nova' })), conflitos: [], codigo: nova.length ? 1 : 0, quando });
    escreve(join(p, id, 'juncao', '.forge', 'resultados', 'x.json'), { unidades: [{ suite: 'a', estado: 'pass', duracao_s: 600 }, { suite: 'c', estado: nova.length ? 'fail' : 'pass', duracao_s: 1200 }] });
    if (nova.length) escreve(join(p, id, 'destino', '.forge', 'resultados', 'x.json'), { unidades: [{ suite: 'c', estado: 'pass', duracao_s: 1200 }] });
  };
  prova('m1', '2026-12-01T00:00:00Z', ['c::t']); prova('m2', '2026-12-02T00:00:00Z', ['c::t']); prova('m3', '2026-12-03T00:00:00Z', []);
  corpus(d, 'fail-fast', [{ id: 'm2', estado: 'validacao', prova: 'm2' }, { id: 'm3', estado: 'validacao', prova: 'm3' }, { id: 'm1', estado: 'afinar', prova: 'm1' }]);
  const r = await medir('fail-fast', { dir: d, raiz: REPO });
  assert.deepEqual([r.afinar, r.validacao], [{ n: 1, ok: 1 }, { n: 2, ok: 2 }]);
  corpus(d, 'fail-fast', [{ id: 'x', estado: 'validacao', prova: 'x' }]);
  await assert.rejects(medir('fail-fast', { dir: d, raiz: REPO }), NaoCorreu);
}));

test('entrada-fila: apanhado = a seleção da entrada contém o ficheiro do teste que falhou (sem correr testes); um teste sem dona fica no denominador', comDir(async (d) => {
  const r0 = join(d, 'repo'), g = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: r0, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  mkdirSync(r0, { recursive: true }); g('init', '-q', '-b', 'lote');
  for (const [f, t] of Object.entries({ 'app/__init__.py': '', 'app/fabrica/__init__.py': '', 'app/fabrica/criador.py': 'X = 1\n', 'tests/__init__.py': '',
    'tests/test_fabrica_pedido.py': 'from app.fabrica import criador\n', 'tests/test_outro.py': 'import os\n' })) escreve(join(r0, 'api', f), t);
  escreve(join(r0, 'forge.config.json'), { versao: 1, projeto: { nome: 't' }, perfil_stack: 't' });
  escreve(join(r0, 'forge/suites.json'), { versao: 1, env: {}, suites: [{ nome: 'api', formato: 'pytest', comando: ['python', '-m', 'pytest'], ci_alvos: { ficheiros: ['api/tests/**/test_*.py'], relativo_a: 'api', comando: ['python', '-m', 'pytest', '{alvos}'] } }] });
  escreve(join(r0, 'forge/perfis/t/perfil.json'), { versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa.json', entrada_fila: 'entrada-fila.json' });
  escreve(join(r0, 'forge/perfis/t/entrada-fila.json'), { versao: 1, orcamento_s: 60, profundidade: 2, max_ficheiros: 5, raizes: [], fixos: [], grafo: 'grafo.mjs', python: { pasta: 'api', globs: ['app/**/*.py', 'tests/**/*.py'] } });
  escreve(join(r0, 'forge/perfis/t/grafo.mjs'), `export { grafo } from ${JSON.stringify(GRAFO)};\n`);
  g('add', '-A'); g('commit', '-q', '-m', 'lote'); const lote = g('rev-parse', 'HEAD');
  g('checkout', '-q', '-b', 'ticket'); escreve(join(r0, 'api/app/fabrica/criador.py'), 'X = 2\n'); g('commit', '-qam', 'ticket'); const ticket = g('rev-parse', 'HEAD');
  const falha = (ficheiro) => ({ id: `${ficheiro}::t`, ficheiro });
  corpus(d, 'entrada-fila', [
    { id: 'pedido', estado: 'afinar', origem: ticket, destino: lote, falha: falha('tests/test_fabrica_pedido.py') },
    { id: 'outro', estado: 'validacao', origem: ticket, destino: lote, falha: falha('tests/test_outro.py') },
    { id: 'e2e', estado: 'validacao', origem: ticket, destino: lote, falha: falha('e2e/lancamento.spec.ts') },
  ]);
  const r = await medir('entrada-fila', { dir: d, raiz: r0 });
  assert.deepEqual([r.afinar, r.validacao], [{ n: 1, ok: 1 }, { n: 2, ok: 0 }]);
}));

test('«não correu» nunca é pontuação: corpus em falta, validação vazia, commit em falta e módulo do P12 em falta dão erro distinto, nunca 0/0', comDir(async (d) => {
  await assert.rejects(medir('floor-guard', { dir: join(d, 'nao-existe'), raiz: REPO }), NaoCorreu);
  corpus(d, 'floor-guard', [{ id: 'a', estado: 'afinar', mensagem: '', diff: fx('caso-cobertura-minima-10-para-3.diff'), esperado: { barrado: true } }]);
  const r = await medir('floor-guard', { dir: d, raiz: REPO });
  assert.equal(r.validacao, null, 'sem casos de validação: sem pontuação de validação');
  corpus(d, 'floor-guard', [{ id: 'x', estado: 'validacao', sha: '0000000000000000000000000000000000000001', esperado: { barrado: true } }]);
  await assert.rejects(medir('floor-guard', { dir: d, raiz: REPO }), NaoCorreu);
  corpus(d, 'floor-guard', [{ id: 'y', estado: 'talvez', mensagem: '', diff: '', esperado: { barrado: true } }]);
  await assert.rejects(medir('floor-guard', { dir: d, raiz: REPO }), /estado/);
  // patch-id e grupo-merge (P12): sem o módulo «não correu» a dizer o pacote; com ele, a prova em falta também «não correu»
  for (const [h, modulo, caso] of [['patch-id', 'mv-patchid.mjs', { id: 'p', estado: 'validacao', prova: 'nao-existe' }], ['grupo-merge', 'mv-grupo-replay.mjs', { id: 'g', estado: 'validacao', destino: 'lote-x', tickets: ['t'], culpados: [] }]]) {
    corpus(d, h, [caso]);
    const instalado = existsSync(join(REPO, 'nucleo', 'motor', modulo));
    await assert.rejects(medir(h, { dir: d, raiz: REPO }), (e) => e instanceof NaoCorreu && (instalado || /entregue no P12/.test(e.message)));
  }
}));

test('linha de comando: a pasta vem de --dir ou de `pastas.validacao` do perfil do responsável; sem as duas sai 2 e diz como; sem validação sai 4; --velocidade escreve o bloco', comDir(async (d) => {
  const saidas = [], erros = [], io = { escrever: (t) => saidas.push(t), erro: (t) => erros.push(t) };
  assert.equal(await main(['vigia-parados', '--raiz', REPO], { ...io, perfil: { pastas: { validacao: null } } }), 2);
  assert.match(erros.join(''), /--dir <pasta> ou `pastas\.validacao` no perfil do responsável/);
  const min = (m) => new Date(Date.parse('2026-12-06T00:00:00Z') + m * 60e3).toISOString();
  corpus(d, 'vigia-parados', [{ id: 'a', estado: 'afinar', tipo: 'implementador', historico: [[0, 5].map(min)], agora: min(1), esperado: 'ok', efeitos: [] }]);
  assert.equal(await main(['vigia-parados', '--raiz', REPO], { ...io, perfil: { pastas: { validacao: d } } }), 4, 'só casos de afinar: sem validação');
  corpus(d, 'vigia-parados', [{ id: 'v', estado: 'validacao', tipo: 'implementador', historico: [[0, 5].map(min)], agora: min(1), esperado: 'ok', efeitos: [] }]);
  const vel = join(d, 'medidas.md');
  assert.equal(await main(['vigia-parados', '--dir', d, '--raiz', REPO, '--velocidade', vel], io), 0);
  assert.match(readFileSync(vel, 'utf8'), /<!-- medir-heuristica:vigia-parados -->\n- vigia-parados \(\d{4}-\d\d-\d\d\): afinar 0\/0; validação 1\/1/);
  assert.equal(await main(['nao-existe', '--dir', d], io), 2);
}));

test('velocidade: um bloco por heurística, reescrito no lugar, só com agregados e as proveniências', () => {
  const r = { heuristica: 'floor-guard', afinar: { n: 4, ok: 4 }, validacao: { n: 2, ok: 1 }, codigo: 'abc1234', corpus: 'def5678', quando: '2026-12-07' };
  const um = escreveVelocidade('# V\n', r), dois = escreveVelocidade(um, { ...r, validacao: { n: 3, ok: 3 } });
  assert.match(um, /afinar 4\/4/); assert.match(um, /validação 1\/2/);
  assert.match(dois, /validação 3\/3/); assert.doesNotMatch(dois, /validação 1\/2/);
  assert.equal(dois.split('medir-heuristica:floor-guard -->').length - 1, 2, 'o bloco antigo (abre e fecha) foi substituído, não duplicado');
  assert.equal(escreveVelocidade(dois, { ...r, heuristica: 'vigia-parados' }).split('<!-- medir-heuristica:').length - 1, 2, 'dois blocos');
  assert.equal(escreveVelocidade('# V\n', { ...r, validacao: null }), '# V\n', 'sem validação não se escreve linha nenhuma');
});

// O que garante que o implementador não vê a validação: nenhum ficheiro versionado de código (fora do medir-heuristica, deste teste e da DEFINIÇÃO do perfil do
// responsável: perfil.mjs, o seu teste, o esquema e o perfil de exemplo) lê ou nomeia a pasta do corpus. Os .md (documentação) ficam de fora.
test('guarda: nenhum ficheiro versionado de código, fora dos permitidos, lê ou nomeia a pasta do corpus de validação', () => {
  const agulhas = [/pastas\??\.validacao/, /\[\s*['"]validacao['"]\s*\]/, new RegExp(['VALIDACAO', 'DIR'].join('_')), /\{[^}\n]*\bvalidacao\b[^}\n]*\}\s*=/, new RegExp(['forge', 'validacao'].join('[\\\\/]+'), 'i')];
  const permitidos = new Set(['nucleo/motor/medir-heuristica.mjs', 'nucleo/testes/medir-heuristica.test.mjs', 'nucleo/perfil.mjs', 'nucleo/testes/perfil.test.mjs', 'nucleo/esquemas/responsavel.schema.json']);
  const r = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const lidos = r.stdout.split('\n').filter((f) => /\.(?:mjs|cjs|js|json|sh|ps1|yml|yaml)$/.test(f) && !f.startsWith('perfis/exemplo-responsavel/') && !permitidos.has(f) && existsSync(join(REPO, f)));
  assert.ok(lidos.length > 100, 'a guarda lê mesmo os ficheiros');
  assert.deepEqual(lidos.filter((f) => { const t = readFileSync(join(REPO, f), 'utf8'); return agulhas.some((a) => a.test(t)); }), []);
});
