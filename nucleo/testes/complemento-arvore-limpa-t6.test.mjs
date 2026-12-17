// T6 · K11 (achado M8 da revisão de código de 13/12), no caminho do complemento do merge verificado (repeteComplemento): a repetição corre em árvore
// limpa. Caso de origem: o teste B depende de um ficheiro que o teste A, que corre depois dele, deixa em disco. Numa árvore limpa (um clone novo, a CI)
// o B falha SEMPRE; o complemento repetia a linha na mesma pasta, já suja pela 1.ª corrida, o B passava, saía como FLAKY e o complemento ficava verde.
// Regra (resposta 1 do orquestrador): antes de cada repetição repõe-se o estado em disco que a 1.ª corrida mudou. Ficheiros e pastas novos (não
// rastreados ou ignorados, à granularidade de `git status --porcelain --ignored`) são apagados, e os ficheiros rastreados alterados voltam ao commit.
// O complemento corre numa worktree descartável do merge verificado: aqui o projeto sintético é um repositório git com tudo num commit.
// Os testes são reais (node --test); o registo das issues flaky é recolhido, nunca vai ao `gh`.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { correComplemento } from '../motor/mv-ci.mjs';
import { repeteComplemento } from '../motor/merge-verificado.mjs';
import { instalaPerfilNoRepo } from './apoio/perfil-de-teste.mjs';

const SUITE = { nome: 'front', tipo: 'comando', grupo: 'frontend', formato: 'tap', limite_s: 60, comando: ['node', '--test', '--test-reporter=tap', 'web/t.test.mjs'] };
// um repositório com tudo num commit: a suíte `front` (web/t.test.mjs), o perfil de teste e os `ficheiros` do caso; o .forge/ é ignorado, como num projeto instalado
function projeto(ficheiros) {
  const w = mkdtempSync(join(tmpdir(), 'compl-limpa-t6-'));
  const escreve = (rel, txt) => { mkdirSync(dirname(join(w, rel)), { recursive: true }); writeFileSync(join(w, rel), txt); };
  const g = (...a) => { const r = spawnSync('git', ['-C', w, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  g('init', '-q', '-b', 'base');
  escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
  instalaPerfilNoRepo(w); // o perfil vai no commit, como nos repositórios do merge verificado: antes da 1.ª corrida a árvore está limpa, sem nada por rastrear nem ignorado
  escreve('forge/suites.json', JSON.stringify({ versao: 1, paralelo: 1, vagas_globais: 1, carga_sensivel: 1, orcamento_s: 60, suites: [SUITE] }));
  escreve('forge/mapa-suites.json', JSON.stringify({ versao: 2, sempre: {}, grupos: { frontend: { raiz: 'web' } } }));
  escreve('.gitignore', '.forge/\n');
  for (const [rel, txt] of Object.entries(ficheiros)) escreve(rel, txt);
  g('add', '.'); g('commit', '-q', '-m', 'base');
  return { w, limpa: () => rmSync(w, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) };
}
// corre o complemento `front@windows` e a repetição, com o ambiente `extra` também no processo (o isolado usa o ambiente do processo)
async function corre(p, extra = {}) {
  const antes = { ...process.env };
  Object.assign(process.env, extra);
  delete process.env.NODE_TEST_CONTEXT; // sob o node --test deste ficheiro o node --test do complemento recusar-se-ia a correr
  try {
    const c = { nome: 'front@windows', base: 'front', suite: SUITE, limite_s: 60, comando: SUITE.comando };
    const u0 = await correComplemento(p.w, c, { env: { ...process.env } });
    const registos = [], linhas = [];
    const registaFlaky = (fs, { registo }) => { for (const f of fs) { registos.push(f); registo(f, { estado: 'novo', numero: 7 }); } return []; };
    const u = await repeteComplemento(p.w, c, u0, { registaFlaky, saida: (l) => linhas.push(l), env: { ...process.env } });
    return { u0, u, registos, linhas };
  } finally { for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k]; Object.assign(process.env, antes); }
}
// o B corre antes do A e só passa se o A já tiver corrido nesta pasta
const B_ANTES_DE_A = (prepara, pronto) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync, readFileSync, writeFileSync } from 'node:fs';
const f = new URL('./cache-gerada.json', import.meta.url);
test('B usa a cache', () => assert.ok(${pronto}, 'cache em falta: o B depende de o A ter corrido antes'));
test('A gera a cache', () => { ${prepara} });\n`;
const GERA = B_ANTES_DE_A("writeFileSync(f, '{}');", 'existsSync(f)');
const ALTERA = B_ANTES_DE_A(`writeFileSync(f, '{"pronta":true}');`, 'JSON.parse(readFileSync(f, "utf8")).pronta');

const CASOS = [
  ['um ficheiro novo, não rastreado', { 'web/t.test.mjs': GERA }],
  ['um ficheiro novo, ignorado pelo .gitignore', { 'web/t.test.mjs': GERA, 'web/.gitignore': 'cache-gerada.json\n' }],
  ['um ficheiro rastreado, alterado', { 'web/t.test.mjs': ALTERA, 'web/cache-gerada.json': '{"pronta":false}\n' }],
];
for (const [oQue, ficheiros] of CASOS) {
  test(`T6 K11: o teste que só passa na repetição porque a 1.ª corrida deixou ${oQue} fica vermelho; nunca intermitente`, async () => {
    const p = projeto(ficheiros);
    try {
      const r = await corre(p);
      assert.equal(r.u0.estado, 'fail', 'a 1.ª corrida, em árvore limpa, é vermelha');
      assert.equal(r.u.estado, 'fail', `a pasta suja pela 1.ª corrida absolveu um teste que falha sempre numa árvore limpa\n${r.linhas.join('\n')}`);
      assert.deepEqual((r.u.flakies ?? []).map((f) => f.teste), [], 'o complemento listou um intermitente');
      assert.deepEqual(r.registos, [], 'registou uma issue flaky por uma falha determinística');
    } finally { p.limpa(); }
  });
}

// o intermitente genuíno continua a ser absolvido: a causa (um contador FORA da árvore) não se repõe com a limpeza
const INTERMITENTE = `import test from 'node:test';\nimport { existsSync, readFileSync, writeFileSync } from 'node:fs';\nimport { join } from 'node:path';
const vez = (n) => { const f = join(process.env.CONTADOR_DIR, n); const k = existsSync(f) ? +readFileSync(f, 'utf8') : 0; writeFileSync(f, String(k + 1)); return k; };
test('intermitente', () => { if (vez('intermitente') < 1) throw new Error('falhou a 1.ª vez'); });
test('outro', () => {});\n`;
test('T6 K11, controlo: num repositório git, o teste que falha 1× por uma causa de fora da árvore e passa na repetição continua FLAKY (1 issue) e o complemento fica verde', async () => {
  const p = projeto({ 'web/t.test.mjs': INTERMITENTE }), contador = mkdtempSync(join(tmpdir(), 'compl-limpa-t6-contador-'));
  try {
    const r = await corre(p, { CONTADOR_DIR: contador });
    assert.equal(r.u0.estado, 'fail', 'a 1.ª corrida é vermelha');
    assert.equal(r.u.estado, 'pass', r.linhas.join('\n'));
    assert.deepEqual(r.u.flakies.map((f) => [f.estado, f.numero, f.tentativa, f.teste]), [['novo', 7, 2, 'front@windows::intermitente']]);
    assert.equal(r.registos.length, 1);
  } finally { p.limpa(); rmSync(contador, { recursive: true, force: true }); }
});
