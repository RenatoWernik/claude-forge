// Testes do verificador agnóstico (P19b, ADR-0020 decisão 1). Oráculos: o corpus de linhas barradas (cada termo da lista fechada tem pelo menos uma) e
// permitidas (as exceções escritas: Node, node --test/TAP, git/gh, Docker/compose, e os falsos positivos já vistos); a lista de pendentes que só
// encolhe (a mais = achado, a menos = folgada); e o --base num repositório temporário (uma entrada nova sem `Limiar-revisto` falha, com ele passa).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ListaMalFormada, PENDENTES, TERMOS, confrontar, cresceram, formaCanonica, lerPendentes, main, verificarTexto } from '../verificar-agnostico.mjs';

const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const BARRADAS = [
  ['perfil web-python-ts por omissão', 'python'], ['const EXT = /\\.py$/;', 'python'], ['ficheiros tests/**/*.py', 'python'],
  ['o compilador de TypeScript', 'typescript'], ['web/e2e/z.spec.ts', 'typescript'], ['/\\.(?:test|spec)\\.[cm]?[jt]sx?$/', 'typescript'], ['// @ts-ignore', 'typescript'],
  ['mvn -B test na JVM', 'jvm'], ['go test -v ./...', 'go'], ['o go.mod da raiz', 'go'], ['cargo test', 'rust'], ['dotnet test', 'dotnet'], ['src/App.cs', 'dotnet'],
  ['bundle exec rspec', 'ruby'], ['vendor/bin/phpunit', 'php'], ['flutter test', 'dart'], ['mix test', 'elixir'],
  ['o resumo do pytest', 'pytest'], ['python -m unittest', 'python'], ['python -m unittest', 'unittest'], ['o relatório do Playwright', 'playwright'],
  ['vitest run', 'vitest'], ['jest --ci', 'jest'], ['mocha spec', 'mocha'], ['cypress run', 'cypress'], ['o JUnit XML', 'junit'],
  ['npm ci', 'npm'], ['pnpm install', 'pnpm'], ['yarn.lock', 'yarn'], ['bunx prisma', 'bun'], ['pip install -r requirements.txt', 'pip'], ['uv sync', 'uv'],
  ['poetry.lock', 'poetry'], ['conda env', 'conda'], ['pom.xml', 'maven'], ['./gradlew test', 'gradle'], ['web/package.json', 'package.json'], ['pyproject.toml', 'pyproject'],
  ['web/node_modules', 'node_modules'], ['api/.venv', 'venv'], ['Django', 'django'], ['Flask', 'flask'], ['FastAPI', 'fastapi'], ['next build', 'nextjs'],
  ['React', 'react'], ['Vue', 'vue'], ['prisma migrate reset', 'prisma'], ['alembic upgrade', 'sqlalchemy'], ['Spring Boot', 'spring'], ['eslint-disable', 'eslint'],
  ['# noqa', 'linters-python'], ['/* istanbul ignore next */', 'cobertura-js'], ['o docker run de Postgres', 'postgres'], ['MySQL', 'mysql'], ['sqlite3', 'sqlite'],
  ['Redis', 'redis'], ['MongoDB', 'mongodb'], ['deploy via vercel', 'vercel'], ['VAR=VERCEL_TOKEN', 'vercel'],
];
const PERMITIDAS = [
  'node --test nucleo/testes/a.test.mjs', 'o TAP do node:test', 'git push origin main', 'gh issue view 1', 'docker compose -p x down', 'JavaScript e .mjs/.cjs/.js',
  "dk(['rm', '-f', '-v', ...cs]);", "if (rs.length) dk(['network', 'rm', ...rs]);", 'a expressão regular', 'p. ex. e p.ex. no texto', 'o bloqueio (block) e o cadeado.lock',
  'a lista de exceções', 'o go-live', 'uma regra de lint', 'testes de cobertura', 'algo.gov', 'process.execPath',
];

test('cada termo da lista fechada é apanhado (corpus de barradas)', () => {
  for (const [linha, termo] of BARRADAS) assert.ok(verificarTexto(linha).some((a) => a.termo === termo), `${linha} → ${termo}: ${JSON.stringify(verificarTexto(linha))}`);
  const cobertos = new Set(BARRADAS.map(([, t]) => t));
  for (const t of TERMOS) assert.ok(cobertos.has(t.id), `o termo ${t.id} não tem caso no corpus`);
});

