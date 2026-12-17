// P10b critério 2 (porta do merge-verificado-retoma-484.test.mjs do projeto anterior, #484): retomar uma corrida do merge verificado que morreu, pelas unidades que já
// acabaram (resultados pela ÁRVORE da junção, fora da worktree descartável), e o laço num processo à parte (--destacado, mv-destacado.mjs).
// Repositório sintético com o layout instalado (forge.config.json, forge/suites.json, web/lib/) e o executor real sobre duas suítes de node --test; o que se
// falsifica é só «a máquina morreu a meio» (o `executar` injetado). Do projeto anterior mudou: o layout (apoio/mv-repo.mjs), a chave lê o manifesto pela configuração e
// os locks pelas dependências do perfil de stack (teste novo, em vez do package-lock do projeto anterior), o `lancaDestacado` recebe a raiz e o script (seam do P10a), e
// o registo do filho fecha-se também nas saídas de erro (teste novo).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chaveDeRetoma, espelha, limpaAntigas, semeia } from '../motor/mv-retoma.mjs';
import { lancaDestacado, registaFim } from '../motor/mv-destacado.mjs';
import { executa } from '../motor/executor.mjs';
import { MANIFESTO as BASE, SCRIPT, emProcesso, repo as repoMv } from './apoio/mv-repo.mjs';

const suite = (nome, ficheiro) => ({ ...BASE.suites[0], nome, comando: ['node', '--test', '--test-reporter=tap', `web/lib/${ficheiro}`] });
const MANIFESTO = { ...BASE, suites: [suite('sa', 'a.test.mjs'), suite('sb', 'b.test.mjs')] };
// cada teste regista que correu num ficheiro fora do repositório (MV_MARCA): é o oráculo de «só correu o que faltava»
const teste = (nome) => `import test from 'node:test';\nimport { appendFileSync } from 'node:fs';\ntest('${nome}', () => { appendFileSync(process.env.MV_MARCA, '${nome}\\n'); });\n`;

function repo() {
  const r = repoMv({ manifesto: MANIFESTO });
  const marca = join(mkdtempSync(join(tmpdir(), 'mv-marca-')), 'marca.txt');
  r.escreve('web/lib/a.test.mjs', teste('a'));
  r.escreve('web/lib/b.test.mjs', teste('b'));
  r.g('add', '.'); r.g('commit', '-q', '-m', 'suítes a e b');
  r.ramo('lado-a', () => r.escreve('web/lib/x.mjs', 'export const x = 1;\n'));
  r.ramo('lado-b', () => r.escreve('web/lib/y.mjs', 'export const y = 1;\n'));
  const limpa = r.limpa;
  return { ...r, marca, ran: () => (existsSync(marca) ? readFileSync(marca, 'utf8').split('\n').filter(Boolean).sort() : []), limpa: () => { limpa(); rmSync(dirname(marca), { recursive: true, force: true }); } };
}
async function chama(r, args, { executar = executa } = {}) {
  const antes = process.env.MV_MARCA;
  process.env.MV_MARCA = r.marca;
  try { return await emProcesso(r, ['lado-b', 'lado-a', ...args], { executar }); }
  finally { if (antes === undefined) delete process.env.MV_MARCA; else process.env.MV_MARCA = antes; }
}
// a «máquina que morre»: a 1.ª volta corre só a suíte sa (como se o resto não tivesse chegado a arrancar) e diz «incompleto» (3); a 2.ª volta não chega a voltar
const morreDepoisDeSa = () => { let n = 0; return async (argv, o) => { if (n++) throw new Error('a máquina reiniciou'); const i = argv.indexOf('--suites'); const a = [...argv]; a[i + 1] = 'sa'; await executa(a, o); return 3; }; };
const retomaDe = (r) => join(r.d, '.forge', 'merge-verificado', 'retoma');

