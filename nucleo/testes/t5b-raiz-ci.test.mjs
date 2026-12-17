// T5b (ataques pré-código; Decisão G): raiz de confiança na CI sobre PR contra a principal com veredito em git notes.
// Critérios B1–B4 de tickets/T5b-raiz-ci-git-notes.md. Só biblioteca padrão do Node; português europeu (ADR-0012).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ACOES, main as forgeMain, renderizar } from '../../bin/forge.mjs';
import { validarConfig } from '../config.mjs';
import { desafio } from '../motor/risco.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RISCO_MJS = join(RAIZ, 'nucleo', 'motor', 'risco.mjs');
const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const WORKFLOWS_MODELOS = join(RAIZ, 'modelos', '.github', 'workflows');
const LISTA_MARCADORES = JSON.parse(readFileSync(join(RAIZ, 'modelos', 'marcadores.json'), 'utf8')).marcadores;
const NOTES_REF = 'refs/notes/forge-vereditos';

const FORK = "\\(github\\.event_name == 'pull_request' && github\\.event\\.pull_request\\.head\\.repo\\.full_name != github\\.repository\\) && 'ubuntu-latest' \\|\\| ";

function git(cwd, ...args) {
  return execFileSync(
    'git',
    ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Autor', '-c', 'user.email=autor@example.invalid', ...args],
    { cwd, encoding: 'utf8', windowsHide: true },
  ).trim();
}

function gravar(raiz, rel, conteudo) {
  const destino = join(raiz, rel);
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, conteudo);
}

function correrRisco(cwd, ...args) {
  return spawnSync(process.execPath, [RISCO_MJS, ...args], { cwd, encoding: 'utf8', windowsHide: true });
}

function assinarVeredito(raiz, destino, origem, privateKey, { revisor = 'revisor-independente', antes = 'falhava', depois = 'passa' } = {}) {
  const prova = desafio(raiz, destino, origem);
  prova.revisor = revisor;
  for (const r of prova.resultados) Object.assign(r, { antes, depois, resultado: 'PASS' });
  const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), privateKey).toString('base64');
  return { prova, assinatura };
}

