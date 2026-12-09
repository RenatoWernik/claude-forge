// P04b: isolamento, árvore de processos, árvore do git e classes do motor (os ataques C1, C2, C3 árvore suja e esquema, C10, «git falha», «raiz
// apagada», «spawns», «windowsHide» e «powershell lento» do v-01-r0 do Forge v1), com a falha INJETADA: a árvore do git muda com o motor vivo,
// o .git/HEAD estragado, a raiz e o ficheiro do motor apagados, uma vaga presa por um dono vivo. Corre em Windows e em Linux.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { correr, esperaAte, estados, eventos, inicios, k, limpaTudo, montar, motores, pastaMotor, pastaResultados, porFicheiro, resultados, sobreposicaoMax, umResultado, validaResultado, limpo } from './apoio/motor-robustez.mjs';

after(limpaTudo);

const env = () => k.ambiente();
const fila = (n, ms) => Object.fromEntries(Array.from({ length: n }, (_, j) => [`q-${j}`, ms]));
const sha = (d) => k.git(d, 'rev-parse', 'HEAD').trim();
const SRC = readFileSync(k.EXECUTOR, 'utf8');

const SONDA_ENV = `import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
test('env', () => {
  const e = Object.fromEntries(['HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'TMP', 'TEMP', 'DISABLE_AUTOUPDATER'].map((c) => [c, process.env[c] ?? null]));
  console.log('SONDA ' + JSON.stringify(e));
  mkdirSync('.forge/sonda', { recursive: true });
  writeFileSync('.forge/sonda/env-' + basename(new URL(import.meta.url).pathname) + '.json', JSON.stringify(e));
});
`;
test('C1: cada unidade tem HOME, USERPROFILE e CLAUDE_CONFIG_DIR sob a raiz tmp do motor, DISABLE_AUTOUPDATER=1, sem NODE_TEST_CONTEXT herdado; @real recebe o valor do pai; a raiz tmp desaparece no fim', limpo(async () => {
  const sondas = { 's/sonda-a.test.mjs': SONDA_ENV, 's/sonda-b.test.mjs': SONDA_ENV, 's/real-r.test.mjs': SONDA_ENV };
  const d = montar('c1', { paralelo: 3, suites: [{ nome: 'sonda', limite_s: 60 }, { nome: 'real', limite_s: 60, env: { USERPROFILE: '@real' } }] }, {}, sondas);
  const pai = k.pasta('pai'), perfil = k.pasta('perfil');
  const r = await correr(d, k.ambiente({ HOME: pai, USERPROFILE: perfil, CLAUDE_CONFIG_DIR: pai, NODE_TEST_CONTEXT: 'child-v8', DISABLE_AUTOUPDATER: '0' }));
  assert.equal(r.rc, 0, r.saida);
  const res = umResultado(d), lidos = {};
  for (const f of Object.keys(sondas)) {
    const u = porFicheiro(res)[f];
    assert.deepEqual([u?.estado, u?.pass], ['pass', 1], `${f}: ${u?.estado}, pass ${u?.pass} (um NODE_TEST_CONTEXT herdado faz o filho não correr nada)`);
    const g = join(d, '.forge', 'sonda', `env-${basename(f)}.json`);
    assert.ok(existsSync(g), `${f}: a sonda não correu`);
    const e = (lidos[f] = k.lerJson(g));
    assert.equal(e.DISABLE_AUTOUPDATER, '1', f);
    assert.equal(e.CLAUDE_CONFIG_DIR, e.HOME, `${f}: CLAUDE_CONFIG_DIR ≠ HOME`);
    assert.deepEqual([basename(e.HOME), basename(e.TMP), e.TEMP], ['home', 'tmp', e.TMP], `${f}: ${e.HOME} / ${e.TMP}`);
    assert.equal(dirname(e.TMP), dirname(e.HOME), `${f}: TMP e HOME não estão na mesma pasta da unidade`);
    assert.notEqual(e.HOME, pai, `${f}: HOME é o do executor`);
    assert.match(readFileSync(join(d, u.tap), 'utf8'), /SONDA \{/, `${f}: o tap não tem o env da sonda`);
  }
  for (const f of ['s/sonda-a.test.mjs', 's/sonda-b.test.mjs']) assert.equal(lidos[f].USERPROFILE, lidos[f].HOME, `${f}: USERPROFILE não é o HOME da unidade`);
  assert.equal(lidos['s/real-r.test.mjs'].USERPROFILE, perfil, '@real: USERPROFILE não é o do processo do executor');
  const raizes = new Set(Object.values(lidos).map((e) => dirname(dirname(e.HOME))));
  assert.equal(raizes.size, 1, `as unidades não partilham uma raiz tmp: ${[...raizes]}`);
  assert.equal(new Set(Object.values(lidos).map((e) => dirname(e.HOME))).size, 3, 'duas unidades com a mesma pasta');
  assert.equal(existsSync([...raizes][0]), false, 'a raiz tmp ficou depois de o motor acabar');
}));

const PENDURA = `import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
test('pendura', async () => {
  const n = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore', windowsHide: true });
  mkdirSync('.forge/sonda', { recursive: true });
  writeFileSync('.forge/sonda/pids.json', JSON.stringify({ neto: n.pid, corredor: process.pid, pai: process.ppid, t: Date.now() }));
  await new Promise(() => setInterval(() => {}, 1000));
});
`;
test('C2: no limite_s o motor mata só a árvore que lançou: neto, corredor e filho mortos 5 s depois do limite, isca e vizinha vivas, estado «limite» e saída 1', limpo(async () => {
  const d = montar('c2', { paralelo: 2, suites: [{ nome: 'pendura', limite_s: 2 }, { nome: 'vizinha', limite_s: 60 }] }, { vizinha: 4000 }, { 's/pendura.test.mjs': PENDURA });
  const isca = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore', windowsHide: true });
  let pids = null, vivos = [];
  try {
    const corrida = correr(d, env()), f = join(d, '.forge', 'sonda', 'pids.json');
    assert.ok(await esperaAte(() => existsSync(f), 30000), 'a unidade pendura não arrancou');
    await k.dorme(200);
    pids = k.lerJson(f);
    // P08 (critério 8): o relógio do limite é o do motor, não o do teste. Com a máquina carregada (d93de60: 1 falha em 10 corridas com a suíte completa
    // em paralelo, «corredor» vivo) o temporizador do motor e o taskkill /T atrasam-se, e um sono fixo até t + 7 s media a carga, não o motor. Espera-se
    // (com prazo) que o motor marque a unidade «limite» (escrito quando o filho sai, depois de matar a árvore) e só então se dão 5 s à árvore para morrer.
    const pendura = () => { try { return porFicheiro(umResultado(d))['s/pendura.test.mjs']?.estado; } catch { return undefined; } };
    assert.ok(await esperaAte(() => pendura() === 'limite', 60000), `a unidade pendura não chegou ao estado limite (está ${pendura()})`);
    await esperaAte(() => !['neto', 'corredor', 'pai'].some((c) => k.vivo(pids[c])), 5000);
    vivos = ['neto', 'corredor', 'pai'].filter((c) => k.vivo(pids[c]));
    const iscaNoPrazo = k.vivo(isca.pid);
    const r = await corrida;
    assert.deepEqual(vivos, [], 'processos da árvore da unidade vivos 5 s depois do limite');
    assert.ok(iscaNoPrazo && k.vivo(isca.pid) && isca.exitCode === null, 'a isca (a mesma imagem, fora do executor) morreu');
    assert.equal(r.rc, 1, r.saida);
    const res = umResultado(d), u = porFicheiro(res);
    assert.deepEqual(validaResultado(res), []);
    assert.equal(u['s/pendura.test.mjs'].estado, 'limite');
    assert.equal(u['s/vizinha.test.mjs'].estado, 'pass', 'matar a árvore de uma unidade não pode tocar noutra');
    assert.equal(u['s/pendura.test.mjs'].pid, pids.pai, 'o pid da unidade não é o do node --test que correu o ficheiro');
  } finally {
    isca.kill();
    if (vivos.includes('neto')) k.mataArvore(pids.neto); // só se estava vivo no prazo (ainda é o nosso neto); depois o número pode ser de outro
  }
}));

test('C2, estática: o executor nunca mata por nome (taskkill /IM, pkill, killall, Stop-Process -Name): 0 linhas', () => {
  const linhas = SRC.split(/\r?\n/).map((l, i) => [i + 1, l]).filter(([, l]) => /taskkill \/IM|\/IM |pkill|killall|Stop-Process -Name/.test(l));
  assert.deepEqual(linhas, []);
});

test('classe windowsHide, estática: todo spawn, spawnSync, execFile, exec e fork do executor leva windowsHide: true (um motor sem consola abriria uma janela por chamada)', () => {
  const falhas = [], vistos = [];
  for (const m of SRC.matchAll(/(?<![.\w])(spawn|spawnSync|execFile|execFileSync|exec|execSync|fork)\(/g)) {
    let fundo = 1, i = m.index + m[0].length;
    while (i < SRC.length && fundo > 0) { const c = SRC[i++]; if (c === '(') fundo++; else if (c === ')') fundo--; }
    vistos.push(m.index);
    if (!/windowsHide:\s*true/.test(SRC.slice(m.index, i))) falhas.push(`linha ${SRC.slice(0, m.index).split('\n').length}`);
  }
  assert.ok(vistos.length >= 2, `o padrão não encontrou as chamadas (${vistos.length})`);
  assert.deepEqual(falhas, []);
});

test('classe powershell lento, estática: entre o lançamento do motor e a gravação do ficheiro dele não há leitura da identidade (powershell/ps) nem outra espera síncrona', () => {
  const a = SRC.indexOf('lancaProc(process.execPath, [fileURLToPath(import.meta.url)'), b = SRC.indexOf('writeFileSync(motorFicheiro', a);
  assert.ok(a > 0 && b > a, 'o padrão não encontrou o lançamento do motor');
  assert.doesNotMatch(SRC.slice(a, b), /identidade\(|lancaProcSync\(|spawnSync\(|execSync\(|Atomics\.wait/);
});

test('C3 árvore suja: o nome do ficheiro leva o hash, o mesmo estado sujo retoma o mesmo ficheiro e um resultado de outra árvore nunca é reutilizado nem reescrito', limpo(async () => {
  const d = montar('c3suja', { paralelo: 2, suites: [{ nome: 'q', limite_s: 60 }] }, fila(2, 200)), e = env(), s = sha(d);
  const corridas = () => ['s/q-0.test.mjs', 's/q-1.test.mjs'].map((f) => inicios(d, f).length);
  const passo = async (args, n) => { const r = await correr(d, e, args); assert.equal(r.rc, 0, `passo ${n}: ${r.saida}`); return resultados(d); };
  const limpa = `${s}-limpa-p1.json`;
  let rs = await passo(['--todas'], 1);
  assert.deepEqual(rs.map((x) => x.nome), [limpa]);
  const bytes = readFileSync(join(pastaResultados(d), limpa), 'utf8');
  appendFileSync(join(d, 's/q-0.test.mjs'), '// sujo\n');
  rs = await passo(['--todas', '--continuar'], 2);
  const [s1] = rs.filter((x) => x.nome !== limpa), h1 = /^suja:([0-9a-f]{64})$/.exec(s1?.dados.arvore ?? '')?.[1];
  assert.ok(h1 && rs.length === 2, rs.map((x) => x.nome).join(', '));
  assert.ok(s1.nome.startsWith(`${s}-`) && s1.nome.endsWith('-p1.json') && s1.nome.includes(h1), `o nome ${s1.nome} não leva o sha, o hash e o passe`);
  assert.deepEqual(validaResultado(s1.dados, { raiz: d }), []);
  assert.deepEqual(corridas(), [2, 2], 'o resultado da árvore limpa foi reutilizado numa árvore suja');
  assert.equal(readFileSync(join(pastaResultados(d), limpa), 'utf8'), bytes, 'o ficheiro da árvore limpa foi reescrito');
  rs = await passo(['--todas', '--continuar'], 3);
  assert.equal(rs.length, 2, 'o mesmo estado sujo não deu o mesmo ficheiro');
  assert.deepEqual(corridas(), [2, 2], 'o mesmo estado sujo voltou a correr unidades feitas');
  writeFileSync(join(d, 'novo.txt'), 'não rastreado\n');
  rs = await passo(['--todas', '--continuar'], 4);
  const s2 = rs.find((x) => x.nome !== limpa && x.nome !== s1.nome), h2 = /^suja:([0-9a-f]{64})$/.exec(s2?.dados.arvore ?? '')?.[1];
  assert.ok(h2 && h2 !== h1 && s2.nome.includes(h2) && rs.length === 3, 'um não rastreado novo não deu outro ficheiro');
  assert.deepEqual(corridas(), [3, 3], 'o resultado de outra árvore suja foi reutilizado');
}));

const MISTA = `import { test } from 'node:test';
test('p1', () => {}); test('p2', () => {}); test('p3', () => {});
test('f1', () => { throw new Error('falha'); });
test('s1', { skip: 'motivo-um' }, () => {}); test('s2', { skip: 'motivo-dois' }, () => {});
test('t1', { todo: true }, () => {});
`;
test('C3 esquema: o ficheiro de resultados segue o esquema, as contagens são as do TAP e o nome é <sha>-limpa-p1.json; uma falha dá 1; --passe 2 grava ao lado sem apagar o passe 1', limpo(async () => {
  const d = montar('c3esquema', { paralelo: 2, suites: [{ nome: 'mista', limite_s: 60 }, { nome: 'verde', limite_s: 60 }] }, { verde: 100 }, { 's/mista.test.mjs': MISTA }), e = env(), s = sha(d);
  const r = await correr(d, e);
  assert.equal(r.rc, 1, r.saida);
  // P08 (critério 8): falhou 1 vez numa suíte completa no Windows carregado e não se reproduziu (0 em 10 corridas com a suíte em paralelo, d93de60);
  // as mensagens levam agora os nomes dos resultados e o resultado lido, para a próxima falha dizer a causa.
  assert.deepEqual(resultados(d).map((x) => x.nome), [`${s}-limpa-p1.json`], r.saida);
  const [{ nome, dados: res }] = resultados(d);
  assert.equal(nome, `${s}-limpa-p1.json`);
  assert.deepEqual(validaResultado(res, { raiz: d }), []);
  assert.deepEqual([res.sha, res.arvore, res.node, res.completo, res.unidades.length], [s, 'limpa', process.version, true, 2]);
  const m = porFicheiro(res)['s/mista.test.mjs'], v = porFicheiro(res)['s/verde.test.mjs'];
  assert.deepEqual({ estado: m.estado, pass: m.pass, fail: m.fail, skip: m.skip, todo: m.todo, bloco: m.bloco }, { estado: 'fail', pass: 3, fail: 1, skip: 2, todo: 1, bloco: null });
  assert.deepEqual(m.skips.toSorted((a, b) => a.teste.localeCompare(b.teste)), [{ teste: 's1', motivo: 'motivo-um' }, { teste: 's2', motivo: 'motivo-dois' }]);
  for (const t of ['p1', 'p2', 'p3', 'f1']) assert.equal(typeof m.duracoes[t], 'number', `duracoes.${t}`);
  assert.deepEqual([v.estado, res.suites.verde.estado, res.suites.mista.estado], ['pass', 'pass', 'fail']);
  assert.deepEqual([res.suites.mista.pass, res.suites.mista.fail, res.suites.mista.skip], [3, 1, 2]);
  const r2 = await correr(d, e, ['--suites', 'verde', '--passe', '2']);
  assert.equal(r2.rc, 0, r2.saida);
  assert.deepEqual(resultados(d).map((x) => x.nome), [`${s}-limpa-p1.json`, `${s}-limpa-p2.json`]);
  for (const x of resultados(d)) assert.deepEqual(validaResultado(x.dados, { raiz: d }), [], x.nome);
}));

test('C3: a árvore muda com a chamada à espera: saída 2, o resultado fica valido:false e nada passa sobre o conteúdo novo; de volta à árvore limpa o --continuar recomeça e acaba verde', limpo(async () => {
  const d = montar('invalida', { paralelo: 1, suites: [{ nome: 'q', limite_s: 60 }] }, fila(3, 1500)), e = env();
  const call = correr(d, e);
  assert.ok(await esperaAte(() => inicios(d).length === 1, 30000), 'a primeira unidade não arrancou');
  appendFileSync(join(d, 's/q-2.test.mjs'), '// editado com o motor vivo\n');
  const r = await call;
  assert.equal(r.rc, 2, r.saida);
  assert.match(r.saida, /invalidado/);
  const res = umResultado(d);
  assert.deepEqual([res.valido, res.completo], [false, false]);
  assert.ok(res.unidades.every((u) => u.estado === 'invalidado' || u.estado === 'pass'), JSON.stringify(estados(res)));
  assert.ok(await esperaAte(() => motores(d).every((m) => m.fim || !k.vivo(m.pid)), 10000), 'o motor não saiu depois de invalidar');
  assert.ok(inicios(d).length < 3, 'o motor lançou unidades depois da mudança');
  k.git(d, 'checkout', '--', 's/q-2.test.mjs');
  const r2 = await correr(d, e, ['--todas', '--continuar']);
  assert.equal(r2.rc, 0, r2.saida);
  assert.equal(umResultado(d).valido, undefined);
  assert.deepEqual(Object.values(estados(umResultado(d))), ['pass', 'pass', 'pass']);
}));

test('A3b: a árvore muda com o motor vivo (a chamada já devolveu 3) e volta a limpa: nenhuma unidade de um resultado «limpa» correu sobre outro conteúdo', limpo(async () => {
  const d = montar('a3b', { paralelo: 1, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 60 }] }, fila(4, 700)), e = env();
  const head = Object.fromEntries([0, 1, 2, 3].map((j) => [`s/q-${j}.test.mjs`, createHash('sha256').update(readFileSync(join(d, `s/q-${j}.test.mjs`))).digest('hex')]));
  assert.equal((await correr(d, e)).rc, 3);
  const original = {};
  for (const f of ['s/q-2.test.mjs', 's/q-3.test.mjs']) { original[f] = readFileSync(join(d, f)); appendFileSync(join(d, f), '// edição do agente\n'); }
  assert.ok(await esperaAte(() => motores(d).every((m) => m.fim || !k.vivo(m.pid)), 30000), 'o motor não acabou');
  for (const [f, b] of Object.entries(original)) writeFileSync(join(d, f), b);
  assert.equal(k.git(d, 'status', '--porcelain').trim(), '', 'a árvore não voltou a limpa');
  const r2 = await correr(d, e, ['--todas', '--continuar']);
  const res = umResultado(d), ultimo = (f) => eventos(d).filter((x) => x.ev === 'inicio' && x.f === f).at(-1);
  assert.equal(res.arvore, 'limpa');
  const alheias = res.unidades.filter((u) => u.estado === 'pass' && ultimo(u.ficheiro)?.h !== head[u.ficheiro]).map((u) => u.ficheiro);
  assert.deepEqual(alheias, [], `--continuar saiu ${r2.rc} com unidades que correram sobre outro conteúdo, rotuladas «limpa»`);
}));

test('C10: um motor por árvore: duas chamadas --todas ao mesmo tempo dão um só motor, um só ficheiro de resultados, nenhum lock e cada unidade uma vez', limpo(async () => {
  const d = montar('c10', { paralelo: 3, suites: [{ nome: 'q', limite_s: 60 }] }, fila(4, 800)), e = env();
  const [r1, r2] = await Promise.all([correr(d, e), correr(d, e)]);
  assert.deepEqual([r1.rc, r2.rc], [0, 0], `${r1.saida}\n${r2.saida}`);
  assert.equal(motores(d).length, 1, 'mais de um ficheiro de motor');
  assert.equal(resultados(d).length, 1);
  assert.deepEqual(readdirSync(pastaMotor(d)).filter((n) => n.endsWith('.lock')), [], 'o lock ficou para trás');
  for (const u of umResultado(d).unidades) assert.equal(inicios(d, u.ficheiro).length, 1, `${u.ficheiro} correu mais de uma vez`);
}));

test('classe git falha: com o .git/HEAD estragado a meio, o motor marca valido:false com o motivo e sai, sem lançar mais unidades nem repetir em ciclo', limpo(async () => {
  const d = montar('gitfalha', { paralelo: 1, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 60 }] }, fila(3, 1500));
  assert.equal((await correr(d, env())).rc, 3);
  const [m] = motores(d);
  assert.ok(k.vivo(m.pid), 'o motor tem de estar vivo depois da 1.ª chamada');
  writeFileSync(join(d, '.git', 'HEAD'), 'lixo\n');
  assert.ok(await esperaAte(() => !k.vivo(m.pid), 20000), 'o motor continuou vivo com o git a falhar');
  const res = umResultado(d);
  assert.deepEqual([res.valido, res.completo], [false, false]);
  assert.match(res.motivo, /git|verificar/);
  assert.ok(inicios(d).length < 3, 'o motor lançou unidades com o git a falhar');
}));

for (const [classe, apaga] of [
  ['raiz apagada', (d) => { for (const n of readdirSync(d)) { try { rmSync(join(d, n), { recursive: true, force: true }); } catch { /* preso por uma unidade (Windows) */ } } }],
  ['ficheiro do motor apagado', (d) => rmSync(pastaMotor(d), { recursive: true, force: true })],
]) {
  // R8: o motor só olha para o ficheiro dele 5 s depois do SEU arranque (t0, depois do prepara e do recolheOrfas); a m.inicio é a hora a que a
  // chamada o lançou, antes disso (com carga, o 1.º início de unidade chegou 15,7 s depois dela). O sinal é o início das unidades no ficheiro de
  // resultados, que o motor grava depois do t0: o apagão só cai 5,5 s depois do último, com as unidades (60 s) e o motor vivos (senão não prova nada)
  test(`classe ${classe}: o motor sai em ≤ 10 s e não deixa unidades vivas`, limpo(async () => {
    const d = montar(classe.replaceAll(' ', '-'), { paralelo: 2, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 120 }] }, fila(2, 60000));
    assert.equal((await correr(d, env())).rc, 3);
    const [m] = motores(d);
    let visto = 'sem ficheiro de resultados';
    const arrancaram = () => {
      const us = umResultado(d).unidades;
      visto = us.map((u) => `${u.ficheiro} ${u.estado} ${u.inicio}`).join('; ');
      return us.length === 2 && Date.now() - Math.max(...us.map((u) => Date.parse(u.inicio))) > 5500;
    };
    assert.ok(await esperaAte(arrancaram, 120000), `as 2 unidades não arrancaram em 120 s (visto: ${visto})`);
    const unidades = umResultado(d).unidades.map((u) => u.pid);
    assert.ok(k.vivo(m.pid) && unidades.every((p) => k.vivo(p)), `antes do apagão o motor ${m.pid} e as unidades ${unidades} têm de estar vivos`);
    // Windows: uma entrada pode estar presa um instante (EBUSY/EPERM); o relógio só começa quando a falha está mesmo injetada
    const raizFeita = () => classe !== 'raiz apagada' || !existsSync(join(d, '.git'));
    for (const fim = Date.now() + 30000; ; await k.dorme(100)) {
      apaga(d);
      if (raizFeita() || Date.now() > fim) break;
    }
    assert.ok(raizFeita(), 'o teste não conseguiu apagar o .git em 30 s');
    const t0 = Date.now();
    await esperaAte(() => !k.vivo(m.pid), 60000);
    const morte = Date.now() - t0;
    assert.ok(morte <= 10000, `o motor continuou vivo ${morte} ms depois do apagão (${classe}; esperado ≤ 10000 ms)`);
    await esperaAte(() => unidades.every((p) => !k.vivo(p)), 60000);
    const restos = Date.now() - t0 - morte;
    assert.ok(restos <= 10000, `as unidades do motor ficaram vivas ${restos} ms depois da morte dele (vivas: ${unidades.filter((p) => k.vivo(p))})`);
  }));
}

