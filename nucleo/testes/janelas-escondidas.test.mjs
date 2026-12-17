// #6: nenhum código do Forge lança um processo sem esconder a janela de consola (Windows). Porte generalizado da checagem do projeto anterior.
// Seams: `achados(codigo, linguagem)` (corpus fechado de trechos, positivos e negativos) e `varrer(raiz, pastas)` (o repositório de verdade, testes incluídos).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { achados, main, varrer } from '../portao/janelas-escondidas.mjs';
import { PERFIL_DE_TESTE, instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

const RAIZ = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const IMP = "import { spawn, spawnSync, execFileSync as ef } from 'node:child_process';\n";

// [descrição, código, nº de achados esperado]
const NODE = [
  ['spawnSync sem opções (o caso do critério)', IMP + "spawnSync('git', []);", 1],
  ['spawnSync com opções sem windowsHide', IMP + "spawnSync('git', ['status'], { cwd: '.', encoding: 'utf8' });", 1],
  ['spawn com windowsHide', IMP + "spawn('git', [], { windowsHide: true });", 0],
  ['spawnSync com windowsHide em várias linhas', IMP + "spawnSync('docker', ['ps'], {\n  encoding: 'utf8',\n  windowsHide: true,\n});", 0],
  ['alias importado sem windowsHide', IMP + "ef('netsh', ['x'], { encoding: 'utf8' });", 1],
  ['windowsHide: false não conta', IMP + "spawn('x', [], { windowsHide: false });", 1],
  ['execSync pelo espaço de nomes', "import cp from 'node:child_process';\ncp.execSync('git log');", 1],
  ['espaço de nomes com import * as', "import * as cp from 'child_process';\ncp.spawn('git', [], { windowsHide: true });\ncp.fork('x.js');", 1],
  ['execFile via require desestruturado', "const { execFile } = require('child_process');\nexecFile('git', ['log'], () => {});", 1],
  ['require desestruturado com outro nome', "const { spawnSync: corre } = require('node:child_process');\ncorre('git', []);", 1],
  ['require direto sem nome', "const r = require('child_process').spawnSync('git', ['log'], { encoding: 'utf8' });", 1],
  ['require direto com windowsHide', "require('child_process').spawnSync('git', [], { windowsHide: true });", 0],
  ['import() dinâmico desestruturado', "const { spawnSync } = await import('node:child_process');\nspawnSync('gh', ['issue', 'list']);", 1],
  ['import() dinâmico direto', "(await import('node:child_process')).execSync('git log');", 1],
  ['require de outro módulo não é processo', "require('./lanca.mjs').spawnSync('git', []);", 0],
  ['fork sem windowsHide', "import { fork } from 'node:child_process';\nfork('x.js');", 1],
  ['chamada só mencionada em comentário', IMP + "// spawn('git', [])\n/* spawnSync('x') */\nconst a = 1;", 0],
  ['chamada só dentro de texto', IMP + "const t = \"spawnSync('git')\"; const u = `spawn('x')`;", 0],
  ['regex com aspa não parte a leitura', IMP + "const r = /['\"]/; spawnSync('git', [], { windowsHide: true });", 0],
  ['RegExp.exec não é processo', "const m = /ab+/.exec('abc'); const n = re.exec(x);", 0],
  ['exec sem importar child_process não conta', "db.exec('select 1'); exec('x');", 0],
  ['embrulho próprio que junta windowsHide', IMP + "const lanca = (c, a, o) => spawn(c, a, { ...o, windowsHide: true });\nlanca('git', []);", 0],
  ['opções por variável sem windowsHide à vista', IMP + "const o = { cwd: '.' };\nspawnSync('git', [], o);", 1],
  ['opções por variável com windowsHide junto', IMP + "const o = { cwd: '.' };\nspawnSync('git', [], { ...o, windowsHide: true });", 0],
  ['dois spawns, um sem windowsHide', IMP + "spawnSync('a', [], { windowsHide: true });\nspawnSync('b', []);", 1],
  ['promisify(execFile) não esconde', "import { execFile } from 'node:child_process';\nimport { promisify } from 'node:util';\nconst p = promisify(execFile);", 1],
  ['desvio explícito com motivo', IMP + "// janela-visivel-ok: abre o editor a pedido\nspawn('code', ['.']);", 0],
];
for (const [nome, codigo, n] of NODE) test(`node: ${nome}`, () => assert.equal(achados(codigo, 'js').length, n, JSON.stringify(achados(codigo, 'js'))));

const PY = [
  ['subprocess.run sem creationflags', "import subprocess\nsubprocess.run(['git'], check=False)", 1],
  ['subprocess.run com creationflags', "import subprocess\nsubprocess.run(['git'], creationflags=SEM_JANELA)", 0],
  ['Popen em várias linhas com creationflags', "subprocess.Popen(\n    [x, *args],\n    stdout=PIPE,\n    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,\n)", 0],
  ['check_output sem creationflags', "subprocess.check_output(['whoami'])", 1],
  ['asyncio.create_subprocess_exec sem creationflags', "await asyncio.create_subprocess_exec('git', 'log')", 1],
  ['asyncio.create_subprocess_exec com creationflags', "await asyncio.create_subprocess_exec('git', creationflags=SEM_JANELA)", 0],
  ['os.system nunca esconde', "os.system('dir')", 1],
  ['os.popen nunca esconde', "os.popen('dir')", 1],
  ['só em comentário e texto', "# subprocess.run(['x'])\nt = \"subprocess.run(['x'])\"", 0],
  ['subprocess.TimeoutExpired não é chamada', "except subprocess.TimeoutExpired:\n    pass\nx = subprocess.PIPE", 0],
  ['parêntese dentro de texto não parte a chamada', "subprocess.run(['sh', '-c', 'echo )'], creationflags=SEM_JANELA)", 0],
  ['desvio explícito com motivo', "# janela-visivel-ok: depuração local\nsubprocess.run(['x'])", 0],
];
// A linguagem vem do perfil (ADR-0020): os mesmos casos com os dados do perfil de teste (fixtures/perfil-de-teste/perfil.json, campo `janelas`).
const PY_DO_PERFIL = PERFIL_DE_TESTE.janelas.linguagens[0];
for (const [nome, codigo, n] of PY) test(`python (do perfil): ${nome}`, () => assert.equal(achados(codigo, PY_DO_PERFIL).length, n));

test('o Forge inteiro (núcleo e testes, bin, scripts, perfis, observatório) lança todos os processos com a janela escondida', () => {
  const r = varrer(RAIZ);
  assert.ok(r.ficheiros > 150, `varreu poucos ficheiros (${r.ficheiros})`);
  assert.deepEqual(r.achados.map((a) => `${a.ficheiro}:${a.linha} ${a.chamada}`), []);
});

test('CLI: sai 1 com a lista num repositório com um spawnSync sem a opção, 0 sem ele, 2 com uso errado', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'fv2-janelas-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  writeFileSync(join(d, 'bom.mjs'), IMP + "spawnSync('git', [], { windowsHide: true });\n");
  let out = '';
  assert.equal(main(['--raiz', d], { escrever: (x) => (out += x) }), 0, out);
  writeFileSync(join(d, 'mau.mjs'), IMP + "spawnSync('git', []);\n");
  out = '';
  assert.equal(main(['--raiz', d], { escrever: (x) => (out += x) }), 1);
  assert.match(out, /^mau\.mjs:2 {2}spawnSync {2}sem janela escondida/m);
  assert.equal(main(['--raiz', d, 'bom.mjs'], { escrever: () => {} }), 0, 'só as pastas ou ficheiros pedidos');
  assert.equal(main(['--cor'], { escrever: () => {}, erro: () => {} }), 2);
});