function repoComPolitica(t, { comPolitica = true, critico = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'forge-t5b-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, 'origin.git');
  const dev = join(base, 'dev');
  mkdirSync(origin, { recursive: true });
  mkdirSync(dev, { recursive: true });
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  git(dev, 'init', '-q', '-b', 'main');

  const chaves = generateKeyPairSync('ed25519');
  if (comPolitica) {
    gravar(
      dev,
      'forge.risco.json',
      JSON.stringify({
        chave: chaves.publicKey.export({ type: 'spki', format: 'pem' }),
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'] }],
      }),
    );
  }
  gravar(dev, 'README.md', '# base\n');
  git(dev, 'add', '-A');
  git(dev, 'commit', '-qm', 'base');
  const destino = git(dev, 'rev-parse', 'HEAD');

  git(dev, 'checkout', '-q', '-b', 'fix-1');
  if (critico) gravar(dev, 'app/checkout/pagar.js', 'export const total = 42;\n');
  else gravar(dev, 'README.md', '# alteração neutra\n');
  git(dev, 'add', '-A');
  git(dev, 'commit', '-qm', 'ticket');
  const origem = git(dev, 'rev-parse', 'HEAD');

  git(dev, 'remote', 'add', 'origin', pathToFileURL(origin).href);
  git(dev, 'push', '-q', 'origin', 'main', 'fix-1');
  return { base, origin, dev, chaves, destino, origem };
}

function clonarFresco(t, origin, { comNotes = false } = {}) {
  const clone = mkdtempSync(join(tmpdir(), 'forge-t5b-clone-'));
  t.after(() => rmSync(clone, { recursive: true, force: true }));
  git(tmpdir(), 'clone', '-q', pathToFileURL(origin).href, clone);
  if (comNotes) git(clone, 'fetch', '-q', 'origin', `${NOTES_REF}:${NOTES_REF}`);
  assert.ok(!existsSync(join(clone, '.git', 'forge-vereditos')), 'clone fresco não pode ter .git/forge-vereditos/');
  return clone;
}

// --- B1: aceitar grava também em git notes sem alterar o SHA ---
test('T5b B1: aceitar grava o veredito assinado em git notes (refs/notes/forge-vereditos) sem mudar o SHA de origem', (t) => {
  const { base, dev, chaves, destino, origem } = repoComPolitica(t);
  const veredito = assinarVeredito(dev, destino, origem, chaves.privateKey);
  const provaPath = join(base, 'prova.json');
  writeFileSync(provaPath, JSON.stringify(veredito));

  const res = correrRisco(dev, 'aceitar', destino, origem, provaPath);
  assert.equal(res.status, 0, `aceitar falhou: ${res.stderr}`);
  assert.equal(JSON.parse(res.stdout).aceita, true);

  // O SHA do commit assinado não pode mudar ao anexar a git note.
  assert.equal(git(dev, 'rev-parse', 'HEAD'), origem);
  assert.equal(git(dev, 'rev-parse', 'fix-1'), origem);

  const noteBruta = git(dev, 'notes', `--ref=${NOTES_REF}`, 'show', origem);
  const note = JSON.parse(noteBruta);
  assert.deepEqual(note, veredito);
});

// --- B2: risco.mjs verificar via git notes ---
test('T5b B2: verificar via CLI num clone fresco (sem .git/forge-vereditos/) sai 0 quando a git note é válida', (t) => {
  const { origin, dev, chaves, destino, origem } = repoComPolitica(t);
  const veredito = assinarVeredito(dev, destino, origem, chaves.privateKey);
  git(dev, 'notes', `--ref=${NOTES_REF}`, 'add', '-f', '-m', JSON.stringify(veredito), origem);
  git(dev, 'push', '-q', 'origin', NOTES_REF);

  const clone = clonarFresco(t, origin, { comNotes: true });
  const res = correrRisco(clone, 'verificar', destino, origem);
  assert.equal(res.status, 0, `verificar devia sair 0 com note válida: ${res.stderr}`);
});

test('T5b B2 (recusas): verificar via CLI recusa sem note/ficheiro, com assinatura de outra chave, revisor autor ou note de outro commit', (t) => {
  const { origin, dev, chaves, destino, origem } = repoComPolitica(t);

  // 1. Falta note e ficheiro local
  {
    const clone = clonarFresco(t, origin, { comNotes: false });
    const res = correrRisco(clone, 'verificar', destino, origem);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /falta prova/i);
  }

  // 2. Note assinada por outra chave
  {
    const outraChave = generateKeyPairSync('ed25519').privateKey;
    const falso = assinarVeredito(dev, destino, origem, outraChave);
    git(dev, 'notes', `--ref=${NOTES_REF}`, 'add', '-f', '-m', JSON.stringify(falso), origem);
    git(dev, 'push', '-q', '--force', 'origin', NOTES_REF);
    const clone = clonarFresco(t, origin, { comNotes: true });
    const res = correrRisco(clone, 'verificar', destino, origem);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /assinatura inválida/i);
  }

  // 3. Revisor consta nos autores de <destino>..<origem>
  {
    const autoAprovado = assinarVeredito(dev, destino, origem, chaves.privateKey, { revisor: 'Autor' });
    git(dev, 'notes', `--ref=${NOTES_REF}`, 'add', '-f', '-m', JSON.stringify(autoAprovado), origem);
    git(dev, 'push', '-q', '--force', 'origin', NOTES_REF);
    const clone = clonarFresco(t, origin, { comNotes: true });
    const res = correrRisco(clone, 'verificar', destino, origem);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /autor/i);
  }

  // 4. Note aponta para outro commit (origem diferente)
  {
    git(dev, 'checkout', '-q', '-b', 'fix-2', destino);
    gravar(dev, 'app/checkout/pagar.js', 'export const total = 99;\n');
    git(dev, 'add', '-A');
    git(dev, 'commit', '-qm', 'outro ticket');
    const outro = git(dev, 'rev-parse', 'HEAD');
    const deOutro = assinarVeredito(dev, destino, outro, chaves.privateKey);
    git(dev, 'notes', `--ref=${NOTES_REF}`, 'add', '-f', '-m', JSON.stringify(deOutro), origem);
    git(dev, 'push', '-q', '--force', 'origin', NOTES_REF);
    const clone = clonarFresco(t, origin, { comNotes: true });
    const res = correrRisco(clone, 'verificar', destino, origem);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /outra versão|outro commit|versão/i);
  }
});

