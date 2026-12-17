// (o C3-orçamento corre no passo série, executor-orcamento.serial.mjs: decisão (f) do construtor, com o motivo medido no cabeçalho de lá)
// P04b: a morte do motor do executor e a retoma (os ataques C3-continuar, C3-orçamento, C9, C9-a, C9-b e A2–A4 do v-01-r0 do Forge v1), com a
// falha INJETADA: a árvore do PID lido de .forge/motor/*.json morta a meio, o ficheiro do motor forjado (PID morto ou reutilizado, batimento e
// nonce), FORGE_TESTE_MORTE_MOTOR e FORGE_TESTE_ATRASO_FINAL_MS. Durações em segundos (o v1 levava 60–480 s por ataque). Corre em Windows e em
// Linux: em Linux as unidades correm num grupo próprio e não morrem com a árvore do motor (desde o P04c o lançador de cada uma mata-a em ≤ 5 s e o
// motor seguinte recolhe as órfãs: executor-orfas.test.mjs); os oráculos só exigem o que vale nos dois sistemas (a unidade sem estado final volta a
// correr, a pass nunca).
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// o `test` do apoio: cada teste mata no finally os motores que lançou e ainda vivem (R6; com prova de identidade, ver mataMotoresDe)
import { FINAIS, cadeia, cadeiaAte, correr, esperaAte, estados, inicios, k, limpaTudo, mataMotor, montar, motores, pastaMotor, pastaResultados, porFicheiro, resultados, limpo, umResultado, validaResultado } from './apoio/motor-robustez.mjs';

after(limpaTudo);

const env = () => k.ambiente();
const fila = (n, ms) => Object.fromEntries(Array.from({ length: n }, (_, j) => [`q-${j}`, ms]));

test('C9: matar a árvore do motor a meio relança só as unidades sem estado final (pelo PID e pelo início), noutro motor', limpo(async () => {
  // q-3 e q-4 só acabam quando o teste as solta (.forge/sonda/solta-q-N): o motor morre com elas a meio por construção, nunca por uma corrida
  // contra os 4 s delas (sob carga as esperas de antes da morte podiam comê-los: o motor acabava e o mataMotor já não tinha motor vivo); as
  // relançadas encontram-nas soltas. Prazos generosos com o último estado visto, e a cadeia até sair de 3 com prazo (as 20 chamadas fixas eram
  // um orçamento de tempo)
  const d = montar('c9', { paralelo: 2, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 600 }] },
    { 'q-1': 600, 'q-2': 600, 'q-3': { ms: 300000, solta: 'solta-q-3' }, 'q-4': { ms: 300000, solta: 'solta-q-4' } }), e = env();
  assert.equal((await correr(d, e)).rc, 3);
  let visto = 'nada lido';
  assert.ok(await esperaAte(() => { visto = `arrancadas ${inicios(d).map((x) => x.f)}`; return inicios(d).length === 4; }, 90000), `as unidades 3 e 4 não arrancaram em 90 s (${visto})`);
  assert.ok(await esperaAte(() => { const s = estados(umResultado(d)); visto = JSON.stringify(s); return Object.values(s).filter((x) => x === 'pass').length === 2; }, 90000), `q-1 e q-2 não acabaram em 90 s (${visto})`);
  const motor = await mataMotor(d), morto = Date.now(), antes = porFicheiro(umResultado(d));
  for (const f of ['q-3', 'q-4']) writeFileSync(join(d, '.forge', 'sonda', `solta-${f}`), '');
  const { cod, vistos } = await cadeiaAte(d, e);
  assert.equal(cod.at(-1), 0, `a cadeia não acabou em 120 s: ${vistos}`);
  const depois = porFicheiro(umResultado(d));
  for (const [f, u] of Object.entries(antes)) {
    assert.equal(depois[f].estado, 'pass', f);
    if (u.estado === 'pass') {
      assert.deepEqual({ pid: depois[f].pid, inicio: depois[f].inicio, n: inicios(d, f).length }, { pid: u.pid, inicio: u.inicio, n: 1 }, `${f}: voltou a correr`);
    } else assert.ok(depois[f].pid !== u.pid && Date.parse(depois[f].inicio) >= morto, `${f} (${u.estado} antes da morte) não foi relançada`);
  }
  assert.notEqual(motores(d)[0].pid, motor.pid, 'o motor relançado tem de ter outro PID');
}));

