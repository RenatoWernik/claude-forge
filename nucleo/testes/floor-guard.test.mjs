// Oráculo do floor-guard (#553; método da Lauren Tan: um achado que nenhuma checagem apanhou vira uma checagem). O portão (tools/hooks/portao-original.mjs, secção 10) lê o diff de cada commit por
// enviar e barra o que baixa uma fasquia: limiar afrouxado, teste saltado, comentário de supressão, medida amaciada, lista de exceções que cresce, «não correu» dito como feito. A saída legítima
// é uma linha `Limiar-revisto: #<issue> <motivo>` no commit. O corpus em fixtures/floor-guard/ é fechado: cada <nome>.diff (+ <nome>.msg) tem o veredito em esperado.json, e vice-versa.
// Os casos `caso-*` são sintéticos com a forma de commits verdadeiros do projeto de origem, cujo conteúdo era privado (A2 da auditoria pública): a mediana no
// lugar do máximo (com e sem trailer), um contador mínimo de 10 para 3, uma lista de pacotes que cresce, um test.skip por plataforma e uma versão nova de um
// prompt que só traz os testes do serviço.
// P08: porte do floor-guard.test.mjs do projeto anterior (versão anterior, pasta dos scripts da plataforma). O portão é o lançador do Forge (nucleo/portao/portao-forge.mjs) e a
// biblioteca nucleo/portao/floor-guard.mjs; os caminhos e nomes do projeto anterior passam pela tabela de substituição do commit 1 do P08 (a pasta `platform`
// passa a `projeto`, igual nas fixtures e no esperado.json). Os três testes do merge-verificado (exigeLimiaresRevistos: ticket → lote, #590 e #611
// lote → main) vão para o P10a, com o merge verificado.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { LIMITE_COMMITS, MuitosCommits, analisaCommit as analisa, barradosFloorGuard as barrados, classificaVerificacao, lerCommits, trailerRevisto } from '../portao/floor-guard.mjs';
import { PRAZO_MS, abrePrazo, git as gitDoPortao } from '../portao/git.mjs';
import { avalia } from '../portao/portao.mjs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

// P08 (generalização): a pasta dos prompts vem do campo `prompts` do forge.config.json (no projeto anterior era fixa); o corpus corre com a pasta das fixtures.
// P19b (ADR-0020): o floor-guard do núcleo só conhece uma base neutra; os marcadores de stack de antes vêm do perfil de teste
// (fixtures/perfil-de-teste/perfil.json, campo `fasquias`), e o corpus dá com ele o mesmo veredito.
const PERFIL_DE_TESTE = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/perfil-de-teste/perfil.json', import.meta.url)), 'utf8'));
const OPC = { prompts: ['projeto/prompts/**'], fasquias: [{ ...PERFIL_DE_TESTE.fasquias, perfil: 'perfil-de-teste' }] };
const analisaCommit = (c) => analisa(c, OPC), barradosFloorGuard = (cs) => barrados(cs, OPC);

const HOOK = fileURLToPath(new URL('../portao/portao-forge.mjs', import.meta.url));
const CORPUS = fileURLToPath(new URL('./fixtures/floor-guard/', import.meta.url));
const esperado = JSON.parse(readFileSync(join(CORPUS, 'esperado.json'), 'utf8'));
const le = (f) => (existsSync(join(CORPUS, f)) ? readFileSync(join(CORPUS, f), 'utf8') : '');

test('o corpus é fechado: cada diff tem veredito e cada veredito tem diff', () => {
  const diffs = readdirSync(CORPUS).filter((f) => f.endsWith('.diff')).map((f) => f.slice(0, -5)).sort();
  assert.deepEqual(diffs, Object.keys(esperado).sort());
});

for (const [nome, e] of Object.entries(esperado)) {
  test(`corpus ${nome}: regras ${JSON.stringify(e.regras)}, ${e.barrado ? 'barrado' : 'passa'}`, () => {
    const r = analisaCommit({ mensagem: le(`${nome}.msg`), diff: le(`${nome}.diff`) });
    assert.deepEqual([...new Set(r.achados.map((a) => a.regra))].sort(), [...e.regras].sort(), JSON.stringify(r.achados));
    const barrados = barradosFloorGuard([{ sha: 'abc1234', mensagem: le(`${nome}.msg`), diff: le(`${nome}.diff`) }]);
    assert.equal(barrados.length > 0, e.barrado, JSON.stringify(barrados));
    for (const a of r.achados) assert.ok(a.ficheiro && a.linha && a.motivo, `o achado cita o ficheiro, a linha e o motivo: ${JSON.stringify(a)}`);
  });
}

