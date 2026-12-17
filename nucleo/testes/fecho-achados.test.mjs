// P15 (porta do fecho-achados.test do projeto anterior, #461; método da Lauren Tan: cada achado que nenhuma checagem apanhou vira uma checagem). Oráculo da tabela «achado · uma checagem existente o apanharia? · issue
// virar-checagem» dos achados.md de fecho, do portão que recusa o push de um lote para a main sem ela, do contador por fecho e da regra dos 3 fechos a zero.
// Nada aqui cria issues nem faz push real: o gh é injetado (ou um script .mjs falso) e os repositórios são sintéticos, numa pasta temporária.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { achadosDoLote, lotesNovosNoPush, problemasDeFecho, pushParaMain, validaTabela } from '../portao/regras/achados.mjs';
import { contador, linhaContador, principal, sequencia } from '../motor/fecho-achados.mjs';
import { ghFalso } from './apoio/mv-repo.mjs';
import { avalia } from '../portao/portao.mjs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

const CABECALHO = '| Achado | Uma checagem existente o apanharia? | Issue virar-checagem |\n|---|---|---|\n';
const COM_ISSUES = (...n) => () => new Set(n);
const problemas = (texto, issues = COM_ISSUES(470, 471)) => validaTabela(texto, issues).problemas;

// ---- 1. o leitor da tabela (critério 4 da emenda: sem tabela recusa; «não» sem issue recusa; completo passa) --------------------------------------------------------
test('achados.md sem a tabela é recusado, também com a «Tabela de achados» do fecho real do lote 3 (outras colunas)', () => {
  assert.match(problemas('# Fecho\n\n## Contagens\n\n| Gravidade | N |\n|---|---|\n| reprova | 1 |\n').join('\n'), /sem a tabela/);
  const real = '## Tabela de achados\n\n| # | Ficheiro:linha | Defeito | Cenário concreto que falha | Gravidade | Origem |\n|---|---|---|---|---|---|\n| A01 | `a.py:1` | x | y | alta | z |\n';
  assert.match(problemas(real).join('\n'), /sem a tabela/);
  assert.match(problemas('').join('\n'), /sem a tabela/);
});