test('T5b B2 (controlos): sem forge.risco.json no destino ou sem cenário crítico nem mudança no núcleo, verificar sai 0 sem exigir note', (t) => {
  // Controlo 1: sem forge.risco.json no destino
  {
    const { origin, dev, destino, origem } = repoComPolitica(t, { comPolitica: false, critico: true });
    gravar(dev, 'forge/motor/risco.mjs', '// mexido sem política\n');
    git(dev, 'add', '-A');
    git(dev, 'commit', '-qm', 'mexe no núcleo sem política');
    const ponta = git(dev, 'rev-parse', 'HEAD');
    git(dev, 'push', '-q', 'origin', 'fix-1');
    const clone = clonarFresco(t, origin, { comNotes: false });
    const res = correrRisco(clone, 'verificar', destino, ponta);
    assert.equal(res.status, 0, `sem política devia sair 0: ${res.stderr}`);
    assert.equal(correrRisco(clone, 'verificar', destino, origem).status, 0);
  }

  // Controlo 2: com política no destino, mas mudança neutra (sem cenário crítico nem núcleo)
  {
    const { origin, destino, origem } = repoComPolitica(t, { comPolitica: true, critico: false });
    const clone = clonarFresco(t, origin, { comNotes: false });
    const res = correrRisco(clone, 'verificar', destino, origem);
    assert.equal(res.status, 0, `mudança neutra devia sair 0: ${res.stderr}`);
  }
});

// --- B3: workflow modelos/.github/workflows/risco.yml (adaptado de T5 V8 B2) ---
function lerJobsSemComentarios(caminho) {
  const bruto = readFileSync(caminho, 'utf8').replace(/\r\n/g, '\n');
  const texto = bruto.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');
  const on = (texto.split(/^on:\n/m)[1] ?? '').split(/^\S/m)[0];
  const jobs = Object.fromEntries([...(texto.split(/^jobs:\n/m)[1] ?? '').matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n|\n)*)/gm)].map((m) => [m[1], m[2]]));
  return { bruto, texto, on, jobs };
}

test('T5b B3: modelos/.github/workflows/risco.yml define apenas o job risco com checkout da base, fetch opcional de notes e zero interpolação em run:', () => {
  const caminho = join(WORKFLOWS_MODELOS, 'risco.yml');
  assert.ok(existsSync(caminho), 'falta modelos/.github/workflows/risco.yml');
  const { bruto, texto, on, jobs } = lerJobsSemComentarios(caminho);
  assert.deepEqual(Object.keys(jobs), ['risco']);
  const risco = jobs.risco;

  // Gatilho pull_request na principal e permissões mínimas; nunca pull_request_target nem workflow_run
  assert.match(on, /^ {2}pull_request:\n {4}branches: \['\{\{config:ramos\.principal\}\}'\]$/m);
  assert.doesNotMatch(texto, /pull_request_target|workflow_run/);
  assert.match(texto, /^permissions:\n {2}contents: read$/m);
  assert.doesNotMatch(risco, /:\s*write\b/);

  // Runner tratando forks primeiro (ubuntu-latest)
  assert.match(risco, new RegExp(`^ {4}runs-on: \\$\\{\\{ (?:${FORK}|\\(?github\\.event\\.pull_request\\.head\\.repo\\.full_name != github\\.repository\\)? && 'ubuntu-latest' \\|\\| )`, 'm'));
  assert.match(risco, /vars\.FORGE_RUNNER \|\| 'ubuntu-latest'/);

  // Checkout limpo da BASE do PR em path: base com fetch-depth: 0
  const checkouts = [...risco.matchAll(/uses: actions\/checkout@[0-9a-f]{40}\n((?: {8,}.*\n)*)/g)].map((m) => m[1]);
  const daBase = checkouts.filter((c) => /^ +ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}$/m.test(c));
  assert.equal(daBase.length, 1, `esperava 1 checkout da base (encontrados: ${checkouts.length})`);
  assert.match(daBase[0], /^ +fetch-depth: 0$/m);
  assert.match(daBase[0], /^ +path: base$/m);

  // Fetch opcional de refs/notes/forge-vereditos:refs/notes/forge-vereditos
  assert.match(risco, /git\b[^\n]*\bfetch\b[^\n]*refs\/notes\/forge-vereditos:refs\/notes\/forge-vereditos/);

  // BASE_SHA e HEAD_SHA via env:, invocação do risco.mjs da base e zero interpolação ${{ ... }} em run:
  assert.match(risco, /^ +BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}$/m);
  assert.match(risco, /^ +HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}$/m);
  assert.ok(risco.includes('node base/forge/motor/risco.mjs verificar "$BASE_SHA" "$HEAD_SHA"'), 'o job corre node base/forge/motor/risco.mjs verificar "$BASE_SHA" "$HEAD_SHA"');
  assert.equal([...risco.matchAll(/risco\.mjs/g)].length, 1, 'um só risco.mjs no job: o da base');
  assert.doesNotMatch(risco, /^\s+(?=\S)(?!(?:- )?[\w-]+: ).*\$\{\{/m, 'nenhuma expressão do Actions dentro de um script');
  assert.doesNotMatch(risco, /run:.*\$\{\{/);

  // Renderização com ramos.principal customizado sem marcadores por resolver
  const renderizado = renderizar(bruto, {
    config: validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ramos: { principal: 'trunk' } }),
    perfil: {},
    lista: LISTA_MARCADORES,
  });
  assert.match(renderizado, /^ {4}branches: \['trunk'\]$/m);
  assert.doesNotMatch(renderizado.replace(ACOES, ''), /\{\{|\}\}/);
});

