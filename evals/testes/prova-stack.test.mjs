// Testes do evals/prova-stack.mjs (P25b, critério 2): o fluxo init → doctor → main → lote de 3 tickets → fecho, aqui com uma stack falsa em Node
// (apoio/stack-falsa: um perfil de catálogo com comandos em Node e um formato resumo; a fixture com tickets/t1..t3.patch e esperado.json). As stacks
// reais correm no job prova-stacks do forge.yml. Oráculos: a saída do script, o código de saída e os ficheiros que ele escreve (--saidas,
// --gerar-lockfiles). A fixture `desconhecida` do repositório corre aqui também (só precisa do Node).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROVA = fileURLToPath(new URL('../prova-stack.mjs', import.meta.url));
const FALSA = fileURLToPath(new URL('./apoio/stack-falsa/', import.meta.url));
const RAIZ = fileURLToPath(new URL('../../', import.meta.url));

function corre(args, envExtra = {}) {
  // o runner da CI tem ~20 GB livres (abaixo dos 30 por omissão do executor); as fixtures são mínimas (o mesmo do perfil-so-dados.test.mjs)
  const env = { ...process.env, FORGE_MIN_DISCO_GB: '1', ...envExtra };
  delete env.FORGE_RESPONSAVEL;
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [PROVA, ...args], { env, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
}

// uma cópia da fixture falsa, mudada por `muda(pasta)`, e a corrida dela com o catálogo falso
function comFixture(muda, args = [], envExtra = {}) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-prova-stack-'));
  const pasta = join(base, 'falsa');
  cpSync(join(FALSA, 'projeto'), pasta, { recursive: true });
  muda?.(pasta);
  const x = corre([pasta, '--catalogo', join(FALSA, 'catalogo'), ...args.map((a) => a.replaceAll('<base>', base))], envExtra);
  return { ...x, base, limpar: () => rmSync(base, { recursive: true, force: true }) };
}
const esperado = (pasta, f) => { const p = join(pasta, 'esperado.json'), e = JSON.parse(readFileSync(p, 'utf8')); f(e); writeFileSync(p, JSON.stringify(e)); };
const patch = (pasta, t, texto) => writeFileSync(join(pasta, 'tickets', `${t}.patch`), texto);