// C9-a (determinístico): corre-se a fila até ao fim e forja-se o que a morte do motor deixa: o ficheiro do motor sem `fim` com um PID morto, o
// batimento de agora e uma unidade com o estado, o nonce_motor e o fim indicados. Um --continuar decide.
const pidMorto = () => spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
async function cenarioMorte({ nome, estado, nonce = 'dele', deslocamento = 1000 }) {
  const d = montar(`c9a-${nome}`, { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, { 'q-1': 200, 'q-2': 200 }), e = env();
  assert.equal((await correr(d, e)).rc, 0);
  const [mot] = motores(d), mf = join(pastaMotor(d), mot.nome), t = Date.now(), nonceMorto = 'a1'.repeat(8);
  writeFileSync(mf, JSON.stringify({ ...mot, nome: undefined, fim: undefined, pid: pidMorto(), nonce: nonceMorto }));
  writeFileSync(`${mf}.bat`, JSON.stringify({ pid: 1, nonce: nonceMorto, t }));
  const [{ nome: nr, dados: r }] = resultados(d), u = porFicheiro(r);
  Object.assign(u['s/q-1.test.mjs'], { estado, nonce_motor: nonce === 'dele' ? nonceMorto : nonce, fim: new Date(t - deslocamento).toISOString() });
  Object.assign(u['s/q-2.test.mjs'], { estado: 'pass', nonce_motor: nonceMorto, fim: new Date(t - 500).toISOString() });
  writeFileSync(join(pastaResultados(d), nr), JSON.stringify(r, null, 2));
  const cod = await cadeia(d, e, 4);
  return { cod, estados: estados(umResultado(d)), corridas: (f) => inicios(d, `s/${f}.test.mjs`).length };
}
describe('C9-a: o fail ou limite de arrasto da morte do motor', { concurrency: true }, () => {
  for (const estado of ['fail', 'limite']) {
    test(`(${estado}) do motor morto, acabado nos 5 s antes do último batimento, volta a correr e a cadeia acaba em 0; a pass não volta`, limpo(async () => {
      const c = await cenarioMorte({ nome: estado, estado });
      assert.equal(c.cod.at(-1), 0, `cadeia: ${c.cod}`);
      assert.deepEqual(c.estados, { 's/q-1.test.mjs': 'pass', 's/q-2.test.mjs': 'pass' });
      assert.equal(c.corridas('q-1'), 2, 'a unidade de arrasto devia ter voltado a correr');
      assert.equal(c.corridas('q-2'), 1, 'a pass não pode voltar a correr');
    }));
  }
  test('um fail com o fim mais de 5 s antes do último batimento continua final (a cadeia acaba em 1, sem o relançar)', limpo(async () => {
    const c = await cenarioMorte({ nome: 'antiga', estado: 'fail', deslocamento: 6000 });
    assert.equal(c.cod.at(-1), 1, `cadeia: ${c.cod}`);
    assert.equal(c.estados['s/q-1.test.mjs'], 'fail');
    assert.equal(c.corridas('q-1'), 1, 'um fail antigo não pode voltar a correr');
  }));
  test('um fail com o nonce de outro motor continua final', limpo(async () => {
    const c = await cenarioMorte({ nome: 'outro', estado: 'fail', nonce: 'b2'.repeat(8) });
    assert.equal(c.cod.at(-1), 1, `cadeia: ${c.cod}`);
    assert.equal(c.estados['s/q-1.test.mjs'], 'fail');
    assert.equal(c.corridas('q-1'), 1);
  }));
});

test('C9-b e A4: matar a árvore do motor a meio da fila em 4 repositórios ao mesmo tempo (a máquina carregada): cada cadeia acaba em 0, sem arrasto final e sem rearrancar as pass', limpo(async () => {
  // como no C9: q-3 e q-4 presas até o teste as soltar depois da morte (não 5 s contra as esperas de antes dela) e a cadeia até sair de 3 com prazo
  const falhas = await Promise.all([0, 1, 2, 3].map(async (rep) => {
    const d = montar(`c9b-${rep}`, { paralelo: 2, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 600 }] },
      { 'q-1': 500, 'q-2': 500, 'q-3': { ms: 300000, solta: 'solta-q-3' }, 'q-4': { ms: 300000, solta: 'solta-q-4' } }), e = env();
    if ((await correr(d, e)).rc !== 3) return `#${rep}: a 1.ª chamada não saiu com 3`;
    if (!(await esperaAte(() => inicios(d).length === 4, 90000))) return `#${rep}: as unidades 3 e 4 não arrancaram em 90 s (arrancadas ${inicios(d).map((x) => x.f)})`;
    await mataMotor(d);
    const antes = porFicheiro(umResultado(d));
    for (const f of ['q-3', 'q-4']) writeFileSync(join(d, '.forge', 'sonda', `solta-${f}`), '');
    const { cod, vistos } = await cadeiaAte(d, e), res = umResultado(d);
    const mas = res.unidades.filter((u) => u.estado !== 'pass').map((u) => `${u.ficheiro}=${u.estado}`);
    const repetidas = Object.values(antes).filter((u) => u.estado === 'pass' && inicios(d, u.ficheiro).length !== 1).map((u) => u.ficheiro);
    return cod.at(-1) === 0 && !mas.length && !repetidas.length ? null : `#${rep}: cadeia ${vistos}; não pass ${mas}; pass que voltaram a correr ${repetidas}`;
  }));
  assert.deepEqual(falhas.filter(Boolean), []);
}));

