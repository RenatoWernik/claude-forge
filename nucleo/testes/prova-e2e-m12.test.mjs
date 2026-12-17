// Ataques M12 (T13, critério I1): segunda prova E2E no mesmo ticket em árvore limpa e idempotência de provas-e2e/<id>.json.
// Caso de origem: analise/revisao-codigo.md:251-262 (e2e-repro E5-segunda-prova). Só biblioteca padrão do Node; português europeu (ADR-0012).
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as entrega from '../motor/entrega-e2e.mjs';
import { gerar, lerProva } from '../motor/prova-e2e.mjs';

const PROVA_E2E_MJS = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'motor', 'prova-e2e.mjs');
const SPEC = 'web/e2e/checkout.spec.mjs';
const SUITE = 'checkout';

function criaRepoE2E(t, { ignorarEntrega = false } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-m12-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'user.name=Autor', '-c', 'user.email=autor@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (ficheiros, msg = 'commit') => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };

  const cfg = {
    versao: 1,
    projeto: { nome: 't-m12' },
    perfil_stack: 't',
    entrega_e2e: {
      ligado: true,
      pasta: 'entregas',
      specs: ['web/e2e/**/*.spec.mjs'],
      apoios: ['web/e2e/apoio/**'],
      exercita: ['web/app/**'],
      cobertura: [{ caminhos: ['web/app/**'], spec: SPEC, suite: SUITE }],
    },
  };
  const manifesto = {
    versao: 1,
    paralelo: 1,
    vagas_globais: 1,
    carga_sensivel: 1,
    orcamento_s: 120,
    suites: [{
      nome: SUITE,
      tipo: 'comando',
      grupo: 'frontend',
      formato: 'tap',
      limite_s: 30,
      comando: ['node', '--test', '--test-reporter=tap', SPEC],
    }],
  };

  g('init', '-q', '-b', 'main');
  commit({
    'forge.config.json': JSON.stringify(cfg),
    'forge/suites.json': JSON.stringify(manifesto),
    '.gitignore': ignorarEntrega ? '.forge/\nentregas/47.json\n' : '.forge/\n',
    'web/app/checkout.mjs': 'export const total = () => 10;\n',
    [SPEC]: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { total } from '../app/checkout.mjs';",
      "test('checkout positivo', () => { assert.ok(total() > 0); });",
      '',
    ].join('\n'),
  }, 'base');
  g('branch', 'lote-x');
  g('checkout', '-q', '-b', 'fix-47');
  return { raiz, g, gravar, commit };
}

test('M12 I1 (ataque pré-código): 2.ª prova após novo commit em árvore limpa atualiza entregas/47.json sem EEXIST', async (t) => {
  const r = criaRepoE2E(t);
  r.commit({ 'web/app/checkout.mjs': 'export const total = () => 20;\n' }, 'implementacao inicial');

  const f1 = await gerar(r.raiz, '47', [SUITE]);
  assert.equal(f1, join(r.raiz, 'entregas', '47.json'));
  const d1 = JSON.parse(readFileSync(f1, 'utf8'));
  const id1 = d1.e2e.corridos[0].prova_local;
  assert.ok(lerProva(r.raiz, id1), 'a 1.ª prova local deve existir e ser válida');

  r.g('add', '-A');
  r.g('commit', '-q', '-m', '1.ª prova');
  assert.deepEqual(await entrega.exige(r.raiz, { origem: 'fix-47', destino: 'lote-x' }), []);

  r.commit({ 'web/app/checkout.mjs': 'export const total = () => 30;\n' }, 'correcao apos revisao');
  const problemasAntes = await entrega.exige(r.raiz, { origem: 'fix-47', destino: 'lote-x' });
  assert.ok(problemasAntes.some((p) => /falta prova local válida/.test(p)), 'prova antiga deve ficar inválida após correção');

  const f2 = await gerar(r.raiz, '47', [SUITE]);
  assert.equal(f2, f1);
  const d2 = JSON.parse(readFileSync(f2, 'utf8'));
  const id2 = d2.e2e.corridos[0].prova_local;
  assert.notEqual(id2, id1, 'a 2.ª prova tem de apontar para o novo registo da ponta atual');
  assert.ok(lerProva(r.raiz, id2), 'a 2.ª prova local deve existir e ser válida');

  r.g('add', '-A');
  r.g('commit', '-q', '-m', '2.ª prova');
  assert.deepEqual(await entrega.exige(r.raiz, { origem: 'fix-47', destino: 'lote-x' }), []);
});

