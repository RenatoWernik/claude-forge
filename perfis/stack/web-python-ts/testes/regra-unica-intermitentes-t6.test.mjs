// T6 · regra única dos intermitentes, no caminho do gancho `repetidor` do pytest (pytest-repetir.mjs): um teste vermelho só é absolvido como `flaky`
// quando a MESMA sequência em que falhou (o bloco inteiro) volta a correr e ele passa nela. Passar sozinho, pelo node id, nunca basta.
// Caso de origem (achado A2 da revisão de código de 13/12): dois testes no mesmo bloco, o primeiro altera estado partilhado e o segundo espera o valor
// original. O bloco falha, o gancho repete só o node id do segundo, ele passa sozinho, a unidade sai verde com «forge-repetir: flaky» e a junção é aprovada.
// Oráculo fechado da palavra «nunca»: a tabela de verdade do ticket, uma linha por teste (as colunas são: falha na sequência original / passa isolado /
// passa quando a sequência volta a correr):
//   linha 1 (K1)  sim / sim / não → vermelho            linha 2 (K2)  sim / sim / sim → intermitente, com issue
//   linha 3 (K3)  sim / não / não → vermelho            linha 4       sim / não / sim → intermitente, com issue
// Só pytest e `gh` falsos, num repositório sintético. O pytest falso recebe um plano em objeto ({ testes, bloco, isolado }): responde conforme é chamado
// com o bloco inteiro ou só com node ids, e no bloco correm sempre os mesmos testes (a mesma sequência).
import '../../../../nucleo/testes/ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import test from 'node:test';
import assert from 'node:assert/strict';
import * as k from './apoio-k.mjs';

const ALVO = 'tests/test_*.py'; // o alvo do bloco: uma corrida que o traz (e não traz node ids) é o bloco inteiro
const OPCOES = [ALVO, '--tb=short', '-p', 'no:cacheprovider', '--junitxml=.forge/relatorios/backend-01.xml', '-n', '2'];
const T1 = 'tests/test_ritmo.py::test_t1', T2 = 'tests/test_ritmo.py::test_t2';
const TESTES = [T1, T2, ...Array.from({ length: 8 }, (_, i) => `tests/test_ok.py::test_ok_${i}`)];
const falha = (...ids) => ({ falham: ids }), VERDE = {};
const comErro = (erro, ...ids) => ({ falham: ids, erro });
// `bloco`: um passo por corrida do bloco inteiro; `isolado`: um passo por corrida só com node ids (o último passo de cada um repete-se)
const plano = (bloco, isolado, testes = TESTES) => ({ testes, bloco, isolado });
const SUITE = { nome: 'backend-01', tipo: 'comando', grupo: 'backend', formato: 'pytest', limite_s: 120, comando: ['node', k.FALSO('pytest-falso.mjs'), ...OPCOES] };
const FICHEIROS = { 'forge/mapa-suites.json': k.MAPA, 'backend/tests/test_ritmo.py': 'def test_t1():\n    pass\n\n\ndef test_t2():\n    pass\n' };
const escrevePlano = (p) => { const f = k.join(k.pasta('t6-plano'), 'plano.json'); k.writeFileSync(f, JSON.stringify(p)); return f; };

