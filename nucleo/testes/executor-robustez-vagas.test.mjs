// P04b: vagas partilhadas e agendamento entre executores (os ataques C4 exclusiva, C4 sensível, A1 três executores, C7 e C8 do v-01-r0 do Forge
// v1). As vagas e a trava órfã de um PID morto já estão em executor-vagas.test.mjs. Cada cenário tem a sua pasta de vagas (FORGE_VAGAS_DIR):
// as vagas da máquina ficam intactas. Durações em segundos. Corre em Windows e em Linux.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cadeia, correr, eventos, inicios, intervalos, k, limpaTudo, montar, pastaMotor, porFicheiro, sobreposicaoMax, umResultado, unidade, limpo } from './apoio/motor-robustez.mjs';

after(limpaTudo);

const fila = (n, ms, p = 'q') => Object.fromEntries(Array.from({ length: n }, (_, j) => [`${p}-${j}`, ms]));
const logs = (d) => (existsSync(pastaMotor(d)) ? readdirSync(pastaMotor(d)).filter((n) => n.endsWith('.log')).map((n) => readFileSync(join(pastaMotor(d), n), 'utf8')).join('\n') : '');

test('C4 exclusiva: durante uma unidade exclusiva não corre nenhuma outra na máquina (dois executores com as mesmas vagas) e o concorrentes_max dela é 1', limpo(async () => {
  const env = k.ambiente(), m = { paralelo: 3, vagas_globais: 3, carga_sensivel: 3, suites: [{ nome: 'sozinha', limite_s: 60, exclusiva: true }, { nome: 'outras', limite_s: 60 }] };
  const [a, b] = ['excl-a', 'excl-b'].map((n) => montar(n, m, { sozinha: 1000, ...fila(3, 1000, 'outras') }));
  const rs = await Promise.all([correr(a, env), correr(b, env)]);
  assert.deepEqual(rs.map((r) => r.rc), [0, 0], rs.map((r) => r.saida).join('\n'));
  const ints = [...intervalos(eventos(a), 'A'), ...intervalos(eventos(b), 'B')];
  assert.equal(ints.length, 8, 'faltam intervalos registados');
  for (const x of ints.filter((i) => i.f.startsWith('s/sozinha'))) {
    const cruza = ints.filter((o) => o !== x && o.ini < x.fim && o.fim > x.ini).map((o) => `${o.tag}:${o.f}`);
    assert.deepEqual(cruza, [], `a exclusiva ${x.tag}:${x.f} correu ao mesmo tempo que outras unidades`);
  }
  for (const d of [a, b]) assert.equal(porFicheiro(umResultado(d))['s/sozinha.test.mjs'].concorrentes_max, 1);
}));

test('A1 (e C4 sensível, classe EPERM): 3 executores com vagas_globais 3 e carga_sensivel 2: sem erro fatal, nunca mais de 3 abertas, e a sensível nunca com concorrentes_max ou sobreposição > 2', limpo(async () => {
  const env = k.ambiente(), base = { paralelo: 3, vagas_globais: 3, carga_sensivel: 2 };
  const a = montar('a1-sens', { ...base, suites: [{ nome: 'fina', limite_s: 60, sensivel_ao_tempo: true }, { nome: 'normal', limite_s: 60 }] }, { ...fila(2, 1500, 'fina'), ...fila(2, 200, 'normal') });
  const filas = [1, 2].map((n) => montar(`a1-fila${n}`, { ...base, suites: [{ nome: 'q', limite_s: 60 }] }, fila(12, 200)));
  const repos = [a, ...filas], rs = await Promise.all(repos.map((d) => correr(d, env)));
  const erros = [];
  rs.forEach((r, i) => { if (r.rc !== 0 || /EPERM|EBUSY|EACCES/.test(r.saida)) erros.push(`executor ${i}: ${r.rc}\n${r.saida.slice(-600)}`); });
  repos.forEach((d, i) => { if (/EPERM|EBUSY|EACCES|Error/.test(logs(d))) erros.push(`motor ${i}: ${logs(d).slice(-600)}`); });
  assert.deepEqual(erros, []);
  const ints = repos.flatMap((d, i) => intervalos(eventos(d), String(i)));
  assert.equal(ints.length, 4 + 24, 'faltam intervalos registados');
  assert.ok(sobreposicaoMax(ints) <= 3, `${sobreposicaoMax(ints)} unidades ao mesmo tempo com vagas_globais 3`);
  const falhas = [];
  for (const u of umResultado(a).unidades.filter((x) => x.suite === 'fina')) {
    const i = ints.find((x) => x.tag === '0' && x.f === u.ficheiro), durante = sobreposicaoMax(ints, i.ini, i.fim);
    if (durante > 2) falhas.push(`${u.ficheiro}: ${durante} unidades abertas durante ela`);
    if (u.concorrentes_max > 2 || u.concorrentes_max < durante) falhas.push(`${u.ficheiro}: concorrentes_max ${u.concorrentes_max} (sobreposição real ${durante})`);
  }
  assert.deepEqual(falhas, []);
}));