// A2a: a fila tem uma unidade longa (arranca primeiro: o maior limite_s) e 6 curtas; o motor morre com a longa a meio
const a2 = (nome, longa = 7000) => montar(nome, { paralelo: 2, orcamento_s: 1, suites: [{ nome: 'longa', limite_s: 120 }, { nome: 'q', limite_s: 60 }] }, { longa, ...fila(6, 500) });
function confereRetoma(d, antes, morto) {
  const res = umResultado(d);
  assert.deepEqual(validaResultado(res, { raiz: d }), []);
  assert.deepEqual(res.unidades.map((u) => u.ficheiro).sort(), ['s/longa.test.mjs', ...Object.keys(fila(6)).map((n) => `s/${n}.test.mjs`)].sort(), 'unidades duplicadas ou perdidas');
  for (const u of res.unidades) {
    assert.equal(u.estado, 'pass', u.ficheiro);
    const a = antes[u.ficheiro];
    if (a?.estado === 'pass') assert.deepEqual({ pid: u.pid, inicio: u.inicio, n: inicios(d, u.ficheiro).length }, { pid: a.pid, inicio: a.inicio, n: 1 }, `${u.ficheiro}: voltou a correr`);
    else {
      assert.ok(Date.parse(u.inicio) >= morto && u.pid !== a?.pid, `${u.ficheiro} (${a?.estado ?? 'sem linha'} antes da morte) não foi relançada`);
      assert.ok(inicios(d, u.ficheiro).some((i) => i.ppid === u.pid && i.t >= morto), `${u.ficheiro}: o resultado não é o da corrida relançada`);
    }
  }
}
test('A2a: matar o motor a meio da unidade longa: a retoma não duplica nem perde unidades e só relança as sem estado final', limpo(async () => {
  // a longa só acaba quando o teste a solta (.forge/sonda/solta-longa): o motor morre com ela a meio por construção, nunca por uma corrida contra
  // os 7 s dela (sob carga a longa acabava antes de 3 curtas arrancarem: «a longa não estava a meio», actual 'pass'); a relançada já a encontra solta
  const d = a2('a2a', { ms: 120000, solta: 'solta-longa' }), e = env();
  assert.equal((await correr(d, e)).rc, 3);
  let visto = 'nada lido';
  const meio = () => {
    try {
      const curtas = inicios(d).filter((i) => i.f.startsWith('s/q-')).length, longa = porFicheiro(umResultado(d))['s/longa.test.mjs']?.estado;
      visto = `${curtas} curtas arrancadas, a longa ${longa}`;
      return curtas >= 3 && longa === 'em_curso';
    } catch (err) { visto = `erro a ler: ${err.message}`; return false; }
  };
  assert.ok(await esperaAte(meio, 90000), `esperava >= 3 curtas arrancadas com a longa em_curso; o último estado visto: ${visto}`);
  await mataMotor(d);
  writeFileSync(join(d, '.forge', 'sonda', 'solta-longa'), '');
  const morto = Date.now(), antes = porFicheiro(umResultado(d)), { cod, vistos } = await cadeiaAte(d, e);
  assert.equal(cod.at(-1), 0, `a cadeia não acabou em 120 s: ${vistos}`);
  confereRetoma(d, antes, morto);
}));