test('as exceções escritas e os falsos positivos já vistos passam (corpus de permitidas)', () => {
  for (const linha of PERMITIDAS) assert.deepEqual(verificarTexto(linha), [], linha);
});

const e = (ficheiro, termo, n, pacote = 'P19a') => ({ ficheiro, termo, n, pacote });
test('a lista só encolhe: linhas a mais são achados; uma entrada com n acima do que existe é folgada', () => {
  const achados = [{ onde: 'nucleo/a.mjs', linha: 1, termo: 'npm' }, { onde: 'nucleo/a.mjs', linha: 9, termo: 'npm' }];
  assert.deepEqual(confrontar(achados, [e('nucleo/a.mjs', 'npm', 2)]), { fora: [], folgadas: [] });
  assert.equal(confrontar(achados, [e('nucleo/a.mjs', 'npm', 1)]).fora.length, 2);
  assert.deepEqual(confrontar(achados, [e('nucleo/a.mjs', 'npm', 3)]).folgadas.map((x) => x.existem), [2]);
  assert.deepEqual(confrontar([], [e('nucleo/b.mjs', 'pytest', 1)]).folgadas.map((x) => x.existem), [0]);
  assert.deepEqual(cresceram([e('nucleo/a.mjs', 'npm', 2)], [e('nucleo/a.mjs', 'npm', 2), e('nucleo/a.mjs', 'pip', 1), e('nucleo/c.mjs', 'npm', 1)]).map((x) => x.ficheiro + x.termo), ['nucleo/a.mjspip', 'nucleo/c.mjsnpm']);
  assert.deepEqual(cresceram([e('nucleo/a.mjs', 'npm', 2)], [e('nucleo/a.mjs', 'npm', 1)]), []);
});

test('a lista mal formada é recusada: pacote fora da lista, n < 1, termo desconhecido, fora do âmbito, repetida, campos a mais, forma não canónica', () => {
  const lista = (xs) => formaCanonica(xs);
  assert.doesNotThrow(() => lerPendentes(lista([e('nucleo/a.mjs', 'npm', 1, 'P21'), e('bin/x.mjs', 'python', 2, 'P19c')])));
  for (const [xs, re] of [
    [[e('nucleo/a.mjs', 'npm', 1, 'P99')], /pacote/], [[{ ficheiro: 'nucleo/a.mjs', termo: 'npm', n: 1 }], /pacote/], [[e('nucleo/a.mjs', 'npm', 0)], /«n»/],
    [[e('nucleo/a.mjs', 'cobol', 1)], /termo/], [[e('nucleo/testes/a.mjs', 'npm', 1)], /âmbito/], [[e('docs/a.md', 'npm', 1)], /âmbito/],
    [[e('nucleo/a.mjs', 'npm', 1), e('nucleo/a.mjs', 'npm', 2)], /repetida/], [[{ ...e('nucleo/a.mjs', 'npm', 1), nota: 'x' }], /só os campos/],
  ]) assert.throws(() => lerPendentes(JSON.stringify({ versao: 1, pendentes: xs }), { canonica: false }), (err) => err instanceof ListaMalFormada && re.test(err.message), JSON.stringify(xs));
  assert.throws(() => lerPendentes(JSON.stringify({ versao: 1, pendentes: [e('nucleo/a.mjs', 'npm', 1)] }, null, 2)), /forma canónica/);
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'fv2-agn-'));
  const g = (...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g('init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'nucleo'), { recursive: true }); mkdirSync(join(dir, 'scripts'), { recursive: true });
  return { dir, g, fim: () => rmSync(dir, { recursive: true, force: true }) };
}
const corre = (argv) => { let out = '', err = ''; const codigo = main(argv, { escrever: (t) => (out += t), erro: (t) => (err += t) }); return { codigo, out, err }; };
const pendentes = (dir, xs) => writeFileSync(join(dir, PENDENTES), formaCanonica(xs));

test('no repositório: o âmbito conta (nucleo/ sem nucleo/testes/), a lista admite exatamente n linhas e só encolhe', () => {
  const { dir, fim } = repo();
  try {
    pendentes(dir, []);
    mkdirSync(join(dir, 'nucleo', 'testes'), { recursive: true }); mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'nucleo', 'testes', 'a.test.mjs'), '// o resumo do pytest\n');
    writeFileSync(join(dir, 'docs', 'a.md'), 'pytest\n');
    assert.equal(corre(['--raiz', dir]).codigo, 0, 'nucleo/testes/ e docs/ ficam fora');
    writeFileSync(join(dir, 'nucleo', 'x.mjs'), 'ok\n// o resumo do pytest\n');
    let r = corre(['--raiz', dir]);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /^nucleo\/x\.mjs:2: pytest \(em vez disto: declare-o no perfil de stack/m);
    pendentes(dir, [e('nucleo/x.mjs', 'pytest', 1)]);
    assert.equal(corre(['--raiz', dir]).codigo, 0);
    writeFileSync(join(dir, 'nucleo', 'x.mjs'), 'ok\n');
    r = corre(['--raiz', dir]);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /nucleo\/x\.mjs pytest admite 1, existem 0: a lista só encolhe, baixe a entrada para 0 \(apague-a\)/);
    writeFileSync(join(dir, PENDENTES), '{ partido');
    assert.equal(corre(['--raiz', dir]).codigo, 2);
  } finally { fim(); }
});