test('uma linha «não» sem issue, com uma issue que não existe ou que não tem o rótulo é recusada', () => {
  assert.match(problemas(`${CABECALHO}| R4 ciclo de IA paga | não | — |\n`).join('\n'), /R4.*«não» sem issue/);
  assert.match(problemas(`${CABECALHO}| R4 ciclo de IA paga | não |  |\n`).join('\n'), /sem issue/);
  assert.match(problemas(`${CABECALHO}| R4 ciclo | não | #999 |\n`).join('\n'), /#999 não existe ou não tem o rótulo virar-checagem/);
  assert.match(problemas(`${CABECALHO}| R4 ciclo | não | #470, #999 |\n`).join('\n'), /#999/);
});

test('uma tabela completa passa: «sim» com o comando, «não» com issue virar-checagem (#N ou URL), uma linha com «nenhum»', () => {
  const t = `${CABECALHO}| R1 palavra-passe em claro | sim: \`pytest tests/test_evidencia_sem_senhas.py -n 1\` | — |\n`
    + '| R4 ciclo de IA paga | **Não** | #470 |\n'
    + '| C2 erro 500 da Equipa | não | https://github.com/exemplo/projeto/issues/471 |\n';
  assert.deepEqual(problemas(t), []);
  assert.deepEqual(problemas(`## Rendimento da revisão\n\n${CABECALHO}| nenhum | — | — |\n\nTexto depois.`), []);
});

test('«sim» sem comando, resposta que não é sim nem não e tabela sem linhas são recusados; a tabela acaba na primeira linha que não é de tabela', () => {
  assert.match(problemas(`${CABECALHO}| R1 x | sim | — |\n`).join('\n'), /R1.*«sim» sem o comando/);
  assert.match(problemas(`${CABECALHO}| R1 x | talvez | #470 |\n`).join('\n'), /R1.*sim ou não/);
  assert.match(problemas(CABECALHO).join('\n'), /não tem linhas/);
  assert.deepEqual(problemas(`${CABECALHO}| R1 x | sim: \`a\` | — |\n\ntexto\n| R9 y | não | — |\n`), []); // a linha R9 já está fora da tabela
});

test('as issues só se pedem ao gh quando há «não» a confirmar; um gh que falha recusa (falha fechada)', () => {
  let chamadas = 0;
  const conta = () => { chamadas++; return new Set([470]); };
  assert.deepEqual(problemas(`${CABECALHO}| R1 x | sim: \`a\` | — |\n`, conta), []);
  assert.equal(chamadas, 0);
  assert.deepEqual(problemas(`${CABECALHO}| R4 x | não | #470 |\n| R5 y | não | #470 |\n`, conta), []);
  assert.equal(chamadas, 1); // uma só listagem para todas as linhas
  const falha = () => { throw new Error('sem rede'); };
  assert.match(problemas(`${CABECALHO}| R4 x | não | #470 |\n`, falha).join('\n'), /não consegui confirmar as issues.*sem rede/);
});

// ---- 2. onde está o achados.md de um lote -----------------------------------------------------------------------------------------------------------------------------
test('o achados.md de um lote acha-se pelo nome da pasta ou pela linha Entrada/Alvo (os nomes reais das pastas não saem dos ramos)', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'fechos-'));
  const faz = (dir, linhas) => { mkdirSync(join(pasta, dir), { recursive: true }); writeFileSync(join(pasta, dir, 'achados.md'), `# Fecho\n\n${linhas}\n`); };
  try {
    faz('fecho-lote-p13-4', '- **Entrada:** `origin/lote-p13-4` @ `822cd84d` contra `origin/main`');
    faz('fecho-lote-c4', '- **Entrada:** `origin/lote-p13-c4` @ `e0a448e5`, base `origin/main`');
    faz('fecho-lote-p13-2a', '- **Entrada:** `origin/lote-p13-2` @ `e0b542ae`; merge-base com `origin/main`');
    faz('fecho-lote-p13-2b', '- Alvo: `origin/main...origin/lote-p13-2b`.');
    faz('fecho-lote-p13-1', '- **Alvo:** merge local `b545b91`, que junta `origin/lote-p13-1` `b8f2502` e `origin/p13-c3`');
    const rel = (lote) => achadosDoLote(lote, pasta)?.replace(/\\/g, '/').slice(pasta.replace(/\\/g, '/').length + 1);
    assert.equal(rel('lote-p13-4'), 'fecho-lote-p13-4/achados.md'); // pelo nome da pasta
    assert.equal(rel('lote-p13-c4'), 'fecho-lote-c4/achados.md'); // pela linha Entrada
    assert.equal(rel('lote-p13-2'), 'fecho-lote-p13-2a/achados.md'); // lote-p13-2 não é o lote-p13-2b
    assert.equal(rel('lote-p13-2b'), 'fecho-lote-p13-2b/achados.md');
    assert.equal(rel('lote-p13-1'), 'fecho-lote-p13-1/achados.md');
    assert.equal(rel('lote-p13-5'), undefined); // sem relatório de fecho
  } finally { rmSync(pasta, { recursive: true, force: true }); }
});