test('#484 critério 1 e 2: corrida interrompida a meio, nova chamada → só corre o resto; os resultados sobreviveram à worktree descartável', async () => {
  const r = repo();
  try {
    await assert.rejects(chama(r, [], { executar: morreDepoisDeSa() }), /a máquina reiniciou/);
    assert.deepEqual(r.ran(), ['a'], 'só a sa chegou a correr');
    assert.equal(r.g('worktree', 'list').split('\n').length, 1, 'a worktree descartável saiu');
    const pastas = readdirSync(retomaDe(r));
    assert.equal(pastas.length, 1, 'os resultados ficaram em .forge/merge-verificado/retoma/<chave>/, fora da worktree');
    assert.ok(existsSync(join(retomaDe(r), pastas[0], 'retoma.json')));

    const chamadas = [];
    const { codigo, texto } = await chama(r, [], { executar: (argv, o) => { chamadas.push(argv); return executa(argv, o); } });
    assert.equal(codigo, 0, texto);
    assert.match(texto, /RETOMA \(#484, junção\)/);
    assert.deepEqual(r.ran(), ['a', 'b'], `a sa não voltou a correr, a sb correu uma vez (${r.ran()})`);
    assert.ok(chamadas[0].includes('--continuar'), 'a primeira chamada ao executor retoma (--continuar)');
    assert.match(texto, /VERDE/);
  } finally { r.limpa(); }
});

test('#484 critério 1: uma árvore diferente (1 ficheiro mudado) não reaproveita nada', async () => {
  const r = repo();
  try {
    await assert.rejects(chama(r, [], { executar: morreDepoisDeSa() }), /a máquina reiniciou/);
    r.g('checkout', '-q', 'lado-b'); r.escreve('web/lib/y.mjs', 'export const y = 2;\n'); r.g('add', '.'); r.g('commit', '-q', '-m', 'mais um');
    const { codigo, texto } = await chama(r, []);
    assert.equal(codigo, 0, texto);
    assert.doesNotMatch(texto, /RETOMA/);
    assert.deepEqual(r.ran(), ['a', 'a', 'b'], 'a sa correu outra vez: a árvore já não é a mesma');
  } finally { r.limpa(); }
});

test('#484: --sem-retoma corre tudo outra vez', async () => {
  const r = repo();
  try {
    await assert.rejects(chama(r, [], { executar: morreDepoisDeSa() }), /a máquina reiniciou/);
    const { texto } = await chama(r, ['--sem-retoma']);
    assert.doesNotMatch(texto, /RETOMA/);
    assert.deepEqual(r.ran(), ['a', 'a', 'b']);
  } finally { r.limpa(); }
});

test('#484: uma corrida completa também fica guardada; repetir a chamada não corre nada', async () => {
  const r = repo();
  try {
    assert.equal((await chama(r, [])).codigo, 0);
    assert.deepEqual(r.ran(), ['a', 'b']);
    const { codigo, texto } = await chama(r, []);
    assert.equal(codigo, 0, texto);
    assert.match(texto, /RETOMA/);
    assert.deepEqual(r.ran(), ['a', 'b'], 'nenhuma unidade voltou a correr');
  } finally { r.limpa(); }
});

test('#484: a chave muda com a árvore e a seleção (não com a ordem); um resultado invalidado nunca se reaproveita', () => {
  const r = repo();
  try {
    r.g('checkout', '-q', 'lado-a');
    const k = (suites) => chaveDeRetoma(r.d, suites);
    assert.equal(k(['sa', 'sb']), k(['sb', 'sa']), 'a ordem das suítes não conta');
    assert.notEqual(k(['sa', 'sb']), k(['sa']));
    const antes = k(['sa']);
    r.escreve('web/package-lock.json', '{}'); r.g('add', '.'); r.g('commit', '-q', '-m', 'lock');
    assert.notEqual(k(['sa']), antes);

    // semeia: só resultados do V guardado, de uma árvore limpa e sem valido:false
    const pai = mkdtempSync(join(tmpdir(), 'mv-sem-')), dir = join(pai, 'k'), w = mkdtempSync(join(tmpdir(), 'mv-w-')), outras = [];
    const nova = () => { const x = mkdtempSync(join(tmpdir(), 'mv-w2-')); outras.push(x); return x; };
    try {
      const V = 'a'.repeat(40), V2 = 'b'.repeat(40), unidade = { suite: 'sa', ficheiro: 'f', estado: 'pass', tap: '.forge/resultados/logs/x.tap' };
      mkdirSync(join(w, '.forge', 'resultados', 'logs'), { recursive: true });
      writeFileSync(join(w, '.forge', 'resultados', 'logs', 'x.tap'), 'ok');
      writeFileSync(join(w, '.forge', 'resultados', `${V}-limpa-p1.json`), JSON.stringify({ sha: V, arvore: 'limpa', unidades: [unidade] }));
      assert.equal(espelha(dir, w, V, { chave: 'k' }), 1);
      const doEspelho = join(dir, 'resultados', `${V}-limpa-p1.json`), guardado = JSON.parse(readFileSync(doEspelho, 'utf8'));
      writeFileSync(doEspelho, JSON.stringify({ ...guardado, unidades: [...guardado.unidades, { ...unidade, ficheiro: 'g', estado: 'erro' }, { ...unidade, ficheiro: 'h', estado: 'limite' }, { ...unidade, ficheiro: 'i', estado: 'fail' }] }));
      assert.equal(semeia(dir, nova(), V2, 'outra-chave'), 0, 'chave diferente');
      const w2 = nova();
      assert.equal(semeia(dir, w2, V2, 'k'), 2, 'pass e fail voltam; erro e limite correm de novo');
      const novo = JSON.parse(readFileSync(join(w2, '.forge', 'resultados', `${V2}-limpa-p1.json`), 'utf8'));
      assert.equal(novo.sha, V2); assert.equal(novo.completo, false);
      assert.equal(readFileSync(join(w2, '.forge', 'resultados', 'logs', 'x.tap'), 'utf8'), 'ok', 'o log vai nos mesmos caminhos');
      writeFileSync(join(dir, 'resultados', `${V}-limpa-p1.json`), JSON.stringify({ sha: V, arvore: 'limpa', valido: false, unidades: [unidade] }));
      assert.equal(semeia(dir, nova(), V2, 'k'), 0, 'valido: false nunca se reaproveita');
      writeFileSync(join(dir, 'resultados', `${V}-limpa-p1.json`), JSON.stringify({ sha: V, arvore: 'suja-1234', unidades: [unidade] }));
      assert.equal(semeia(dir, nova(), V2, 'k'), 0, 'o resultado de uma árvore que não era limpa nunca se reaproveita');
      limpaAntigas(pai, 7, Date.now() + 30 * 86400000); // `pai` é só desta prova: nunca a pasta temporária da máquina
      assert.equal(existsSync(dir), false, 'pastas sem uso há mais de 7 dias saem');
    } finally { for (const x of [pai, w, ...outras]) rmSync(x, { recursive: true, force: true }); }
  } finally { r.limpa(); }
});

test('generalização: a chave lê o manifesto pela configuração e os locks pelas dependências do perfil de stack (um ficheiro que o perfil não declara não conta)', () => {
  const r = repoMv({ manifesto: MANIFESTO, config: { manifesto: { suites: 'forge/outro-suites.json' } } });
  try {
    r.escreve('forge/outro-suites.json', JSON.stringify(MANIFESTO));
    r.escreve('web/package-lock.json', '{"v":1}');
    r.escreve('api/requirements.lock', 'a==1\n');
    r.escreve('forge/perfis/t/perfil.json', JSON.stringify({ versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa-suites.json', dependencias: [{ tipo: 'node', lock: 'web/package-lock.json', ligacao: 'web/node_modules' }] }));
    r.g('add', '.'); r.g('commit', '-q', '-m', 'perfil');
    // o mesmo HEAD (a mesma árvore); só o conteúdo em disco muda, sem commit: a diferença na chave vem da leitura do ficheiro, não da árvore
    const k = () => chaveDeRetoma(r.d, ['sa']), base = k();
    r.escreve('api/requirements.lock', 'a==2\n');
    assert.equal(k(), base, 'um lock que o perfil não declara não entra na chave');
    r.escreve('forge/suites.json', JSON.stringify({ ...MANIFESTO, paralelo: 2 }));
    assert.equal(k(), base, 'o forge/suites.json não é o manifesto desta configuração');
    r.escreve('web/package-lock.json', '{"v":2}');
    const comLock = k();
    assert.notEqual(comLock, base, 'o lock das dependências do perfil entra na chave');
    r.escreve('forge/outro-suites.json', JSON.stringify({ ...MANIFESTO, paralelo: 2 }));
    assert.notEqual(k(), comLock, 'o manifesto da configuração entra na chave');
  } finally { r.limpa(); }
});

// ---------- #484 critério 3: o laço destacado da sessão ----------
test('#484 critério 3: o arranque destacado usa um processo desligado da sessão (detached, sem terminal nem janela, saída num ficheiro) e deixa a linha `--execucao` no processo', () => {
  const r = repo();
  try {
    let visto;
    const falso = (exe, args, o) => { visto = { exe, args, o }; return { pid: 4242, unref: () => { visto.unref = true; } }; };
    const d = lancaDestacado(['lado-b', 'lado-a', '--destacado', '--raiz', r.d, '--sem-deps'], { raiz: r.d, script: SCRIPT, lanca: falso, agora: new Date('2026-12-02T20:00:00Z') });
    assert.equal(visto.o.detached, true);
    assert.equal(visto.o.windowsHide, true);
    assert.equal(visto.unref, true, 'o pai não espera pelo filho');
    assert.ok(Array.isArray(visto.o.stdio) && visto.o.stdio[0] === 'ignore' && typeof visto.o.stdio[1] === 'number' && visto.o.stdio[1] === visto.o.stdio[2], 'saída num ficheiro, nunca o terminal do pai');
    assert.equal(visto.args[0], SCRIPT, 'o filho é o próprio merge verificado');
    assert.ok(!visto.args.includes('--destacado'), 'o filho corre em primeiro plano dentro do seu processo');
    assert.equal(visto.args[visto.args.indexOf('--execucao') + 1], d.registo, 'a linha de comando do processo traz o seu registo');
    assert.equal(JSON.parse(readFileSync(d.registo, 'utf8')).pid, 4242);
    assert.ok(d.log.startsWith(join(r.d, '.forge', 'merge-verificado', 'execucoes')));
  } finally { r.limpa(); }
});

const esperaFim = async (registo) => {
  let reg = {};
  for (let i = 0; i < 480 && reg.fim === undefined; i++) { try { reg = JSON.parse(readFileSync(registo, 'utf8')); } catch { /* a meio de escrever */ } if (reg.fim === undefined) await new Promise((y) => setTimeout(y, 500)); }
  return reg;
};
const mata = (pid) => { try { process.kill(pid); } catch { /* já acabou */ } };

test('#484 critério 3: `node merge-verificado.mjs ... --destacado` volta já (saída 0, com o pid) e o filho acaba sozinho a escrever o código de saída no registo', async () => {
  const r = repo();
  let pid = null;
  try {
    const env = { ...process.env, MV_MARCA: r.marca };
    const p = spawnSync(process.execPath, [SCRIPT, 'lado-b', 'lado-a', '--destacado', '--raiz', r.d, '--sem-deps'], { encoding: 'utf8', env, timeout: 30000, windowsHide: true });
    assert.equal(p.status, 0, p.stderr);
    const m = /DESTACADO \(pid (\d+)\); log: (.+?); registo \(fim e código de saída\): (.+)$/m.exec(p.stdout);
    assert.ok(m, p.stdout);
    pid = Number(m[1]);
    const reg = await esperaFim(m[3].trim());
    assert.equal(reg.codigo, 0, readFileSync(m[2], 'utf8'));
    pid = null;
    assert.match(readFileSync(m[2], 'utf8'), /VERDE/);
    assert.equal(reg.pid, Number(m[1]));
    assert.deepEqual(r.ran(), ['a', 'b']);
  } finally { if (pid) mata(pid); r.limpa(); }
});

test('#484 critério 3: o filho fecha o registo em todas as saídas (aqui a de uso, 2): quem o vigia nunca espera para sempre', () => {
  const r = repo();
  try {
    const registo = join(r.d, '.forge', 'reg.json');
    mkdirSync(dirname(registo), { recursive: true });
    writeFileSync(registo, JSON.stringify({ id: 'x', pid: 1 }));
    const p = spawnSync(process.execPath, [SCRIPT, 'lado-b', 'nao-existe', '--raiz', r.d, '--sem-deps', '--execucao', registo], { encoding: 'utf8', timeout: 60000, windowsHide: true });
    assert.equal(p.status, 2, p.stdout + p.stderr);
    const reg = JSON.parse(readFileSync(registo, 'utf8'));
    assert.equal(reg.codigo, 2);
    assert.ok(Number.isFinite(Date.parse(reg.fim)));
    assert.equal(reg.id, 'x', 'o que o pai escreveu fica');
    // registaFim: sem --execucao nada; com, junta fim e código ao que lá está
    registaFim(['a', 'b'], 9);
    registaFim(['--execucao', registo], 5, new Date('2026-12-08T00:00:00Z'));
    assert.deepEqual(JSON.parse(readFileSync(registo, 'utf8')), { id: 'x', pid: 1, fim: '2026-12-08T00:00:00.000Z', codigo: 5 });
  } finally { r.limpa(); }
});