test('A2c: um fail de arrasto gravado antes da morte do motor (o corredor da longa morre primeiro) não é final: a retoma relança-a', limpo(async () => {
  const d = a2('a2c'), e = env();
  assert.equal((await correr(d, e)).rc, 3);
  assert.ok(await esperaAte(() => inicios(d, 's/longa.test.mjs').length === 1, 30000), 'a longa não arrancou');
  k.mataArvore(inicios(d, 's/longa.test.mjs')[0].pid); // o processo do ficheiro da longa (lançado pela unidade deste teste)
  assert.ok(await esperaAte(() => porFicheiro(umResultado(d))['s/longa.test.mjs']?.estado === 'fail', 15000, 10), 'o motor não gravou o fail da longa');
  await mataMotor(d);
  const morto = Date.now(), antes = porFicheiro(umResultado(d));
  assert.equal(antes['s/longa.test.mjs'].estado, 'fail', 'o cenário não se formou');
  const cod = await cadeia(d, e, 20);
  assert.equal(cod.at(-1), 0, `a cadeia não acabou: ${cod}`);
  confereRetoma(d, antes, morto);
}));

test('A2b: depois de um reinício o PID gravado do motor morto é de outro processo: a cadeia --continuar relança o resto e não toca nesse processo', limpo(async () => {
  const d = montar('a2b', { paralelo: 1, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 60 }] }, fila(4, 800)), e = env();
  assert.equal((await correr(d, e)).rc, 3);
  const motor = await mataMotor(d);
  const isca = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore', windowsHide: true });
  try {
    const f = join(pastaMotor(d), motor.nome);
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), pid: isca.pid }));
    // até a cadeia sair de 3, com um prazo generoso: as 4 chamadas de antes eram um orçamento de tempo (sob carga as 4 unidades por relançar
    // precisavam de todas e a 4.ª era a que saía 0; uma vez 3,3,3,3). Um executor que tome a isca pelo motor sai 3 para sempre e esgota o prazo
    const { cod, vistos } = await cadeiaAte(d, e);
    assert.equal(cod.at(-1), 0, `a cadeia não relançou o resto em 120 s: ${vistos} (o executor tomou o PID ${isca.pid}, de outro processo, pelo motor?)`);
    assert.ok(k.vivo(isca.pid) && isca.exitCode === null, 'o processo com o PID gravado foi morto');
    assert.deepEqual(Object.values(estados(umResultado(d))), ['pass', 'pass', 'pass', 'pass']);
  } finally { isca.kill(); }
}));

