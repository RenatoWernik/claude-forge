// P04c: as unidades órfãs quando o motor do executor morre. Em POSIX as unidades correm num grupo próprio e não morrem com o motor; o lançador de cada
// unidade (nucleo/motor/unidade.mjs) vigia o motor de 5 em 5 s e aplica o limite sozinho, e o motor seguinte recolhe as que um motor morto deixou. Corre em
// Windows e em Linux: só a injeção muda (em POSIX o SIGKILL só ao motor; no Windows o taskkill /T do apoio); os oráculos são os mesmos.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { correr, esperaAte, estados, k, limpaTudo, mataMotor, mataMotorSeVivo, mataSoMotor, montar, motores, pastaMotor, pastaResultados, resultados, limpo } from './apoio/motor-robustez.mjs';

after(limpaTudo);

const LANCADOR = fileURLToPath(new URL('../motor/unidade.mjs', import.meta.url));
const POSIX = process.platform !== 'win32';
// morto: não existe, ou (Linux) é um zombie à espera de quem o recolha
const morto = (pid) => {
  if (!k.vivo(pid)) return true;
  try { return process.platform === 'linux' && readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.[0] === 'Z'; } catch { return true; }
};
// um comando que escreve o seu PID em `f` e dorme 60 s
const dorme60 = (f) => ({ exe: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(f)}, String(process.pid)); setTimeout(() => {}, 60000)`], shell: false });
const lePid = (f) => (existsSync(f) ? +readFileSync(f, 'utf8') || null : null);
const lerSonda = (f) => { try { return k.lerJson(f); } catch { return null; } }; // null enquanto não existe ou vai a meio da escrita

// o lançador lançado como o motor o lança (detached em POSIX: líder do grupo; canal IPC); devolve o processo com out, err, mensagens e fim {codigo, sinal}
function lancador({ motor = process.pid, nonce = 'f0'.repeat(8), limiteMs = 120000, cmd, cwd }) {
  const p = spawn(process.execPath, [LANCADOR, '--motor', String(motor), '--nonce', nonce, '--limite-ms', String(limiteMs), '--cmd', JSON.stringify(cmd)],
    { cwd, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: POSIX, windowsHide: true });
  Object.assign(p, { out: '', err: '', msgs: [] });
  p.stdout.on('data', (b) => { p.out += b; });
  p.stderr.on('data', (b) => { p.err += b; });
  p.on('message', (m) => p.msgs.push(m));
  p.fim = new Promise((ok) => p.on('close', (codigo, sinal) => ok({ codigo, sinal })));
  return p;
}
// o mesmo comando lançado diretamente: a referência do que o lançador tem de devolver
function direto(cmd) {
  return new Promise((ok) => {
    let out = '', err = '', erro = null, p;
    try { p = spawn(cmd.exe, cmd.args, { stdio: ['ignore', 'pipe', 'pipe'], shell: cmd.shell, windowsHide: true }); } catch (e) { return ok({ erroSincrono: String(e.message ?? e) }); }
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', (b) => { err += b; });
    p.on('error', (e) => { erro = String(e); });
    p.on('close', (codigo, sinal) => ok({ out, err, codigo, sinal, erro }));
  });
}
const larga = (p) => { if (p && p.exitCode === null && p.signalCode === null) k.mataArvore(p.pid); }; // só um processo nosso ainda vivo

const LONGA = `import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
test('longa', async () => {
  mkdirSync('.forge/sonda', { recursive: true });
  writeFileSync('.forge/sonda/longa.json', JSON.stringify({ pid: process.pid, ppid: process.ppid }));
  await new Promise((r) => setTimeout(r, 60000));
});
`;
test('critério 1: SIGKILL só no motor (POSIX; no Windows o taskkill /T do apoio) com uma unidade longa a correr: a unidade e o node --test dela morrem em ≤ 10 s', limpo(async () => {
  const d = montar('orfa', { paralelo: 1, orcamento_s: 1, suites: [{ nome: 'longa', limite_s: 120 }] }, {}, { 's/longa.test.mjs': LONGA });
  assert.equal((await correr(d, k.ambiente())).rc, 3);
  const f = join(d, '.forge', 'sonda', 'longa.json');
  let u = null; // espera-se pelo JSON completo da sonda (um prazo, nunca um sono fixo)
  assert.ok(await esperaAte(() => (u = lerSonda(f)), 30000), 'a unidade longa não arrancou');
  // o resultado em curso com o PID do comando (em POSIX chega pelo IPC do lançador e o motor regrava): espera-se pelo estado observável, com prazo
  let em = null;
  const emCurso = () => resultados(d)[0]?.dados?.unidades.find((x) => x.ficheiro === 's/longa.test.mjs');
  await esperaAte(() => (em = emCurso())?.estado === 'em_curso' && em.pid === u.ppid, 30000);
  assert.equal(em?.estado, 'em_curso');
  // em POSIX o pgid é o lançador (o pid é o do node --test, como antes); no Windows a unidade corre sem lançador e o pgid é a raiz da árvore, o próprio pid
  assert.ok(Number.isInteger(em.pgid) && (POSIX ? em.pgid !== em.pid : em.pgid === em.pid) && em.nonce_motor === motores(d)[0].nonce, `a unidade em curso não regista o pgid e o nonce_motor: ${JSON.stringify(em)}`);
  assert.equal(em.pid, u.ppid, 'o pid da unidade em curso não é o do node --test que a corre');
  await mataSoMotor(d);
  const t0 = Date.now();
  assert.ok(await esperaAte(() => morto(u.pid) && morto(u.ppid) && morto(em.pgid), 15000, 100), `a unidade ficou órfã: vivos ${[u.pid, u.ppid, em.pgid].filter((p) => !morto(p))}`);
  const ms = Date.now() - t0;
  assert.ok(ms <= 10000, `a unidade morreu em ${ms} ms (> 10 s)`);
}));

describe('critério 2: o lançador sozinho, com o «motor» vivo (o PID deste teste)', { concurrency: true }, () => {
  test('o limite é respeitado sem o temporizador do motor: o comando vive antes do limite e morre logo depois dele (folga ≤ 3 s)', limpo(async () => {
    // o relógio do lançador arma-se mesmo antes da mensagem {pid}: o prazo mede-se dessa mensagem (o arranque do node numa máquina carregada não conta)
    const LIMITE = 4000, f = join(k.pasta('limite'), 'pid'), t0 = Date.now(), p = lancador({ limiteMs: LIMITE, cmd: dorme60(f) });
    try {
      let tMsg = 0;
      assert.ok(await esperaAte(() => p.msgs.length && (tMsg ||= Date.now()), 30000, 20), 'o lançador não disse o PID do comando');
      assert.ok(await esperaAte(() => lePid(f), 30000), 'o comando não arrancou');
      const pid = lePid(f);
      assert.equal(pid, p.msgs[0].pid);
      if (Date.now() < t0 + LIMITE) assert.ok(!morto(pid), 'o comando morreu antes do limite');
      assert.ok(await esperaAte(() => morto(pid), 30000, 50), 'o comando não morreu');
      const fim = Date.now();
      assert.ok(fim - t0 >= LIMITE && fim - tMsg <= LIMITE + 3000, `morreu ${fim - t0} ms depois do arranque e ${fim - tMsg} ms depois da mensagem (limite ${LIMITE} ms)`);
      await p.fim;
      assert.deepEqual(p.msgs, [{ pid }], 'o lançador não disse o PID do comando');
    } finally { larga(p); }
  }));
  test('o motor morre: o lançador mata o comando em ≤ 10 s (a vigia de 5 s)', limpo(async () => {
    const motor = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore', windowsHide: true });
    const f = join(k.pasta('vigia'), 'pid'), p = lancador({ motor: motor.pid, cmd: dorme60(f) });
    try {
      assert.ok(await esperaAte(() => lePid(f), 30000), 'o comando não arrancou');
      const pid = lePid(f);
      motor.kill('SIGKILL');
      const t0 = Date.now();
      assert.ok(await esperaAte(() => morto(pid), 15000, 100), 'o comando ficou órfão');
      assert.ok(Date.now() - t0 <= 10000, `morreu em ${Date.now() - t0} ms`);
    } finally { larga(p); larga(motor); }
  }));
  const codigo = (n, out, err) => ({ exe: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(out)}); process.stderr.write(${JSON.stringify(err)}); process.exitCode = ${n}`], shell: false });
  const casos = {
    'código 7 com stdout e stderr': codigo(7, 'a\nb', 'e\r\nf'),
    'código 0': codigo(0, '# pass 1\n', ''),
    'um texto pelo shell': { exe: 'echo um && exit 3', args: [], shell: true },
    'morte por sinal': { exe: process.execPath, args: ['-e', "process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 5000)"], shell: false },
  };
  for (const [nome, cmd] of Object.entries(casos)) {
    test(`passa o stdout, o stderr e a saída tal e qual: ${nome}`, limpo(async () => {
      const ref = await direto(cmd), p = lancador({ cmd });
      const { codigo: c, sinal } = await p.fim;
      assert.deepEqual({ out: p.out, err: p.err, codigo: c, sinal }, { out: ref.out, err: ref.err, codigo: ref.codigo, sinal: ref.sinal });
    }));
  }
  test('um comando que não arranca: o erro vai ao motor pelo canal (o mesmo texto que o spawn direto dá), sem PID', limpo(async () => {
    const cmd = { exe: join(k.pasta('enoent'), 'nao-existe'), args: [], shell: false }, ref = await direto(cmd), p = lancador({ cmd });
    await p.fim;
    assert.ok(ref.erro);
    assert.deepEqual(p.msgs, [{ erro: ref.erro }]);
  }));
});