test('classe spawns: o número de processos que o motor lança não cresce com o tempo de espera por vagas (sem git a cada passo do agendador)', limpo(async () => {
  const vagas = k.pasta('spawns-vagas'), presa = join(vagas, '0');
  mkdirSync(presa, { recursive: true });
  writeFileSync(join(presa, 'info.json'), JSON.stringify({ pid: process.pid, sensivel: false, carga_sensivel: 1, estado: 'ativa' })); // a única vaga, presa por um dono vivo (este processo)
  const d = montar('spawns', { paralelo: 2, vagas_globais: 1, carga_sensivel: 1, suites: [{ nome: 'q', limite_s: 60 }] }, fila(2, 300));
  let solta = Infinity;
  setTimeout(() => { solta = Date.now(); rmSync(presa, { recursive: true, force: true }); }, 4000);
  const r = await correr(d, k.ambiente({ FORGE_VAGAS_DIR: vagas }));
  assert.equal(r.rc, 0, r.saida);
  const { processos } = umResultado(d);
  assert.ok(Number.isInteger(processos) && processos <= 2 * 8 + 5, `o motor lançou ${processos} processos para 2 unidades`);
  assert.ok(umResultado(d).unidades.every((u) => Date.parse(u.inicio) >= solta), 'uma unidade arrancou com a única vaga presa');
}));