test('A3a: motor morto numa árvore limpa e um ficheiro seguido alterado: o --continuar corre tudo de novo noutro ficheiro e não toca no da árvore limpa', limpo(async () => {
  // as unidades só acabam quando o teste as solta (.forge/sonda/solta-q-N): o motor morre com uma pass e as outras presas por construção, nunca
  // por uma corrida contra as 3 × 700 ms que faltavam. Antes, o umResultado na condição atirava sem o ficheiro de resultados (1 em 20 sob carga),
  // o prazo era de 20 s sem mensagem e a cadeia de 20 chamadas era um orçamento de tempo
  const d = montar('a3a', { paralelo: 1, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 600 }] },
    Object.fromEntries(Array.from({ length: 4 }, (_, j) => [`q-${j}`, { ms: 300000, solta: `solta-q-${j}` }]))), e = env();
  const solta = (f) => writeFileSync(join(d, '.forge', 'sonda', `solta-${f.slice(2, -9)}`), '');
  assert.equal((await correr(d, e)).rc, 3);
  let visto = 'nada lido', primeira;
  assert.ok(await esperaAte(() => (primeira = inicios(d)[0]?.f), 90000), 'nenhuma unidade arrancou em 90 s');
  solta(primeira);
  const pass = () => { const s = estados(umResultado(d)); visto = JSON.stringify(s); return s[primeira] === 'pass'; };
  assert.ok(await esperaAte(pass, 90000), `${primeira} solta não ficou pass em 90 s; o último estado visto: ${visto}`);
  await mataMotor(d);
  for (let j = 0; j < 4; j++) solta(`s/q-${j}.test.mjs`);
  const [limpo] = resultados(d), bytes = readFileSync(join(pastaResultados(d), limpo.nome), 'utf8');
  const feitasLimpa = limpo.dados.unidades.filter((u) => u.estado === 'pass').map((u) => u.ficheiro);
  appendFileSync(join(d, 's/q-3.test.mjs'), '// sujo\n');
  const { cod, vistos } = await cadeiaAte(d, e);
  assert.equal(cod.at(-1), 0, `a cadeia não acabou em 120 s: ${vistos}`);
  const sujo = resultados(d).find((x) => x.nome !== limpo.nome);
  assert.ok(sujo && /^suja:/.test(sujo.dados.arvore), 'sem ficheiro novo da árvore suja');
  for (const f of feitasLimpa) assert.equal(inicios(d, f).length, 2, `${f}: o resultado da árvore limpa foi reutilizado na suja`);
  assert.equal(readFileSync(join(pastaResultados(d), limpo.nome), 'utf8'), bytes, 'o ficheiro da árvore limpa foi reescrito');
}));

