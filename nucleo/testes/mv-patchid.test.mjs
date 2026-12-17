// P12 (porta do mv-patchid-551 do projeto anterior): o veredito por `git patch-id` com reverificação por níveis, só em replay (nada corre ao vivo). Determinístico:
// repositório git temporário e provas sintéticas com `descreve` injetado; nunca depende de um motor em execução.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CacheDeVeredito, ControloDeRebases, carregaProvas, compara, configDasChecagens, decidirNivel, patchIdDe, replayGrupo, replayPatchId, formata } from '../motor/mv-patchid.mjs';

const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const suitesDe = (fs) => [...new Set(fs.map((f) => (f.startsWith('back/') ? 'back' : f.startsWith('front/') ? 'front' : 'docs')))].sort();

// ---- a chave é o patch-id (estável num rebase) e a configuração das checagens ----
test('o mesmo patch depois de um rebase sem mudança tem o mesmo patch-id; um patch diferente não', () => {
  const d = mkdtempSync(join(tmpdir(), 'pid-'));
  try {
    git(d, 'init', '-q', '-b', 'main');
    writeFileSync(join(d, 'a.txt'), 'linha1\nlinha2\nlinha3\n'); git(d, 'add', '.'); git(d, 'commit', '-q', '-m', 'base');
    const base = git(d, 'rev-parse', 'HEAD');
    git(d, 'checkout', '-q', '-b', 'ticket'); writeFileSync(join(d, 'a.txt'), 'linha1\nlinha2\nlinha3\nnova\n'); git(d, 'commit', '-qam', 'ticket');
    const antes = patchIdDe(d, base, 'HEAD');
    git(d, 'checkout', '-q', 'main'); writeFileSync(join(d, 'b.txt'), 'lote avançou\n'); git(d, 'add', '.'); git(d, 'commit', '-q', '-m', 'lote');
    git(d, 'checkout', '-q', 'ticket'); git(d, 'rebase', '-q', 'main');
    assert.notEqual(git(d, 'rev-parse', 'HEAD'), git(d, 'rev-parse', 'ORIG_HEAD'), 'o rebase mudou o sha');
    assert.equal(patchIdDe(d, git(d, 'rev-parse', 'main'), 'HEAD'), antes, 'mesmo patch-id após o rebase');
    writeFileSync(join(d, 'a.txt'), 'linha1\nlinha2\nlinha3\noutra\n'); git(d, 'commit', '-qam', 'muda');
    assert.notEqual(patchIdDe(d, git(d, 'rev-parse', 'main'), 'HEAD'), antes);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('o veredito encontra-se pela chave (patch-id + configuração); configuração alterada invalida', () => {
  const c = new CacheDeVeredito();
  c.guardar('P1', 'cfgA', { veredito: 'VERDE', base: 'x1', ficheiros: ['back/a.py'] });
  assert.equal(c.obter('P1', 'cfgA').veredito, 'VERDE');
  assert.equal(c.obter('P1', 'cfgB'), undefined, 'checagens mudaram → invalidado');
  assert.equal(c.obter('P2', 'cfgA'), undefined);
});

test('a configuração das checagens é a do forge.config.json do commit (manifesto e mapa que ele nomeia); mudar o mapa muda a chave; sem config válida, vazia', () => {
  const d = mkdtempSync(join(tmpdir(), 'pid-cfg-'));
  try {
    git(d, 'init', '-q', '-b', 'main');
    writeFileSync(join(d, 'x.txt'), 'x\n'); git(d, 'add', '.'); git(d, 'commit', '-q', '-m', 'sem config');
    assert.equal(configDasChecagens(d, 'HEAD'), '');
    mkdirSync(join(d, 'cfg'));
    writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', manifesto: { suites: 'cfg/s.json', mapa: 'cfg/m.json' } }));
    writeFileSync(join(d, 'cfg', 's.json'), '{"versao":1,"suites":[]}'); writeFileSync(join(d, 'cfg', 'm.json'), '{"versao":2}');
    git(d, 'add', '.'); git(d, 'commit', '-q', '-m', 'config');
    const c1 = configDasChecagens(d, 'HEAD');
    assert.match(c1, /^[0-9a-f]{40}:[0-9a-f]{40}$/);
    writeFileSync(join(d, 'cfg', 'm.json'), '{"versao":2,"neutros":["docs"]}'); git(d, 'commit', '-qam', 'mapa');
    assert.notEqual(configDasChecagens(d, 'HEAD'), c1);
    writeFileSync(join(d, 'x.txt'), 'y\n'); git(d, 'commit', '-qam', 'outro ficheiro');
    assert.equal(configDasChecagens(d, 'HEAD'), configDasChecagens(d, 'HEAD~1'), 'um ficheiro fora das checagens não muda a chave');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---- um caso de cada nível ----
const entrada = { veredito: 'VERDE', base: 'x1', ficheiros: ['back/a.py'] };
test('nível A (o lote não toca no patch nem nas suítes dele) → só as checagens do patch', () => {
  const r = decidirNivel({ entrada, patch: ['back/a.py'], delta: ['front/x.tsx'], suitesDe, baseline: ['back', 'front'] });
  assert.deepEqual([r.nivel, r.suites], ['A', ['back']]);
});
test('nível B (o lote mexeu em suítes que o patch também cobre, ou no mesmo ficheiro) → checagens do patch + as que o lote toca nelas', () => {
  const r = decidirNivel({ entrada, patch: ['back/a.py'], delta: ['back/b.py', 'front/x.tsx'], suitesDe, baseline: ['back', 'front', 'docs'] });
  assert.deepEqual([r.nivel, r.suites], ['B', ['back', 'front']]);
  assert.equal(decidirNivel({ entrada, patch: ['back/a.py'], delta: ['back/a.py'], suitesDe, baseline: ['back'] }).nivel, 'B', 'ficheiro mudado dos dois lados');
});
test('sem veredito em cache, vermelho em cache ou conflito → verificação completa (a de hoje)', () => {
  const base = { patch: ['back/a.py'], delta: ['front/x.tsx'], suitesDe, baseline: ['back', 'front'] };
  for (const extra of [{ entrada: undefined }, { entrada: { ...entrada, veredito: 'VERMELHO' } }, { entrada, conflito: true }]) {
    const r = decidirNivel({ ...base, ...extra });
    assert.deepEqual([r.nivel, r.suites], ['completa', ['back', 'front']]);
  }
});

test('o 3.º rebase forçado do mesmo ticket para e escala; o 4.º nunca se tenta; outro ticket tem a sua conta', () => {
  const c = new ControloDeRebases();
  assert.deepEqual([c.rebaseForcado('t1').continuar, c.rebaseForcado('t1').continuar], [true, true]);
  const terceiro = c.rebaseForcado('t1');
  assert.deepEqual([terceiro.continuar, terceiro.escalar, terceiro.n], [false, true, 3]);
  assert.throws(() => c.rebaseForcado('t1'), /escalado/);
  assert.equal(c.rebaseForcado('t2').continuar, true);
});

// ---- o replay, o oráculo dos vermelhos perdidos e a comparação ----
const prova = (id, ticket, quando, o = {}) => ({ id, ticket, destino: 'lote', quando, patchId: o.patchId ?? `P-${ticket}`, config: o.config ?? 'c1', ficheirosTicket: o.t ?? ['back/a.py'], ficheirosLote: o.l ?? [], conflito: !!o.conflito,
  suites: o.suites ?? ['back', 'front', 'docs'], duracoes: o.duracoes ?? { back: 60, front: 120, docs: 30 }, novas: o.novas ?? [] });

test('um veredito verde reaproveitado poupa corridas e minutos e não perde nenhum vermelho', () => {
  const provas = [prova('p1', 't1', '2026-12-01'), prova('p2', 't1', '2026-12-02', { l: ['front/x.tsx'], patchId: 'P-t1' })]; // 2.ª: o lote avançou, mesmo patch
  const r = replayPatchId(provas, { suitesDe, descreve: (p, anterior) => ({ delta: anterior ? p.ficheirosLote : [] }) });
  assert.deepEqual([r.provas, r.hits, r.perdidos], [2, 1, 0]);
  assert.equal(r.segundos, 210 + 60, 'a 1.ª completa (210 s); a 2.ª só o patch (back, 60 s)');
  assert.equal(r.segundosBase, 420);
});
test('o oráculo não é vazio: uma NOVA FALHA numa suíte que o nível não reverifica conta como vermelho perdido', () => {
  const provas = [prova('p1', 't1', '2026-12-01'), prova('p2', 't1', '2026-12-02', { l: ['front/x.tsx'], novas: [{ id: 'e2e::x', suite: 'front' }] })];
  assert.equal(replayPatchId(provas, { suitesDe, descreve: (p, a) => ({ delta: a ? p.ficheirosLote : [] }) }).perdidos, 1);
});
test('o complemento do Windows (X@windows) reverifica-se com o grupo X; o «teto» finge um veredito verde para toda a prova', () => {
  const ps = [prova('p1', 't1', '2026-12-01', { suites: ['back-01', 'back-02', 'back@windows', 'front'], duracoes: { 'back-01': 10, 'back-02': 20, 'back@windows': 30, front: 40 }, novas: [{ id: 'w', suite: 'back@windows' }], t: ['back/a.py'], l: ['front/x.tsx'] })];
  const sd2 = (fs) => [...new Set(fs.map((f) => (f.startsWith('back/') ? 'back-01' : 'front')))].sort();
  const r = replayPatchId(ps, { suitesDe: sd2, descreve: (p) => ({ delta: p.ficheirosLote }), teto: true });
  assert.deepEqual([r.niveis.A, r.perdidos, r.segundos], [1, 0, 10 + 30], 'só back-01 e o seu complemento correm; o ticket não toca em back-02 nem em front');
});
test('um patch diferente (outro patch-id) ou outra configuração faz verificação completa', () => {
  const provas = [prova('p1', 't1', '2026-12-01'), prova('p2', 't1', '2026-12-02', { patchId: 'outro' }), prova('p3', 't1', '2026-12-03', { config: 'c2' })];
  const r = replayPatchId(provas, { suitesDe, descreve: () => ({ delta: [] }) });
  assert.deepEqual([r.hits, r.segundos], [0, 630]);
});

test('o grupo (bisseção) acha exatamente os culpados; conta corridas e minutos contra um a um', () => {
  const ms = ['a', 'b', 'c', 'd'].map((t, i) => prova(`p${i}`, t, `2026-12-0${i + 1}`, { novas: t === 'c' ? [{ id: 'x', suite: 'back' }] : [] }));
  const r = replayGrupo(ms, 4);
  assert.deepEqual(r.culpados, ['c']);
  assert.deepEqual([r.corridas, r.umAUm], [5, 4]); // 4 → (a,b) → (c,d) → c → d : 1 + 2 + 2
  assert.equal(r.perdidos, 0);
  assert.equal(replayGrupo(ms.filter((m) => m.ticket !== 'c'), 3).corridas, 1, 'sem vermelhos: 1 corrida para os 3');
});

test('a tabela traz as duas formas e as métricas', () => {
  const t = formata({ umAUm: { corridas: 10, minutos: 50, perdidos: 0 }, grupo: { 2: { corridas: 11, minutos: 52, perdidos: 0 } }, patchId: { corridas: 10, minutos: 40, perdidos: 0, hits: 3, niveis: { A: 2, B: 1, completa: 7 } } });
  for (const x of ['um a um', 'grupo k=2', 'patch-id', '| 10 | 40 |']) assert.ok(t.includes(x), x);
});

test('as provas guardadas de um projeto (forge.config.json, manifesto e mapa) carregam-se e o replay compara as formas sem perder vermelhos', async () => {
  const d = mkdtempSync(join(tmpdir(), 'pid-repo-'));
  try {
    git(d, 'init', '-q', '-b', 'lote-x');
    const escreve = (rel, txt) => { mkdirSync(join(d, rel, '..'), { recursive: true }); writeFileSync(join(d, rel), txt); };
    escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
    escreve('forge/suites.json', JSON.stringify({ versao: 1, suites: [{ nome: 'front', grupo: 'frontend', comando: 'x' }, { nome: 'api', grupo: 'backend', comando: 'y' }] }));
    escreve('forge/mapa-suites.json', JSON.stringify({ versao: 2, grupos: { frontend: { raiz: 'web' }, backend: { raiz: 'api' } } }));
    escreve('web/a.mjs', '1\n'); git(d, 'add', '.'); git(d, 'commit', '-q', '-m', 'base');
    const A = git(d, 'rev-parse', 'HEAD');
    git(d, 'checkout', '-q', '-b', 't1'); escreve('api/b.py', 'b\n'); git(d, 'add', '.'); git(d, 'commit', '-q', '-m', 't1');
    const B = git(d, 'rev-parse', 'HEAD');
    const pasta = join(d, '.forge', 'merge-verificado'); mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, `${B.slice(0, 7)}-${A.slice(0, 7)}.json`), JSON.stringify({ origem: { ref: 't1', sha: B }, destino: { ref: 'lote-x', sha: A }, quando: '2026-12-01T10:00:00Z', codigo: 1, suites: ['api'], falhas: [{ id: 'api::x', suite: 'api', classe: 'nova' }], conflitos: [] }));
    const provas = carregaProvas([pasta], d);
    assert.equal(provas.length, 1);
    assert.deepEqual([provas[0].ticket, provas[0].destino, provas[0].ficheirosTicket, provas[0].novas.length], ['t1', 'lote-x', ['api/b.py'], 1]);
    assert.match(provas[0].config, /^[0-9a-f]{40}:[0-9a-f]{40}$/, 'a chave vem do manifesto e do mapa da config');
    const r = await compara(provas, d);
    assert.deepEqual([r.nProvas, r.todos.patchId.perdidos, r.todos.teto.perdidos, r.todos.teto.niveis.A], [1, 0, 0, 1], 'no teto, a suíte do patch (api, pelo mapa) reverifica o vermelho');
    const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../motor/mv-patchid.mjs', import.meta.url)), '--pasta', pasta, '--raiz', d], { encoding: 'utf8', windowsHide: true });
    assert.equal(cli.status, 0, cli.stdout + cli.stderr);
    assert.match(cli.stdout, /^1 provas, 1 tickets distintos/);
    assert.match(cli.stdout, /\| patch-id \(teto: veredito sempre em cache\) \| 1 \| /);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
