// L4 da v2.1.0 (porta do projeto anterior #745, generalizada): o complemento Windows do merge verificado (`<x>@windows`, mv-ci.mjs) repete isolados, até 2 vezes, os seus
// testes vermelhos antes de os dar como falha, em QUALQUER formato que se isole (tap; um formato `resumo` do perfil com o gancho `isolar`), não só numa
// linguagem. Casos de origem (projeto anterior, 09/12, R1, R8, R16): 74 min de recusas falsas, cada uma por UM teste do complemento que passou 3× isolado depois.
// Oráculo: um contador em disco prova que a repetição correu de facto (1 corrida + k isoladas); o `flaky` é registado uma vez; o que falha sempre continua
// vermelho e é o único id que o merge verificado lê como vermelho; FORGE_REPETIR=0 desliga. Os testes são reais (node --test e um executor de linhas).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { correComplemento } from '../motor/mv-ci.mjs';
import { REPETIR_MAX, comandoIsolado, repeteComplemento, vermelhos } from '../motor/merge-verificado.mjs';
import { PERFIL_DE_TESTE, instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

const RAIZ_FORGE = fileURLToPath(new URL('../../', import.meta.url));
// cada teste falha as primeiras FALHAS_<nome> vezes (contador em CONTADOR_DIR/<nome>); FALHAS = 99 = sempre
const TAP = `import test from 'node:test';\nimport { existsSync, readFileSync, writeFileSync } from 'node:fs';\nimport { join } from 'node:path';
const vez = (n) => { const f = join(process.env.CONTADOR_DIR, n); const k = existsSync(f) ? +readFileSync(f, 'utf8') : 0; writeFileSync(f, String(k + 1)); return k; };
for (const n of ['intermitente', 'sempre']) test(n, () => { if (vez(n) < +(process.env['FALHAS_' + n] ?? 0)) throw new Error(n + ' falhou'); });\n`;
const LINHAS = `import { existsSync, readFileSync, writeFileSync } from 'node:fs';\nimport { join } from 'node:path';
const i = process.argv.indexOf('--so'), ids = i >= 0 ? [process.argv[i + 1]] : ['intermitente', 'sempre'];
let ok = 0, maus = 0;
for (const n of ids) { const f = join(process.env.CONTADOR_DIR, n); const k = existsSync(f) ? +readFileSync(f, 'utf8') : 0; writeFileSync(f, String(k + 1));
  if (k < +(process.env['FALHAS_' + n] ?? 0)) { maus++; console.log('MAU ' + n); } else ok++; }
console.log(ok + ' ok, ' + maus + ' maus'); process.exitCode = maus ? 1 : 0;\n`;
const ISOLAR = `let t = ''; process.stdin.on('data', (d) => { t += d; }).on('end', () => { const { comando, id } = JSON.parse(t); console.log(JSON.stringify({ comando: [...comando, '--so', id] })); });\n`;

function projeto() {
  const w = mkdtempSync(join(tmpdir(), 'compl-745-')), contador = join(w, 'contador');
  const escreve = (rel, txt) => { mkdirSync(dirname(join(w, rel)), { recursive: true }); writeFileSync(join(w, rel), txt); };
  escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' } }));
  instalaPerfilDeTeste(w);
  const pp = join(w, 'forge', 'perfis', PERFIL_DE_TESTE.nome), perfil = JSON.parse(readFileSync(join(pp, 'perfil.json'), 'utf8'));
  perfil.formatos.linhas = { tipo: 'resumo', modo: 'ultima', expressoes: ['(?<passados>\\d+) ok\\b', '(?<falhados>\\d+) maus\\b'], falha_id: { expressao: '^MAU (?<id>\\S+)$' }, isolar: 'isolar-linhas.mjs' };
  writeFileSync(join(pp, 'perfil.json'), JSON.stringify(perfil)); writeFileSync(join(pp, 'isolar-linhas.mjs'), ISOLAR);
  escreve('web/t.test.mjs', TAP); escreve('ferr/linhas.mjs', LINHAS); mkdirSync(contador);
  const suites = [
    { nome: 'front', tipo: 'comando', grupo: 'frontend', formato: 'tap', limite_s: 60, comando: ['node', '--test', '--test-reporter=tap', 'web/t.test.mjs'] },
    { nome: 'linhas', tipo: 'comando', grupo: 'frontend', formato: 'linhas', limite_s: 60, comando: ['node', 'ferr/linhas.mjs'] },
  ];
  escreve('forge/suites.json', JSON.stringify({ versao: 1, paralelo: 1, vagas_globais: 1, carga_sensivel: 1, orcamento_s: 60, suites }));
  escreve('forge/mapa-suites.json', JSON.stringify({ versao: 2, sempre: {}, grupos: { frontend: { raiz: 'web' } } }));
  const vezes = (n) => (existsSync(join(contador, n)) ? +readFileSync(join(contador, n), 'utf8') : 0);
  return { w, suites, vezes, env: { CONTADOR_DIR: contador }, limpa: () => rmSync(w, { recursive: true, force: true }) };
}

// corre o complemento da suíte `nome` com o ambiente `extra` (também no processo: o isolado usa o ambiente do processo, como no merge verificado)
async function corre(p, nome, extra, { env = {} } = {}) {
  const antes = { ...process.env };
  Object.assign(process.env, p.env, extra);
  delete process.env.NODE_TEST_CONTEXT; // sob o node --test deste ficheiro o node --test do complemento recusar-se-ia a correr (o envIsolado faz o mesmo)
  try {
    const suite = p.suites.find((s) => s.nome === nome), c = { nome: `${nome}@windows`, base: nome, suite, limite_s: 60, comando: suite.comando };
    const u0 = await correComplemento(p.w, c, { env: { ...process.env } });
    const registos = [], linhas = [];
    const registaFlaky = (fs, { registo }) => { for (const f of fs) { registos.push(f); registo(f, { estado: 'novo', numero: 7 }); } return []; };
    const u = await repeteComplemento(p.w, c, u0, { registaFlaky, saida: (l) => linhas.push(l), env: { ...process.env, ...env } });
    return { u0, u, registos, linhas };
  } finally { for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k]; Object.assign(process.env, antes); }
}