// Caso de origem (issues-48h, 09/12): a skill humanizer copiada tal e qual em modelos/.claude/skills/humanizer/ cita um framework no texto dela.
test('material de terceiros: a pasta com licença e listada na tabela do NOTICE.md sai; sem estar listada, ou só citada no texto do NOTICE, conta', () => {
  const { dir, fim } = repo();
  try {
    pendentes(dir, []);
    const pasta = (p) => { mkdirSync(join(dir, p), { recursive: true }); writeFileSync(join(dir, p, 'LICENSE'), 'MIT\n'); writeFileSync(join(dir, p, 'SKILL.md'), 'um exemplo com Next.js\n'); };
    pasta('modelos/skills/listada'); pasta('modelos/skills/nao-listada'); pasta('nucleo/adaptado');
    writeFileSync(join(dir, 'NOTICE.md'), [
      '# NOTICE', '', 'Partes adaptadas no núcleo: `nucleo/adaptado/` (só citada no texto).', '',
      '## Material de terceiros incluído', '', '| Pasta | Origem | Versão | Licença |', '|---|---|---|---|',
      '| `modelos/skills/listada/` | x | 1 | MIT (`modelos/skills/nao-listada/`) |', '',
      '## Referências lidas, não incluídas', '', '| `modelos/skills/nao-listada/` | MIT | só leitura |', '',
    ].join('\n'));
    const r = corre(['--raiz', dir]);
    assert.equal(r.codigo, 1);
    assert.deepEqual(r.out.trim().split('\n').sort(), [
      'modelos/skills/nao-listada/SKILL.md:1: nextjs (em vez disto: declare-o no perfil de stack (perfis/stack/<nome>/perfil.json, ADR-0020))',
      'nucleo/adaptado/SKILL.md:1: nextjs (em vez disto: declare-o no perfil de stack (perfis/stack/<nome>/perfil.json, ADR-0020))',
    ]);
    rmSync(join(dir, 'modelos', 'skills', 'listada', 'LICENSE'));
    assert.match(corre(['--raiz', dir]).out, /^modelos\/skills\/listada\/SKILL\.md:1: nextjs/m, 'listada mas sem a licença: conta');
  } finally { fim(); }
});