test('o lançador: todo spawn e spawnSync leva windowsHide: true e nunca se mata por nome (estática)', () => {
  const src = readFileSync(LANCADOR, 'utf8');
  const chamadas = [...src.matchAll(/(?<![.\w])(spawn|spawnSync)\([^;]*/g)].map((m) => m[0]);
  assert.ok(chamadas.length >= 2, `${chamadas.length} chamadas`);
  for (const c of chamadas) assert.match(c, /windowsHide:\s*true/, c);
  assert.doesNotMatch(src, /taskkill \/IM|pkill|killall|Stop-Process -Name/);
});

// Critério 3: um resultado anterior com uma unidade em_curso de um motor morto (nonce falso) cujo lançador ainda corre (lançado pelo teste, com o PID do
// teste como «motor», vivo, para que não se mate sozinho) e outra em_curso com o PID de um processo que NÃO é o lançador (a isca). A corrida seguinte mata o
// primeiro grupo, regista-o no resultado e na saída, e não toca na isca.
const pidMorto = () => spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
describe('critério 3: a recolha das órfãs pelo motor que arranca', { concurrency: true }, () => {
  for (const continuar of [true, false]) {
    test(`${continuar ? '--continuar (o resultado da marca)' : 'corrida nova (o .ant da marca)'}: mata o grupo do lançador órfão, regista-o e não mata um PID que não é a unidade`, limpo(async () => {
      const d = montar(`recolha-${continuar}`, { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, { 'q-0': 200, 'q-1': 200 }), e = k.ambiente();
      assert.equal((await correr(d, e)).rc, 0);
      const nonce = 'c3'.repeat(8), f = join(k.pasta('orfa'), 'pid');
      const orfa = lancador({ nonce, cmd: dorme60(f), cwd: d });
      const isca = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore', detached: POSIX, windowsHide: true });
      try {
        assert.ok(await esperaAte(() => lePid(f) && orfa.msgs.length, 30000), 'o lançador órfão não arrancou');
        const cmdPid = lePid(f);
        const [{ nome: nr, dados: r }] = resultados(d), [mot] = motores(d), mf = join(pastaMotor(d), mot.nome);
        r.completo = false;
        for (const [u, pgid] of [[r.unidades[0], orfa.pid], [r.unidades[1], isca.pid]]) Object.assign(u, { estado: 'em_curso', pgid, nonce_motor: nonce });
        writeFileSync(join(pastaResultados(d), nr), JSON.stringify(r, null, 2));
        writeFileSync(mf, JSON.stringify({ ...mot, nome: undefined, fim: undefined, pid: pidMorto(), nonce }));
        const c = await correr(d, e, continuar ? ['--todas', '--continuar'] : ['--todas']);
        assert.equal(c.rc, 0, c.saida);
        assert.ok(await esperaAte(() => morto(cmdPid) && morto(orfa.pid), 15000, 50), 'o grupo do lançador órfão ficou vivo');
        assert.ok(k.vivo(isca.pid) && isca.exitCode === null, 'a isca (um PID que não é a unidade) foi morta');
        const res = resultados(d).find((x) => x.nome === nr).dados;
        assert.deepEqual(res.orfas_mortas, [{ suite: 'q', ficheiro: r.unidades[0].ficheiro, pgid: orfa.pid }]);
        assert.match(c.saida, new RegExp(`1 unidade\\(s\\) órfã\\(s\\) de um motor morto mortas antes de relançar: ${r.unidades[0].ficheiro} \\(grupo ${orfa.pid}\\)`));
        assert.deepEqual(Object.values(estados(res)), ['pass', 'pass']);
      } finally { larga(orfa); isca.kill(); }
    }));
  }
});

// P04d, item 2. No Windows matar SÓ o processo do motor já mata as unidades: o libuv põe cada filho não destacado num job object com
// JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE (medido a 07/12: um node pai destacado com um filho node a dormir; process.kill(pai) → 1,5 s depois o filho está
// morto). Por isso no Windows a unidade já está morta antes do --continuar e não há nada a recolher (orfas_mortas vazio); em POSIX quem a mata é a
// vigia do lançador ou a recolha (a asserção do orfas_mortas é só do Windows).
test('P04d item 2: kill só ao PID do motor (sem grupo nem /T) e --continuar: a unidade longa morre em todos os sistemas; no Windows pelo job object, com orfas_mortas vazio', limpo(async () => {
  const d = montar('so-motor', { paralelo: 1, orcamento_s: 1, suites: [{ nome: 'longa', limite_s: 120 }] }, {}, { 's/longa.test.mjs': LONGA }), e = k.ambiente();
  assert.equal((await correr(d, e)).rc, 3);
  const f = join(d, '.forge', 'sonda', 'longa.json');
  let u = null; // espera-se pelo JSON completo da sonda (um prazo, nunca um sono fixo)
  assert.ok(await esperaAte(() => (u = lerSonda(f)), 30000), 'a unidade longa não arrancou');
  await mataSoMotor(d, { soProcesso: true });
  if (!POSIX) assert.ok(await esperaAte(() => morto(u.pid) && morto(u.ppid), 5000, 100), 'no Windows a unidade devia morrer com o motor (o job object do libuv)');
  try {
    const c = await correr(d, e, ['--todas', '--continuar']);
    assert.equal(c.rc, 3, c.saida); // o motor novo corre outra vez a longa (60 s)
    assert.ok(await esperaAte(() => morto(u.pid) && morto(u.ppid), 10000, 100), `a unidade ficou órfã: vivos ${[u.pid, u.ppid].filter((p) => !morto(p))}`);
    if (!POSIX) assert.equal(resultados(d)[0].dados.orfas_mortas, undefined, 'no Windows não havia órfãs a recolher');
  } finally { await mataMotor(d); }
}));

// P14a (item 4 do P04c): o `prepara` do manifesto e o gancho `flaky` correm como as unidades (em POSIX pelo lançador; no Windows diretos, no job object do
// motor): matar SÓ o processo do motor (sem o grupo, sem /T) mata-os em ≤ 10 s. Antes, em POSIX, o prepara corria destacado e o flaky como filho simples:
// os dois ficavam órfãos.
const dormePid = (f) => `require('fs').mkdirSync(require('path').dirname(${JSON.stringify(f)}), { recursive: true }); require('fs').writeFileSync(${JSON.stringify(f)}, String(process.pid)); setTimeout(() => {}, 60000)`;
test('item 4: SIGKILL só no motor com o `prepara` longo a correr: o prepara morre em ≤ 10 s (nenhuma suíte corre)', limpo(async () => {
  const f = join(k.pasta('prepara'), 'pid');
  const d = montar('prepara', { paralelo: 1, orcamento_s: 1, prepara: ['node', '-e', dormePid(f)], suites: [{ nome: 'curta', limite_s: 60 }] }, { curta: 10 });
  try {
    assert.equal((await correr(d, k.ambiente(), ['--todas', '--preparar'])).rc, 3);
    assert.ok(await esperaAte(() => lePid(f), 30000), 'o prepara não arrancou');
    const pid = lePid(f);
    await mataSoMotor(d, { soProcesso: true });
    const t0 = Date.now();
    assert.ok(await esperaAte(() => morto(pid), 15000, 100), 'o prepara ficou órfão');
    assert.ok(Date.now() - t0 <= 10000, `morreu em ${Date.now() - t0} ms`);
  } finally { await mataMotorSeVivo(d); }
}));

test('item 4: SIGKILL só no motor com o gancho `flaky` longo a correr (bloco Playwright do modo lote): o flaky morre em ≤ 10 s', limpo(async () => {
  const f = join(k.pasta('flaky'), 'pid');
  const e2e = { nome: 'e2e', tipo: 'comando', formato: 'playwright', limite_s: 60, comando: ['node', '-e', "require('fs').writeFileSync(process.env.E2E_RELATORIO, '{}'); console.log('  1 passed (1s)')"] };
  const d = montar('flaky', { paralelo: 1, orcamento_s: 1, flaky: 'gancho-flaky.cjs', suites: [] }, {}, { 'gancho-flaky.cjs': dormePid(f) });
  writeFileSync(join(d, 'forge', 'suites.json'), k.manifesto([e2e], { vagas_globais: 4, carga_sensivel: 4, paralelo: 1, orcamento_s: 1, flaky: 'gancho-flaky.cjs' }));
  k.git(d, 'add', '-A'); k.git(d, 'commit', '-q', '-m', 'e2e');
  try {
    assert.equal((await correr(d, k.ambiente({ FORGE_MODO_LOTE: '1' }))).rc, 3);
    assert.ok(await esperaAte(() => lePid(f), 30000), 'o gancho flaky não arrancou');
    const pid = lePid(f);
    await mataSoMotor(d, { soProcesso: true });
    const t0 = Date.now();
    assert.ok(await esperaAte(() => morto(pid), 15000, 100), 'o gancho flaky ficou órfão');
    assert.ok(Date.now() - t0 <= 10000, `morreu em ${Date.now() - t0} ms`);
  } finally { await mataMotorSeVivo(d); }
}));