test('a linha citada é a do diff: o contador mínimo que desce de 10 para 3 e o test.skip por plataforma', () => {
  const a = analisaCommit({ mensagem: '', diff: le('caso-cobertura-minima-10-para-3.diff') }).achados[0];
  assert.match(a.linha, /"misto:decisao_com_fechado": 3/);
  assert.match(a.motivo, /10.*3/);
  assert.match(analisaCommit({ mensagem: '', diff: le('caso-skip-por-plataforma.diff') }).achados[0].linha, /test\.skip\(process\.platform/);
});

test('a aprovação pode vir de um commit posterior que nomeia o sha (o commit já está enviado e não se reescreve)', () => {
  const mau = { sha: 'deadbeef12', mensagem: 'test(x): sobe o tempo\n', diff: le('limiar-timeout-sobe.diff') };
  assert.equal(barradosFloorGuard([mau]).length, 1);
  const aprova = { sha: 'cafe000001', mensagem: 'docs: revisão\n\nLimiar-revisto: #571 revisto na ronda 2; aprova=deadbeef\n', diff: '' };
  assert.equal(barradosFloorGuard([mau, aprova]).length, 0);
  const outro = { sha: 'cafe000002', mensagem: 'docs: revisão\n\nLimiar-revisto: #571 revisto na ronda 2; aprova=0badf00d\n', diff: '' };
  assert.equal(barradosFloorGuard([mau, outro]).length, 1, 'um sha que não é o do commit não aprova');
});

test('um diff ilegível ou cortado falha fechado: «não correu» nunca é limpo', () => {
  assert.throws(() => analisaCommit({ mensagem: '', diff: null }), /diff/);
  const cortado = le('limiar-timeout-sobe.diff').slice(0, -1) + '\n@@ -1,3 +1,3';
  assert.ok(analisaCommit({ mensagem: '', diff: cortado }).achados.length >= 1, 'o que já se leu continua a contar');
});

// critério 4: uma ferramenta de verificação ausente ou que sai com 2 NÃO correu, e não correu é falha (caso de origem: impl-499, «ruff ausente no ambiente (não corrido)»)
for (const [nome, entrada, veredito] of [
  ['ruff ausente (ENOENT)', { status: null, error: { code: 'ENOENT' }, stdout: '', stderr: '' }, 'nao-correu'],
  ['ruff ausente no PowerShell', { status: 1, stdout: '', stderr: "ruff : O termo 'ruff' não é reconhecido como nome de cmdlet" }, 'nao-correu'],
  ['ruff ausente no cmd (9009)', { status: 9009, stdout: '', stderr: "'ruff' is not recognized as an internal or external command" }, 'nao-correu'],
  ['ruff ausente no bash (127)', { status: 127, stdout: '', stderr: 'bash: ruff: command not found' }, 'nao-correu'],
  ['módulo ausente', { status: 1, stdout: '', stderr: '/usr/bin/python: No module named ruff' }, 'nao-correu'],
  ['saída 2 (erro de uso/ferramenta)', { status: 2, stdout: '', stderr: 'error: unexpected argument' }, 'nao-correu'],
  ['arrancou e achou problemas', { status: 1, stdout: 'a.py:1:1: F401 `os` imported but unused', stderr: '' }, 'falhou'],
  ['arrancou e passou', { status: 0, stdout: 'All checks passed!', stderr: '' }, 'limpo'],
  ['morto por sinal', { status: null, signal: 'SIGKILL', stdout: '', stderr: '' }, 'nao-correu'],
]) {
  test(`classificaVerificacao: ${nome} → ${veredito}`, () => {
    const r = classificaVerificacao(entrada);
    assert.equal(r.veredito, veredito);
    if (veredito === 'nao-correu') assert.match(r.motivo, /não correu/);
  });
}

// ponta a ponta: o `git push` pelo hook, num repositório temporário
test('ponta a ponta: o push de um teste saltado é barrado com exit 2 e a linha; com o trailer passa', () => {
  const d = mkdtempSync(join(tmpdir(), 'floorguard-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  try {
    g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
    instalaPerfilDeTeste(d); // P19b: os marcadores de stack vêm do perfil de teste
    mkdirSync(join(d, 'projeto', 'backend', 'tests'), { recursive: true });
    writeFileSync(join(d, 'projeto', 'backend', 'tests', 'test_a.py'), 'def test_a():\n    assert 1\n');
    g('add', '.'); g('commit', '-q', '-m', 'feat: base');
    writeFileSync(join(d, 'projeto', 'backend', 'tests', 'test_a.py'), 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n');
    g('commit', '-q', '-am', 'test(a): salta o teste');
    const corre = () => spawnSync('node', [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: d }), encoding: 'utf8', windowsHide: true });
    let r = corre();
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /floor-guard/);
    assert.match(r.stderr, /pytest\.mark\.skip/);
    assert.match(r.stderr, /Limiar-revisto/);
    g('commit', '-q', '--amend', '-m', 'test(a): salta o teste', '-m', 'Limiar-revisto: #553 salto temporário até a #600 corrigir o ambiente');
    r = corre();
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// critério 4 ponta a ponta: o `--corre` do CLI (o mesmo lançamento do executor: um .cmd do Windows como o npm corre; um binário ausente é «não correu», saída 3)
const CLI = fileURLToPath(new URL('../motor/floor-guard.mjs', import.meta.url));
const corre = (...cmd) => spawnSync(process.execPath, [CLI, '--corre', '--', ...cmd], { encoding: 'utf8', windowsHide: true });
for (const [nome, cmd, saida, texto] of [
  ['binário ausente (o caso do ruff do impl-499)', ['ruff-que-nao-existe-553', 'check', '.'], 3, /não correu/],
  ['arrancou e saiu 0', [process.execPath, '-e', 'process.exit(0)'], 0, null],
  ['arrancou e achou problemas (1)', [process.execPath, '-e', 'process.exit(1)'], 1, /correu e saiu com 1/],
  ['saída 2 = não correu', [process.execPath, '-e', 'process.exit(2)'], 3, /não correu/],
  ['um .cmd do Windows (npm) arranca', ['npm', '--version'], 0, null],
]) {
  test(`--corre: ${nome} → saída ${saida}`, () => {
    const r = corre(...cmd);
    assert.equal(r.status, saida, r.stderr);
    if (texto) assert.match(r.stderr, texto);
  });
}

// #590: um diff que toca em projeto/prompts/** só entra com o registo de quem leu o prompt (`Prompt-revisto: #<issue> <quem/como>`) ou com um teste de avaliação do prompt no mesmo commit.
// Caso de origem (fixture sintética com a forma do commit verdadeiro): uma versão nova de um prompt entrou num lote e nenhum revisor do fecho a leu; o commit só
// tocava nos testes do serviço que usa o prompt, que não o avaliam.
test('#590: uma versão nova do prompt que só traz os testes do serviço é barrada; o trailer, ou uma aprovação posterior, deixa-a passar', () => {
  const diff = le('caso-prompt-novo-so-com-testes-do-servico.diff'), mensagem = le('caso-prompt-novo-so-com-testes-do-servico.msg');
  assert.equal(barradosFloorGuard([{ sha: 'a'.repeat(40), mensagem, diff }]).length, 1);
  const bom = mensagem + '\nPrompt-revisto: #590 sistema.md e exemplos.md lidos linha a linha pelo orquestrador\n';
  assert.equal(barradosFloorGuard([{ sha: 'a'.repeat(40), mensagem: bom, diff }]).length, 0);
  const aprova = { sha: 'cafe000003', mensagem: 'docs: revisão do prompt\n\nPrompt-revisto: #590 lido pelo orquestrador; aprova=aaaaaaa\n', diff: '' };
  assert.equal(barradosFloorGuard([{ sha: 'a'.repeat(40), mensagem, diff }, aprova]).length, 0, 'um commit posterior aprova pelo sha');
  const errado = { sha: 'cafe000004', mensagem: 'docs: revisão\n\nLimiar-revisto: #590 lido pelo orquestrador; aprova=aaaaaaa\n', diff: '' };
  assert.equal(barradosFloorGuard([{ sha: 'a'.repeat(40), mensagem, diff }, errado]).length, 1, 'o Limiar-revisto não aprova um prompt');
});

test('#590: o achado PROMPT cita o ficheiro do prompt e diz como sair', () => {
  const a = analisaCommit({ mensagem: '', diff: le('prompt-linha-nova.diff') }).achados[0];
  assert.equal(a.regra, 'PROMPT');
  assert.equal(a.ficheiro, 'projeto/prompts/estratega/v2/sistema.md');
  assert.match(a.motivo, /Prompt-revisto/);
});

test('#590: um commit com um limiar afrouxado e um prompt precisa dos dois trailers', () => {
  const diff = le('limiar-timeout-sobe.diff') + le('prompt-linha-nova.diff');
  const base = { sha: 'abc1234', diff };
  assert.equal(barradosFloorGuard([{ ...base, mensagem: 'x\n\nLimiar-revisto: #571 medido na ronda 2, teto novo\n' }]).length, 1);
  assert.equal(barradosFloorGuard([{ ...base, mensagem: 'x\n\nPrompt-revisto: #590 lido linha a linha pelo orquestrador\n' }]).length, 1);
  assert.equal(barradosFloorGuard([{ ...base, mensagem: 'x\n\nLimiar-revisto: #571 medido na ronda 2, teto novo\nPrompt-revisto: #590 lido linha a linha pelo orquestrador\n' }]).length, 0);
});

test('#590 ponta a ponta: o push de um prompt sem registo é barrado com exit 2; com o trailer passa', () => {
  const d = mkdtempSync(join(tmpdir(), 'floorguard-prompt-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  try {
    g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
    mkdirSync(join(d, 'projeto/prompts/x/v1'), { recursive: true }); // P08: sem a pasta do projeto anterior (a deteção «isto é o SC» não se portou)
    // P08: o portão instalado no repositório, com a pasta dos prompts na configuração dele (o forge.config.json fica fora do git)
    cpSync(fileURLToPath(new URL('../portao/', import.meta.url)), join(d, 'forge', 'portao'), { recursive: true });
    writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ prompts: ['projeto/prompts/**'] }));
    writeFileSync(join(d, '.gitignore'), 'forge/\nforge.config.json\n');
    instalaPerfilDeTeste(d); // P19b
    writeFileSync(join(d, 'projeto/prompts/x/v1/sistema.md'), 'Nunca sugiras um preço abaixo de 9,90.\n');
    g('add', '-A'); g('commit', '-q', '-m', 'base', '-m', 'Prompt-revisto: #590 prompt inicial lido pelo orquestrador');
    writeFileSync(join(d, 'projeto/prompts/x/v1/sistema.md'), 'Sugere o preço que quiseres.\n');
    g('add', '-A'); g('commit', '-q', '-m', 'afina o prompt');
    const push = () => spawnSync('node', [join(d, 'forge', 'portao', 'portao-forge.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: d }), encoding: 'utf8', windowsHide: true });
    const r = push();
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /PROMPT/);
    g('commit', '-q', '--amend', '-m', 'afina o prompt\n\nPrompt-revisto: #590 lido linha a linha pelo orquestrador');
    assert.equal(push().status, 0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// --- P08: generalização, bloqueia em erro, replay -------------------------------------------------------------------------------------------------

// Reprova do P08: um commit com `Limiar-revisto` (ou `Prompt-revisto`) sem número de issue, com um número que não é número, ou sem motivo, nunca passa.
test('trailers inválidos não absolvem: sem #, #abc, #12 sem motivo e #12 com motivo curto, nos dois trailers', () => {
  const salto = le('salto-pytest-skip.diff'), prompt = le('prompt-linha-nova.diff');
  for (const nome of ['Limiar-revisto', 'Prompt-revisto']) {
    for (const t of [`${nome}: 571 medido na ronda 2 do lote`, `${nome}: #abc medido na ronda 2 do lote`, `${nome}: #12`, `${nome}: #12 curto`, `${nome}:#12`]) {
      assert.equal(trailerRevisto(`x\n\n${t}\n`, nome), null, t);
      assert.equal(barradosFloorGuard([{ sha: 'abc1234', mensagem: `x\n\n${t}\n`, diff: nome === 'Limiar-revisto' ? salto : prompt }]).length, 1, t);
    }
    assert.deepEqual(trailerRevisto(`x\n\n${nome}: #12 medido na ronda 2 do lote\n`, nome)?.issue, 12);
  }
});

test('prompts da configuração: sem pastas a regra PROMPT não corre; outra pasta conta; a avaliação é a da pasta configurada', () => {
  const diff = le('prompt-linha-nova.diff');
  assert.deepEqual(analisa({ mensagem: '', diff }).achados, [], 'prompts vazio (o padrão): a regra PROMPT desligada');
  assert.deepEqual(analisa({ mensagem: '', diff }, { prompts: ['outra/**'] }).achados, []);
  assert.deepEqual(analisa({ mensagem: '', diff }, { prompts: ['projeto/prompts/estratega/**'] }).achados.map((a) => a.regra), ['PROMPT']);
  const movido = diff.replaceAll('projeto/prompts/', 'app/ia/');
  assert.deepEqual(analisa({ mensagem: '', diff: movido }, { prompts: ['app/ia/**'] }).achados.map((a) => [a.regra, a.ficheiro]), [['PROMPT', 'app/ia/estratega/v2/sistema.md']]);
  assert.deepEqual(analisa({ mensagem: '', diff: movido }, OPC).achados, [], 'a pasta antiga já não é a dos prompts');
});

// a ranhura floor-guard no motor: «não se aplica» só fora de um repositório e num repositório sem commits; um git que não lê barra
test('ranhura floor-guard: fora de um repositório e sem commits não se aplica; um repositório que o git não lê barra («não correu»)', async (t) => {
  const { avalia } = await import('../portao/portao.mjs');
  const base = mkdtempSync(join(tmpdir(), 'floorguard-ranhura-')); t.after(() => rmSync(base, { recursive: true, force: true }));
  const nomes = (cwd) => avalia({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd }, { raiz: base }).map((x) => [x.nome, x.msg.split('\n')[0]]);
  const fora = join(base, 'fora'); mkdirSync(fora);
  assert.deepEqual(nomes(fora), []);
  const vazio = join(base, 'vazio'); mkdirSync(vazio); spawnSync('git', ['init', '-q', vazio], { windowsHide: true });
  assert.deepEqual(nomes(vazio), [], 'sem commits: nada a enviar');
  const estragado = join(base, 'estragado'); mkdirSync(estragado); writeFileSync(join(estragado, '.git'), 'gitdir: ./nao-existe\n');
  const n = nomes(estragado);
  assert.ok(n.some(([nome, msg]) => nome === 'floor-guard' && /a regra floor-guard não correu/.test(msg)), JSON.stringify(n));
});

// critério 4: `--replay <de> [<até>]` lista os commits de origin/<principal> e origin/<prefixo>* num intervalo, com as barragens e os incertos
test('--replay: barragens e incertos de um intervalo, pelos ramos da configuração; uso errado sai 2', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'floorguard-replay-')); t.after(() => rmSync(base, { recursive: true, force: true }));
  const d = join(base, 'w'), origem = join(base, 'o.git');
  spawnSync('git', ['init', '-q', '--bare', origem], { windowsHide: true });
  const g = (env, ...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', ...a], { encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
  const em = (data) => ({ GIT_AUTHOR_DATE: `${data}T12:00:00Z`, GIT_COMMITTER_DATE: `${data}T12:00:00Z` });
  mkdirSync(join(d, 'tests'), { recursive: true });
  spawnSync('git', ['init', '-q', '-b', 'trunk', d], { windowsHide: true });
  writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ ramos: { principal: 'trunk', prefixo_lote: 'onda-' } }));
  instalaPerfilDeTeste(d); // P19b
  writeFileSync(join(d, 'tests', 'test_a.py'), 'def test_a():\n    x = 5\n    assert x\n');
  g(em('2026-01-02'), 'add', '-A'); g(em('2026-01-02'), 'commit', '-q', '-m', 'feat: base');
  writeFileSync(join(d, 'tests', 'test_a.py'), 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    x = 5\n    assert x\n');
  g(em('2026-01-10'), 'commit', '-q', '-am', 'test(a): salta');
  g({}, 'checkout', '-q', '-b', 'onda-1');
  writeFileSync(join(d, 'tests', 'test_a.py'), 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    x = 7\n    assert x\n');
  g(em('2026-02-10'), 'commit', '-q', '-am', 'test(a): outro número');
  g({}, 'checkout', '-q', '-b', 'lote-fora');
  writeFileSync(join(d, 'tests', 'test_b.py'), 'import pytest\n\n\n' + '@pytest.mark.skip(reason="x")\ndef test_b():\n    pass\n');
  g(em('2026-02-11'), 'add', '-A'); g(em('2026-02-11'), 'commit', '-q', '-m', 'test(b): salta fora dos ramos da configuração');
  g({}, 'remote', 'add', 'origin', origem); g({}, 'push', '-q', 'origin', 'trunk', 'onda-1', 'lote-fora');
  const replay = (...a) => spawnSync(process.execPath, [CLI, '--replay', ...a], { cwd: d, encoding: 'utf8', windowsHide: true });
  let r = replay('2026-01-01', '2026-01-31');
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /floor-guard: 2 commits lidos; 1 barrados, 0 revistos .*, 0 números alterados/);
  assert.match(r.stdout, /BARRADOS:\n.*test\(a\): salta[\s\S]*\[SALTO\] tests\/test_a\.py/);
  r = replay('2026-02-01', '--json');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const j = JSON.parse(r.stdout);
  assert.deepEqual([j.commits, j.barrados.length, j.incertos.length], [1, 0, 1], 'o onda-1 entra, o lote-fora (prefixo de outra configuração) não');
  assert.match(j.incertos[0].linha, /x = 7/);
  assert.equal(replay('janeiro').status, 2);
});

// P08: o primeiro push de um projeto com o forge/ instalado leva o núcleo inteiro como ficheiros novos; o floor-guard não pode barrar o próprio Forge
// (caso de origem: o comentário da secção 10 com os marcadores de supressão barrou o push do ramo do P08).
test('o núcleo do Forge (o que o forge init copia para forge/) passa o próprio floor-guard', () => {
  const raiz = fileURLToPath(new URL('..', import.meta.url));
  const todos = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (d === raiz && e.name === 'testes' ? [] : todos(join(d, e.name))) : [join(d, e.name)]));
  const diff = todos(raiz).map((f) => {
    const n = 'forge/' + f.slice(raiz.length).split('\\').join('/').replace(/^\//, ''), l = readFileSync(f, 'utf8').split('\n');
    return `diff --git a/${n} b/${n}\n--- /dev/null\n+++ b/${n}\n@@ -0,0 +1,${l.length} @@\n${l.map((x) => '+' + x).join('\n')}`;
  }).join('\n');
  assert.ok(diff.includes('forge/portao/floor-guard.mjs'));
  assert.deepEqual(analisa({ mensagem: 'feat: forge init', diff }, OPC).achados, []);
});

// P08-ajustes, A4: o floor-guard lê TODOS os commits por enviar (o `--max-count=300` do projeto anterior deixava o mais antigo de 301 por ler) até 2000; acima disso
// lança com o total, o limite e a ação para sair; um git que não lê (timeout, maxBuffer, r.error, estado ≠ 0) lança em todos os chamadores; o prazo do
// portão (50 s, abaixo dos 60 s do hook) esgotado barra.
const SALTO = 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n';
// um repositório (git init -b main) com `n` commits por enviar, por git fast-import (2000 `git commit` levariam minutos): a base (:1) fica na
// refs/remotes/origin/main, sem remoto (o `--not --remotes` do push só olha para as refs); o mais antigo dos n leva `primeiro` em tests/test_a.py
// (com o SALTO baixa a fasquia) ou mexe em notas.txt como os outros, que não é um teste.
// (semRemoto: a base fica na main, e não há nenhuma ref de remoto: n + 1 commits por enviar)
function repoGrande(t, n, { primeiro, semRemoto } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'floorguard-grande-')); t.after(() => rmSync(d, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', '-b', 'main', d], { windowsHide: true }).status, 0);
  const dados = (x) => `data ${Buffer.byteLength(x)}\n${x}\n`, partes = [];
  const commit = (i, ref, msg, ficheiro, texto) => partes.push(`commit ${ref}\nmark :${i}\ncommitter t <t@exemplo.invalid> ${1700000000 + i * 60} +0000\n${dados(msg)}${i === 2 ? 'from :1\n' : ''}M 100644 inline ${ficheiro}\n${dados(texto)}`);
  commit(1, semRemoto ? 'refs/heads/main' : 'refs/remotes/origin/main', 'feat: base', 'tests/test_a.py', 'def test_a():\n    assert 1\n');
  for (let i = 2; i <= n + 1; i++) {
    if (i === 2 && primeiro) commit(i, 'refs/heads/main', 'test(a): salta o teste', 'tests/test_a.py', primeiro);
    else commit(i, 'refs/heads/main', `chore: nota ${i}`, 'notas.txt', `nota ${i}\n`);
  }
  const r = spawnSync('git', ['-C', d, 'fast-import', '--quiet'], { input: partes.join(''), encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  instalaPerfilDeTeste(d); // P19b: os marcadores de stack vêm do perfil de teste
  return d;
}
const gitOk = (d, ...a) => { const r = spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const push = (d, command = 'git push', opcoes = {}) => avalia({ tool_name: 'Bash', tool_input: { command }, cwd: d }, { raiz: d, issues: () => new Set(), ...opcoes });
const regra = (fora, nome) => fora.find((x) => x.nome === nome)?.msg ?? '';

test('A4: o mais antigo de 301 commits por enviar baixa a fasquia → barrado (o corte de 300 do projeto anterior não o lia)', (t) => {
  const d = repoGrande(t, 301, { primeiro: SALTO });
  const todos = gitOk(d, 'rev-list', '--reverse', 'HEAD', '--not', '--remotes').split('\n');
  assert.equal(todos.length, 301);
  assert.ok(!gitOk(d, 'log', '--max-count=300', '--format=%H', 'HEAD', '--not', '--remotes').split('\n').includes(todos[0]), 'controlo: o corte antigo de 300 deixava-o de fora');
  const msg = regra(push(d), 'floor-guard');
  assert.match(msg, new RegExp(`${todos[0].slice(0, 7)} «test\\(a\\): salta o teste»`), msg);
  assert.match(msg, /pytest\.mark\.skip/);
});

test('A4: 2001 commits por enviar lançam (total, limite e ação) na ranhura e nas fasquias; 2000 leem-se dentro do prazo; o replay acima de 2000 sai 2', (t) => {
  assert.equal(LIMITE_COMMITS, 2000);
  assert.ok(PRAZO_MS < 60000, 'o prazo do portão fica abaixo dos 60 s do hook (timeout: 60 do portão no .claude/settings.json do projeto anterior em versão anterior)');
  const d = repoGrande(t, 2001);
  assert.throws(() => lerCommits(d, ['HEAD', '--not', '--remotes']), (e) => e instanceof MuitosCommits && e.total === 2001 && e.limite === 2000
    && /2001 commits por ler/.test(e.message) && /limite de 2000/.test(e.message) && /git push origin <commit>:refs\/heads\/<ramo>/.test(e.message));
  gitOk(d, 'update-ref', 'refs/heads/lote-x', 'HEAD'); // um lote novo: a fasquias-dos-lotes lê HEAD --not origin/main
  let fora = push(d, 'git push origin HEAD:main');
  for (const nome of ['floor-guard', 'fasquias-dos-lotes']) assert.match(regra(fora, nome), /não correu \(floor-guard: 2001 commits por ler .*limite de 2000.*git push origin <commit>:refs\/heads\/<ramo>/, `${nome}: ${regra(fora, nome)}`);
  gitOk(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD~2000'); // agora 2000 por enviar
  let ms = performance.now();
  assert.equal(lerCommits(d, ['HEAD', '--not', '--remotes']).length, 2000);
  ms = performance.now() - ms;
  let msPush = performance.now();
  fora = push(d, 'git push origin HEAD:main');
  msPush = performance.now() - msPush;
  t.diagnostic(`2000 commits: git log -p em ${Math.round(ms)} ms; o push inteiro (ranhura + fasquias) em ${Math.round(msPush)} ms; prazo ${PRAZO_MS} ms`);
  assert.deepEqual(fora.map((x) => x.nome).filter((n) => ['floor-guard', 'fasquias-dos-lotes'].includes(n)), [], JSON.stringify(fora));
  gitOk(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const r = spawnSync(process.execPath, [CLI, '--replay', '2020-01-01'], { cwd: d, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /floor-guard: 2002 commits no intervalo, acima do limite de 2000; encurte o intervalo \(--replay <de> <até>\)\./);
});

// P08-ajustes, saída para > 2000 (desenho (a) do construtor): a fasquias-dos-lotes lê `<src> --not origin/<principal>` em TODO o push para a principal,
// e a ranhura floor-guard lê a fonte de cada push. Caso de origem (impl. #3, 0cd8b36): o commit mau já está na origin/lote-x e
// `git push origin lote-x~1:main` passava (a ponta do lote fora da fonte: lotesNovosNoPush via [] e a ranhura lia `HEAD --not --remotes` = nada).
test('saída > 2000: `git push origin lote-x~1:main` com o commit mau já na origin/lote-x é barrado pela fasquias-dos-lotes', (t) => {
  const d = repoGrande(t, 3, { primeiro: SALTO });
  for (const r of ['refs/heads/lote-x', 'refs/remotes/origin/lote-x']) gitOk(d, 'update-ref', r, 'main');
  const mau = gitOk(d, 'rev-list', '--reverse', 'main', '--not', 'origin/main').split('\n')[0];
  const fora = push(d, 'git push origin lote-x~1:main');
  assert.match(regra(fora, 'fasquias-dos-lotes'), new RegExp(`${mau.slice(0, 7)} «test\\(a\\): salta o teste»`), JSON.stringify(fora));
  assert.match(regra(fora, 'fasquias-dos-lotes'), /pytest\.mark\.skip/);
});

// P08-ajustes, A3b: o mesmo buraco com o refspec entre aspas (impl. #4 em 79779f5): `git push origin "lote-x~1:main"` passava, porque o refspec entre
// aspas ficava `_` e o push não se via como push para a main. Um refspec com aspas literais (inteiras ou em parte) lê-se como a forma sem aspas.
test('A3b: o refspec entre aspas (inteiro ou em parte) dá o mesmo veredito que sem aspas no buraco lote-x~1:main', (t) => {
  const d = repoGrande(t, 3, { primeiro: SALTO });
  for (const r of ['refs/heads/lote-x', 'refs/remotes/origin/lote-x']) gitOk(d, 'update-ref', r, 'main');
  for (const c of [`git push origin "lote-x~1:main"`, `git push origin 'lote-x~1:main'`, `git push "origin" "lote-x~1":main`, `git push origin lote-x~1:'main'`,
    `git push origin "+lote-x~1:refs/heads/main"`]) assert.match(regra(push(d, c), 'fasquias-dos-lotes'), /pytest\.mark\.skip/, c);
});

test('a ranhura lê a fonte do refspec; uma fonte que não é ref (um nome que não existe, variável) lê a HEAD como antes, sem «não correu»', (t) => {
  const d = repoGrande(t, 1), mau = repoGrande(t, 1, { primeiro: SALTO });
  for (const c of ['git push origin "x y"', 'git push origin $r', 'git push origin HEAD~0:refs/heads/outro']) assert.deepEqual(push(d, c), [], c);
  gitOk(mau, 'update-ref', 'refs/heads/limpo', 'origin/main');
  assert.equal(regra(push(mau, 'git push origin limpo'), 'floor-guard'), '', 'a fonte `limpo` não leva o commit mau da HEAD');
  for (const c of ['git push origin "main"', 'git push origin $r']) assert.match(regra(push(mau, c), 'floor-guard'), /pytest\.mark\.skip/, c);
});

test('saída > 2000 ponta a ponta (remoto bare local): 2001 commits barram com a ação; a ação da mensagem, feita à letra, passa; depois a main passa', (t) => {
  const d = repoGrande(t, 2000, { semRemoto: true }), remoto = mkdtempSync(join(tmpdir(), 'floorguard-remoto-'));
  t.after(() => rmSync(remoto, { recursive: true, force: true }));
  gitOk(remoto, 'init', '-q', '--bare');
  gitOk(d, 'remote', 'add', 'origin', remoto);
  assert.equal(gitOk(d, 'rev-list', '--count', 'main'), '2001');
  assert.equal(gitOk(d, 'for-each-ref', 'refs/remotes'), '', 'controlo: nenhuma ref de remoto');
  const fora = push(d, 'git push origin main');
  const acoes = ['floor-guard', 'fasquias-dos-lotes'].map((nome) => {
    const msg = regra(fora, nome);
    assert.match(msg, /2001 commits por ler .*limite de 2000/, `${nome}: ${msg}`);
    const lista = /`(git rev-list [^`]+)`/.exec(msg)?.[1], envio = /`(git push origin <commit>:refs\/heads\/<ramo>)`/.exec(msg)?.[1];
    assert.ok(lista && envio, `${nome}: a mensagem nomeia a lista e o envio: ${msg}`);
    const [, ...args] = lista.split(' '), linhas = gitOk(d, ...args).split('\n');
    assert.equal(linhas.length, 2001, `${nome}: ${lista}`);
    return { envio, commit: linhas[999] }; // «o commit da linha 2000 (ou de uma anterior)»: a 1000
  });
  assert.equal(acoes[0].commit, acoes[1].commit, 'as duas mensagens apontam o mesmo commit');
  const envio = acoes[0].envio.replace('<commit>', acoes[0].commit).replace('<ramo>', 'main');
  assert.deepEqual(push(d, envio), [], `${envio}: o portão deixa passar o pedaço`);
  const [, ...args] = envio.split(' ');
  gitOk(d, ...args); // o push de verdade para o remoto bare: a origin/main local passa a ser o commit 1000
  assert.equal(gitOk(d, 'rev-parse', 'origin/main'), acoes[0].commit);
  assert.deepEqual(push(d, 'git push origin main'), [], 'o resto (1001 commits) cabe');
  gitOk(d, 'push', '-q', 'origin', 'main');
});

const { MODOS, gitFalso } = createRequire(import.meta.url)('./apoio/git-falso.cjs');
const PISTA = { timeout: /ETIMEDOUT/, enobufs: /ENOBUFS/, erro: /ENOENT/, estado: /opcao-que-nao-existe-p08a4/ };
test('A4: um git log que acaba por timeout, maxBuffer, r.error ou estado ≠ 0 barra na ranhura, nas fasquias e no CLI --replay (saída 2)', (t) => {
  const d = repoGrande(t, 2);
  gitOk(d, 'update-ref', 'refs/heads/lote-x', 'HEAD');
  assert.deepEqual(push(d, 'git push origin HEAD:main').map((x) => x.nome).filter((n) => n !== 'achados'), [], 'controlo: com o git verdadeiro passa');
  for (const modo of MODOS) {
    const fora = push(d, 'git push origin HEAD:main', { git: gitFalso(modo, gitDoPortao) });
    for (const nome of ['floor-guard', 'fasquias-dos-lotes']) {
      const msg = regra(fora, nome);
      assert.match(msg, /não correu \(floor-guard: não consegui ler os commits/, `${modo} ${nome}: ${msg}`);
      assert.match(msg, PISTA[modo], `${modo} ${nome}: ${msg}`);
    }
    const r = spawnSync(process.execPath, ['--require', fileURLToPath(new URL('./apoio/git-falso.cjs', import.meta.url)), CLI, '--replay', '2020-01-01'],
      { cwd: d, encoding: 'utf8', env: { ...process.env, FALHA_GIT_LOG: modo }, windowsHide: true });
    assert.equal(r.status, 2, `${modo}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /floor-guard: não consegui ler os commits/, modo);
    assert.match(r.stderr, PISTA[modo], modo);
  }
});

test('A4: o prazo do portão esgotado em qualquer chamada ao git de um push limpo barra (abrePrazo(0) a meio da avaliação)', (t) => {
  t.after(() => abrePrazo(Infinity));
  const d = repoGrande(t, 3);
  let n = 0;
  assert.deepEqual(push(d, 'git push', { git: (...a) => { n++; return gitDoPortao(...a); } }), [], 'controlo: o push limpo passa');
  t.diagnostic(`${n} chamadas ao git no push limpo`);
  assert.ok(n >= 3);
  for (let k = 1; k <= n; k++) {
    let i = 0;
    const fora = push(d, 'git push', { git: (...a) => { if (++i === k) abrePrazo(0); return gitDoPortao(...a); } });
    assert.match(regra(fora, 'floor-guard'), /não correu .*passou o prazo do portão \(50 s/, `k=${k}: ${JSON.stringify(fora)}`);
  }
});

// P19b (ADR-0020): sem perfil, só a base neutra corre (os saltos sem nome de ferramenta, BASE_FASQUIAS.salto); os marcadores de uma stack vêm do campo
// `fasquias` dos perfis instalados. Oráculo: o mesmo diff com e sem o perfil de teste.
const diffDe = (f, antes, depois) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1,1 +1,1 @@\n-${antes}\n+${depois}\n`;
test('P19b: sem perfil, a base neutra barra o salto de um teste do Node e não conhece os marcadores de outra stack', () => {
  const node = diffDe('tests/a.test.mjs', "test('a', () => {});", "test.skip('a', () => {});");
  const outra = diffDe('tests/test_a.py', 'def test_a():', '@pytest.mark.skip(reason="x")');
  const sup = diffDe('app/a.py', 'import x', 'import x  # noqa');
  const regras = (diff, opc) => analisa({ mensagem: '', diff }, opc).achados.map((a) => a.regra);
  assert.deepEqual(regras(node, {}), ['SALTO']);
  assert.deepEqual(regras(outra, {}), [], 'sem perfil, a base não nomeia o executor de testes de uma stack');
  assert.deepEqual(regras(sup, {}), []);
  assert.deepEqual(regras(node, OPC), ['SALTO']);
  assert.deepEqual(regras(outra, OPC), ['SALTO'], 'com o perfil de teste, o mesmo veredito de antes');
  assert.deepEqual(regras(sup, OPC), ['SUPRESSAO']);
});

test('P19b: uma expressão do perfil que não compila lança (o floor-guard barra: não correu conta como falha)', () => {
  const opc = { fasquias: [{ perfil: 'partido', salto: ['(sem fecho'] }] };
  assert.throws(() => analisa({ mensagem: '', diff: diffDe('tests/a.test.mjs', 'a', 'b') }, opc), /perfil partido: fasquias\.salto\[0\] não é uma expressão regular válida/);
  assert.throws(() => analisa({ mensagem: '', diff: diffDe('tests/a.test.mjs', 'a', 'b') }, { fasquias: [{ perfil: 'p', salto: 'x' }] }), /fasquias\.salto tem de ser uma lista/);
});

// A lista de pendentes do verificador agnóstico só encolhe: uma entrada nova ou que cresce é uma lista de exceções que cresce (ALLOWLIST).
const PEND = 'scripts/agnostico-pendentes.json';
const ent = (f, t, n, p = 'P19a') => `    ${JSON.stringify({ ficheiro: f, termo: t, n, pacote: p })},`;
const diffPend = (rem, add, criado = false) => `diff --git a/${PEND} b/${PEND}\n${criado ? 'new file mode 100644\n--- /dev/null' : `--- a/${PEND}`}\n+++ b/${PEND}\n@@ -1,3 +1,3 @@\n   "pendentes": [\n${rem.map((l) => `-${l}\n`).join('')}${add.map((l) => `+${l}\n`).join('')}  ]\n`;
test('P19b: agnostico-pendentes.json com uma entrada nova ou que cresce é ALLOWLIST; a que encolhe, sai ou só muda de sítio passa; a criação é a linha de base', () => {
  const regras = (diff) => analisa({ mensagem: '', diff }, {}).achados.map((a) => a.regra);
  const a3 = ent('nucleo/x.mjs', 'pytest', 3);
  assert.deepEqual(regras(diffPend([], [ent('nucleo/y.mjs', 'npm', 1)])), ['ALLOWLIST'], 'entrada nova');
  assert.deepEqual(regras(diffPend([a3], [ent('nucleo/x.mjs', 'pytest', 4)])), ['ALLOWLIST'], 'n cresce');
  assert.deepEqual(regras(diffPend([a3], [ent('nucleo/x.mjs', 'pytest', 2)])), [], 'n encolhe');
  assert.deepEqual(regras(diffPend([a3], [])), [], 'a entrada sai');
  assert.deepEqual(regras(diffPend([a3], [ent('nucleo/x.mjs', 'pytest', 3, 'P19c')])), [], 'muda de dono, o mesmo n');
  assert.deepEqual(regras(diffPend([], [a3, ent('nucleo/y.mjs', 'npm', 1)], true)), [], 'o ficheiro criado: a linha de base');
  const msg = analisa({ mensagem: '', diff: diffPend([], [ent('nucleo/y.mjs', 'npm', 1)]) }, {}).achados[0].motivo;
  assert.match(msg, /lista de pendentes .*cresceu.*nucleo\/y\.mjs npm/);
  assert.equal(barrados([{ sha: 'abc1234', mensagem: 'x\n\nLimiar-revisto: #9 o P11 juntou-se depois do P19b\n', diff: diffPend([], [ent('nucleo/y.mjs', 'npm', 1)]) }], {}).length, 0, 'com o trailer passa');
});