test('--base: uma entrada nova ou que cresce sem `Limiar-revisto` falha; com o trailer passa; sem a lista na base, a cabeça é a linha de base', () => {
  const { dir, g, fim } = repo();
  try {
    writeFileSync(join(dir, 'a.txt'), 'x\n'); g('add', '-A'); g('commit', '-q', '-m', 'feat: base sem a lista');
    const semLista = g('rev-parse', 'HEAD');
    writeFileSync(join(dir, 'nucleo', 'x.mjs'), '// pytest\n'); pendentes(dir, [e('nucleo/x.mjs', 'pytest', 1)]);
    g('add', '-A'); g('commit', '-q', '-m', 'feat: a lista nasce');
    assert.equal(corre(['--raiz', dir, '--base', semLista]).codigo, 0, 'a lista criada é a linha de base');
    const base = g('rev-parse', 'HEAD');
    writeFileSync(join(dir, 'nucleo', 'x.mjs'), '// pytest\n// npm ci\n'); pendentes(dir, [e('nucleo/x.mjs', 'npm', 1), e('nucleo/x.mjs', 'pytest', 1)]);
    g('add', '-A'); g('commit', '-q', '-m', 'feat: mais um termo');
    const r = corre(['--raiz', dir, '--base', base]);
    assert.equal(r.codigo, 1, r.out);
    assert.match(r.out, /a lista cresceu desde .*nucleo\/x\.mjs npm n=1 P19a.*Limiar-revisto/s);
    assert.equal(corre(['--raiz', dir]).codigo, 0, 'sem --base, só o estado');
    g('commit', '-q', '--amend', '-m', 'feat: mais um termo', '-m', 'Limiar-revisto: #7 o pacote juntou-se depois do P19b; sai no P19a');
    assert.equal(corre(['--raiz', dir, '--base', base]).codigo, 0);
    pendentes(dir, [e('nucleo/x.mjs', 'npm', 1), e('nucleo/x.mjs', 'pytest', 1)]);
    writeFileSync(join(dir, 'nucleo', 'x.mjs'), '// npm ci\n'); pendentes(dir, [e('nucleo/x.mjs', 'npm', 1)]);
    g('add', '-A'); g('commit', '-q', '-m', 'refactor: tira o pytest');
    assert.equal(corre(['--raiz', dir, '--base', base]).codigo, 0, 'encolher nunca pede o trailer');
    assert.equal(corre(['--raiz', dir, '--base', 'nao-existe']).codigo, 2);
  } finally { fim(); }
});

test('--base: a junção que faz crescer a lista ela própria (o pacote tardio, PLANO §6.4) pede o trailer na mensagem da junção', () => {
  const { dir, g, fim } = repo();
  try {
    writeFileSync(join(dir, 'nucleo', 'x.mjs'), '// pytest\n'); pendentes(dir, [e('nucleo/x.mjs', 'pytest', 1)]);
    g('add', '-A'); g('commit', '-q', '-m', 'feat: base');
    const base = g('rev-parse', 'HEAD');
    g('switch', '-q', '-c', 'tardio'); writeFileSync(join(dir, 'nucleo', 'y.mjs'), '// npm ci\n'); g('add', '-A'); g('commit', '-q', '-m', 'feat: o pacote tardio');
    g('switch', '-q', 'main'); writeFileSync(join(dir, 'a.txt'), 'x\n'); g('add', '-A'); g('commit', '-q', '-m', 'feat: a main avança');
    g('merge', '-q', '--no-ff', '--no-commit', 'tardio');
    pendentes(dir, [e('nucleo/x.mjs', 'pytest', 1), e('nucleo/y.mjs', 'npm', 1)]); g('add', '-A');
    g('commit', '-q', '-m', 'merge: o pacote tardio');
    const r = corre(['--raiz', dir, '--base', base]);
    assert.equal(r.codigo, 1, r.out);
    assert.match(r.out, /merge: o pacote tardio[\s\S]*nucleo\/y\.mjs/);
    g('commit', '-q', '--amend', '-m', 'merge: o pacote tardio', '-m', 'Limiar-revisto: #7 o pacote tardio nomeia npm; dono P19a');
    assert.equal(corre(['--raiz', dir, '--base', base]).codigo, 0);
  } finally { fim(); }
});

test('uso errado sai com 2', () => {
  assert.equal(corre(['--x']).codigo, 2);
  assert.equal(corre(['--base']).codigo, 2);
});

test('o próprio Forge v2: limpo, e no fim do P19b a lista só tem entradas do P19a, do P19c e do P21', () => {
  const r = corre(['--raiz', RAIZ_FORGE]);
  assert.equal(r.codigo, 0, r.out + r.err);
  const xs = lerPendentes(readFileSync(join(RAIZ_FORGE, PENDENTES), 'utf8'));
  assert.deepEqual([...new Set(xs.map((x) => x.pacote))].filter((p) => !['P19a', 'P19c', 'P21'].includes(p)), []);
  assert.ok(!xs.some((x) => x.ficheiro.startsWith('nucleo/portao/') && x.ficheiro !== 'nucleo/portao/inventario-exemplos.mjs'), 'o portão do P19b fica sem pendentes');
});
