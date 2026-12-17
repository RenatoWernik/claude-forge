// #452: a regra do flaky (passou só na repetição → issue `flaky`; falhou sempre → continua vermelho) vale no pytest da suíte REAL, sem variável a ligar,
// e o resumo da suíte diz «flaky conhecido (#N)» quando a issue já estava aberta. Só pytest e `gh` falsos, num repositório sintético (nenhum contentor).
// Casos de origem: test_acoes_fila (30/11, falhou na suíte do C4 e passou 3× isolado) e #444.
// T6 (regra única dos intermitentes; achado A2 da revisão de 13/12, que cita o «critério 2, 1.ª corrida» deste ficheiro): «passou só na repetição» quer
// agora dizer «passou quando o bloco inteiro voltou a correr»; passar sozinho, pelo node id, já não absolve. Os planos em lista modelavam a repetição
// como uma corrida só pelo node id (`{ passam: 1 }`) e não distinguiam as duas coisas: os casos que os usavam passaram ao plano por modo
// ({ testes, bloco, isolado }), com as mesmas afirmações.
import '../../../../nucleo/testes/ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import test from 'node:test';
import assert from 'node:assert/strict';
import * as k from './apoio-k.mjs';

const OPCOES = ['--tb=short', '-p', 'no:cacheprovider', '--junitxml=.forge/relatorios/backend-01.xml', '-n', '2'];
const T1 = 'tests/test_ritmo.py::test_t1', T2 = 'tests/test_ritmo.py::test_t2';
const falha = (falham, erro) => ({ falham, passam: 9, ...(erro ? { erro } : {}) });
// o plano por modo do corredor falso (T6): no bloco correm sempre os mesmos 10 testes; `bloco` = um passo por corrida do bloco inteiro, `isolado` = um
// passo por corrida só com node ids (o último passo de cada um repete-se)
const TESTES = [T1, T2, ...Array.from({ length: 8 }, (_, i) => `tests/test_ok.py::test_ok_${i}`)];
const VERDE = {}, falhaB = (ids, erro) => ({ falham: ids, ...(erro ? { erro } : {}) });
const plano = (bloco, isolado = [VERDE]) => ({ testes: TESTES, bloco, isolado });
const UMA_VEZ = () => plano([falhaB([T1]), VERDE]); // o t1 falha na 1.ª corrida do bloco e passa quando o bloco volta a correr

// o executor da suíte real: sem FORGE_MODO_LOTE nem FORGE_REPETIR (é o ambiente do suite-completa.ps1), salvo o que o caso pedir
async function corre(plano, { existentes = [], extra = {}, falhar = null } = {}) {
  const raiz = k.repo('p452', {
    'forge/suites.json': k.manifesto([{ nome: 'backend-01', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 120,
      comando: ['node', k.FALSO('pytest-falso.mjs'), ...OPCOES] }]),
    'forge/mapa-suites.json': k.MAPA,
    'backend/tests/test_ritmo.py': 'def test_t1():\n    pass\n',
  });
  const f = k.join(k.pasta('p452-plano'), 'plano.json');
  k.writeFileSync(f, JSON.stringify(plano));
  const gh = k.ghFalso({ existentes, falhar });
  const tmp = k.pasta('p452-tmp');
  const env = k.ambiente(gh, { FAKE_PYTEST_PLANO: f, [k.VAR.vagasDir]: k.pasta('p452-vagas'), TEMP: tmp, TMP: tmp, ...extra });
  const { rc, saida } = await k.correExecutor(raiz, env);
  return { rc, saida, gh, chamadas: k.lerJsonl(`${f}.chamadas.jsonl`) };
}
const issueAberta = (n, id, state = 'OPEN') => { const [f, ...r] = id.split('::'); return { number: n, title: k.TITULO_ISSUE(f, r.join('::')), body: 'antes', state }; };