test('C7 sem inanição: uma unidade longa acaba, num executor com orcamento_s curto, enquanto a fila de outro executor ocupa as vagas', limpo(async () => {
  const env = k.ambiente(), vagas = { paralelo: 2, vagas_globais: 2, carga_sensivel: 2 };
  const a = montar('c7a', { ...vagas, orcamento_s: 2, suites: [{ nome: 'longa', limite_s: 480 }, { nome: 'curta', limite_s: 60 }] }, { longa: 4000, ...fila(2, 300, 'curta') });
  const b = montar('c7b', { ...vagas, orcamento_s: 2, suites: [{ nome: 'fila', limite_s: 60 }] }, fila(6, 1500, 'fila'));
  // sem relógio (R7, 08/12): as cadeias tinham 12 chamadas e A tinha 4 s + espera + 20 s, mas sob carga cada --continuar levava 3–9 s para um
  // orçamento de 2 s e o motor deixava as vagas livres 2–7 s entre unidades (arranque do node); a folga desceu a 0,6 s em 15 corridas sem que A
  // esperasse pela fila de B (A acabou antes de B nas 12 medidas). As cadeias passam a ter prazo (120 s) e o limite de tempo passa ao que ele
  // guardava: a longa corre uma só vez, até ao fim (um início e um fim: nunca morta pelo orçamento e relançada), e fica pass
  const { cadeiaAte } = await import('./apoio/motor-robustez.mjs');
  const B = correr(b, env).then(async (r) => (r.rc === 3 ? (await cadeiaAte(b, env)).cod : [r.rc]));
  const r1 = await correr(a, env), A = r1.rc === 3 ? await cadeiaAte(a, env) : { cod: [r1.rc], vistos: [] };
  assert.equal(A.cod.at(-1), 0, `a cadeia de A não acabou em 120 s: 1.ª ${r1.rc}@${r1.ms}ms, depois ${A.vistos}`);
  const longa = porFicheiro(umResultado(a))['s/longa.test.mjs'], evs = eventos(a).filter((e) => e.f === 's/longa.test.mjs').map((e) => `${e.ev}@${e.pid}`);
  assert.equal(longa.estado, 'pass');
  assert.equal(evs.length, 2, `a longa não correu uma só vez até ao fim: ${evs}`);
  assert.deepEqual(evs.map((e) => e.split('@')[0]), ['inicio', 'fim'], `a longa não correu uma só vez até ao fim: ${evs}`);
  assert.equal((await B).at(-1), 0, 'a fila do outro executor não acabou');
}));

test('C8 a chamada não mata: com orcamento_s 1 a chamada sai com 3 com as unidades presas, e depois de soltas acabam todas em pass, sem limite e cada uma uma só vez', limpo(async () => {
  // sem relógio (R7, 08/12): as unidades dormiam 4 s e a 1.ª chamada tinha 11 s; sob carga a chamada levou até 7,2 s e, em 8 de 15 corridas,
  // saiu antes de alguma unidade arrancar (não havia nada vivo para a chamada matar). As unidades ficam presas até o teste as soltar
  // (.forge/sonda/solta-c8, no máximo 120 s): a 1.ª chamada sai com 3, as 4 arrancam, uma 2.ª chamada sai com 3 com as 4 presas (sem fim), e
  // só depois de soltas acabam todas em pass, uma vez cada. Sair com 3 com as unidades presas prova que a chamada não espera por elas
  const { cadeiaAte, esperaAte } = await import('./apoio/motor-robustez.mjs'), { mkdirSync, writeFileSync } = await import('node:fs');
  const d = montar('c8', { paralelo: 4, orcamento_s: 1, suites: [{ nome: 'q', limite_s: 480 }] },
    Object.fromEntries(Array.from({ length: 4 }, (_, j) => [`q-${j}`, { ms: 120000, solta: 'solta-c8' }]))), env = k.ambiente();
  const r1 = await correr(d, env);
  assert.equal(r1.rc, 3, r1.saida);
  const vistos = () => JSON.stringify(eventos(d).map((e) => `${e.f.slice(2, 5)}:${e.ev}`));
  assert.ok(await esperaAte(() => inicios(d).length === 4, 90000), `as 4 unidades não arrancaram em 90 s: ${vistos()}`);
  const r2 = await correr(d, env, ['--todas', '--continuar']);
  assert.equal(r2.rc, 3, `a 2.ª chamada, com as 4 unidades presas, devia sair com 3 (${r2.ms} ms): ${r2.saida}`);
  assert.equal(eventos(d).filter((e) => e.ev === 'fim').length, 0, `uma unidade acabou antes de ser solta: ${vistos()}`);
  mkdirSync(join(d, '.forge', 'sonda'), { recursive: true });
  writeFileSync(join(d, '.forge', 'sonda', 'solta-c8'), '');
  const { cod, vistos: chamadas } = await cadeiaAte(d, env);
  assert.equal(cod.at(-1), 0, `a cadeia não acabou em 120 s: ${chamadas}; ${vistos()}`);
  const res = umResultado(d);
  assert.deepEqual(res.unidades.map((u) => u.estado), ['pass', 'pass', 'pass', 'pass']);
  for (const u of res.unidades) assert.equal(inicios(d, u.ficheiro).length, 1, `${u.ficheiro} correu mais de uma vez`);
}));