// ---- 3. o push para a main ---------------------------------------------------------------------------------------------------------------------------------------------
function repoComLote({ lote = 'lote-x' } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'fecho-repo-')), o = mkdtempSync(join(tmpdir(), 'fecho-origem-'));
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  spawnSync('git', ['init', '-q', '--bare', o], { windowsHide: true });
  g('init', '-q', '-b', 'main');
  instalaPerfilDeTeste(d); // P19b: os marcadores de stack vêm do perfil de teste
  mkdirSync(join(d, 'platform', 'backend', 'app'), { recursive: true });
  writeFileSync(join(d, 'platform', 'backend', 'app', 'a.py'), 'x = 1\n');
  g('add', '.'); g('commit', '-q', '-m', 'feat: base');
  g('remote', 'add', 'origin', o); g('push', '-q', 'origin', 'main');
  g('checkout', '-q', '-b', lote); writeFileSync(join(d, 'l.txt'), 'lote\n'); g('add', '.'); g('commit', '-q', '-m', 'feat: lote');
  g('checkout', '-q', 'main');
  return { d, o, g, limpa: () => { rmSync(d, { recursive: true, force: true }); rmSync(o, { recursive: true, force: true }); } };
}

test('pushParaMain: só os push cujo destino é a main, com o diretório de cada um (-C, cd, variável) e a origem', () => {
  const nada = '/nada';
  const ok = (cmd, esperado, cwd = nada) => assert.deepEqual(pushParaMain(cmd, cwd, () => 'proc-1').map((p) => [p.dir.replace(/\\/g, '/'), p.src]), esperado, cmd);
  ok('git push origin HEAD:main', [['/nada', 'HEAD']]);
  ok('git push -q origin HEAD:main 2>&1 | Select-String -NotMatch "^remote:"', [['/nada', 'HEAD']]);
  ok('git push origin +HEAD:refs/heads/main', [['/nada', 'HEAD']]);
  ok('git push origin abc1234:main', [['/nada', 'abc1234']]);
  ok('git push origin main', [['/nada', 'main']]);
  // um caminho absoluto do sistema onde o teste corre (no Windows com a unidade, montada à parte para o verificar-dados-pessoais; no Linux da CI um caminho POSIX:
  // um "E:/…" não é absoluto lá, e o projeto anterior só corria em Windows)
  const win = process.platform === 'win32', U = win ? 'E' + ':' : '', S = win ? '\\' : '/';
  ok(`git -C ${U}/Projeto-wt/merge-x push origin HEAD:main`, [[`${U}/Projeto-wt/merge-x`, 'HEAD']]);
  ok(`cd ${U}/Projeto-wt/merge-x; git fetch -q; git push origin HEAD:main`, [[`${U}/Projeto-wt/merge-x`, 'HEAD']]);
  ok(`Set-Location ${U}${S}Projeto-wt${S}merge-x; git push origin HEAD:main`, [[`${U}/Projeto-wt/merge-x`, 'HEAD']]);
  ok(`$wt='${U}${S}Projeto-wt${S}merge-x'; git -C $wt push origin HEAD:main`, [[`${U}/Projeto-wt/merge-x`, 'HEAD']]); // o fluxo real do orquestrador
  ok('powershell -NoProfile -Command "git push origin HEAD:main"', [['/nada', 'HEAD']]);
  ok('git push; git push origin HEAD:main', [['/nada', 'HEAD']]); // o `git push` solto é da proc-1, não da main
  // passam: outros destinos, push que só aparece em texto, outros git
  for (const c of ['git push origin proc-461', 'git push -u origin HEAD', 'git push origin HEAD:lote-p13-4', 'git push origin main:outro', 'git push origin HEAD:main-velha', 'git push --delete origin main',
    'echo "git push origin HEAD:main"', 'git commit -m "git push origin HEAD:main"', 'git fetch origin main', 'git log origin/main']) ok(c, [], nada);
  assert.deepEqual(pushParaMain('git push', '/nada', () => 'main').map((p) => p.src), ['HEAD']); // a main com um push solto
  assert.deepEqual(pushParaMain('git push origin', '/nada', () => 'main').map((p) => p.src), ['HEAD']);
});

