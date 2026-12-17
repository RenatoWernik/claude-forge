// Critério 4 do P10a (emendas 2, 3 e 13): cada seam com um falso pela mesma interface que o pacote de entrega vai ligar (mv-seams.mjs), e, sem o seam
// instalado, a opção sai com 2 antes de qualquer worktree ou a saída diz numa linha o que não correu. Repositórios sintéticos; executor e git reais.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executa } from '../motor/executor.mjs';
import { MANIFESTO, emProcesso, emProcessoOuErro, ghFalso, repo, tabelaDoFecho } from './apoio/mv-repo.mjs';

const INSTALADOR = fileURLToPath(new URL('./apoio/instalador-falso.mjs', import.meta.url));
const ladoAeB = (r, de = 'base') => { r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'), de); r.ramo('lado-b', () => r.escreve('web/lib/o.txt', 'b'), de); };
const umaWorktree = (r) => assert.equal(r.g('worktree', 'list').split('\n').length, 1, 'nenhuma worktree descartável ficou');

// Os seams já entregues (P10b: lotes, retoma, histórico, destacado) instalam-se em motor/: a sua falta prova-se em processo, com o seam a null.
const SEM_P10B = { lotes: null, retoma: null, historico: null, destacado: null };
test('sem o seam instalado, cada opção de um pacote posterior sai 2 antes de qualquer worktree, com o pacote que a entrega', async () => {
  const r = repo();
  try {
    ladoAeB(r);
    // os pacotes destas opções já estão entregues (P10b, P12, P13): a falta prova-se em processo, com o seam a null
    const g = await emProcessoOuErro(r, ['--grupo', 'lado-a,lado-b', 'lote-x'], { seams: { grupo: null } });
    assert.equal(g.erro?.constructor.name, 'Uso', String(g.erro));
    assert.match(g.erro.message, /opção entregue no P12 \(não instalada/);
    for (const args of [['lado-b', 'lote-x', '--aplicar', '--lote-pronto'], ['lado-b', 'lado-a', '--destacado']]) {
      const x = await emProcessoOuErro(r, args, { seams: SEM_P10B });
      assert.equal(x.erro?.constructor.name, 'Uso', `${args.join(' ')}: ${x.erro}`);
      assert.match(x.erro.message, /opção entregue no P10b \(não instalada/, args.join(' '));
    }
    // o seam do CI já é real (P13): sem um origin do GitHub, --ci sai 2 antes de qualquer worktree e sem ele as suítes correm no executor local
    const ci = r.corre(['lado-b', 'lado-a', '--ci']);
    assert.equal(ci.status, 2, ci.stdout + ci.stderr);
    assert.match(ci.stderr, /--ci: o CI não pode correr aqui \(o origin \(nenhum\) não é o GitHub\)/);
    umaWorktree(r);
    const o = r.corre(['lado-b', 'lado-a']);
    assert.equal(o.status, 0, o.stdout + o.stderr);
    assert.match(o.stdout, /CI não usado \(o origin \(nenhum\) não é o GitHub\); executor local/);
    assert.doesNotMatch(o.stdout, /não instalados \(não correm\)/, 'a retoma e a ordem (P10b), a entrada da fila (P11), a entrega E2E e a DORA (P15) estão instaladas');
    const p = await emProcesso(r, ['lado-b', 'lado-a'], { seams: { ...SEM_P10B, entrega: null, dora: null } });
    assert.match(p.texto, /não instalados \(não correm\): retoma \(P10b\), ordem pelo histórico \(P10b\), entrega E2E \(P15\), DORA no fecho \(P15\)/);
    const e = await emProcesso(r, ['lado-b', 'lado-a'], { seams: { entrada: null } }); // P11: a falta prova-se em processo (seam a null)
    assert.match(e.texto, /não instalados \(não correm\):.*entrada da fila \(P11\)/);
  } finally { r.limpa(); }
});

test('sem o mv-ci (seam em falta), --ci e --ci-fluxo saem 2 com o pacote que os entrega (P13) e sem eles a linha diz «CI não instalado»', async () => {
  const r = repo();
  try {
    ladoAeB(r);
    for (const args of [['lado-b', 'lado-a', '--ci'], ['lado-b', 'lado-a', '--ci-fluxo', 'base']]) {
      const o = await emProcessoOuErro(r, args, { seams: { ci: null } });
      assert.match(String(o.erro?.message), /opção entregue no P13 \(não instalada/, args.join(' '));
    }
    umaWorktree(r);
    const o = await emProcessoOuErro(r, ['lado-b', 'lado-a'], { seams: { ci: null } });
    assert.equal(o.codigo, 0, String(o.erro?.stack) + o.texto);
    assert.match(o.texto, /CI não usado \(CI não instalado \(P13\)\); executor local/);
  } finally { r.limpa(); }
});

test('preflight (P14a): com `ambiente` e sem o gancho do perfil sai 4 sem correr nada; o `env` que o gancho devolve chega às suítes e sai no fim', async () => {
  const comAmbiente = { ...MANIFESTO, ambiente: ['MV_X'], suites: [{ ...MANIFESTO.suites[0], comando: ['node', '-e', "if (process.env.MV_DA_WORKTREE !== 'sim') process.exit(1); console.log('TAP version 13\\nok 1 - env\\n1..1')"], formato: 'tap' }] };
  const r = repo({ manifesto: comAmbiente });
  try {
    ladoAeB(r);
    let o = await emProcessoOuErro(r, ['lado-b', 'lado-a']);
    assert.equal(o.erro?.constructor.name, 'Ambiente', String(o.erro));
    assert.match(o.erro.message, /não tem o gancho `preflight`/); // P14a: a mensagem passou a ser a do preflight do núcleo (forge/motor/preflight.mjs)
    umaWorktree(r);
    const chamadas = [];
    // P14a: o núcleo verifica as variáveis do manifesto (MV_X) com o ambiente que o gancho devolve
    o = await emProcessoOuErro(r, ['lado-b', 'lado-a'], { preflight: ({ raiz, suites }) => { chamadas.push([raiz, suites]); return { problemas: [], env: { MV_DA_WORKTREE: 'sim', MV_X: '1' } }; } });
    assert.equal(o.erro, null, String(o.erro?.stack));
    assert.equal(o.codigo, 0, o.texto);
    assert.deepEqual(chamadas.map(([, s]) => s), [['front']]);
    assert.equal(process.env.MV_DA_WORKTREE, undefined, 'o ambiente do chamador volta no fim');
    o = await emProcessoOuErro(r, ['lado-b', 'lado-a'], { preflight: () => ({ problemas: ['porta do banco fechada'] }) });
    assert.match(String(o.erro?.message), /preflight AMBIENTE: porta do banco fechada/);
  } finally { r.limpa(); }
});

// um falso do mv-ci (P13): corre no executor local o que receber, menos os complementos `@windows` (registados à parte)
function ciFalso({ complementos = [], viavel = null } = {}) {
  const chamadas = [];
  return { chamadas, seam: {
    CiIndisponivel: class extends Error {}, ciViavel: () => viavel, fluxoDaMain: () => null, complementosLocais: () => complementos,
    executaCi: (a, p) => { const i = a.indexOf('--suites'); chamadas.push(a[i + 1] ?? a.join(' ')); const b = [...a]; if (i >= 0) b[i + 1] = a[i + 1].split(',').filter((n) => !n.endsWith('@windows')).join(','); return p.executaLocal(b, p); },
  } };
}
test('CI (P13): no modo auto o seam do CI corre as suítes; --local não o usa; --ci sem CI viável sai 2; o complemento Windows (#710) só corre com código sensível', async () => {
  const r = repo({ config: { manifesto: { windows_sensivel: 'forge/windows.json' } } });
  try {
    r.escreve('forge/windows.json', JSON.stringify({ globs: [{ glob: 'web/sensivel/**', motivo: 'teste' }] })); r.g('add', '.'); r.g('commit', '-q', '-m', 'lista');
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a'));
    r.ramo('lado-b', () => r.escreve('docs/x.md', 'x\n'));
    r.ramo('lado-s', () => r.escreve('web/sensivel/x.mjs', 'export {};\n'));
    const compl = [{ nome: 'front@windows', comando: ['node', '--test', 'web/lib/w.test.mjs'] }];
    let c = ciFalso({ complementos: compl });
    let o = await emProcesso(r, ['lado-b', 'lado-a'], { seams: { ci: c.seam }, ci: { viavel: true } });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /complemento Windows SALTADO \(#710\): .*nenhum toca em código sensível ao Windows \(lista forge\/windows\.json\)/);
    assert.deepEqual(c.chamadas, ['front']);
    c = ciFalso({ complementos: compl });
    o = await emProcesso(r, ['lado-s', 'lado-a'], { seams: { ci: c.seam }, ci: { viavel: true } });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /complemento Windows CORRE no PC \(#710\): .*web\/sensivel\/x\.mjs \(regra web\/sensivel\/\*\*\)/);
    assert.deepEqual(c.chamadas, ['front,front@windows']);
    c = ciFalso();
    o = await emProcesso(r, ['lado-b', 'lado-a', '--local'], { seams: { ci: c.seam }, ci: { viavel: true } });
    assert.equal(o.codigo, 0, o.texto);
    assert.deepEqual(c.chamadas, [], '--local nunca chama o CI');
    o = await emProcessoOuErro(r, ['lado-b', 'lado-a', '--ci'], { seams: { ci: ciFalso({ viavel: 'sem gh' }).seam } });
    assert.match(String(o.erro?.message), /--ci: o CI não pode correr aqui \(sem gh\)/);
  } finally { r.limpa(); }
});

test('entrada da fila (P11) e entrega E2E (P15): só no ticket → lote; a entrada que reprova sai 1 sem a corrida longa; --sem-entrada salta-a; a entrega em falta sai 2', async () => {
  const r = repo();
  try {
    r.comOrigin();
    r.ramo('lote-x', () => r.escreve('web/lib/lote.txt', 'l'));
    r.ramo('ticket', () => r.escreve('web/lib/t.txt', 't'), 'lote-x');
    const corridas = [], entregas = [];
    const executar = (a, x) => { corridas.push(a); return executa(a, x); };
    const entrega = { exige: (raiz, o) => { entregas.push(o.origem); return o.origem === 'ticket' && entregas.length === 1 ? ['falta o registo da entrega'] : []; } };
    const entrada = { entradaFila: () => ({ estado: 'nova' }), blocosComNode: () => [] };
    let o = await emProcessoOuErro(r, ['ticket', 'lote-x'], { executar, entrada: entrada.entradaFila, seams: { entrega } });
    assert.match(String(o.erro?.message), /entrega E2E \(#591\): ticket não traz o campo E2E em ordem:\n {2}falta o registo da entrega/);
    umaWorktree(r);
    o = await emProcesso(r, ['ticket', 'lote-x'], { executar, entrada: entrada.entradaFila, seams: { entrega } });
    assert.equal(o.codigo, 1, o.texto);
    assert.match(o.texto, /REPROVADO na entrada da fila \(#549\); a corrida longa não arrancou/);
    assert.equal(corridas.length, 0, 'nenhuma suíte correu');
    o = await emProcesso(r, ['ticket', 'lote-x', '--sem-entrada'], { executar, entrada: entrada.entradaFila, seams: { entrega } });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /ENTRADA SALTADA \(--sem-entrada\)/);
    assert.ok(corridas.length > 0);
    r.ramo('m2', () => r.escreve('web/lib/m2.txt', 'm')); r.g('push', '-q', 'origin', 'm2:main'); // a principal avança: principal → lote é uma junção a sério
    o = await emProcesso(r, ['origin/main', 'lote-x'], { executar, entrada: entrada.entradaFila, seams: { entrega } });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /suítes afetadas/, 'principal → lote correu as suítes');
    assert.doesNotMatch(o.texto, /entrada da fila \(#549\)/, 'principal → lote: sem entrada');
    assert.deepEqual(entregas, ['ticket', 'ticket', 'ticket'], 'principal → lote: sem entrega');
  } finally { r.limpa(); }
});

test('ordem e retoma (P10b) e DORA (P15): a ordem do histórico chega ao executor, a retoma semeada continua (--continuar), a DORA corre só no fecho lote → principal verde', async () => {
  const r = repo({ manifesto: { ...MANIFESTO, suites: [MANIFESTO.suites[0], { ...MANIFESTO.suites[0], nome: 'front2' }] } });
  const gh = ghFalso(mkdtempSync(join(tmpdir(), 'gh-mv-')), 470);
  try {
    r.g('branch', 'main', 'base');
    r.ramo('lote-y', () => r.escreve('web/lib/o.txt', 'b'));
    const fecho = join(r.d, '.forge', 'fechos', 'fecho-lote-y'); mkdirSync(fecho, { recursive: true }); writeFileSync(join(fecho, 'achados.md'), tabelaDoFecho(470));
    const corridas = [], espelhos = [], doras = [];
    const seams = {
      historico: { lerHistorico: () => [], ordemDeSuites: (h, suites) => [...suites].reverse() },
      retoma: { chaveDeRetoma: () => 'chave', limpaAntigas: () => {}, semeia: () => 1, espelha: (dir, w, V, x) => espelhos.push(x.chave) },
      dora: { correr: (lote) => { doras.push(lote); return { lote }; } },
    };
    const o = await emProcesso(r, ['lote-y', 'main'], { gh, seams, executar: (a, x) => { corridas.push(a); return executa(a, x); } });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /ORDEM \(#548.*\): front2, front/);
    assert.match(o.texto, /RETOMA \(#484, junção\)/);
    assert.deepEqual(corridas[0].slice(corridas[0].indexOf('--ordem'), corridas[0].indexOf('--ordem') + 2), ['--ordem', 'front2,front']);
    assert.ok(corridas[0].includes('--continuar'), 'a 1.ª volta de uma retoma semeada já continua');
    assert.ok(espelhos.length > 0 && espelhos.every((x) => x === 'chave'));
    assert.deepEqual(doras, ['lote-y']);
    r.ramo('ticket', () => r.escreve('web/lib/t.txt', 't'));
    assert.equal((await emProcesso(r, ['ticket', 'base', '--so', 'front'], { seams })).codigo, 0);
    assert.deepEqual(doras, ['lote-y'], 'a DORA só corre no fecho de um lote');
  } finally { r.limpa(); rmSync(dirname(gh), { recursive: true, force: true }); }
});

test('--destacado (P10b): o lançamento à parte recebe os argumentos sem --destacado e volta já com 0, sem tomar o cadeado (é o filho que o toma)', async () => {
  const r = repo();
  try {
    ladoAeB(r);
    const lancados = [];
    const destacado = { lancaDestacado: (argv, x) => { lancados.push({ argv, ...x }); return { pid: 1, log: 'l', registo: 'g' }; } };
    const o = await emProcesso(r, ['lado-b', 'lado-a', '--destacado'], { seams: { destacado } });
    assert.equal(o.codigo, 0, o.texto);
    assert.match(o.texto, /DESTACADO \(pid 1\)/);
    assert.equal(lancados.length, 1);
    assert.ok(!lancados[0].argv.includes('--destacado') && lancados[0].argv.includes('lado-b'), lancados[0].argv.join(' '));
    assert.equal(lancados[0].raiz, r.d);
    assert.match(lancados[0].script, /merge-verificado\.mjs$/);
    assert.ok(!existsSync(join(r.d, '.forge', 'merge-verificado', 'cadeado.lock')));
  } finally { r.limpa(); }
});

test('grupo (P12): `--grupo` chama o emGrupo do seam com os tickets e cada sub-corrida é uma corrida normal (o cadeado não se toma duas vezes)', async () => {
  const r = repo();
  try {
    ladoAeB(r);
    const pedidos = [];
    const grupo = { MAX_GRUPO: 4, lerProvaDe: () => () => null, emGrupo: async (a, { verificar }) => { pedidos.push(a.tickets); return verificar('lado-b'); } };
    const o = await emProcesso(r, ['--grupo', 'lado-b,lado-a', 'lado-a'], { seams: { grupo } });
    assert.equal(o.codigo, 0, o.texto);
    assert.deepEqual(pedidos, [['lado-b', 'lado-a']]);
    assert.match(o.texto, /VERDE/);
    const x = await emProcessoOuErro(r, ['--grupo', 'lado-b', 'lado-a'], { seams: { grupo } });
    assert.match(String(x.erro?.message), /--grupo: 2 a 4 tickets diferentes/);
  } finally { r.limpa(); }
});

test('--sem-deps (P14b): sem ele as dependências do perfil vêm da cache e a limpeza desfaz a ligação sem esvaziar a cache; com ele nada se instala', async () => {
  const r = repo();
  const cache = mkdtempSync(join(tmpdir(), 'mv-cache-')), log = join(cache, 'inst.log');
  const guarda = ['FORGE_CACHE_DIR', 'FORGE_CACHE_INSTALAR', 'FAKE_INST_LOG'].map((k) => [k, process.env[k]]);
  try {
    r.escreve('web/package-lock.json', '{"lockfileVersion":3}');
    r.escreve('forge/perfis/t/perfil.json', JSON.stringify({ versao: 1, nome: 't', suites: 'suites.json', mapa: 'mapa-suites.json', dependencias: [{ tipo: 'node', lock: 'web/package-lock.json', ligacao: 'web/node_modules' }] }));
    r.g('add', '.'); r.g('commit', '-q', '-m', 'perfil');
    ladoAeB(r, 'base');
    Object.assign(process.env, { FORGE_CACHE_DIR: cache, FORGE_CACHE_INSTALAR: INSTALADOR, FAKE_INST_LOG: log });
    const linhas = [];
    const { mergeVerificado } = await import('../motor/merge-verificado.mjs');
    assert.equal(await mergeVerificado(['lado-b', 'lado-a', '--raiz', r.d], { saida: (l) => linhas.push(l) }), 0, linhas.join('\n'));
    const pastas = readdirSync(cache).filter((n) => n.startsWith('node-'));
    assert.equal(pastas.length, 1, `uma cache do node: ${readdirSync(cache)}`);
    assert.ok(existsSync(join(cache, pastas[0], 'node_modules', 'marca.json')), 'a limpeza da worktree descartável não esvaziou a cache');
    const instalacoes = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('"inicio"')).length : 0), antes = instalacoes();
    assert.equal(antes, 1, 'instalou uma vez');
    r.g('checkout', '-q', 'lado-b'); r.escreve('web/package-lock.json', '{"lockfileVersion":3,"novo":1}'); r.g('add', '.'); r.g('commit', '-q', '-m', 'lock novo');
    assert.equal((await emProcesso(r, ['lado-b', 'lado-a'])).codigo, 0, 'com --sem-deps');
    assert.equal(instalacoes(), antes, 'com --sem-deps nada se instala, nem com um lock novo');
  } finally {
    for (const [k, v] of guarda) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    r.limpa(); rmSync(cache, { recursive: true, force: true });
  }
});

// P19 (seguimento do P11): o `env` do preflight da junção chega à entrada da fila pelo argumento `env` (não só pelo process.env do momento)
test('entrada da fila (P19): recebe o env que o preflight do perfil devolveu para a junção', async () => {
  const comAmbiente = { ...MANIFESTO, ambiente: ['MV_X'] };
  const r = repo({ manifesto: comAmbiente });
  try {
    r.comOrigin();
    r.ramo('lote-x', () => r.escreve('web/lib/lote.txt', 'l'));
    r.ramo('ticket', () => r.escreve('web/lib/t.txt', 't'), 'lote-x');
    umaWorktree(r);
    const recebidos = [];
    const entrada = (o) => { recebidos.push(o.env); return { estado: 'nova' }; };
    const o = await emProcesso(r, ['ticket', 'lote-x'], { executar: executa, entrada, preflight: () => ({ problemas: [], env: { MV_DA_WORKTREE: 'sim', MV_X: '1' } }), seams: { entrega: { exige: () => [] } } });
    assert.equal(o.codigo, 1, o.texto);
    assert.equal(recebidos.length, 1);
    assert.deepEqual(recebidos[0], { MV_DA_WORKTREE: 'sim', MV_X: '1' });
  } finally { r.limpa(); }
});
