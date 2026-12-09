// R6: os ajudantes do apoio dos testes do motor (apoio/motor-robustez.mjs). O esperaAte conta uma exceção da condição como «ainda não» (caso
// de origem: o A3a lia o umResultado antes de o motor escrever o ficheiro de resultados e o assert saía do esperaAte, 1 em 20 sob carga) e
// relança a última no fim do prazo. A limpeza no finally de cada teste (comLimpeza, o limpo(fn) do apoio) mata o motor que o teste lançou, mesmo
// calado pelo FORGE_TESTE_ATRASO_FINAL_MS (sem batimento: o limpaTudo deixava-o viver até 120 s), e nunca um processo cujo PID está no ficheiro
// do motor sem a prova de que é esse motor.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { comLimpeza, correr, esperaAte, estados, k, limpaTudo, limpo, montar, motores, pastaMotor, registaRaiz, umResultado } from './apoio/motor-robustez.mjs';

after(limpaTudo);

test('esperaAte: uma condição que atira conta como «ainda não» e a espera continua até ela ser verdadeira', async () => {
  let n = 0;
  assert.equal(await esperaAte(() => { if (++n < 3) throw new Error(`leitura ${n}`); return true; }, 5000, 1), true);
  assert.equal(n, 3);
});

test('esperaAte: se a última leitura antes do prazo atirou, relança essa exceção (a última, não a primeira)', async () => {
  let n = 0;
  await assert.rejects(esperaAte(() => { throw new Error(`leitura ${++n}`); }, 200, 1), (e) => n > 1 && e.message === `leitura ${n}`);
});

test('esperaAte: uma condição sempre falsa devolve false no fim do prazo; uma exceção antiga seguida de false também', async () => {
  assert.equal(await esperaAte(() => false, 100, 1), false);
  let n = 0;
  assert.equal(await esperaAte(() => { if (++n === 1) throw new Error('só a primeira'); return false; }, 100, 1), false);
});

