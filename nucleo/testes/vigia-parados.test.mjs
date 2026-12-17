// Oráculo do vigia-parados.mjs (projeto anterior #552, C2 da proposta do merge 05/12; método da Lauren Tan: «um agente parado» deixa de ser uma frase e passa a ser uma checagem).
// Casos de origem: 06/12, implementadores à espera de avisos que nunca chegaram (dois implementadores, um deles duas vezes), um reinício às ~15:42 que matou todos os merges a meio,
// e a verificação de ~193 min do merge verificado que um limite fixo de 10 min teria dado como parada.
// Fixtures determinísticas: relógio, arranque da máquina e «processo vivo» são injetados; os repositórios git são sintéticos; nada depende do estado desta máquina.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PADRAO_S, PISO_S, avaliar, lacunas, limiteDoTipo, vigia } from '../continuidade/vigia-parados.mjs';

const SCRIPT = fileURLToPath(new URL('../continuidade/vigia-parados.mjs', import.meta.url));
const AGORA = Date.parse('2026-12-06T12:00:00Z');
const min = (n) => n * 60e3;
const antes = (m) => AGORA - min(m);
const iso = (ms) => new Date(ms).toISOString();

// ---- critério 1: o limite é por tipo e vem do histórico ----
test('1. dois tipos com históricos diferentes dão limites diferentes; sem histórico usa o valor por omissão documentado', () => {
  const rapido = lacunas([[0, min(2), min(5), min(7), min(10), min(12), min(14)].map((x) => x)]); // implementador: commits de 2-3 min
  const lento = lacunas([[0, min(10), min(30), min(60), min(90), min(100), min(120)]]); // merge: unidades de 10-30 min
  const a = limiteDoTipo('implementador', rapido), b = limiteDoTipo('merge', lento);
  assert.ok(a.limite_s < b.limite_s, `${a.limite_s} < ${b.limite_s}`);
  assert.match(a.origem, /histórico/);
  assert.equal(limiteDoTipo('implementador', rapido).limite_s, PISO_S, 'o piso protege de históricos muito curtos');
  const sem = limiteDoTipo('revisor', []);
  assert.equal(sem.limite_s, PADRAO_S.revisor);
  assert.match(sem.origem, /omissão/);
  assert.equal(limiteDoTipo('merge', lacunas([[0, min(30)]])).limite_s, PADRAO_S.merge, 'poucas amostras: valor por omissão');
});

test('1b. pausas longas (noites, quota) não entram no histórico', () => {
  const g = lacunas([[0, min(5), min(10), min(15), min(20), min(25), min(25) + 9 * 3600e3]]);
  assert.equal(g.length, 5);
  assert.ok(Math.max(...g) <= 300);
});

// ---- critério 2: progresso = efeitos; texto de estado não reinicia o relógio ----
test('2. só texto de estado: PARADO ao passar o limite; um commit: ok', () => {
  const base = { id: 'impl-x', tipo: 'implementador', inicio: antes(120) };
  const soTexto = avaliar({ ...base, efeitos: [{ t: antes(90), fonte: 'commit' }, { t: antes(1), fonte: 'texto' }] }, AGORA, 1800);
  assert.equal(soTexto.estado, 'PARADO');
  assert.equal(soTexto.ultimo.fonte, 'commit');
  assert.equal(avaliar({ ...base, efeitos: [{ t: antes(90), fonte: 'commit' }, { t: antes(5), fonte: 'push' }] }, AGORA, 1800).estado, 'ok');
  assert.equal(avaliar({ ...base, efeitos: [] }, AGORA, 1800).estado, 'PARADO', 'sem nenhum efeito conta-se desde o lançamento');
});

// ---- critério 3: o caso de origem (merge numa verificação de ~193 min) ----
test('3. merge de 193 min com efeitos regulares do executor não é parado aos 10 min', () => {
  // histórico do executor: unidades de 2 a 14 min
  const unidades = [2, 3, 4, 5, 6, 8, 9, 10, 12, 14].map(min);
  const limite = limiteDoTipo('merge', unidades.map((x) => x / 1000));
  assert.ok(limite.limite_s > 10 * 60, `limite ${limite.limite_s}s`);
  const agente = { id: 'merge-x', tipo: 'merge', inicio: antes(193), efeitos: [{ t: antes(12), fonte: 'log' }] };
  assert.equal(avaliar(agente, AGORA, limite.limite_s).estado, 'ok', 'há 12 min do último efeito, dentro do limite do histórico');
  assert.equal(avaliar({ ...agente, efeitos: [{ t: antes(60), fonte: 'log' }] }, AGORA, limite.limite_s).estado, 'PARADO');
});

