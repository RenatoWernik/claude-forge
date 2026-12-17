// P14a, critério 2: o preflight do núcleo (forge/motor/preflight.mjs; a parte genérica do preflight-testes.mjs do projeto anterior e os critérios 1 do
// proc-482-disco-cache). Oráculo: cada problema com a correção escrita; um ambiente certo passa; o gancho do perfil corre depois e o ambiente que ele
// devolve conta para as variáveis do manifesto. O perfil do responsável e as vagas são sempre os do teste (nunca os da máquina, #594).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_DISCO_GB, minDiscoGB } from '../motor/disco.mjs';
import { avaliaNucleo, NODE_MINIMO, NUCLEO, preflight, vagasOk } from '../motor/preflight.mjs';
import { ambiente, manifesto, pasta, repo } from './apoio/executor-real.mjs';

const SCRIPT = fileURLToPath(new URL('../motor/preflight.mjs', import.meta.url));
const MAN = { ambiente: ['FORGE_TEST_DATABASE_URL', 'SEGREDO_SINTETICO'] };
const ENV = { FORGE_TEST_DATABASE_URL: 'postgresql://t@127.0.0.1:1/t', SEGREDO_SINTETICO: 'x' };
const corre = (extra = {}) => avaliaNucleo({ env: ENV, manifesto: MAN, discoLivre: 500, minDisco: 30, vagas: { ok: true, dir: 'v' }, node: '22.1.0', ...extra });
const semPerfil = () => { const d = pasta('home'); return { HOME: d, USERPROFILE: d }; }; // nenhum ~/.forge/responsavel.json

test('um ambiente certo passa', () => assert.deepEqual(corre(), []));

test('as variáveis do manifesto em falta (a MASTER_KEY da noite do projeto anterior: 160 F + 301 E) são apanhadas, com a correção', () => {
  const p = corre({ env: { FORGE_TEST_DATABASE_URL: 'u' } }).join('\n');
  assert.match(p, /variáveis em falta: SEGREDO_SINTETICO/);
  assert.match(p, /suite\.mjs --so-ambiente/);
  assert.deepEqual(corre({ manifesto: {} }), [], 'sem `ambiente` no manifesto nada se exige');
});

test('critério 1 do #482: pouco disco livre é recusado, com o que limpar; o suficiente ou ilegível passa; o mínimo padrão cobre o pior ritmo visto (~12 GB/h) durante 2 h', () => {
  const p = corre({ discoLivre: 29 }).join('\n');
  assert.match(p, /disco/i);
  assert.match(p, /limpar-testes\.mjs --fechar-integradas/);
  assert.deepEqual(corre({ discoLivre: 30 }), []);
  assert.deepEqual(corre({ discoLivre: null }), [], 'sem medida não há prova de falta de disco');
  assert.ok(MIN_DISCO_GB >= 12 * 2, `o mínimo (${MIN_DISCO_GB} GB) tem de aguentar 2 h ao pior ritmo medido (12 GB/h)`);
});

test('a pasta das vagas que não se escreve e um node antigo são apanhados, cada um com a correção', () => {
  assert.match(corre({ vagas: { ok: false, dir: '/x', erro: 'EACCES' } }).join('\n'), /pasta das vagas \/x .*EACCES.*FORGE_VAGAS_DIR/);
  assert.match(corre({ node: '20.11.0' }).join('\n'), new RegExp(`node 20\\.11\\.0: o Forge precisa de node ≥ ${NODE_MINIMO}`));
  assert.deepEqual(corre({ node: '24.0.0' }), []);
});