// o cenário do «motor morto entre a última unidade final e o último escreve»: as 2 unidades pass e o motor parado no atraso de 120 s
async function motorNoAtraso(nome, ctx) {
  const d = montar(nome, { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, { 'q-0': 200, 'q-1': 200 });
  ctx.chamada = k.lancaExecutor(d, k.ambiente({ FORGE_TESTE_ATRASO_FINAL_MS: '120000' }));
  let visto = 'nada lido';
  const duasPass = () => { const s = Object.values(estados(umResultado(d))); visto = `estados ${s}`; return s.filter((x) => x === 'pass').length === 2; };
  assert.ok(await esperaAte(duasPass, 120000), `as unidades não acabaram em 120 s; o último estado visto: ${visto}`);
  const [m] = motores(d);
  assert.ok(m && !m.fim && k.vivo(m.pid), `o motor não está vivo no atraso: ${JSON.stringify(m)}`);
  return { d, m };
}

for (const batimento of ['fresco', 'velho']) {
  test(`limpeza: o teste falha antes de matar o motor (batimento ${batimento}) e no fim do teste o PID do motor que ele lançou já não existe`, async () => {
    const ctx = {};
    try {
      await assert.rejects(comLimpeza(async () => {
        const { d, m } = await motorNoAtraso(`limpeza-${batimento}`, ctx);
        ctx.pid = m.pid;
        // no atraso o motor não escreve batimento: passados 30 s o batimento já não prova que o PID é dele (o limpaTudo deixava-o viver até 120 s);
        // o «velho» forja já esse estado (o mesmo PID e nonce, a hora de há 60 s), e a prova passa a ser a linha de comando do processo
        if (batimento === 'velho') writeFileSync(join(pastaMotor(d), `${m.nome}.bat`), JSON.stringify({ pid: m.pid, nonce: m.nonce, t: Date.now() - 60000 }));
        throw new Error('falha forçada antes do kill');
      }), /falha forçada antes do kill/);
      assert.ok(ctx.pid > 0, 'o cenário não se formou');
      assert.ok(!k.vivo(ctx.pid), `o motor ${ctx.pid} ficou vivo depois da falha do teste`);
    } finally { ctx.chamada?.kill(); }
  });
}

// R11 (decisão (c)): o `location:` do TAP sai de quem chama o test() do node:test; com o `test` do apoio apontava para apoio/motor-robustez.mjs
// (medido: motor-robustez.mjs:174) e o diagnóstico da CI (testes-sem-saltados, decisão (b)) deixava de nomear o teste
test('limpo: um teste que falha dentro de test(\'…\', limpo(fn)) tem o location: do TAP no ficheiro do teste, não no apoio', () => {
  const dir = k.pasta('r11-loc'), f = join(dir, 'r11-local.test.mjs');
  writeFileSync(f, `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { limpo } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL('./apoio/motor-robustez.mjs', import.meta.url))).href)};\n`
    + "test('falha de propósito', limpo(() => { assert.equal(1, 2); }));\n");
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', f], { encoding: 'utf8', env: k.ambiente(), windowsHide: true, timeout: 60000 });
  const loc = r.stdout.split('\n').filter((l) => /^\s*location:/.test(l));
  assert.match(r.stdout, /not ok 1 - falha de propósito/, r.stdout + r.stderr);
  assert.equal(loc.length, 1, r.stdout);
  assert.match(loc[0], /r11-local\.test\.mjs:4:/, `o location não aponta para o teste: ${loc[0]}`);
  assert.doesNotMatch(loc[0], /motor-robustez/);
});

test('limpo: fora de um teste limpo(...) montar uma raiz atira (um teste sem limpeza deixaria o motor vivo depois de uma falha)', () => {
  assert.throws(() => registaRaiz(k.pasta('r11-fora')), /fora de um test\('…', limpo\(fn\)\)/);
});

// (d): os ficheiros com repositórios do k.repo (executor-vagas, executor-formatos-ganchos) não passam pelo montar: a raiz entra pelo lancaExecutor
test('limpo: o teste falha com o motor de um k.repo (sem montar) a correr uma suíte de 10 min e no fim do teste o PID do motor já não existe', async () => {
  const ctx = {};
  try {
    await assert.rejects(limpo(async () => {
      const d = k.repo('r11-krepo', { 'forge/suites.json': k.manifesto([{ nome: 'longa', tipo: 'comando', formato: 'codigo', limite_s: 900, comando: ['node', '-e', 'setTimeout(() => {}, 600000)'] }], { orcamento_s: 1 }) });
      ctx.chamada = k.lancaExecutor(d, k.ambiente());
      let visto = 'nada lido';
      assert.ok(await esperaAte(() => { const [m] = motores(d); visto = JSON.stringify(m); return m && !m.fim && k.vivo(m.pid) && (ctx.pid = m.pid); }, 120000), `o motor não arrancou em 120 s; o último visto: ${visto}`);
      throw new Error('falha forçada antes do fim do motor');
    })(), /falha forçada antes do fim do motor/);
    assert.ok(ctx.pid > 0, 'o cenário não se formou');
    assert.ok(!k.vivo(ctx.pid), `o motor ${ctx.pid} ficou vivo depois da falha do teste`);
  } finally { ctx.chamada?.kill(); }
});

// a «trava órfã» do executor-vagas mata o motor à mão (k.mataArvore): o ficheiro dele fica sem `fim` e com um batimento recente; se o PID for
// reciclado antes do fim do teste, o batimento «provaria» um processo que já não é o motor
test('limpeza: nunca volta a matar um PID que o teste já matou com k.mataArvore, mesmo com o batimento recente desse PID', async () => {
  const isca = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore', windowsHide: true });
  try {
    await comLimpeza(async () => {
      const d = montar('limpeza-reciclado', { paralelo: 1, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, { 'q-0': 100 });
      assert.equal((await correr(d, k.ambiente())).rc, 0);
      const [m] = motores(d), f = join(pastaMotor(d), m.nome);
      writeFileSync(f, JSON.stringify({ ...m, nome: undefined, fim: undefined, pid: isca.pid }));
      writeFileSync(`${f}.bat`, JSON.stringify({ pid: isca.pid, nonce: m.nonce, t: Date.now() }));
      k.MORTOS_PID.add(isca.pid); // o que o k.mataArvore(pid) do teste regista (aqui sem matar: o PID «reciclado» é a isca)
    });
    assert.ok(k.vivo(isca.pid) && isca.exitCode === null, 'a limpeza matou um PID que o teste já tinha matado');
  } finally { isca.kill(); }
});

test('limpeza: nunca mata um processo cujo PID está no ficheiro de um motor sem fim, sem a prova de que é esse motor (batimento de outro PID, linha de comando sem o nonce)', async () => {
  const isca = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore', windowsHide: true });
  try {
    await comLimpeza(async () => {
      const d = montar('limpeza-isca', { paralelo: 1, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, { 'q-0': 100 });
      assert.equal((await correr(d, k.ambiente())).rc, 0);
      const [m] = motores(d), f = join(pastaMotor(d), m.nome);
      writeFileSync(f, JSON.stringify({ ...m, nome: undefined, fim: undefined, pid: isca.pid }));
      writeFileSync(`${f}.bat`, JSON.stringify({ pid: process.pid, nonce: m.nonce, t: Date.now() }));
    });
    assert.ok(k.vivo(isca.pid) && isca.exitCode === null, 'a limpeza matou um processo que não era o motor');
  } finally { isca.kill(); }
});