// ---- repositório sintético ----
function repo() {
  const d = mkdtempSync(join(tmpdir(), 'vigia-teste-'));
  const g = (cwd, datas, ...a) => {
    const env = { ...process.env, GIT_COMMITTER_DATE: datas, GIT_AUTHOR_DATE: datas };
    const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  g(d, iso(antes(60 * 24 * 3)), 'init', '-q', '-b', 'main');
  escreve('base.txt', 'base\n'); g(d, iso(antes(60 * 24 * 3)), 'add', '.'); g(d, iso(antes(60 * 24 * 3)), 'commit', '-q', '-m', 'base');
  const commit = (cwd, quando, nome) => { writeFileSync(join(cwd, `${nome}.txt`), nome); g(cwd, iso(quando), 'add', '.'); g(cwd, iso(quando), 'commit', '-q', '-m', nome); };
  const worktree = (ramo) => { const w = `${d}-wt/${ramo}`; g(d, iso(antes(100000)), 'worktree', 'add', '-q', '-b', ramo, w, 'main'); return w; };
  const checkpoint = (nome, txt, mtime) => { escreve(`.checkpoints/${nome}.md`, txt); const t = new Date(mtime); utimesSync(join(d, '.checkpoints', `${nome}.md`), t, t); };
  const limpa = () => { spawnSync('git', ['-C', d, 'worktree', 'prune'], { windowsHide: true }); rmSync(d, { recursive: true, force: true }); rmSync(`${d}-wt`, { recursive: true, force: true }); };
  return { d, g, escreve, commit, worktree, checkpoint, limpa };
}
const corre = (r, extra = {}) => vigia({ raiz: r.d, agora: iso(AGORA), boot: AGORA - 6 * 3600e3, vivo: () => true, ...extra });

test('histórico de implementador: as lacunas entre commits dos ramos já integrados dão o limite; um implementador ativo é julgado por ele', () => {
  const r = repo();
  try {
    // ramo chk-1 integrado em lote-a com 7 commits a 10, 10, 20, 20, 30, 30 min de distância (p95 = 30 min → limite 45 min)
    r.g(r.d, iso(antes(5000)), 'checkout', '-q', '-b', 'chk-1', 'main');
    [0, 10, 20, 40, 60, 90, 120].forEach((m, i) => r.commit(r.d, antes(4000 - m), `c${i}`));
    r.g(r.d, iso(antes(3000)), 'checkout', '-q', '-b', 'lote-a', 'main');
    r.g(r.d, iso(antes(3000)), 'merge', '--no-ff', '-q', 'chk-1', '-m', 'merge-verificado: origin/chk-1 em lote-a');
    r.g(r.d, iso(antes(3000)), 'checkout', '-q', 'main');
    // dois implementadores ativos: um com o último commit há 30 min (dentro de 45), outro há 80 (fora)
    const w1 = r.worktree('fix-101'), w2 = r.worktree('fix-102');
    r.commit(w1, antes(30), 'a'); r.commit(w2, antes(80), 'b');
    r.checkpoint('implementador-102', 'a trabalhar\n', antes(70));
    const o = corre(r);
    const l1 = o.linhas.find((l) => l.id === 'fix-101'), l2 = o.linhas.find((l) => l.id === 'fix-102');
    assert.equal(l1.estado, 'ok');
    assert.equal(l2.estado, 'PARADO');
    assert.equal(l2.tipo, 'implementador');
    assert.equal(l2.limite_s, 45 * 60, JSON.stringify(l2));
    assert.match(l2.origem, /histórico/);
    assert.equal(l2.ultimo.fonte, 'checkpoint'); // o checkpoint de há 70 min é o efeito mais recente de fix-102
    assert.equal(o.codigo, 1);
    assert.match(o.texto, /fix-102\s+implementador\s+PARADO\s+45 min.*checkpoint.*acordar/);
  } finally { r.limpa(); }
});

test('2b. um checkpoint reescrito com o mesmo conteúdo («a trabalhar») não reinicia o relógio', () => {
  const r = repo();
  try {
    const w = r.worktree('fix-201');
    r.commit(w, antes(200), 'a');
    r.checkpoint('implementador-201', 'a trabalhar\n', antes(150));
    const estado = join(r.d, '.forge', 'vigia', 'estado.json');
    const primeira = corre(r, { estado });
    assert.equal(primeira.linhas.find((l) => l.id === 'fix-201').ultimo.t, antes(150));
    r.checkpoint('implementador-201', 'a trabalhar\n', antes(2)); // só o mtime mudou
    const segunda = corre(r, { estado });
    const l = segunda.linhas.find((x) => x.id === 'fix-201');
    assert.equal(l.ultimo.t, antes(150));
    assert.equal(l.estado, 'PARADO');
    r.checkpoint('implementador-201', 'a trabalhar\nteste verde, 12 passam\n', antes(1)); // conteúdo novo
    assert.equal(corre(r, { estado }).linhas.find((x) => x.id === 'fix-201').estado, 'ok');
  } finally { r.limpa(); }
});

test('um implementador entregue (checkpoint ENTREGUE) e um ramo de lote não são julgados; as worktrees antigas ficam fora da lista', () => {
  const r = repo();
  try {
    const w = r.worktree('fix-301'); r.commit(w, antes(500), 'a');
    r.checkpoint('implementador-301', '# implementador-301 — ENTREGUE\n', antes(480));
    const velho = r.worktree('fix-302'); r.commit(velho, antes(60 * 24 * 5), 'b');
    r.worktree('lote-q');
    const o = corre(r);
    assert.equal(o.linhas.find((l) => l.id === 'fix-301').estado, 'terminado');
    assert.equal(o.linhas.find((l) => l.id === 'fix-302'), undefined);
    assert.equal(o.linhas.find((l) => l.id === 'lote-q'), undefined);
    assert.match(o.texto, /1 antiga/);
    assert.equal(o.codigo, 0);
  } finally { r.limpa(); }
});

// ---- «morto»: o processo ou a execução desapareceu sem SAIDA_FINAL ----
function execucao(r, id, { inicio, fim, codigo, pid = 4242, log = '', logMtime }) {
  const pasta = join(r.d, '.forge', 'merge-verificado', 'execucoes');
  mkdirSync(pasta, { recursive: true });
  const logF = join(pasta, `${id}.log`);
  writeFileSync(logF, log);
  const t = new Date(logMtime ?? inicio); utimesSync(logF, t, t);
  writeFileSync(join(pasta, `${id}.json`), JSON.stringify({ id, pid, argv: [], log: logF, inicio: iso(inicio), ...(fim ? { fim: iso(fim), codigo } : {}) }));
}

test('MORTO: execução destacada sem fim e sem processo (o reinício das ~15:42); um fim registado é terminado', () => {
  const r = repo();
  try {
    execucao(r, 'e1', { inicio: antes(240), log: 'a correr\n', logMtime: antes(200) });
    execucao(r, 'e2', { inicio: antes(240), fim: antes(10), codigo: 0, log: 'ok\n', logMtime: antes(10) });
    execucao(r, 'e3', { inicio: antes(30), log: 'a correr\n', logMtime: antes(3) });
    const o = corre(r, { vivo: (pid) => pid !== 4242 || false });
    const por = Object.fromEntries(o.linhas.map((l) => [l.id, l.estado]));
    assert.deepEqual(por, { e1: 'MORTO', e2: 'terminado', e3: 'MORTO' }, 'o mesmo pid morto: tudo o que não tem fim está morto');
    assert.equal(o.codigo, 2);
    assert.match(o.texto, /e1\s+merge\s+MORTO/);
    assert.match(o.texto, /relançar/);
    const vivo = corre(r, { vivo: () => true });
    assert.equal(vivo.linhas.find((l) => l.id === 'e3').estado, 'ok');
  } finally { r.limpa(); }
});

test('MORTO por reinício: log sem SAIDA_FINAL cujo último efeito é anterior ao arranque da máquina; com SAIDA_FINAL é terminado', () => {
  const r = repo();
  try {
    const sem = join(r.d, 'mv-1.log'), com = join(r.d, 'mv-2.log');
    writeFileSync(sem, 'a correr\n'); writeFileSync(com, 'tudo\nSAIDA_FINAL=0\n');
    for (const [f, m] of [[sem, antes(120)], [com, antes(130)]]) utimesSync(f, new Date(m), new Date(m));
    const o = corre(r, { logs: [sem, com], boot: antes(60) });
    assert.equal(o.linhas.find((l) => l.id === 'mv-1.log').estado, 'MORTO');
    assert.equal(o.linhas.find((l) => l.id === 'mv-2.log').estado, 'terminado');
    // sem reinício e com o log a crescer, é um merge vivo
    const vivo = corre(r, { logs: [sem], boot: antes(300) });
    assert.equal(vivo.linhas.find((l) => l.id === 'mv-1.log').estado, 'PARADO', 'sem reinício nem pid, julga-se pelo relógio: 120 min sem efeito > 20 min');
  } finally { r.limpa(); }
});

test('registo: um revisor com pasta de achados vigiada pelos ficheiros dela', () => {
  const r = repo();
  try {
    const pasta = join(r.d, 'pesquisas', 'fecho-x'); mkdirSync(pasta, { recursive: true });
    const f = join(pasta, 'achados.md'); writeFileSync(f, 'rascunho\n'); utimesSync(f, new Date(antes(90)), new Date(antes(90)));
    const registo = join(r.d, 'registo.json');
    writeFileSync(registo, JSON.stringify([{ id: 'rev-x', tipo: 'revisor', fontes: [pasta] }]));
    const o = corre(r, { registo });
    const l = o.linhas.find((x) => x.id === 'rev-x');
    assert.equal(l.estado, 'PARADO'); // limite por omissão do revisor: 30 min
    assert.equal(l.limite_s, PADRAO_S.revisor);
  } finally { r.limpa(); }
});

// ---- critério 4: o aviso diz tipo, limite e último efeito, e a saída é um código ----
test('4. a linha de aviso traz tipo, limite usado, último efeito e a ação; a CLI sai com o código', () => {
  const r = repo();
  try {
    const w = r.worktree('fix-401'); r.commit(w, antes(500), 'a');
    const cli = (...a) => spawnSync('node', [SCRIPT, '--raiz', r.d, '--agora', iso(AGORA), ...a], { encoding: 'utf8', windowsHide: true });
    const o = cli();
    assert.equal(o.status, 1, o.stdout + o.stderr);
    assert.match(o.stdout, /ID\s+TIPO\s+ESTADO\s+LIMITE\s+ÚLTIMO EFEITO/);
    assert.match(o.stdout, /fix-401\s+implementador\s+PARADO\s+30 min \(omissão\)\s+commit há 8 h 20/);
    assert.match(o.stdout, /acordar/);
    const j = JSON.parse(cli('--json').stdout);
    assert.equal(j.linhas[0].ultimo.fonte, 'commit');
    assert.equal(cli('--opcao-que-nao-existe').status, 3);
  } finally { r.limpa(); }
});

test('um ramo cuja ponta já está contida em qualquer lote-* ou na main está terminado (mesmo sem merge-verificado); uma worktree acabada de criar não; um commit novo volta a vigiá-lo', () => {
  const r = repo();
  try {
    r.g(r.d, iso(antes(600)), 'checkout', '-q', '-b', 'fix-501', 'main');
    r.commit(r.d, antes(500), 'a'); r.commit(r.d, antes(490), 'b');
    r.g(r.d, iso(antes(400)), 'checkout', '-q', '-b', 'lote-b', 'main');
    r.g(r.d, iso(antes(400)), 'merge', '--ff-only', '-q', 'fix-501'); // lote-b contém a ponta de fix-501 (um lote que não é o do ramo)
    r.g(r.d, iso(antes(400)), 'checkout', '-q', 'main');
    const w = `${r.d}-wt/fix-501`;
    r.g(r.d, iso(antes(400)), 'worktree', 'add', '-q', w, 'fix-501');
    const nova = r.worktree('fix-502'); // criada de main: a ponta também está contida, mas nunca teve trabalho
    const o = corre(r);
    assert.equal(o.linhas.find((l) => l.id === 'fix-501').estado, 'terminado');
    assert.notEqual(o.linhas.find((l) => l.id === 'fix-502')?.estado, 'terminado', nova);
    r.commit(w, antes(100), 'c'); // trabalho novo no mesmo ramo, depois da integração
    assert.equal(corre(r).linhas.find((l) => l.id === 'fix-501').estado, 'PARADO');
  } finally { r.limpa(); }
});

// #614: um ramo sem commits próprios (criado e avançado por fast-forward para a ponta do lote) não é «terminado»: o implementador parado antes do 1.º commit é o caso que o vigia existe para apanhar
test('#614: um ramo sem commits próprios cuja ponta é a do lote é vigiado (não terminado); com um commit próprio já integrado é terminado', () => {
  const r = repo();
  try {
    r.g(r.d, iso(antes(600)), 'checkout', '-q', '-b', 'lote-b', 'main');
    r.commit(r.d, antes(500), 'l1'); r.commit(r.d, antes(490), 'l2');
    r.g(r.d, iso(antes(400)), 'checkout', '-q', 'main');
    const w = r.worktree('fix-601');
    r.g(w, iso(antes(400)), 'merge', '--ff-only', '-q', 'lote-b'); // a ponta do ramo é a do lote, sem nenhum commit do implementador
    const linha = corre(r).linhas.find((l) => l.id === 'fix-601');
    assert.ok(linha, 'o ramo aparece na lista do vigia');
    assert.notEqual(linha.estado, 'terminado', JSON.stringify(linha));
    const horasDepois = corre(r, { agora: iso(Date.now() + 6 * 3600e3) }).linhas.find((l) => l.id === 'fix-601'); // o ramo nasceu agora (a worktree é real): 6 h depois, sem nenhum efeito
    assert.equal(horasDepois.estado, 'PARADO', JSON.stringify(horasDepois));
    r.commit(w, antes(300), 'c'); r.g(r.d, iso(antes(200)), 'checkout', '-q', 'lote-b'); r.g(r.d, iso(antes(200)), 'merge', '--ff-only', '-q', 'fix-601');
    assert.equal(corre(r).linhas.find((l) => l.id === 'fix-601').estado, 'terminado', 'com um commit próprio já no lote');
  } finally { r.limpa(); }
});

// ---- P16, critério 1: oráculo do «nunca pelo texto de estado», limites pela configuração e ramos da configuração ----
const CONFIG = (extra) => JSON.stringify({ versao: 1, projeto: { nome: 'rascunho' }, perfil_stack: 'neutro', ...extra });

test('P16 oráculo: o checkpoint diz «a trabalhar» e não há nenhum efeito dentro do limite → PARADO (vigia e CLI, saída 1); o mesmo num registo com estado «a trabalhar»', () => {
  const r = repo();
  try {
    const w = r.worktree('fix-701'); r.commit(w, antes(120), 'a');
    r.checkpoint('implementador-701', '# implementador-701\n## ESTADO\n- a trabalhar: falta só o último teste\n', antes(45));
    const pasta = join(r.d, 'pesquisas', 'rev-7'); mkdirSync(pasta, { recursive: true });
    const f = join(pasta, 'achados.md'); writeFileSync(f, 'a trabalhar\n'); utimesSync(f, new Date(antes(50)), new Date(antes(50)));
    const registo = join(r.d, 'registo.json');
    writeFileSync(registo, JSON.stringify([{ id: 'rev-7', tipo: 'revisor', fontes: [pasta], estado: 'a trabalhar', texto: 'a trabalhar' }]));
    const o = corre(r, { registo });
    const impl = o.linhas.find((l) => l.id === 'fix-701'), rev = o.linhas.find((l) => l.id === 'rev-7');
    assert.equal(impl.estado, 'PARADO', JSON.stringify(impl));
    assert.equal(impl.ultimo.fonte, 'checkpoint', 'o checkpoint de há 45 min é o efeito mais recente; o texto dele não conta');
    assert.equal(rev.estado, 'PARADO', JSON.stringify(rev));
    assert.equal(o.codigo, 1);
    const cli = spawnSync('node', [SCRIPT, '--raiz', r.d, '--agora', iso(AGORA)], { encoding: 'utf8', windowsHide: true });
    assert.equal(cli.status, 1, cli.stdout + cli.stderr);
    assert.match(cli.stdout, /fix-701\s+implementador\s+PARADO\s+30 min \(omissão\)\s+checkpoint há 45 min/);
  } finally { r.limpa(); }
});

test('P16: sem histórico, o limite de cada tipo vem de vigia.limites_padrao_s do forge.config.json; sem configuração, os padrões do esquema; configuração inválida sai com 3', () => {
  const r = repo();
  try {
    const pasta = join(r.d, 'pesquisas', 'rev-8'); mkdirSync(pasta, { recursive: true });
    const f = join(pasta, 'achados.md'); writeFileSync(f, 'rascunho\n'); utimesSync(f, new Date(antes(90)), new Date(antes(90)));
    const registo = join(r.d, 'registo.json');
    writeFileSync(registo, JSON.stringify([{ id: 'rev-8', tipo: 'revisor', fontes: [pasta] }]));
    const sem = corre(r, { registo });
    assert.deepEqual(Object.fromEntries(Object.entries(sem.limites).map(([k, v]) => [k, v.limite_s])), PADRAO_S, 'sem forge.config.json: os padrões do esquema são os PADRAO_S');
    assert.equal(sem.linhas.find((l) => l.id === 'rev-8').estado, 'PARADO');
    writeFileSync(join(r.d, 'forge.config.json'), CONFIG({ vigia: { limites_padrao_s: { revisor: 7200 } } }));
    const com = corre(r, { registo });
    const l = com.linhas.find((x) => x.id === 'rev-8');
    assert.equal(l.limite_s, 7200); assert.equal(l.estado, 'ok'); assert.match(l.origem, /omissão/);
    assert.equal(com.limites.implementador.limite_s, PADRAO_S.implementador, 'os tipos que a configuração não nomeia ficam com o padrão');
    writeFileSync(join(r.d, 'forge.config.json'), CONFIG({ vigia: { limites_padrao_s: { revisor: 10 } } }));
    const cli = spawnSync('node', [SCRIPT, '--raiz', r.d, '--agora', iso(AGORA)], { encoding: 'utf8', windowsHide: true });
    assert.equal(cli.status, 3, cli.stdout + cli.stderr);
    assert.match(cli.stderr, /vigia\.limites_padrao_s\.revisor/);
  } finally { r.limpa(); }
});

test('P16: as durações das unidades do executor (.forge/resultados/*.json do nucleo/motor) dão o limite do merge e da suíte', () => {
  const r = repo();
  try {
    assert.equal(corre(r).limites.merge.limite_s, PADRAO_S.merge);
    mkdirSync(join(r.d, '.forge', 'resultados'), { recursive: true });
    writeFileSync(join(r.d, '.forge', 'resultados', 'r1.json'), JSON.stringify({ unidades: [40, 45, 50, 55, 60, 70].map((m, i) => ({ ficheiro: `t${i}`, estado: 'pass', duracao_s: m * 60 })) }));
    const lim = corre(r).limites;
    assert.equal(lim.merge.limite_s, 105 * 60, JSON.stringify(lim.merge)); // p95 = 70 min × 1,5
    assert.match(lim.merge.origem, /histórico/);
    assert.equal(lim.suite.limite_s, 105 * 60);
  } finally { r.limpa(); }
});

test('P16: os ramos de base vêm da configuração (ramos.prefixo_lote): o lote fica de fora, a ponta integrada nele é terminada e um ramo com o prefixo antigo é vigiado', () => {
  const r = repo();
  try {
    writeFileSync(join(r.d, 'forge.config.json'), CONFIG({ ramos: { prefixo_lote: 'lt-' } }));
    r.worktree('lt-q');
    const w = r.worktree('fix-801'); r.commit(w, antes(100), 'a');
    r.g(r.d, iso(antes(90)), 'branch', 'lt-b', 'fix-801'); // o lote lt-b contém a ponta de fix-801
    const outro = r.worktree('lote-z'); r.commit(outro, antes(5), 'z');
    const o = corre(r);
    assert.equal(o.linhas.find((l) => l.id === 'lt-q'), undefined);
    assert.equal(o.linhas.find((l) => l.id === 'fix-801').estado, 'terminado');
    assert.equal(o.linhas.find((l) => l.id === 'lote-z')?.estado, 'ok');
  } finally { r.limpa(); }
});