describe('prova-stack', { concurrency: 4 }, () => {
  test('caminho feliz: proposta, avisos, main, t1 e t2 verdes com as contagens exatas, t3 NOVA FALHA sem mexer no lote, fecho e ensaio na main; as saídas reais e o lockfile gerado', () => {
    const x = comFixture(null, ['--saidas', '<base>/saidas', '--gerar-lockfiles', '<base>/locks'], { FALSA_GERAR_LOCK: '1' });
    try {
      assert.equal(x.status, 0, x.stdout + x.stderr);
      for (const l of [
        'ok proposta = esperado (falsa/falsa@.)',
        'ok avisos do doctor = esperado (4)',
        'AVISO lockfiles gerados (--gerar-lockfiles; versione-os na fixture): falsa.lock',
        'ok main: contagens = esperado (testes 1/0/0)',
        'ok t3: NOVA FALHA e lote-prova não mudou',
        'ok fecho-achados verificar lote-prova (saída 0)',
        'ok merge-verificado lote-prova main (ensaio) (saída 0)',
      ]) assert.ok(x.stdout.split('\n').includes(l), `falta a linha «${l}»\n${x.stdout}`);
      assert.match(x.stdout, /^ok t1: lote-prova → [0-9a-f]{7}; contagens = esperado \(testes 2\/0\/0\)$/m);
      assert.match(x.stdout, /^ok t2: lote-prova → [0-9a-f]{7}; contagens = esperado \(testes 3\/0\/0\)$/m);
      assert.match(x.stdout, /^ {2}NOVA FALHA falha\.mjs:somaErrada \(testes\)/m);
      assert.equal(readFileSync(join(x.base, 'locks', 'falsa', 'falsa.lock'), 'utf8'), 'versao 1\n');
      const c = JSON.parse(readFileSync(join(x.base, 'saidas', 'contagens.json'), 'utf8'));
      assert.deepEqual(c, { testes: { formato: 'falsa-resumo', verde: { ficheiro: 'testes-verde.txt', pass: 3, fail: 0, skip: 0 }, vermelho: { ficheiro: 'testes-vermelho.txt', pass: 3, fail: 1, skip: 0 } } });
      assert.match(readFileSync(join(x.base, 'saidas', 'testes-vermelho.txt'), 'utf8'), /^FALHOU falha\.mjs:somaErrada$/m);
      assert.match(readFileSync(join(x.base, 'saidas', 'testes-verde.txt'), 'utf8'), /^resumo: 3 passaram, 0 falharam$/m);
    } finally { x.limpar(); }
  });

  test('a instalação cria um ficheiro por versionar: sem --gerar-lockfiles a prova pára na main com a lista e a correção', () => {
    const x = comFixture(null, [], { FALSA_GERAR_LOCK: '1' });
    try {
      assert.equal(x.status, 1, x.stdout + x.stderr);
      assert.match(x.stderr, /mudaram a árvore versionada na main[\s\S]*\?\? falsa\.lock[\s\S]*Correção: versione o lockfile/);
      assert.doesNotMatch(x.stdout, /merge-verificado t1/);
    } finally { x.limpar(); }
  });

  test('contagens diferentes do esperado num ticket verde: reprova com as duas contagens', () => {
    const x = comFixture((p) => esperado(p, (e) => { e.tickets.t2.suites.testes.pass = 4; }));
    try {
      assert.equal(x.status, 1, x.stdout + x.stderr);
      assert.match(x.stderr, /t2: contagens do executor diferentes do esperado\.json\n {2}lidas: +\{"testes":\{"pass":3,"fail":0,"skip":0\}\}\n {2}esperadas: +\{"testes":\{"pass":4/);
    } finally { x.limpar(); }
  });

  test('o t3 aceite (o patch dele é verde) reprova: o merge verificado saiu 0 onde o esperado é 1', () => {
    const x = comFixture((p) => patch(p, 't3', 'diff --git a/testes/verde.mjs b/testes/verde.mjs\nnew file mode 100644\n--- /dev/null\n+++ b/testes/verde.mjs\n@@ -0,0 +1,3 @@\n+export function sempreVerde() {\n+  return true;\n+}\n'));
    try {
      assert.equal(x.status, 1, x.stdout + x.stderr);
      assert.match(x.stderr, /^FALHOU merge-verificado t3 lote-prova --aplicar: saiu com 0 \(esperado 1\)/m);
    } finally { x.limpar(); }
  });

  test('um ticket que tira o único teste nunca é verde com 0 passados', () => {
    const corpo = readFileSync(join(FALSA, 'projeto', 'testes', 'soma.mjs'), 'utf8').split('\n').slice(0, -1);
    const x = comFixture((p) => patch(p, 't1', `diff --git a/testes/soma.mjs b/testes/soma.mjs\ndeleted file mode 100644\n--- a/testes/soma.mjs\n+++ /dev/null\n@@ -1,${corpo.length} +0,0 @@\n${corpo.map((l) => `-${l}`).join('\n')}\n`));
    try {
      assert.equal(x.status, 1, x.stdout + x.stderr);
      assert.match(x.stderr, /t1(: verde com 0 passados| lote-prova --aplicar: saiu com \d+ \(esperado 0\))/);
      assert.doesNotMatch(x.stdout, /^ok t1:/m);
    } finally { x.limpar(); }
  });

  test('proposta do init ou avisos do doctor diferentes do esperado: reprova antes do lote', () => {
    const a = comFixture((p) => esperado(p, (e) => { e.proposta[0].variante = 'outra'; }));
    const b = comFixture((p) => esperado(p, (e) => { e.avisos = e.avisos.slice(1); }));
    try {
      assert.equal(a.status, 1, a.stdout + a.stderr);
      assert.match(a.stderr, /proposta do init diferente da do esperado\.json\n {2}lida: +\[\{"perfil":"falsa","variante":"falsa"/);
      assert.equal(b.status, 1, b.stdout + b.stderr);
      assert.match(b.stderr, /avisos do doctor diferentes do esperado\.json/);
      for (const x of [a, b]) assert.doesNotMatch(x.stdout, /executor na main/);
    } finally { a.limpar(); b.limpar(); }
  });

  test('a stack desconhecida do repositório: generico, doctor 0 com os avisos dos campos por preencher, e o executor sai 2 com a correção', () => {
    const x = corre([join(RAIZ, 'exemplos', 'stacks', 'desconhecida')]);
    assert.equal(x.status, 0, x.stdout + x.stderr);
    assert.match(x.stdout, /^ok proposta = esperado \(generico\/generico@\.\)$/m);
    assert.match(x.stdout, /^ok executor \(suíte por preencher\) \(saída 2\)$/m);
    assert.match(x.stdout, /^ok correção do executor = esperado$/m);
  });

  test('--preparacoes: os ci_preparacoes dos perfis da proposta, pela ordem, um perfil uma vez (o monorepo: go e depois node-ts)', () => {
    const f = corre([join(FALSA, 'projeto'), '--preparacoes', '--catalogo', join(FALSA, 'catalogo')]);
    assert.equal(f.status, 0, f.stderr);
    assert.equal(f.stdout, 'echo preparar-falsa-1\necho preparar-falsa-2\n');
    const m = corre([join(RAIZ, 'exemplos', 'stacks', 'monorepo'), '--preparacoes']);
    assert.equal(m.status, 0, m.stderr);
    const ler = (p) => JSON.parse(readFileSync(join(RAIZ, 'perfis', 'stack', p, 'perfil.json'), 'utf8')).ci_preparacoes;
    assert.equal(m.stdout, [...ler('go'), ...ler('node-ts')].map((l) => `${l}\n`).join(''));
  });

  test('as fixtures da matriz: ≥ 6 stacks com t1/t2 verdes (contagens > 0) e t3 vermelho; cada perfil da proposta prepara-se com a versão fixada e conferida', () => {
    const pasta = join(RAIZ, 'exemplos', 'stacks');
    const stacks = readdirSync(pasta).filter((n) => existsSync(join(pasta, n, 'esperado.json')));
    const comLote = stacks.filter((s) => {
      const e = JSON.parse(readFileSync(join(pasta, s, 'esperado.json'), 'utf8'));
      assert.ok(e.proposta.length > 0, `${s}: proposta vazia`);
      for (const { perfil } of e.proposta) {
        if (perfil === 'generico') continue;
        const passos = JSON.parse(readFileSync(join(RAIZ, 'perfis', 'stack', perfil, 'perfil.json'), 'utf8')).ci_preparacoes ?? [];
        assert.ok(passos.some((l) => /\bgrep -Fx? '[^']*\d+\.\d+/.test(l)), `${s}: o perfil ${perfil} não confere a versão fixada nos ci_preparacoes`);
      }
      if (e.para === 'doctor') return false;
      for (const t of ['t1', 't2', 't3']) assert.ok(existsSync(join(pasta, s, 'tickets', `${t}.patch`)), `${s}: falta tickets/${t}.patch`);
      for (const t of ['t1', 't2']) {
        assert.equal(e.tickets[t].saida, 0, `${s}: ${t}`);
        assert.ok(Object.values(e.tickets[t].suites).every((c) => c.pass > 0 && c.fail === 0), `${s}: ${t} sem passados ou com falhados`);
      }
      assert.equal(e.tickets.t3.saida, 1, `${s}: o t3 tem de reprovar`);
      return true;
    });
    assert.ok(comLote.length >= 6, `só ${comLote.length} stacks com o lote (mínimo 6)`);
    assert.ok(stacks.includes('desconhecida'), 'falta a stack desconhecida');
  });

  test('os avisos comparados são os da stack e do projeto; os da camada da máquina (skills e plugins) ficam de fora', async () => {
    const { avisosDoDoctor, avisosDaMaquina } = await import('../prova-stack.mjs');
    const saida = 'ok x\nAVISO skills e plugins (nucleo): specify-cli: cli não encontrado. Correção: y\nAVISO perfil de stack go: z. Correção: w\nFAIL k\n';
    assert.deepEqual(avisosDoDoctor(saida), ['AVISO perfil de stack go: z. Correção: w']);
    assert.deepEqual(avisosDaMaquina(saida), ['AVISO skills e plugins (nucleo): specify-cli: cli não encontrado. Correção: y']);
  });

  test('uso errado: sem pasta ou sem esperado.json sai 2', () => {
    assert.equal(corre([]).status, 2);
    assert.equal(corre([join(FALSA, 'catalogo')]).status, 2);
    assert.equal(existsSync(join(FALSA, 'catalogo', 'esperado.json')), false);
  });
});