test('o mínimo de disco: FORGE_MIN_DISCO_GB, senão recursos.min_disco_gb do perfil do responsável, senão 30 (o executor usa o mesmo)', () => {
  const d = mkdtempSync(join(tmpdir(), 'pf-min-'));
  try {
    const f = join(d, 'responsavel.json');
    writeFileSync(f, JSON.stringify({ versao: 1, recursos: { min_disco_gb: 12 } }));
    assert.equal(minDiscoGB({ env: { ...semPerfil() } }), MIN_DISCO_GB);
    assert.equal(minDiscoGB({ env: { FORGE_RESPONSAVEL: f } }), 12);
    assert.equal(minDiscoGB({ env: { FORGE_RESPONSAVEL: f, FORGE_MIN_DISCO_GB: '50' } }), 50);
    writeFileSync(f, JSON.stringify({ versao: 1, recursos: { min_disco_gb: -1 } }));
    assert.equal(minDiscoGB({ env: { FORGE_RESPONSAVEL: f } }), MIN_DISCO_GB, 'um perfil inválido não muda o mínimo');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('vagasOk: a pasta das vagas cria-se e escreve-se; um caminho por baixo de um ficheiro não', () => {
  const d = pasta('vagas-ok');
  assert.deepEqual(vagasOk(d, { env: { FORGE_VAGAS_DIR: join(d, 'vagas') } }), { ok: true, dir: join(d, 'vagas') });
  writeFileSync(join(d, 'ficheiro'), 'x');
  const r = vagasOk(d, { env: { FORGE_VAGAS_DIR: join(d, 'ficheiro', 'vagas') } });
  assert.equal(r.ok, false);
  assert.ok(r.erro);
});

test('preflight(): o gancho do perfil corre depois do núcleo, recebe as funções da cache e o ambiente; o env dele conta para as variáveis e volta a quem chama', async () => {
  const raiz = pasta('pf-gancho'), medidas = { discoLivre: 500, vagas: { ok: true, dir: 'v' } };
  const vistos = [];
  const gancho = (a) => { vistos.push(a); return { problemas: [], env: { SEGREDO_SINTETICO: 's' } }; };
  let r = await preflight({ raiz, suites: ['a'], manifesto: MAN, env: { FORGE_TEST_DATABASE_URL: 'u' }, gancho, medidas });
  assert.deepEqual(r, { problemas: [], env: { SEGREDO_SINTETICO: 's' } });
  assert.deepEqual(vistos[0].suites, ['a']);
  assert.equal(vistos[0].nucleo, NUCLEO);
  assert.deepEqual(Object.keys(NUCLEO).sort(), ['alvosDoPerfil', 'hashDoLock', 'pastaDaCache', 'prepararDependencias']);
  r = await preflight({ raiz, manifesto: MAN, env: {}, gancho: () => ({ problemas: ['porta do banco fechada'] }), medidas: { ...medidas, discoLivre: 1 } });
  assert.match(r.problemas.join('\n'), /variáveis em falta/);
  assert.match(r.problemas.join('\n'), /disco/);
  assert.match(r.problemas.join('\n'), /porta do banco fechada/);
  r = await preflight({ raiz, manifesto: MAN, env: ENV, gancho: null, medidas });
  assert.match(r.problemas.join('\n'), /o manifesto declara `ambiente` e o perfil de stack não tem o gancho `preflight`/);
  assert.deepEqual((await preflight({ raiz, manifesto: {}, env: {}, gancho: null, medidas })).problemas, [], 'sem `ambiente` o gancho não é obrigatório');
});

test('critério 1 do #482 (CLI real): o preflight sai 4 com o disco injetado abaixo do mínimo, e 0 com folga; argumentos errados saem 2', () => {
  const d = repo('pf-cli', { 'forge/suites.json': manifesto([{ nome: 'a', ficheiros: ['a.test.mjs'] }]) });
  const env = (disco) => ambiente({ ...semPerfil(), FORGE_TESTE_DISCO_LIVRE_GB: disco });
  let r = spawnSync(process.execPath, [SCRIPT, '--raiz', d], { encoding: 'utf8', env: env('1'), windowsHide: true });
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /preflight AMBIENTE: .*disco/i);
  r = spawnSync(process.execPath, [SCRIPT, '--raiz', d], { encoding: 'utf8', env: env('500'), windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ambiente de testes ok/);
  r = spawnSync(process.execPath, [SCRIPT, '--nada'], { encoding: 'utf8', env: env('500'), windowsHide: true });
  assert.equal(r.status, 2, r.stdout + r.stderr);
});