test('#452 critério 1: sem nenhuma variável, um bloco com um intermitente (t1) e um sempre vermelho (t2) sai 1 e abre 1 issue só do t1', async () => {
  const r = await corre(plano([falhaB([T1, T2]), falhaB([T2])], [falhaB([T2])]));
  assert.equal(r.rc, 1, r.saida.slice(-1500));
  assert.equal(r.chamadas.length, 3, `${r.chamadas.length} corridas do pytest (1 + 2 repetições)`);
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].titulo.includes('test_t1') && !c[0].titulo.includes('test_t2') && c[0].labels.includes('flaky'), c[0].titulo);
});

test('#452 critério 1: o vermelho em todas as tentativas nunca passa a verde nem vira flaky', async () => {
  const r = await corre([falha([T1])]);
  assert.equal(r.rc, 1, r.saida.slice(-1500));
  assert.deepEqual(k.criacoes(r.gh), []);
  assert.doesNotMatch(r.saida, /flaky conhecido/);
});

test('#452 critério 2, 1.ª corrida: o intermitente sem issue sai como «flaky novo (#N)» e a corrida fica verde', async () => {
  const r = await corre(UMA_VEZ());
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.match(r.saida, /^FLAKY novo \(#\d+\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 2 de 3\)$/m);
  assert.doesNotMatch(r.saida, /flaky conhecido|FLAKY flaky/);
});

test('#452 critério 2, duas corridas seguidas: a issue que a 1.ª criou é a que a 2.ª encontra, e o resumo passa de «novo» a «conhecido (#N)»', async () => {
  const a = await corre(UMA_VEZ());
  const [criada] = k.criacoes(a.gh), n = /^FLAKY novo \(#(\d+)\)/m.exec(a.saida)?.[1];
  assert.ok(criada && n, a.saida.slice(-800));
  const b = await corre(UMA_VEZ(), { existentes: [{ number: Number(n), title: criada.titulo, body: criada.corpo, state: 'OPEN' }] });
  assert.equal(b.rc, 0, b.saida.slice(-1500));
  assert.match(b.saida, new RegExp(`^FLAKY conhecido \\(#${n}\\) .*test_ritmo\\.py::test_t1 \\(intermitente: passou à tentativa 2 de 3\\)$`, 'm'));
  assert.doesNotMatch(b.saida, /FLAKY novo/);
  assert.deepEqual(k.criacoes(b.gh), []);
});

test('#452 critério 2: o mesmo teste com a issue flaky aberta sai como «flaky conhecido (#90)», sem duplicar a issue e sem falha nova', async () => {
  const r = await corre(plano([falhaB([T1], 'AssertionError: MARCA-452'), VERDE]), { existentes: [issueAberta(90, T1)] });
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.match(r.saida, /^FLAKY conhecido \(#90\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 2 de 3\)$/m);
  assert.doesNotMatch(r.saida, /flaky novo|\bFAIL\b/);
  assert.match(r.saida, /0 com falha/);
  assert.deepEqual(k.criacoes(r.gh), []);
  assert.ok(k.atualizacoes(r.gh).some((x) => x.numero === '90' && /MARCA-452/.test(x.corpo)));
});

test('#452 critério 2: uma issue flaky FECHADA reabre-se e o resumo diz «flaky reaberto (#91)» (voltou a acontecer), nunca «conhecido»', async () => {
  const r = await corre(UMA_VEZ(), { existentes: [issueAberta(91, T1, 'CLOSED')] });
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.match(r.saida, /^FLAKY reaberto \(#91\) /m);
  assert.doesNotMatch(r.saida, /flaky conhecido/);
  assert.deepEqual(k.reaberturas(r.gh), ['91']);
});

test('#452 reprova: um teste com issue flaky aberta que falha em TODAS as tentativas continua vermelho e não é «flaky conhecido»', async () => {
  const r = await corre([falha([T1])], { existentes: [issueAberta(90, T1)] });
  assert.equal(r.rc, 1, r.saida.slice(-1500));
  assert.doesNotMatch(r.saida, /flaky conhecido/);
  assert.deepEqual(k.atualizacoes(r.gh), [], 'comentou numa issue flaky por um vermelho que não passou em nenhuma repetição');
});

test('#452 reprova: segredos no log nunca vão para a issue nem para a linha do resumo', async () => {
  const r = await corre(plano([falhaB([T1], `AssertionError: ${k.SEGREDOS.join(' ')}`), VERDE]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  for (const s of k.SEGREDOS) {
    assert.ok(!r.saida.includes(s), `o segredo ${s.slice(0, 8)}… foi para a saída`);
    for (const c of k.criacoes(r.gh)) assert.ok(!c.corpo.includes(s), `o segredo ${s.slice(0, 8)}… foi para a issue`);
  }
});

test('#452 saída de um bloco que passa o limite_s: o que o pytest já escreveu fica no log (a repetição não retém a saída)', async () => {
  const raiz = k.repo('p452-limite', {
    'forge/suites.json': k.manifesto([{ nome: 'backend-01', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 4,
      comando: ['node', '-e', "console.log('MARCA-ANTES-DO-BLOQUEIO');setTimeout(()=>{},120000)"] }]),
    'forge/mapa-suites.json': k.MAPA,
  });
  const gh = k.ghFalso();
  const tmp = k.pasta('p452-tmp');
  const { rc } = await k.correExecutor(raiz, k.ambiente(gh, { [k.VAR.vagasDir]: k.pasta('p452-vagas'), TEMP: tmp, TMP: tmp }));
  assert.equal(rc, 1);
  const logs = k.readdirSync(k.join(raiz, '.forge'), { recursive: true }).filter((f) => /backend-01.*\.tap$/.test(String(f)));
  assert.ok(logs.length, 'o executor não guardou o log da unidade');
  assert.ok(logs.some((f) => /MARCA-ANTES-DO-BLOQUEIO/.test(k.readFileSync(k.join(raiz, '.forge', String(f)), 'utf8'))), 'o limite apagou a saída que o pytest já tinha escrito');
});

test('#452 opt-out: FORGE_REPETIR=0 desliga a repetição (uma só corrida, a falha fica falha)', async () => {
  const r = await corre([falha([T1]), { passam: 1 }], { extra: { FORGE_REPETIR: '0' } });
  assert.equal(r.rc, 1);
  assert.equal(r.chamadas.length, 1);
  assert.deepEqual(k.criacoes(r.gh), []);
});

test('#452 o gh em baixo: o intermitente passa na repetição mas fica à vista no resumo como «sem-issue», nunca em silêncio', async () => {
  const r = await corre(UMA_VEZ(), { falhar: '*' });
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.match(r.saida, /^FLAKY sem-issue \(#\?\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 2 de 3\)$/m);
});

test('#452 lead: um teste que só passa à 2.ª repetição diz «tentativa 3 de 3» no resumo, com o nome', async () => {
  const r = await corre(plano([falhaB([T1]), falhaB([T1]), VERDE], [falhaB([T1]), VERDE]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.match(r.saida, /^FLAKY novo \(#\d+\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 3 de 3\)$/m);
});

// o merge-verificado.mjs lista o intermitente (id, #N, tentativa) antes do veredito, na junção e na reprodução no destino, e não o conta como NOVA FALHA
function corrMv(plano) {
  const raiz = k.repo('p452-mv', {
    'forge/suites.json': k.manifesto([{ nome: 'backend-01', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 120,
      comando: ['node', k.FALSO('pytest-falso.mjs'), ...OPCOES] }]),
    'forge/mapa-suites.json': JSON.stringify({ ...JSON.parse(k.MAPA), sempre: { 'backend-01': 'sempre' } }),
    'backend/tests/test_ritmo.py': 'def test_t1():\n    pass\n',
  });
  k.git(raiz, 'branch', 'lado-a');
  k.git(raiz, 'checkout', '-q', '-b', 'lado-b');
  k.escreve(raiz, { 'frontend/lib/o.txt': 'b\n' }); k.commita(raiz, 'lado-b');
  k.git(raiz, 'checkout', '-q', 'lado-a');
  k.escreve(raiz, { 'frontend/lib/n.txt': 'a\n' }); k.commita(raiz, 'lado-a');
  const f = k.join(k.pasta('p452-mv-plano'), 'plano.json');
  k.writeFileSync(f, JSON.stringify(plano));
  const gh = k.ghFalso(), tmp = k.pasta('p452-tmp');
  const env = k.ambiente(gh, { FAKE_PYTEST_PLANO: f, FORGE_VAGAS_DIR: k.pasta('p452-vagas'), TEMP: tmp, TMP: tmp });
  return k.spawnSync(process.execPath, [k.join(k.RAIZ, 'nucleo', 'motor', 'merge-verificado.mjs'), '--raiz', raiz, '--sem-deps', 'lado-b', 'lado-a'], { encoding: 'utf8', env, timeout: 240000, windowsHide: true });
}

test('#452 lead: o merge-verificado mostra o intermitente na saída e a junção fica VERDE (nunca NOVA FALHA)', () => {
  const o = corrMv(plano([falhaB([T1]), falhaB([T1]), VERDE], [falhaB([T1]), VERDE]));
  assert.equal(o.status, 0, o.stdout + o.stderr);
  assert.match(o.stdout, /^INTERMITENTE tests\/test_ritmo\.py::test_t1 \(backend-01, junção\): passou à tentativa 3 de 3/m);
  assert.ok(o.stdout.indexOf('\nINTERMITENTE tests') < o.stdout.indexOf('merge-verificado: VERDE'), 'a lista tem de vir antes do veredito');
  assert.doesNotMatch(o.stdout, /^NOVA FALHA|REPROVADO/m);
  assert.match(o.stdout, /VERDE .*1 intermitente\(s\) listado\(s\)/);
});

test('#452 lead (destino): com um vermelho que obriga a reproduzir no destino, o intermitente do destino também é listado e o vermelho reproduzido continua pré-existente', () => {
  // junção: t1 intermitente (tentativa 2) e t2 sempre vermelho; a reprodução no destino repete a mesma sequência (3 corridas do bloco em cada árvore,
  // contadas no mesmo ficheiro de plano)
  const corrida = [falhaB([T1, T2]), falhaB([T2]), falhaB([T2])];
  const o = corrMv(plano([...corrida, ...corrida], [falhaB([T2])]));
  assert.equal(o.status, 0, o.stdout + o.stderr);
  assert.match(o.stdout, /^INTERMITENTE tests\/test_ritmo\.py::test_t1 \(backend-01, junção\): passou à tentativa 2 de 3/m);
  assert.match(o.stdout, /^INTERMITENTE tests\/test_ritmo\.py::test_t1 \(backend-01, destino\): passou à tentativa 2 de 3/m);
  assert.match(o.stdout, /^PRÉ-EXISTENTE .*test_t2/m);
  assert.doesNotMatch(o.stdout, /^NOVA FALHA/m);
});

test('#452 o texto de uma suíte que não é pytest não forja um FLAKY no resumo', async () => {
  const raiz = k.repo('p452-forja', {
    'forge/suites.json': k.manifesto([{ nome: 'cod', tipo: 'comando', grupo: 'backend', formato: 'codigo', limite_s: 30,
      comando: ['node', '-e', "console.log('forge-repetir: flaky conhecido (#7): tests/x.py::t')"] }]),
    'forge/mapa-suites.json': k.MAPA,
  });
  const gh = k.ghFalso(), tmp = k.pasta('p452-tmp');
  const { rc, saida } = await k.correExecutor(raiz, k.ambiente(gh, { [k.VAR.vagasDir]: k.pasta('p452-vagas'), TEMP: tmp, TMP: tmp }));
  assert.equal(rc, 0, saida.slice(-800));
  assert.doesNotMatch(saida, /^FLAKY/m);
});