test('lotesNovosNoPush: os lote-* que o commit empurrado traz e que a origin/main ainda não tem', () => {
  const r = repoComLote();
  try {
    assert.deepEqual(lotesNovosNoPush(r.d, 'main'), []); // o lote ainda não foi juntado
    r.g('merge', '-q', '--no-ff', '-m', 'merge: lote x em main', 'lote-x');
    r.g('branch', 'fix-lote-x', 'lote-x'); // um ramo fix-lote-* nunca é um lote
    assert.deepEqual(lotesNovosNoPush(r.d, 'HEAD'), ['lote-x']);
    assert.deepEqual(lotesNovosNoPush(r.d, 'lote-x'), ['lote-x']); // `git push origin lote-x:main`
    r.g('push', '-q', 'origin', 'main'); // já na origin/main: deixa de contar
    assert.deepEqual(lotesNovosNoPush(r.d, 'HEAD'), []);
  } finally { r.limpa(); }
});

const entrada = (d, command, cwd = d) => ({ tool_name: 'PowerShell', tool_input: { command }, cwd });
const tabelaValida = `# Fecho\n\n- **Entrada:** \`origin/lote-x\` @ \`abc\`\n\n## Rendimento da revisão\n\n${CABECALHO}| R1 x | sim: \`pytest t.py\` | — |\n| R4 y | não | #470 |\n`;




// ---- 4. o contador por fecho e a regra dos 3 fechos (critério 3) -----------------------------------------------------------------------------------------------------
test('o contador conta os achados totais e os que só a revisão apanhou, e escreve a linha para o checkpoint', () => {
  const t = `${CABECALHO}| R1 x | sim: \`pytest a\` | — |\n| R4 y | não | #470 |\n| C1 z | não | #471 |\n| N1 w | sim: \`eslint\` | — |\n`;
  assert.deepEqual(contador(t), { total: 4, soRevisao: 2 });
  assert.deepEqual(contador(`${CABECALHO}| nenhum | — | — |\n`), { total: 0, soRevisao: 0 });
  assert.equal(linhaContador('lote-p13-4', { total: 4, soRevisao: 2 }), 'fecho lote-p13-4: achados 4, só a revisão 2');
  assert.throws(() => contador('sem tabela'), /sem a tabela/);
});

test('3 fechos seguidos com 0 achados só da revisão: propor ao responsável reduzir a revisão; um fecho com achados interrompe a sequência', () => {
  const l = (n, t, s) => `- 2026-12-0${n} 10:00 fecho lote-${n}: achados ${t}, só a revisão ${s}\n`;
  assert.deepEqual(sequencia(l(1, 5, 2) + l(2, 3, 0) + l(3, 4, 0)), { fechos: 3, seguidosAZero: 2, propor: false });
  assert.deepEqual(sequencia(l(1, 5, 2) + l(2, 3, 0) + l(3, 4, 0) + l(4, 1, 0)), { fechos: 4, seguidosAZero: 3, propor: true });
  assert.deepEqual(sequencia(l(1, 0, 0) + l(2, 0, 0) + l(3, 0, 0) + l(4, 2, 1)), { fechos: 4, seguidosAZero: 0, propor: false });
  assert.deepEqual(sequencia('- 2026-12-01 10:00 outra coisa\n'), { fechos: 0, seguidosAZero: 0, propor: false });
  // o mesmo fecho registado duas vezes conta uma só (vale a última)
  assert.deepEqual(sequencia(l(1, 5, 2) + l(1, 5, 0) + l(2, 3, 0)), { fechos: 2, seguidosAZero: 2, propor: false });
});