test(`mais de ${REPETIR_MAX} vermelhos no complemento não se repetem (não é intermitência; não prende a máquina de merge)`, async () => {
  const p = projeto();
  try {
    writeFileSync(join(p.w, 'log.txt'), `${Array.from({ length: REPETIR_MAX + 1 }, (_, i) => `MAU t${i}`).join('\n')}\n0 ok, ${REPETIR_MAX + 1} maus\n`);
    const u = { suite: 'linhas@windows', formato: 'linhas', estado: 'fail', pass: 0, fail: REPETIR_MAX + 1, tap: 'log.txt' }, suite = p.suites[1];
    let chamadas = 0;
    const r = await repeteComplemento(p.w, { nome: 'linhas@windows', base: 'linhas', suite, comando: suite.comando }, u, { isolar: async () => { chamadas++; return true; }, registaFlaky: () => [] });
    assert.equal(r, u); assert.equal(chamadas, 0);
  } finally { p.limpa(); }
});

test('o caso de origem (perfil web-python-ts): o gancho isolar do perfil isola o id sobre a linha do complemento (sem o JUnit que o complemento tira)', () => {
  const w = mkdtempSync(join(tmpdir(), 'compl-745-wpt-'));
  try {
    cpSync(join(RAIZ_FORGE, 'perfis', 'stack', 'web-python-ts'), join(w, 'forge', 'perfis', 'web-python-ts'), { recursive: true });
    writeFileSync(join(w, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 'web-python-ts' }));
    const bloco = ['node', 'forge/perfis/web-python-ts/pytest-bloco.mjs', 'tests/test_*.py', '--tb=short', '-p', 'no:cacheprovider', '--junitxml=.forge/relatorios/backend-01.xml'];
    writeFileSync(join(w, 'forge', 'suites.json'), JSON.stringify({ versao: 1, suites: [{ nome: 'backend-01', tipo: 'comando', grupo: 'backend', formato: 'pytest', comando: bloco }] }));
    const complemento = ['node', 'forge/perfis/web-python-ts/pytest-bloco.mjs', 'tests/test_win.py', '--tb=short', '-p', 'no:cacheprovider']; // a forma do complementosLocais
    const c = comandoIsolado(w, 'backend-01', 'tests/test_win.py::test_ritmo', complemento);
    assert.ok(c, 'o formato pytest do perfil isola-se');
    assert.ok(c.comando.includes('tests/test_win.py::test_ritmo'), JSON.stringify(c.comando));
    assert.ok(!c.comando.some((a) => a.startsWith('--junitxml=.forge/relatorios/backend-01')), 'nunca o relatório do bloco');
    assert.equal(c.cwd, w);
  } finally { rmSync(w, { recursive: true, force: true }); }
});