// o executor da suíte real, sem FORGE_MODO_LOTE nem FORGE_REPETIR (como no #452)
async function corre(p, { existentes = [], falhar = null } = {}) {
  const raiz = k.repo('t6', { 'forge/suites.json': k.manifesto([SUITE]), ...FICHEIROS });
  const f = escrevePlano(p), gh = k.ghFalso({ existentes, falhar }), tmp = k.pasta('t6-tmp');
  const { rc, saida } = await k.correExecutor(raiz, k.ambiente(gh, { FAKE_PYTEST_PLANO: f, [k.VAR.vagasDir]: k.pasta('t6-vagas'), TEMP: tmp, TMP: tmp }));
  // o log da unidade: é lá que fica a linha «forge-repetir: flaky …» que o executor lê
  const logs = k.readdirSync(k.join(raiz, '.forge'), { recursive: true }).map(String).filter((x) => /backend-01.*\.tap$/.test(x));
  const chamadas = k.lerJsonl(`${f}.chamadas.jsonl`);
  return { rc, saida, gh, chamadas, log: logs.map((x) => k.readFileSync(k.join(raiz, '.forge', x), 'utf8')).join('\n') };
}
const memo = (fn) => { let p; return () => (p ??= fn()); };
const comIds = (c) => c.args.some((a) => a.includes('::'));
const blocos = (r) => r.chamadas.filter((c) => !comIds(c) && c.args.includes(ALVO)); // as corridas do bloco inteiro
const contas = (r) => `corridas do pytest: ${r.chamadas.length} (bloco inteiro: ${blocos(r).length}; só por node id: ${r.chamadas.filter(comIds).length})`;
const cauda = (r) => `${contas(r)}\n${r.saida.slice(-1500)}`;
const issueDe = (n, id, state) => { const [f, ...r] = id.split('::'); return { number: n, title: k.TITULO_ISSUE(f, r.join('::')), body: 'antes', state }; };
// nenhum rasto de absolvição: nem no resumo do executor, nem no log da unidade, nem numa issue
function semAbsolvicao(r) {
  assert.doesNotMatch(r.saida, /^FLAKY /m, `o resumo do executor lista um intermitente\n${cauda(r)}`);
  assert.doesNotMatch(r.log, /^forge-repetir: flaky /m, 'o gancho escreveu a linha «forge-repetir: flaky» no log da unidade');
  assert.deepEqual(k.criacoes(r.gh), [], 'abriu uma issue flaky');
  assert.deepEqual(k.atualizacoes(r.gh), [], 'atualizou uma issue flaky');
  assert.deepEqual(k.reaberturas(r.gh), [], 'reabriu uma issue flaky');
}

// ---------- linha 1 da tabela (K1): falha na sequência, passa isolado, a sequência volta a falhar → vermelho ----------
test('T6 K1 (linha 1): o teste que falha sempre que o bloco corre inteiro e passa sozinho fica vermelho: saída 1, sem «forge-repetir: flaky» e sem issue', async () => {
  // caso de origem (A2): o t1 altera estado partilhado e o t2 espera o valor original; pelo node id o t2 passa
  const r = await corre(plano([falha(T2)], [VERDE]));
  assert.equal(r.rc, 1, `passar sozinho absolveu um teste que falha na sequência original\n${cauda(r)}`);
  semAbsolvicao(r);
});

test('T6 K1 (linha 1): com a issue flaky desse teste já aberta, continua vermelho e a issue não é tocada (nunca «flaky conhecido»)', async () => {
  const r = await corre(plano([falha(T2)], [VERDE]), { existentes: [issueDe(90, T2, 'OPEN')] });
  assert.equal(r.rc, 1, `uma issue flaky aberta e um verde isolado absolveram um teste que falha na sequência original\n${cauda(r)}`);
  semAbsolvicao(r);
});

test('T6 K1 (linha 1): no mesmo bloco, um intermitente genuíno (t1) não leva consigo o dependente de ordem (t2): o bloco fica vermelho e o t2 nunca é flaky', async () => {
  // 1.ª corrida do bloco: falham os dois; quando o bloco volta a correr o t1 passa e o t2 volta a falhar; sozinhos, passam os dois
  const r = await corre(plano([falha(T1, T2), falha(T2)], [VERDE]));
  assert.equal(r.rc, 1, `o t2 falha em todas as corridas do bloco e a unidade saiu verde\n${cauda(r)}`);
  assert.doesNotMatch(r.saida, /^FLAKY .*test_t2/m, cauda(r));
  assert.doesNotMatch(r.log, /^forge-repetir: flaky .*test_t2/m);
  for (const c of k.criacoes(r.gh)) assert.ok(!c.titulo.includes('test_t2'), `abriu uma issue flaky do t2: ${c.titulo}`);
});

// ---------- linha 2 da tabela (K2): falha na sequência, passa isolado, a sequência volta a passar → intermitente, com issue ----------
const k2 = memo(() => corre(plano([comErro('AssertionError: MARCA-T6-NOVO', T1), VERDE], [VERDE])));