test('a linha de comando: contador de um achados.md e sequencia sobre um checkpoint (saída 1 quando se propõe reduzir)', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'fechos-')), cli = fileURLToPath(new URL('../motor/fecho-achados.mjs', import.meta.url));
  try {
    mkdirSync(join(pasta, 'fecho-lote-q')); const f = join(pasta, 'fecho-lote-q', 'achados.md');
    writeFileSync(f, `${CABECALHO}| R1 x | sim: \`pytest a\` | — |\n| R4 y | não | #470 |\n`);
    let r = spawnSync(process.execPath, [cli, 'contador', f], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout.trim(), 'fecho lote-q: achados 2, só a revisão 1');
    const ck = join(pasta, 'ck.md');
    writeFileSync(ck, ['1', '2', '3'].map((n) => `- 2026-12-01 1${n}:00 fecho lote-${n}: achados 2, só a revisão 0\n`).join(''));
    r = spawnSync(process.execPath, [cli, 'sequencia', ck], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 1, r.stdout); assert.match(r.stdout, /PROPOR AO RESPONSÁVEL/);
    writeFileSync(ck, '- 2026-12-01 10:00 fecho lote-1: achados 2, só a revisão 1\n');
    assert.equal(spawnSync(process.execPath, [cli, 'sequencia', ck], { encoding: 'utf8', windowsHide: true }).status, 0);
  } finally { rmSync(pasta, { recursive: true, force: true }); }
});

// achados da revisão do próprio #461 (code-review): cada classe vira um caso

// ---- 4. #611: o floor-guard também lê o lote que já está na origin (o ee86fcf do pp01 chegava à main sem ninguém o ver) -----------------------------------------------

// achados da revisão do #461 no projeto anterior (code-review): cada classe vira um caso. As do portão (push HEAD com a principal em checkout, `git -c k=v push`) estão
// aqui pelas funções do P08; o `eGitPush` do projeto anterior não existe no Forge (o `git -c … push` está no portao-achados.test.mjs, «core.editor»).
test('revisão: `git push origin HEAD` com a principal em checkout, `|` dentro das crases, «nenhum» só em linha própria, fecho ilegível e fechos duplicados', () => {
  const dirs = (cmd, ramo) => pushParaMain(cmd, '/nada', () => ramo).map((p) => p.src);
  assert.deepEqual(dirs('git push origin HEAD', 'main'), ['HEAD']); // a forma natural depois de um merge --no-ff na principal
  assert.deepEqual(dirs('git push -u origin HEAD', 'main'), ['HEAD']);
  assert.deepEqual(dirs('git push origin HEAD', 'proc-461'), []);
  assert.deepEqual(dirs('git -c core.editor=true push origin main', 'x'), ['main']);
  // `|` dentro de um comando entre crases não parte a coluna (nem `\|`)
  assert.deepEqual(problemas(`${CABECALHO}| R1 x | sim: \`grep x f | wc -l\` | — |\n| R2 y | sim: \`a \| b\` | — |\n`), []);
  // uma linha única que só começa por «nenhum» não vale como «sem achados»
  assert.match(problemas(`${CABECALHO}| Nenhum teste cobre o ciclo de IA paga | não | — |\n`).join('\n'), /«não» sem issue/);
  assert.deepEqual(problemas(`${CABECALHO}| nenhum | — | — |\n`), []);
  const pasta = mkdtempSync(join(tmpdir(), 'fechos-'));
  try {
    // um achados.md que não se lê (aqui, uma pasta) é um problema, nunca uma exceção que deixa passar
    mkdirSync(join(pasta, 'fecho-lote-w', 'achados.md'), { recursive: true });
    assert.match(problemasDeFecho('lote-w', { pasta, issues: COM_ISSUES() }).join('\n'), /lote-w.*não consegui ler/);
    // dois fechos nomeiam o mesmo ramo: vale o mais recente
    const faz = (d, t) => { mkdirSync(join(pasta, d)); writeFileSync(join(pasta, d, 'achados.md'), '# F\n\n- Entrada: `origin/lote-v`\n'); utimesSync(join(pasta, d, 'achados.md'), t, t); };
    faz('fecho-lote-v-antigo', new Date('2026-11-01')); faz('fecho-lote-v-novo', new Date('2026-11-30'));
    assert.match(achadosDoLote('lote-v', pasta), /fecho-lote-v-novo/);
  } finally { rmSync(pasta, { recursive: true, force: true }); }
});

