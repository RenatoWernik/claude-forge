// O perfil web-python-ts como dados (ADR-0020, decisão 7; P19 critério 5 e o pedido do orquestrador de 09/12): o perfil.json valida pelo MESMO esquema
// dos outros perfis, cada gancho que declara existe e está na lista fechada, os formatos compilam e leem as linhas de resumo reais das ferramentas,
// o manifesto e o mapa modelo são lidos pelos leitores do núcleo, e `forge init --perfil web-python-ts` + `forge doctor` num projeto de rascunho
// Python + TypeScript dão 0 erros (o AVISO esperado: o adaptador de entrega por verificar, P20; os formatos verificou-os o job da CI, P19-CI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarPerfilStack } from '../../../../nucleo/config.mjs';
import { contagensResumo, formatosDoPerfil, idsDeFalha, resolverFormato } from '../../../../nucleo/motor/formatos.mjs';
import { lerMapa, preparar } from '../../../../nucleo/motor/afetadas.mjs';
import { carregaPerfil } from '../../../../nucleo/portao/portao.mjs';
import { validaConfig } from '../../../../nucleo/motor/entrada-fila.mjs';

const PERFIL = fileURLToPath(new URL('..', import.meta.url));
const RAIZ = fileURLToPath(new URL('../../../../', import.meta.url));
const FORGE = join(RAIZ, 'bin', 'forge.mjs');
const json = (f) => JSON.parse(readFileSync(join(PERFIL, f), 'utf8'));
const perfil = json('perfil.json');