test('F1: estado partilhado A → B falha na ordem original, embora B verde isolado; o controlo limpo passa', async () => {
  const p = projeto();
  try {
    for (const x of [0, 1]) {
      writeFileSync(join(p.w, 'web/t.test.mjs'), `import test from 'node:test';import assert from 'node:assert/strict';
        let estado=0;test('A',()=>{estado=${x}});test('B',()=>assert.equal(estado,0));`);
      const { u0, u, registos } = await corre(p, 'front', {});
      assert.equal(u0.estado, x ? 'fail' : 'pass');
      assert.equal(u.estado, u0.estado);
      assert.deepEqual(registos, []);
      if (x) assert.match(readFileSync(join(p.w, u.tap), 'utf8'), /not ok 2 - B/);
    }
  } finally { p.limpa(); }
});

for (const [nome, id] of [['front', 'front@windows::intermitente'], ['linhas', 'intermitente']]) {
  test(`${nome}: um teste que falha 1× e passa no conjunto original é FLAKY (1 issue) e o complemento fica verde; a repetição correu de facto`, async () => {
    const p = projeto();
    try {
      const r = await corre(p, nome, { FALHAS_intermitente: '1' });
      assert.equal(r.u0.estado, 'fail', 'a 1.ª corrida é vermelha');
      assert.equal(r.u.estado, 'pass', r.linhas.join('\n'));
      assert.deepEqual(r.u.flakies.map((f) => [f.estado, f.numero, f.tentativa, f.teste]), [['novo', 7, 2, id]]);
      assert.equal(r.registos.length, 1);
      assert.equal(p.vezes('intermitente'), 2, '1 corrida + 1 repetição');
      assert.equal(p.vezes('sempre'), 2, 'a mesma sequência, sem remover o outro teste');
    } finally { p.limpa(); }
  });

  test(`${nome}: o que falha sempre (1 + 2 repetições) continua vermelho e é o único id vermelho; o intermitente do mesmo complemento é só FLAKY`, async () => {
    const p = projeto();
    try {
      const r = await corre(p, nome, { FALHAS_intermitente: '1', FALHAS_sempre: '99' });
      assert.equal(r.u.estado, 'fail');
      assert.deepEqual(r.u.flakies.map((f) => f.teste), [id]);
      assert.equal(p.vezes('sempre'), 3,'1 corrida + 2 repetições do conjunto');
      const v = vermelhos(p.w, { unidades: [r.u] });
      assert.deepEqual(v[0].ids, [id.replace('intermitente', 'sempre')]);
    } finally { p.limpa(); }
  });

  test(`${nome}: FORGE_REPETIR=0 desliga a repetição (como no executor)`, async () => {
    const p = projeto();
    try {
      const r = await corre(p, nome, { FALHAS_intermitente: '1' }, { env: { FORGE_REPETIR: '0' } });
      assert.equal(r.u.estado, 'fail');
      assert.equal(p.vezes('intermitente'), 1);
      assert.deepEqual(r.registos, []);
    } finally { p.limpa(); }
  });
}