// ---- P15: a linha de comando num projeto (forge.config.json): a pasta dos fechos, o rótulo e o checkpoint do orquestrador vêm da configuração ----
function projeto(config = {}) {
  const d = mkdtempSync(join(tmpdir(), 'fecho-proj-'));
  const r = spawnSync('git', ['init', '-q', '-b', 'main', d], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr);
  writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ...config }));
  const fecho = (dir, texto) => { mkdirSync(join(d, '.forge', 'fechos', dir), { recursive: true }); writeFileSync(join(d, '.forge', 'fechos', dir, 'achados.md'), texto); };
  return { d, fecho, limpa: () => rmSync(d, { recursive: true, force: true }) };
}
const emProcesso = (argv, opcoes) => { const linhas = []; const codigo = principal(argv, { escrever: (l) => linhas.push(l), erro: (l) => linhas.push(l), ...opcoes }); return { codigo, texto: linhas.join('\n') }; };

test('contador pelo ramo: o fecho acha-se em achados.pasta (pelo nome da pasta ou pela linha Entrada) e a linha usa sempre o nome da pasta do fecho', () => {
  const p = projeto();
  try {
    p.fecho('fecho-lote-c4', `- **Entrada:** \`origin/lote-p13-c4\`\n\n${CABECALHO}| R1 x | sim: \`a\` | — |\n`);
    assert.deepEqual(emProcesso(['contador', 'lote-p13-c4'], { raiz: p.d }), { codigo: 0, texto: 'fecho lote-c4: achados 1, só a revisão 0' });
    const cli = fileURLToPath(new URL('../motor/fecho-achados.mjs', import.meta.url));
    const r = spawnSync(process.execPath, [cli, 'contador', 'lote-p13-c4'], { cwd: p.d, encoding: 'utf8', windowsHide: true });
    assert.equal(r.stdout.trim(), 'fecho lote-c4: achados 1, só a revisão 0', r.stderr);
    const x = emProcesso(['contador', 'lote-sem-fecho'], { raiz: p.d });
    assert.equal(x.codigo, 2); assert.match(x.texto, /sem o achados\.md de lote-sem-fecho/);
  } finally { p.limpa(); }
});