test('motor morto entre a última unidade final e o último escreve (FORGE_TESTE_ATRASO_FINAL_MS): o --continuar fecha o resultado como completo sem correr nada', limpo(async () => {
  // a janela (o atraso do motor depois da última unidade final) passa de 20 s a 120 s: sob carga ver as duas pass e matar o motor levou até
  // 3,4 s; com 120 s o teste mata-o lá dentro por mais que a carga o atrase (o motor morre sempre, o atraso não custa tempo ao teste). Os 30 s
  // para as unidades passam a um prazo generoso, com o último estado visto
  const d = montar('atraso', { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, fila(2, 200)), e = k.ambiente({ FORGE_TESTE_ATRASO_FINAL_MS: '120000' });
  const chamada = k.lancaExecutor(d, e);
  // decisão (a) do construtor (R6): uma falha antes do kill nunca deixa o motor vivo os 120 s da janela (sem batimento, o limpaTudo não o
  // apanhava): o `test` do apoio mata-o no finally pelo PID que este teste lançou (provado pela linha de comando) e aqui mata-se a chamada
  try {
    let visto = 'nada lido';
    const duasPass = () => {
      try { const s = Object.values(estados(umResultado(d))); visto = `estados ${s}`; return s.filter((x) => x === 'pass').length === 2; } catch (err) { visto = `erro a ler: ${err.message}`; return false; }
    };
    assert.ok(await esperaAte(duasPass, 120000), `as unidades não acabaram em 120 s; o último estado visto: ${visto}`);
    await mataMotor(d);
    await chamada.fim;
  } finally { if (chamada.exitCode === null) chamada.kill(); }
  assert.equal(umResultado(d).completo, false, 'o cenário não se formou: o motor chegou ao último escreve');
  const r = await correr(d, env(), ['--todas', '--continuar']);
  assert.equal(r.rc, 0, r.saida);
  const res = umResultado(d);
  assert.equal(res.completo, true);
  assert.deepEqual(validaResultado(res, { raiz: d }), []);
  for (const f of ['s/q-0.test.mjs', 's/q-1.test.mjs']) assert.equal(inicios(d, f).length, 1, `${f} voltou a correr`);
}));

test('motor que morre com um erro não apanhado (FORGE_TESTE_MORTE_MOTOR=1): saída 3 com o motivo gravado, à 2.ª morte sem progresso sai 1 em vez de repetir, e uma corrida nova acaba verde', limpo(async () => {
  const d = montar('morte', { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, fila(2, 200));
  const morre = k.ambiente({ FORGE_TESTE_MORTE_MOTOR: '1' }), cod = [];
  for (const args of [['--todas'], ['--todas', '--continuar'], ['--todas', '--continuar']]) cod.push((await correr(d, morre, args)).rc);
  assert.deepEqual(cod, [3, 3, 1]);
  assert.match(umResultado(d).motor_morreu ?? '', /morte forçada pelo teste/);
  assert.equal((await correr(d, env(), ['--todas'])).rc, 0);
  assert.deepEqual(Object.values(estados(umResultado(d))), ['pass', 'pass']);
}));

// T10 (ataques antes do código): erro de arrasto na morte do motor reabre no --continuar; erro genuíno não reabre
test('T10-E1: um erro de arrasto gravado antes da morte do motor (a unidade da longa morre primeiro, sem resumo TAP) não é final: a retoma relança-a', limpo(async () => {
  // a longa e q-5 só acabam quando soltas (.forge/sonda/solta-*): evita corrida antes de matar a unidade e garante que o motor ainda vive até mataMotor(d);
  // depois da morte do motor, soltam-se ambas para a retoma terminar depressa
  const d = montar('t10-e1', { paralelo: 2, orcamento_s: 1, suites: [{ nome: 'longa', limite_s: 120 }, { nome: 'q', limite_s: 60 }] },
    { longa: { ms: 120000, solta: 'solta-longa' }, ...fila(5, 500), 'q-5': { ms: 120000, solta: 'solta-q-5' } }), e = env();
  assert.equal((await correr(d, e)).rc, 3);
  let evLonga;
  assert.ok(await esperaAte(() => (evLonga = inicios(d, 's/longa.test.mjs')[0]), 30000), 'a longa não arrancou');
  const alvo = porFicheiro(umResultado(d))['s/longa.test.mjs']?.pid ?? evLonga.ppid;
  k.mataArvore(alvo); // mata a própria unidade (node --test e filhos no Windows; processo do comando em POSIX), deixando-a sem resumo TAP (# pass / # fail)
  assert.ok(await esperaAte(() => porFicheiro(umResultado(d))['s/longa.test.mjs']?.estado === 'erro', 15000, 10), 'o motor não gravou o erro da longa');
  await mataMotor(d);
  writeFileSync(join(d, '.forge', 'sonda', 'solta-longa'), '');
  writeFileSync(join(d, '.forge', 'sonda', 'solta-q-5'), '');
  const morto = Date.now(), antes = porFicheiro(umResultado(d));
  assert.equal(antes['s/longa.test.mjs'].estado, 'erro', 'o cenário não se formou');
  const { cod, vistos } = await cadeiaAte(d, e);
  assert.equal(cod.at(-1), 0, `a cadeia não acabou em 120 s: ${vistos}`);
  confereRetoma(d, antes, morto);
}));

describe('T10-E2: controlo de erro genuíno (não reabre no --continuar)', { concurrency: true }, () => {
  test('um erro com o fim mais de 5 s antes do último batimento continua final (a cadeia acaba em 1, sem o relançar)', limpo(async () => {
    const c = await cenarioMorte({ nome: 't10-erro-antigo', estado: 'erro', deslocamento: 6000 });
    assert.equal(c.cod.at(-1), 1, `cadeia: ${c.cod}`);
    assert.equal(c.estados['s/q-1.test.mjs'], 'erro');
    assert.equal(c.corridas('q-1'), 1, 'um erro antigo não pode voltar a correr');
  }));
  test('um erro com o nonce de outro motor continua final', limpo(async () => {
    const c = await cenarioMorte({ nome: 't10-erro-outro', estado: 'erro', nonce: 'b2'.repeat(8) });
    assert.equal(c.cod.at(-1), 1, `cadeia: ${c.cod}`);
    assert.equal(c.estados['s/q-1.test.mjs'], 'erro');
    assert.equal(c.corridas('q-1'), 1);
  }));
  test('um erro genuíno de um motor que terminou normalmente continua final no --continuar', limpo(async () => {
    const mataUnidade = "import { appendFileSync, mkdirSync } from 'node:fs';\nmkdirSync('.forge/sonda', { recursive: true });\nappendFileSync('.forge/sonda/eventos.jsonl', JSON.stringify({ f: 's/q-1.test.mjs', ev: 'inicio', t: Date.now(), pid: process.pid, ppid: process.ppid }) + '\\n');\nprocess.kill(process.ppid, 'SIGKILL');\n";
    const d = montar('t10-e2-normal', { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, { 'q-2': 200 }, { 's/q-1.test.mjs': mataUnidade }), e = env();
    assert.equal((await correr(d, e)).rc, 1);
    assert.ok(motores(d)[0]?.fim, 'o motor devia ter terminado normalmente com fim gravado');
    assert.equal((await correr(d, e, ['--todas', '--continuar'])).rc, 1);
    assert.deepEqual(estados(umResultado(d)), { 's/q-1.test.mjs': 'erro', 's/q-2.test.mjs': 'pass' });
    assert.equal(inicios(d, 's/q-1.test.mjs').length, 1, 'um erro de motor terminado não pode voltar a correr');
    assert.equal(inicios(d, 's/q-2.test.mjs').length, 1);
  }));
});

test('T10: erro de arrasto com u.fim numérico (ms) e completo: false reabre antes de reconciliar e passa no --continuar', limpo(async () => {
  const d = montar('t10-fim-num', { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] }, { 'q-1': 200, 'q-2': 200 }), e = env();
  assert.equal((await correr(d, e)).rc, 0);
  const [mot] = motores(d), mf = join(pastaMotor(d), mot.nome), t = Date.now(), nonceMorto = 'c3'.repeat(8);
  writeFileSync(mf, JSON.stringify({ ...mot, nome: undefined, fim: undefined, pid: pidMorto(), nonce: nonceMorto }));
  writeFileSync(`${mf}.bat`, JSON.stringify({ pid: 1, nonce: nonceMorto, t }));
  const [{ nome: nr, dados: r }] = resultados(d), u = porFicheiro(r);
  Object.assign(u['s/q-1.test.mjs'], { estado: 'erro', nonce_motor: nonceMorto, fim: t - 1000 });
  Object.assign(u['s/q-2.test.mjs'], { estado: 'pass', nonce_motor: nonceMorto, fim: t - 500 });
  writeFileSync(join(pastaResultados(d), nr), JSON.stringify({ ...r, completo: false }, null, 2));
  const cod = await cadeia(d, e, 4);
  assert.equal(cod.at(-1), 0, `cadeia: ${cod}`);
  assert.deepEqual(estados(umResultado(d)), { 's/q-1.test.mjs': 'pass', 's/q-2.test.mjs': 'pass' });
  assert.equal(inicios(d, 's/q-1.test.mjs').length, 2);
  assert.equal(inicios(d, 's/q-2.test.mjs').length, 1);
}));