test('M12 I1 (ataque pré-código): reutiliza .git/forge/provas-e2e/<id>.json quando já existe com o mesmo conteúdo', (t) => {
  const r = criaRepoE2E(t);
  r.commit({ 'web/app/checkout.mjs': 'export const total = () => 25;\n' }, 'ticket');

  const aux = mkdtempSync(join(tmpdir(), 'forge-m12-preload-'));
  t.after(() => rmSync(aux, { recursive: true, force: true }));
  const preload = join(aux, 'data-fixa.mjs');
  writeFileSync(preload, "Date.prototype.toISOString = () => '2026-12-14T12:00:00.000Z';\n");
  const env = { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
  delete env.NODE_TEST_CONTEXT;

  const p1 = spawnSync(process.execPath, [PROVA_E2E_MJS, '47', SUITE], { cwd: r.raiz, env, encoding: 'utf8', windowsHide: true });
  assert.equal(p1.status, 0, p1.stderr);
  const ficheiro = join(r.raiz, 'entregas', '47.json');
  const id1 = JSON.parse(readFileSync(ficheiro, 'utf8')).e2e.corridos[0].prova_local;
  assert.ok(lerProva(r.raiz, id1));

  // Apagar o registo ainda não versionado repõe a árvore limpa no mesmo SHA mantendo <id>.json em .git/forge/provas-e2e/.
  rmSync(ficheiro);
  const p2 = spawnSync(process.execPath, [PROVA_E2E_MJS, '47', SUITE], { cwd: r.raiz, env, encoding: 'utf8', windowsHide: true });
  assert.equal(p2.status, 0, `reexecução com mesmo id falhou: ${p2.stderr}`);
  const id2 = JSON.parse(readFileSync(ficheiro, 'utf8')).e2e.corridos[0].prova_local;
  assert.equal(id2, id1);
  assert.ok(lerProva(r.raiz, id2));
});

test('M12 I1 (controlos de recusa): árvore suja, diretório e ligação simbólica em entregas/47.json são recusados sem sobrescrever', async (t) => {
  // 1) Árvore suja
  const suja = criaRepoE2E(t);
  suja.commit({ 'web/app/checkout.mjs': 'export const total = () => 20;\n' }, 'ticket');
  suja.gravar('web/app/checkout.mjs', 'export const total = () => 99;\n');
  await assert.rejects(gerar(suja.raiz, '47', [SUITE]), /árvore limpa/);

  // 2) Diretório em vez de ficheiro regular em entregas/47.json
  const dirRepo = criaRepoE2E(t);
  dirRepo.commit({ 'web/app/checkout.mjs': 'export const total = () => 20;\n', 'entregas/47.json/.keep': 'x\n' }, 'dir no lugar do registo');
  await assert.rejects(gerar(dirRepo.raiz, '47', [SUITE]));
  assert.ok(lstatSync(join(dirRepo.raiz, 'entregas', '47.json')).isDirectory());
  assert.equal(readFileSync(join(dirRepo.raiz, 'entregas', '47.json', '.keep'), 'utf8'), 'x\n');

  // 3) Ligação simbólica / junction em vez de ficheiro regular em entregas/47.json
  const symRepo = criaRepoE2E(t, { ignorarEntrega: true });
  symRepo.commit({ 'web/app/checkout.mjs': 'export const total = () => 20;\n' }, 'ticket');
  const alvoPasta = join(symRepo.raiz, 'alvo-fora');
  const alvoFicheiro = join(symRepo.raiz, 'alvo-fora.json');
  mkdirSync(alvoPasta, { recursive: true });
  writeFileSync(join(alvoPasta, 'marcador.txt'), 'intacto\n');
  writeFileSync(alvoFicheiro, '{"intacto":true}\n');
  mkdirSync(join(symRepo.raiz, 'entregas'), { recursive: true });
  const link = join(symRepo.raiz, 'entregas', '47.json');
  if (process.platform === 'win32') {
    symlinkSync(alvoPasta, link, 'junction');
  } else {
    symlinkSync(alvoFicheiro, link, 'file');
  }
  await assert.rejects(gerar(symRepo.raiz, '47', [SUITE]));
  assert.ok(lstatSync(link).isSymbolicLink(), 'a ligação simbólica não pode ser substituída');
  assert.equal(readFileSync(join(alvoPasta, 'marcador.txt'), 'utf8'), 'intacto\n');
  assert.equal(readFileSync(alvoFicheiro, 'utf8'), '{"intacto":true}\n');
  assert.ok(existsSync(link));
});