test('verificar: o rótulo vem de achados.rotulo e o gh confirma as issues (falso: só a #470 tem o rótulo)', () => {
  const p = projeto({ achados: { pasta: '.forge/fechos', rotulo: 'achado-revisao' } }), gh = ghFalso(p.d, 470);
  try {
    p.fecho('fecho-lote-q', `${CABECALHO}| R4 y | não | #470 |\n`);
    assert.deepEqual(emProcesso(['verificar', 'lote-q'], { raiz: p.d, gh }), { codigo: 0, texto: `${join(p.d, '.forge', 'fechos', 'fecho-lote-q', 'achados.md')}: tabela válida` });
    p.fecho('fecho-lote-q', `${CABECALHO}| R4 y | não | #999 |\n`);
    const x = emProcesso(['verificar', 'lote-q'], { raiz: p.d, gh });
    assert.equal(x.codigo, 1); assert.match(x.texto, /#999 não existe ou não tem o rótulo achado-revisao/);
  } finally { p.limpa(); }
});

test('sequencia sem caminho lê o checkpoint do orquestrador que a configuração nomeia (.checkpoints/<orquestrador.nome>.md); sem ele sai 2', () => {
  const p = projeto({ orquestrador: { nome: 'chefe' } });
  try {
    assert.equal(emProcesso(['sequencia'], { raiz: p.d }).codigo, 2);
    mkdirSync(join(p.d, '.checkpoints'));
    writeFileSync(join(p.d, '.checkpoints', 'chefe.md'), ['1', '2', '3'].map((n) => `- 2026-12-01 1${n}:00 fecho lote-${n}: achados 2, só a revisão 0\n`).join(''));
    const x = emProcesso(['sequencia'], { raiz: p.d });
    assert.equal(x.codigo, 1); assert.match(x.texto, /seguidos com 0 só da revisão: 3\nPROPOR AO RESPONSÁVEL/);
    assert.equal(emProcesso(['outra'], { raiz: p.d }).codigo, 2);
  } finally { p.limpa(); }
});

// ---- os asserts dos testes do hook do projeto anterior que o portao-achados.test.mjs (P08) não tem, pela entrada do portão do Forge (`avalia`) ----
// (o «um push sem lote novo nem lê os commits» do #611 não volta: o P08-ajustes, desenho (a), lê tudo o que um push para a principal leva, com ou sem lotes)
test('portão (asserts do projeto anterior sem par no P08): a mensagem diz como criar o rótulo; `cmd /c "git -C …"` com o cwd noutro sítio; sem lote novo o gh nem é chamado; o Limiar-revisto com aprova= deixa passar o #611', () => {
  const r = repoComLote(), pasta = join(r.d, '.forge', 'fechos'); // achados.pasta por omissão, no checkout principal
  const fecho = (texto) => { mkdirSync(join(pasta, 'fecho-lote-x'), { recursive: true }); writeFileSync(join(pasta, 'fecho-lote-x', 'achados.md'), texto); };
  const da = (nome, command, { cwd = r.d, issues = () => new Set([470]) } = {}) => avalia({ tool_name: 'Bash', tool_input: { command }, cwd }, { raiz: r.d, issues }).filter((x) => x.nome === nome);
  try {
    r.g('checkout', '-q', 'lote-x');
    mkdirSync(join(r.d, 'tests'), { recursive: true });
    writeFileSync(join(r.d, 'tests', 'test_a.py'), 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n');
    r.g('add', '.'); r.g('commit', '-q', '-m', 'test(a): salta o teste');
    r.g('push', '-q', 'origin', 'lote-x'); // já está no remoto
    r.g('checkout', '-q', 'main'); r.g('merge', '-q', '--no-ff', '-m', 'merge: lote x em main', 'lote-x');
    fecho(`${CABECALHO}| R4 y | não | #999 |\n`);
    const m = da('achados', 'git push origin HEAD:main')[0]?.msg ?? '';
    assert.match(m, /#999 não existe ou não tem o rótulo virar-checagem/);
    assert.match(m, /gh label create virar-checagem/);
    fecho('# sem tabela\n');
    const d = r.d.replace(/\\/g, '/');
    for (const c of [`cmd /c "git -C ${d} push origin HEAD:main"`, `git -C ${d} push origin HEAD:main`]) assert.equal(da('achados', c, { cwd: tmpdir() }).length, 1, c);
    for (const c of ['git push origin proc-461', 'git push origin HEAD:lote-x', 'git status']) assert.deepEqual(da('achados', c), [], c);
    fecho(`${CABECALHO}| nenhum | — | — |\n`);
    assert.match(da('fasquias-dos-lotes', 'git push origin HEAD:main')[0]?.msg ?? '', /#611[\s\S]*test\(a\): salta o teste/);
    r.g('commit', '-q', '--allow-empty', '-m', 'docs: revisão', '-m', `Limiar-revisto: #611 salto temporário revisto; aprova=${r.g('rev-parse', '--short=8', 'lote-x')}`);
    assert.deepEqual(da('fasquias-dos-lotes', 'git push origin HEAD:main'), []);
    r.g('push', '-q', 'origin', 'main'); // o lote já está na origin/main: nenhum lote novo
    assert.deepEqual(da('achados', 'git push origin HEAD:main', { issues: () => { throw new Error('não devia chamar o gh'); } }), []);
  } finally { r.limpa(); }
});