test('T6 K2 (linha 2), controlo: o intermitente genuíno sai 0, com «forge-repetir: flaky novo (#N) tentativa=2» no log, «FLAKY novo» no resumo e uma issue flaky', async () => {
  const r = await k2();
  assert.equal(r.rc, 0, cauda(r));
  assert.match(r.log, /^forge-repetir: flaky novo \(#\d+\) tentativa=2: tests\/test_ritmo\.py::test_t1$/m);
  assert.match(r.saida, /^FLAKY novo \(#\d+\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 2 de 3\)$/m);
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].titulo.includes('tests/test_ritmo.py') && c[0].titulo.includes('test_t1') && c[0].labels.includes('flaky'), c[0].titulo);
  assert.match(c[0].corpo, /MARCA-T6-NOVO/, 'a issue não leva o log da falha');
});

test('T6 K2 (linha 2): o veredito «flaky» só sai depois de o bloco inteiro voltar a correr (não de uma corrida só pelo node id)', async () => {
  const r = await k2();
  assert.equal(r.rc, 0, cauda(r));
  assert.ok(blocos(r).length >= 2, `o teste foi absolvido sem o bloco inteiro voltar a correr; ${contas(r)}`);
});

test('T6 K2 (linha 2), controlo: com a issue flaky já aberta sai «FLAKY conhecido (#90)», sem duplicar a issue (como hoje)', async () => {
  const r = await corre(plano([comErro('AssertionError: MARCA-T6-CONHECIDO', T1), VERDE], [VERDE]), { existentes: [issueDe(90, T1, 'OPEN')] });
  assert.equal(r.rc, 0, cauda(r));
  assert.match(r.saida, /^FLAKY conhecido \(#90\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 2 de 3\)$/m);
  assert.deepEqual(k.criacoes(r.gh), []);
  assert.ok(k.atualizacoes(r.gh).some((x) => x.numero === '90' && /MARCA-T6-CONHECIDO/.test(x.corpo)), JSON.stringify(k.atualizacoes(r.gh)));
});

test('T6 K2 (linha 2), controlo: com a issue flaky FECHADA sai «FLAKY reaberto (#91)» e a issue reabre-se (como hoje)', async () => {
  const r = await corre(plano([falha(T1), VERDE], [VERDE]), { existentes: [issueDe(91, T1, 'CLOSED')] });
  assert.equal(r.rc, 0, cauda(r));
  assert.match(r.saida, /^FLAKY reaberto \(#91\) /m);
  assert.deepEqual(k.reaberturas(r.gh), ['91']);
});

// ---------- linha 3 da tabela (K3): falha na sequência, falha isolado, a sequência volta a falhar → vermelho ----------
const k3 = memo(() => corre(plano([falha(T1)], [falha(T1)])));

test('T6 K3 (linha 3), controlo: o teste que falha sempre (no bloco e sozinho) fica vermelho: saída 1, nunca flaky, nenhuma issue', async () => {
  const r = await k3();
  assert.equal(r.rc, 1, cauda(r));
  semAbsolvicao(r);
});

test('T6 K3 (linha 3): o vermelho só fica decidido depois da corrida e de 2 repetições do BLOCO (3 corridas do bloco inteiro)', async () => {
  const r = await k3();
  assert.equal(r.rc, 1, cauda(r));
  assert.equal(blocos(r).length, 3, `esperadas 3 corridas do bloco inteiro (1 + 2 repetições); ${contas(r)}`);
});

// ---------- linha 4 da tabela: falha na sequência, falha isolado, a sequência volta a passar → intermitente, com issue ----------
test('T6 linha 4: o teste que falha sozinho mas passa quando o bloco inteiro volta a correr é intermitente: saída 0, «forge-repetir: flaky» e issue', async () => {
  // o isolado não decide em nenhum dos sentidos: só a sequência original conta
  const r = await corre(plano([falha(T1), VERDE], [falha(T1)]));
  assert.equal(r.rc, 0, `o bloco inteiro voltou a passar mas o veredito saiu da corrida só pelo node id\n${cauda(r)}`);
  assert.match(r.log, /^forge-repetir: flaky novo \(#\d+\) tentativa=2: tests\/test_ritmo\.py::test_t1$/m);
  assert.match(r.saida, /^FLAKY novo \(#\d+\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 2 de 3\)$/m);
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].titulo.includes('test_t1') && c[0].labels.includes('flaky'), c[0].titulo);
});

// ---------- o merge verificado sobre o gancho ----------
// lado-b → lado-a com um plano para a junção (o lado-b traz-o no `env` da suíte, no manifesto) e outro para o destino (o do ambiente): os passos
// contam-se por ficheiro de plano, por isso cada árvore tem o seu
function juntaComPlanos(daJuncao, doDestino) {
  const naJuncao = escrevePlano(daJuncao), noDestino = escrevePlano(doDestino);
  const mapa = JSON.stringify({ ...JSON.parse(k.MAPA), sempre: { 'backend-01': 'sempre' } });
  const raiz = k.repo('t6-mv', { 'forge/suites.json': k.manifesto([SUITE]), ...FICHEIROS, 'forge/mapa-suites.json': mapa });
  k.git(raiz, 'branch', 'lado-a');
  k.git(raiz, 'checkout', '-q', '-b', 'lado-b');
  k.escreve(raiz, { 'frontend/lib/o.txt': 'b\n', 'forge/suites.json': k.manifesto([{ ...SUITE, env: { FAKE_PYTEST_PLANO: naJuncao } }]) }); k.commita(raiz, 'lado-b');
  k.git(raiz, 'checkout', '-q', 'lado-a');
  k.escreve(raiz, { 'frontend/lib/n.txt': 'a\n' }); k.commita(raiz, 'lado-a');
  const gh = k.ghFalso(), tmp = k.pasta('t6-tmp');
  const env = k.ambiente(gh, { FAKE_PYTEST_PLANO: noDestino, FORGE_VAGAS_DIR: k.pasta('t6-vagas'), TEMP: tmp, TMP: tmp });
  const o = k.spawnSync(process.execPath, [k.join(k.RAIZ, 'nucleo', 'motor', 'merge-verificado.mjs'), '--raiz', raiz, '--sem-deps', 'lado-b', 'lado-a'], { encoding: 'utf8', env, timeout: 240000, windowsHide: true });
  const tudo = o.stdout + o.stderr;
  assert.ok(k.lerJsonl(`${naJuncao}.chamadas.jsonl`).length > 0, `a junção não correu com o plano do lado-b: o cenário não chegou a existir\n${tudo}`);
  return { o, tudo, corridasNoDestino: k.lerJsonl(`${noDestino}.chamadas.jsonl`).length };
}

// A2 de ponta a ponta. O dependente de ordem só existe na junção (no plano do lado-b o t2 falha no bloco e passa sozinho; no destino o bloco é verde).
// Hoje o gancho absolve-o na unidade e o merge verificado nem o vê como vermelho: «INTERMITENTE … VERDE», saída 0.
test('T6 A2 de ponta a ponta: o dependente de ordem que só falha na junção reprova o merge verificado (NOVA FALHA, saída 1), nunca INTERMITENTE nem VERDE', () => {
  const { o, tudo } = juntaComPlanos(plano([falha(T2)], [VERDE]), plano([VERDE], [VERDE]));
  assert.equal(o.status, 1, `a junção com um teste que falha na sequência original não reprovou\n${tudo}`);
  assert.match(o.stdout, /^NOVA FALHA tests\/test_ritmo\.py::test_t2 /m);
  assert.doesNotMatch(o.stdout, /^INTERMITENTE .*test_t2|^CARGA |merge-verificado: VERDE/m);
});

// ---------- o que o #452 e o C4 já garantiam, no plano por modo ----------
// Os testes do flaky-pytest-452 e do critico-infra-01-r0-c4-flaky-backend modelam a repetição como uma corrida só pelo node id (`{ passam: 1 }`) e deixam de
// servir quando a repetição passa a ser o bloco inteiro. Estes controlos guardam o mesmo comportamento num plano que vale para as duas formas de repetir:
// passam hoje e têm de continuar a passar (só o critério 2 do #452 muda).
test('T6 controlo (#452 critério 1, C4 misto): um intermitente (t1) e um sempre vermelho (t2) no mesmo bloco: sai 1 e abre 1 issue, só do t1', async () => {
  const r = await corre(plano([falha(T1, T2), falha(T2)], [falha(T2)]));
  assert.equal(r.rc, 1, cauda(r));
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].titulo.includes('test_t1') && !c[0].titulo.includes('test_t2') && c[0].labels.includes('flaky'), c[0].titulo);
  assert.doesNotMatch(r.saida, /^FLAKY .*test_t2/m);
});

test('T6 controlo (#452 lead, C4): o teste que só passa à 2.ª repetição é flaky e o resumo diz «tentativa 3 de 3»', async () => {
  const r = await corre(plano([falha(T1), falha(T1), VERDE], [falha(T1), VERDE]));
  assert.equal(r.rc, 0, cauda(r));
  assert.match(r.saida, /^FLAKY novo \(#\d+\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 3 de 3\)$/m);
  assert.equal(k.criacoes(r.gh).length, 1);
});

test('T6 controlo (#452 critério 2): em duas corridas seguidas a issue que a 1.ª criou é a que a 2.ª encontra («novo» e depois «conhecido (#N)»)', async () => {
  const a = await k2();
  const [criada] = k.criacoes(a.gh), n = /^FLAKY novo \(#(\d+)\)/m.exec(a.saida)?.[1];
  assert.ok(criada && n, cauda(a));
  const b = await corre(plano([falha(T1), VERDE], [VERDE]), { existentes: [{ number: Number(n), title: criada.titulo, body: criada.corpo, state: 'OPEN' }] });
  assert.equal(b.rc, 0, cauda(b));
  assert.match(b.saida, new RegExp(`^FLAKY conhecido \\(#${n}\\) .*test_ritmo\\.py::test_t1 \\(intermitente: passou à tentativa 2 de 3\\)$`, 'm'));
  assert.doesNotMatch(b.saida, /FLAKY novo/);
  assert.deepEqual(k.criacoes(b.gh), []);
});

test('T6 controlo (#452 reprova, C4): os segredos do log nunca vão para a issue nem para a linha do resumo', async () => {
  const r = await corre(plano([comErro(`AssertionError: ${k.SEGREDOS.join(' ')}`, T1), VERDE], [VERDE]));
  assert.equal(r.rc, 0, r.saida.slice(-300));
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1);
  for (const s of k.SEGREDOS) {
    assert.ok(!r.saida.includes(s), `o segredo ${s.slice(0, 8)}… foi para a saída`);
    assert.ok(!c[0].corpo.includes(s) && !c[0].titulo.includes(s), `o segredo ${s.slice(0, 8)}… foi para a issue`);
  }
});

test('T6 controlo (#452): com o gh em baixo o intermitente fica à vista no resumo como «sem-issue», nunca em silêncio', async () => {
  const r = await corre(plano([falha(T1), VERDE], [VERDE]), { falhar: '*' });
  assert.equal(r.rc, 0, cauda(r));
  assert.match(r.saida, /^FLAKY sem-issue \(#\?\) .*test_ritmo\.py::test_t1 \(intermitente: passou à tentativa 2 de 3\)$/m);
});

test('T6 controlo (C4): um node id parametrizado (com [ ] e -) é lido tal como está e a issue leva-o', async () => {
  const T3 = 'tests/test_ritmo.py::test_t3[pt-PT-1]';
  const r = await corre(plano([falha(T3), VERDE], [VERDE], [T3, ...TESTES]));
  assert.equal(r.rc, 0, cauda(r));
  const c = k.criacoes(r.gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].titulo.includes('tests/test_ritmo.py') && c[0].titulo.includes('test_t3[pt-PT-1]'), c[0].titulo);
});

test('T6 controlo (#452 lead): o merge verificado lista o intermitente genuíno antes do veredito e a junção fica VERDE (nunca NOVA FALHA)', () => {
  const { o, tudo } = juntaComPlanos(plano([falha(T1), falha(T1), VERDE], [falha(T1), VERDE]), plano([VERDE], [VERDE]));
  assert.equal(o.status, 0, tudo);
  assert.match(o.stdout, /^INTERMITENTE tests\/test_ritmo\.py::test_t1 \(backend-01, junção\): passou à tentativa 3 de 3/m);
  assert.ok(o.stdout.indexOf('\nINTERMITENTE tests') < o.stdout.indexOf('merge-verificado: VERDE'), 'a lista tem de vir antes do veredito');
  assert.doesNotMatch(o.stdout, /^NOVA FALHA|REPROVADO/m);
  assert.match(o.stdout, /VERDE .*1 intermitente\(s\) listado\(s\)/);
});

test('T6 controlo (#452 lead, destino): com um vermelho que obriga a reproduzir no destino, o intermitente do destino também é listado e o vermelho reproduzido é pré-existente', () => {
  // nas duas árvores: o t1 é intermitente (passa à tentativa 2) e o t2 falha sempre
  const misto = () => plano([falha(T1, T2), falha(T2)], [falha(T2)]);
  const { o, tudo, corridasNoDestino } = juntaComPlanos(misto(), misto());
  assert.equal(o.status, 0, tudo);
  assert.ok(corridasNoDestino > 0, `o destino não chegou a correr\n${tudo}`);
  assert.match(o.stdout, /^INTERMITENTE tests\/test_ritmo\.py::test_t1 \(backend-01, junção\): passou à tentativa 2 de 3/m);
  assert.match(o.stdout, /^INTERMITENTE tests\/test_ritmo\.py::test_t1 \(backend-01, destino\): passou à tentativa 2 de 3/m);
  assert.match(o.stdout, /^PRÉ-EXISTENTE .*test_t2/m);
  assert.doesNotMatch(o.stdout, /^NOVA FALHA/m);
});