test('sem perfil só o runtime do Forge se varre (um .py fica de fora e as pastas da stack varrem-se); o perfil de teste traz a linguagem e as pastas a saltar', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'fv2-janelas-perfil-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  writeFileSync(join(d, 'mau.py'), "import subprocess\nsubprocess.run(['git'])\n");
  mkdirSync(join(d, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(d, 'node_modules', 'dep', 'x.mjs'), IMP + "spawnSync('git', []);\n");
  const sem = varrer(d);
  assert.equal(sem.ficheiros, 1, 'sem perfil: só o .mjs');
  assert.deepEqual(sem.achados.map((a) => `${a.ficheiro}:${a.linha}`), ['node_modules/dep/x.mjs:2']);
  instalaPerfilDeTeste(d);
  const com = varrer(d);
  // com o perfil: o .py entra e a pasta ignorada sai (o perfil instalado traz os seus .mjs, que também se varrem)
  assert.ok(com.ficheiros >= 1);
  assert.deepEqual(com.achados.map((a) => `${a.ficheiro}:${a.linha} ${a.chamada}`), ['mau.py:2 subprocess.run']);
  let out = '';
  assert.equal(main(['--raiz', d], { escrever: (x) => (out += x) }), 1);
  assert.match(out, /^mau\.py:2 {2}subprocess\.run {2}sem janela escondida: junte creationflags=/m);
});

test('dados de janelas inválidos num perfil: sai 2 com o perfil e o campo', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'fv2-janelas-mau-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(join(d, 'forge', 'perfis', 'p'), { recursive: true });
  writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ perfil_stack: 'p' }));
  const perfil = (janelas) => writeFileSync(join(d, 'forge', 'perfis', 'p', 'perfil.json'), JSON.stringify({ versao: 1, nome: 'p', suites: 's.json', mapa: 'm.json', janelas }));
  let err = '';
  perfil({ linguagens: [{ ...PY_DO_PERFIL, chamadas: '(sem fecho' }] });
  assert.equal(main(['--raiz', d], { escrever: () => {}, erro: (x) => (err += x) }), 2);
  assert.match(err, /perfil p: janelas\.linguagens «python»: «chamadas» não é uma expressão regular válida/);
  err = '';
  perfil({ ignorar: 'node_modules' });
  assert.equal(main(['--raiz', d], { escrever: () => {}, erro: (x) => (err += x) }), 2);
  assert.match(err, /perfil p: janelas\.ignorar tem de ser uma lista/);
});