test('identidade(pid): a hora de arranque e a linha de comando do processo (o motor vivo distingue-se de um PID reutilizado por elas); um PID que não existe, ou que não é um número, dá null', limpo(async () => {
  const { identidade } = await import('../motor/executor.mjs');
  const eu = identidade(process.pid);
  assert.ok(eu?.inicio && eu.cmd.includes('node'), JSON.stringify(eu));
  assert.equal(identidade(process.pid)?.inicio, eu.inicio);
  assert.equal(identidade(2 ** 22 + 12345), null);
  assert.equal(identidade('1; echo x'), null);
}));

// as guardas dos oráculos (o guardas.test.mjs do v1, só o que os testes novos usam): o validador do esquema e a varredura de intervalos
test('guarda: o validador aceita um resultado do esquema e rejeita pid ou início em falta, árvore sem hash, somas da suíte erradas, estado inválido e completo com unidades em curso', () => {
  const u = { suite: 'q', ficheiro: 's/q-0.test.mjs', bloco: null, estado: 'pass', pass: 4, fail: 0, skip: 0, todo: 0, skips: [{ teste: 'x', motivo: 'y' }], duracoes: { x: 12 },
    duracao_s: 1.2, concorrentes_max: 2, pid: 1234, inicio: '2026-12-01T10:00:00.000Z', tap: '.forge/resultados/logs/q.tap' };
  const r = { versao: 1, sha: 'a'.repeat(40), arvore: 'limpa', node: 'v24.0.0', comando: 'node forge/motor/executor.mjs --todas', inicio: '2026-12-01T10:00:00.000Z',
    fim: '2026-12-01T10:05:00.000Z', completo: true, processos: 3, unidades: [u], suites: { q: { estado: 'pass', pass: 4, fail: 0, skip: 0 } } };
  const sem = (o, c) => { const x = { ...o }; delete x[c]; return x; };
  assert.deepEqual(validaResultado(r), []);
  assert.deepEqual(validaResultado({ ...r, arvore: `suja:${'b'.repeat(64)}` }), []);
  for (const [mau, palavra] of [[{ ...r, unidades: [sem(u, 'pid')] }, 'pid'], [{ ...r, unidades: [sem(u, 'inicio')] }, 'inicio'], [{ ...r, arvore: 'suja:xyz' }, 'arvore'],
    [{ ...r, suites: { q: { estado: 'pass', pass: 5, fail: 0, skip: 0 } } }, 'suites.q.pass'], [{ ...r, unidades: [{ ...u, estado: 'ok' }] }, 'estado'],
    [{ ...r, unidades: [{ ...u, estado: 'em_curso' }] }, 'completo']]) assert.ok(validaResultado(mau).some((x) => x.includes(palavra)), `não rejeitou: ${palavra}`);
});

test('guarda: a varredura de intervalos conta o máximo aberto ao mesmo tempo, e um fim no instante de um início fecha primeiro', () => {
  const i = (ini, fim) => ({ ini, fim });
  assert.equal(sobreposicaoMax([]), 0);
  assert.equal(sobreposicaoMax([i(0, 3), i(1, 4), i(2, 5)]), 3);
  assert.equal(sobreposicaoMax([i(0, 2), i(2, 4), i(4, 6)]), 1);
  assert.equal(sobreposicaoMax([i(0, 10), i(1, 2), i(3, 4), i(5, 6)]), 2);
  assert.equal(sobreposicaoMax([i(0, 10), i(1, 2), i(3, 9)], 2.5, 3.5), 2);
});