test('o perfil.json valida pelo esquema do núcleo, chama-se como a pasta e cada ficheiro que declara existe', () => {
  assert.doesNotThrow(() => validarPerfilStack(structuredClone(perfil)));
  assert.equal(perfil.nome, 'web-python-ts');
  const ficheiros = [perfil.suites, perfil.mapa, perfil.ambiente.compose, perfil.ambiente.gancho, perfil.instalador_deps, perfil.preflight, perfil.portao,
    perfil.entrada_fila, perfil.check_ticket, perfil.e2e.servidor, ...Object.values(perfil.formatos).map((f) => f.isolar).filter(Boolean)];
  for (const f of ficheiros) assert.ok(existsSync(join(PERFIL, f)), f);
  // os ganchos do manifesto e do mapa apontam para o layout instalado (forge/perfis/web-python-ts/) e existem no perfil
  const m = json('suites.json'), mapa = json('mapa-suites.json');
  for (const g of [m.repetidor, m.flaky, mapa.seletor]) {
    assert.match(g, /^forge\/perfis\/web-python-ts\//);
    assert.ok(existsSync(join(PERFIL, g.replace('forge/perfis/web-python-ts/', ''))), g);
  }
  assert.doesNotThrow(() => validaConfig(json('entrada-fila.json')));
});

test('o manifesto modelo: cada suíte comando tem um formato que o perfil declara ou que é do núcleo; o mapa modelo passa no leitor das afetadas', () => {
  const formatos = formatosDoPerfil(perfil), m = json('suites.json');
  for (const s of m.suites.filter((x) => x.tipo === 'comando')) assert.ok(resolverFormato(s.formato, formatos), s.nome);
  assert.deepEqual(Object.keys(formatos).sort(), ['playwright', 'pytest']);
  assert.ok(formatos.pytest.repetivel && formatos.pytest.isolar && formatos.playwright.relatorio);
  // os relatórios dos testes em .forge/relatorios (o workflow modelo do P19a faz upload dessa pasta)
  for (const s of m.suites.filter((x) => x.formato === 'pytest')) assert.ok(s.comando.some((a) => a.startsWith('--junitxml=.forge/relatorios/')), s.nome);
  for (const s of m.suites.filter((x) => x.formato === 'playwright')) assert.match(s.env.PLAYWRIGHT_JUNIT_OUTPUT_NAME, /^\.forge\/relatorios\//);
  const mapa = lerMapa(PERFIL, 'mapa-suites.json');
  assert.deepEqual(Object.keys(mapa.grupos).sort(), ['backend', 'frontend']);
  for (const s of m.suites) assert.ok(!s.grupo || mapa.grupos[s.grupo], `${s.nome}: grupo ${s.grupo} sem raiz no mapa`);
});

test('os formatos leem as linhas de resumo das ferramentas (verde, vermelho, saltados) e os ids dos vermelhos', () => {
  const f = formatosDoPerfil(perfil), c = (d, t) => { const { pass, fail, skip } = contagensResumo(d, t); return { pass, fail, skip }; };
  assert.deepEqual(c(f.pytest, '..F.s\n=== 3 passed, 1 failed, 2 skipped in 1.23s ==='), { pass: 3, fail: 1, skip: 2 });
  assert.deepEqual(c(f.pytest, '=== 12 passed in 0.50s ==='), { pass: 12, fail: 0, skip: 0 });
  assert.deepEqual(idsDeFalha(f.pytest, 'FAILED tests/test_a.py::test_x - assert 1 == 2\n=== 1 failed in 0.1s ==='), ['tests/test_a.py::test_x']);
  assert.deepEqual(c(f.playwright, '  1) [chromium] › e2e/a.spec.ts:3:5 › entra\n\n  1 failed\n  4 passed (12.3s)\n  1 skipped'), { pass: 4, fail: 1, skip: 1 });
});

test('forge init --perfil web-python-ts + forge doctor num rascunho Python + TypeScript: 0 erros; o perfil instalado serve o portão, os formatos e o esquema', () => {
  const base = mkdtempSync(join(tmpdir(), 'fv2-web-'));
  try {
    const rascunho = join(base, 'rascunho'), home = join(base, 'home');
    mkdirSync(home);
    const ficheiros = {
      'backend/app/__init__.py': '', 'backend/app/main.py': 'X = 1\n', 'backend/tests/test_main.py': 'from app.main import X\n\ndef test_x():\n    assert X == 1\n',
      'backend/requirements-dev.lock': 'pytest==8.3.4\n',
      'frontend/package.json': JSON.stringify({ name: 'web', private: true, scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit' } }),
      'frontend/package-lock.json': JSON.stringify({ name: 'web', lockfileVersion: 3, packages: {} }),
      'frontend/tsconfig.json': '{}', 'frontend/lib/x.ts': 'export const x = 1;\n',
    };
    for (const [f, t] of Object.entries(ficheiros)) { mkdirSync(dirname(join(rascunho, f)), { recursive: true }); writeFileSync(join(rascunho, f), t); }
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    delete env.FORGE_RESPONSAVEL;
    const chave = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
    env[chave] = env[chave].split(delimiter).filter((d) => !['specify', 'specify.exe'].some((x) => existsSync(join(d, x)))).join(delimiter); // nunca o specify init real (rede)
    const node = (args) => spawnSync(process.execPath, args, { env, encoding: 'utf8', windowsHide: true, timeout: 300000 });
    const i = node([FORGE, 'init', rascunho, '--nome', 'rascunho', '--perfil', 'web-python-ts']);
    assert.equal(i.status, 0, i.stderr + i.stdout);
    const instalado = join(rascunho, 'forge', 'perfis', 'web-python-ts');
    assert.ok(existsSync(join(instalado, 'perfil.json')) && !existsSync(join(instalado, 'testes')));
    const d = node([FORGE, 'doctor', rascunho]);
    assert.equal(d.status, 0, d.stdout + d.stderr);
    assert.doesNotMatch(d.stdout, /\bFAIL\b/, d.stdout);
    assert.match(d.stdout, /perfil de stack \(forge\/perfis\/web-python-ts\/\)/);
    assert.match(d.stdout, /floor-guard \(marcadores de web-python-ts\)/);
    // os avisos esperados do perfil (nunca erros): o adaptador por verificar (P20: o perfil já declara entrega); os formatos estão verificados pelas
    // saídas reais da CI (P19-CI, formatos-reais.test.mjs)
    assert.doesNotMatch(d.stdout, /formato «(?:pytest|playwright)» está por verificar/);
    assert.doesNotMatch(d.stdout, /sem entrega/);
    assert.match(d.stdout, /entrega \(adaptador cloud-run\)/);
    assert.match(d.stdout, /adaptador cloud-run por verificar/);
    assert.match(readFileSync(join(rascunho, '.github', 'workflows', 'entrega.yml'), 'utf8'), /^ {6}FORGE_ENTREGA_ADAPTADOR: cloud-run$/m, 'o init instalou o workflow da entrega com o adaptador por omissão');
    // P20: o doctor dá FAIL quando a configuração escolhe outro adaptador (o workflow ficou o do anterior) ou um desconhecido (com a lista)
    const cfg = join(rascunho, 'forge.config.json'), cfgOriginal = readFileSync(cfg, 'utf8');
    for (const [adaptador, esperado] of [['fly', /^FAIL entrega: \.github\/workflows\/entrega\.yml foi gerado para o adaptador cloud-run, mas a configuração escolhe fly/m], ['heroku', /^FAIL entrega: adaptador de entrega «heroku» desconhecido \(forge\.config\.json\); válidos: cloud-run, fly, outro, railway, render, vps/m]]) {
      writeFileSync(cfg, JSON.stringify({ ...JSON.parse(cfgOriginal), entrega: { adaptador } }));
      const x = node([FORGE, 'doctor', rascunho]);
      assert.equal(x.status, 1, x.stdout);
      assert.match(x.stdout, esperado);
    }
    writeFileSync(cfg, cfgOriginal);
    // o perfil instalado: o esquema aceita-o e o portão carrega as 3 regras dele pelo campo `portao`
    assert.doesNotThrow(() => validarPerfilStack(JSON.parse(readFileSync(join(instalado, 'perfil.json'), 'utf8'))));
    // o manifesto e o mapa modelo no sítio por omissão do projeto: o leitor das afetadas lê-os e carrega o seletor do mapa (forge/perfis/web-python-ts/seletor.mjs)
    for (const x of ['suites.json', 'mapa-suites.json']) writeFileSync(join(rascunho, 'forge', x), readFileSync(join(PERFIL, x)));
    return preparar(rascunho).then((p) => assert.ok(p, 'preparar devolveu vazio')).then(() => carregaPerfil(rascunho)).then((regras) => assert.deepEqual(regras.map((r) => r.nome), ['contentor-de-testes-a-mao', 'rm-de-contentor-de-teste-sem-volumes', 'fronteira-de-importacao']))
      .finally(() => rmSync(base, { recursive: true, force: true }));
  } catch (e) { rmSync(base, { recursive: true, force: true }); throw e; }
});

// #6 (janelas escondidas): com o campo `janelas` do perfil, a varredura lê o Python (subprocess sem creationflags é achado; com
// CREATE_NO_WINDOW não; os.system é sempre achado) e salta as pastas das dependências da stack (node_modules, .venv, venv)
test('janelas: o perfil faz varrer o Python e saltar node_modules, .venv e venv', async () => {
  const { varrer } = await import('../../../../nucleo/portao/janelas-escondidas.mjs');
  const d = mkdtempSync(join(tmpdir(), 'fv2-web-janelas-'));
  try {
    const escreve = (f, t) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); };
    escreve('backend/app/mau.py', "import subprocess\nsubprocess.run(['git', 'status'])\n");
    escreve('backend/app/bom.py', "import subprocess\nsubprocess.run(['git'], creationflags=subprocess.CREATE_NO_WINDOW)\n");
    escreve('backend/app/sistema.py', "import os\nos.system('git status')\n");
    escreve('backend/app/texto.py', '"""\nsubprocess.run([\'git\'])\n"""\n# subprocess.run([\'git\'])\n');
    for (const p of ['frontend/node_modules/dep/x.py', 'backend/.venv/lib/x.py', 'backend/venv/lib/x.py']) escreve(p, "import subprocess\nsubprocess.run(['x'])\n");
    const r = varrer(d, ['.'], [{ perfil: perfil.nome, ...perfil.janelas }]);
    assert.deepEqual(r.achados.map((a) => `${a.ficheiro}:${a.linha} ${a.chamada}`).sort(), ['backend/app/mau.py:2 subprocess.run', 'backend/app/sistema.py:2 os.system']);
    assert.ok(r.achados.every((a) => /creationflags=subprocess\.CREATE_NO_WINDOW/.test(a.dica)));
    for (const n of ['node_modules', '.venv', 'venv']) assert.ok(perfil.janelas.ignorar.includes(n), n);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