// uma unidade que, depois de marcar o início, espera (prazo `prazo` ms) pelo início da `outra` antes de dormir `ms`: quando o executor as lança
// juntas, ficam abertas ao mesmo tempo por mais tarde que a segunda seja lançada ou arranque; se ele as pusesse em fila, a primeira desiste ao fim
// do prazo, acaba e as duas nunca se cruzam. A barreira entra por substituição no corpo de unidade(): se esse corpo mudar, falha aqui, não em silêncio
function unidadeJunta(rel, outra, ms, prazo = 40000) {
  const base = unidade(rel, ms), txt = base.replace("test('dorme', async () => { marca('inicio');", `const viu = () => { try { return readFileSync('.forge/sonda/eventos.jsonl', 'utf8').split('\\n').some((l) => l.includes('"f":${JSON.stringify(outra)},"ev":"inicio"')); } catch { return false; } };
test('dorme', async () => { marca('inicio'); for (const fim = Date.now() + ${prazo}; !viu() && Date.now() < fim; ) await new Promise((r) => setTimeout(r, 50));`);
  assert.notEqual(txt, base, 'o corpo de unidade() (apoio/motor-robustez.mjs) mudou: a barreira de unidadeJunta não entrou');
  return txt;
}

test('faixa sensível por ficheiro: sensivel_ao_tempo com uma lista de ficheiros prende a carga só enquanto esses correm; os outros da suíte correm juntos', limpo(async () => {
  // as não marcadas (q-c, q-d) esperam uma pela outra (unidadeJunta): sob carga, o arranque de um node atrasava-se mais do que os 1,5 s da outra e
  // as duas, lançadas juntas, não chegavam a cruzar-se (1 em 10 com a suíte em paralelo, 08/12)
  const junta = (n, o) => unidadeJunta(`s/${n}.test.mjs`, `s/${o}.test.mjs`, 1500);
  const d = montar('sensivel-ficheiro', { paralelo: 4, vagas_globais: 4, carga_sensivel: 1, suites: [{ nome: 'q', limite_s: 60, sensivel_ao_tempo: ['s/q-a.test.mjs', 's/q-b.test.mjs'] }] },
    { 'q-a': 1500, 'q-b': 1500 }, { 's/q-c.test.mjs': junta('q-c', 'q-d'), 's/q-d.test.mjs': junta('q-d', 'q-c') });
  const r = await correr(d, k.ambiente());
  assert.equal(r.rc, 0, r.saida);
  const ints = intervalos(eventos(d)), por = (f) => ints.find((i) => i.f === `s/${f}.test.mjs`), visto = JSON.stringify(ints);
  assert.equal(ints.length, 4, `faltam intervalos: ${visto}`);
  assert.ok(sobreposicaoMax([por('q-c'), por('q-d')]) >= 2, `as unidades não marcadas deviam correr juntas: ${visto}`);
  for (const f of ['q-a', 'q-b']) assert.equal(sobreposicaoMax(ints, por(f).ini, por(f).fim), 1, `${f} (sensível) correu com outras unidades: ${visto}`);
  assert.equal(porFicheiro(umResultado(d))['s/q-a.test.mjs'].concorrentes_max, 1);
}));