test('T5b B3 (controlo): suite.yml permanece intacto com os três jobs matriz, unidade e resumo', () => {
  const { jobs } = lerJobsSemComentarios(join(WORKFLOWS_MODELOS, 'suite.yml'));
  assert.deepEqual(Object.keys(jobs), ['matriz', 'unidade', 'resumo']);
});

// --- B4: forge init --sim instala e renderiza .github/workflows/risco.yml ---
test('T5b B4: forge init --sim instala e renderiza .github/workflows/risco.yml mantendo 15 passos e suite.yml intacto', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'forge-t5b-init-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const proj = join(base, 'proj');
  mkdirSync(home);
  mkdirSync(proj);

  let out = '';
  let err = '';
  const codigo = forgeMain(['init', proj, '--sim', '--catalogo', FIX], {
    escrever: (x) => (out += x),
    erro: (x) => (err += x),
    responsavel: { env: {}, home },
    which: () => null,
  });
  assert.equal(codigo, 0, err);
  assert.equal(err, '');

  const feitos = out.split('\n').filter((l) => l.startsWith('ok ')).map((l) => l.slice(3));
  assert.equal(feitos.length, 15, out);

  const riscoPath = join(proj, '.github', 'workflows', 'risco.yml');
  const suitePath = join(proj, '.github', 'workflows', 'suite.yml');
  assert.ok(existsSync(riscoPath), '.github/workflows/risco.yml deve ser instalado pelo init --sim');
  assert.ok(existsSync(suitePath), '.github/workflows/suite.yml deve continuar a ser instalado');

  const riscoYml = readFileSync(riscoPath, 'utf8');
  assert.match(riscoYml, /^ {4}branches: \['main'\]$/m);
  assert.doesNotMatch(riscoYml.replace(ACOES, ''), /\{\{|\}\}/, 'sem marcadores por resolver em risco.yml');
  assert.ok(riscoYml.includes('node base/forge/motor/risco.mjs verificar "$BASE_SHA" "$HEAD_SHA"'));

  const suiteJobs = lerJobsSemComentarios(suitePath).jobs;
  assert.deepEqual(Object.keys(suiteJobs), ['matriz', 'unidade', 'resumo']);

  // Segunda corrida deve ser idempotente (pula workflow da suíte)
  let out2 = '';
  const codigo2 = forgeMain(['init', proj, '--sim', '--catalogo', FIX], {
    escrever: (x) => (out2 += x),
    erro: (x) => (err += x),
    responsavel: { env: {}, home },
    which: () => null,
  });
  assert.equal(codigo2, 0, err);
  assert.match(out2, /^pulado workflow da suíte \(CI\)/m);

  // Ramo principal customizado (trunk) na configuração renderiza em risco.yml sem sobrescrever ficheiro existente
  const projTrunk = join(base, 'proj-trunk');
  mkdirSync(projTrunk);
  writeFileSync(
    join(projTrunk, 'forge.config.json'),
    JSON.stringify({ versao: 1, projeto: { nome: 'proj-trunk' }, perfil_stack: 'rascunho', ramos: { principal: 'trunk' } }),
  );
  let errTrunk = '';
  const codigoTrunk = forgeMain(['init', projTrunk, '--sim', '--catalogo', FIX], {
    escrever: () => {},
    erro: (x) => (errTrunk += x),
    responsavel: { env: {}, home },
    which: () => null,
  });
  assert.equal(codigoTrunk, 0, errTrunk);
  const riscoTrunk = readFileSync(join(projTrunk, '.github', 'workflows', 'risco.yml'), 'utf8');
  assert.match(riscoTrunk, /^ {4}branches: \['trunk'\]$/m);
  assert.doesNotMatch(riscoTrunk.replace(ACOES, ''), /\{\{|\}\}/);

  // Não sobrescreve .github/workflows/risco.yml já existente no projeto
  const projPreserva = join(base, 'proj-preserva');
  gravar(projPreserva, '.github/workflows/risco.yml', '# do projeto\n');
  assert.equal(
    forgeMain(['init', projPreserva, '--sim', '--catalogo', FIX], {
      escrever: () => {},
      erro: () => {},
      responsavel: { env: {}, home },
      which: () => null,
    }),
    0,
  );
  assert.equal(readFileSync(join(projPreserva, '.github', 'workflows', 'risco.yml'), 'utf8'), '# do projeto\n');
});
