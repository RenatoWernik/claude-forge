// Testes do workflow da CI do Forge v2 (.github/workflows/forge.yml). Sem parser de YAML (só a biblioteca padrão): o ficheiro
// lê-se por linhas, e cada job é o bloco entre `  <nome>:` e o job seguinte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const YAML = readFileSync(join(RAIZ, '.github', 'workflows', 'forge.yml'), 'utf8').replace(/\r\n/g, '\n');
const semComentarios = YAML.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

function jobs() {
  const linhas = semComentarios.split('\n');
  const inicio = linhas.findIndex((l) => l === 'jobs:');
  assert.ok(inicio >= 0, 'falta a secção jobs:');
  const blocos = {};
  let atual = null;
  for (const l of linhas.slice(inicio + 1)) {
    const m = l.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (m) blocos[(atual = m[1])] = [];
    else if (/^\S/.test(l)) break;
    else if (atual) blocos[atual].push(l);
  }
  return Object.fromEntries(Object.entries(blocos).map(([k, v]) => [k, v.join('\n')]));
}

test('dispara em cada push e em cada PR, nunca em pull_request_target', () => {
  assert.match(semComentarios, /^on:\n {2}push:\n {2}pull_request:\n/m);
  assert.doesNotMatch(semComentarios, /pull_request_target|workflow_run/);
});

test('permissões só de leitura e nenhum segredo', () => {
  assert.match(semComentarios, /^permissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(semComentarios, /secrets\./);
  assert.doesNotMatch(semComentarios, /permissions:[\s\S]*?: write/);
});

// O runs-on dos jobs Linux: um PR de um fork vai sempre para o ubuntu-latest; o resto para o input `runner` do disparo à mão (a prova fora da
// Ubicloud, ex.: ubuntu-latest), senão vars.FORGE_RUNNER, senão ubuntu-latest.
const RUNNER_LINUX = /^ {4}runs-on: \$\{\{ \(github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.repo\.full_name != github\.repository\) && 'ubuntu-latest' \|\| github\.event\.inputs\.runner \|\| vars\.FORGE_RUNNER \|\| 'ubuntu-latest' \}\}$/m;

test('o disparo à mão escolhe o runner (input runner) e a corrida dele não cancela a do push no mesmo ramo', () => {
  assert.match(semComentarios, /^ {2}workflow_dispatch:\n {4}inputs:\n {6}runner:\n(?: {8}.*\n)*? {8}default: ''$/m);
  assert.match(semComentarios, /^ {2}group: forge-\$\{\{ github\.ref \}\}\$\{\{ github\.event\.inputs\.runner != '' && format\('-\{0\}', github\.event\.inputs\.runner\) \|\| '' \}\}$/m);
});

test('todo o job corre no runner da variável FORGE_RUNNER (um PR de fork nunca), com ubuntu-latest por omissão; os *-windows só com FORGE_CI_WINDOWS', () => {
  const js = jobs();
  assert.ok(Object.keys(js).length > 0, 'nenhum job');
  for (const [nome, corpo] of Object.entries(js)) {
    if (nome.endsWith('-windows')) {
      assert.match(corpo, /^ {4}if: \$\{\{ vars\.FORGE_CI_WINDOWS == 'true' \}\}$/m, `job ${nome} sem a guarda do custo`);
      assert.match(corpo, /^ {4}runs-on: windows-latest$/m, `job ${nome}`);
    } else {
      assert.match(corpo, RUNNER_LINUX, `job ${nome}`);
    }
    assert.match(corpo, /^ {4}timeout-minutes: \d+$/m, `job ${nome} sem timeout`);
  }
});

test('os jobs de instalação correm o teste do projeto de rascunho, em Linux e (ligado à parte) em Windows', () => {
  const js = jobs();
  for (const nome of ['instalacao-linux', 'instalacao-windows']) {
    assert.ok(js[nome], `falta o job ${nome}`);
    assert.match(js[nome], /run: node --test nucleo\/testes\/instalacao-rascunho\.test\.mjs$/m, nome);
  }
});

test('P25: os jobs de instalação instalam o Claude Code com a versão fixada e provam o plugin (init --sim + doctor numa pasta nova)', () => {
  const js = jobs();
  for (const nome of ['instalacao-linux', 'instalacao-windows']) {
    assert.match(js[nome], /^ {8}run: npm install -g @anthropic-ai\/claude-code@\d+\.\d+\.\d+$/m, `${nome}: o Claude Code sem versão fixada`);
    assert.match(js[nome], /^ {8}run: node evals\/prova-plugin\.mjs$/m, nome);
    assert.ok(js[nome].indexOf('claude-code@') < js[nome].indexOf('evals/prova-plugin.mjs'), `${nome}: o Claude Code instala-se antes da prova`);
  }
});

test('P25: o job verificar corre os evals de roteamento só no modo sem modelo (nenhuma chamada paga na CI)', () => {
  assert.match(jobs().verificar, /^ {8}run: node evals\/correr\.mjs --sem-modelo$/m);
  assert.doesNotMatch(semComentarios, /--com-modelo|ANTHROPIC_API_KEY/);
});

test('o job verificar corre os testes e as três checagens, as de dados pessoais também sobre as mensagens', () => {
  const v = jobs().verificar;
  assert.ok(v, 'falta o job verificar');
  for (const cmd of [
    /run: node scripts\/testes-sem-saltados\.mjs --fase suite$/m,
    /run: node scripts\/verificar-dados-pessoais\.mjs$/m,
    /node scripts\/verificar-dados-pessoais\.mjs --mensagens "\$intervalo"/,
    /if \[ -f scripts\/verificar-especificos\.mjs \]; then\n\s*node scripts\/verificar-especificos\.mjs/m,
    /run: node scripts\/verificar-notice\.mjs$/m,
    /node scripts\/verificar-agnostico\.mjs --base "\$base"/, // P19b: o 4.º verificador, contra a base
  ]) assert.match(v, cmd);
  // A1 (P08-ajustes): o desempenho corre num passo serial à parte, DEPOIS da suíte
  const iSuite = v.indexOf('--fase suite'), iDesemp = v.indexOf('run: node scripts/testes-sem-saltados.mjs --fase desempenho');
  assert.ok(iSuite >= 0 && iDesemp > iSuite, 'falta o passo de desempenho depois da suíte');
  assert.match(v, /fetch-depth: 0/, 'sem histórico completo, o intervalo das mensagens não existe no runner');
  assert.match(v, /node-version: '22'/);
});

test('P26b: o job prova-aterrar instala o Go antes da prova, corre os 4 passos por ordem e guarda a evidência sempre', () => {
  const j = jobs()['prova-aterrar'];
  assert.ok(j, 'falta o job prova-aterrar');
  const passos = ['preparar', 'mapa', 'aplicar', 'ticket'].map((p) => j.indexOf(`run: node evals/prova-aterrar/prova-aterrar.mjs ${p}\n`));
  assert.ok(passos.every((i, k) => i > 0 && (k === 0 || i > passos[k - 1])), `passos fora de ordem ou em falta: ${passos}`);
  assert.ok(j.indexOf('uses: actions/setup-go@') >= 0 && j.indexOf('uses: actions/setup-go@') < passos[0], 'o Go instala-se antes da prova');
  assert.match(j, /if: always\(\)\n {8}uses: actions\/upload-artifact@[0-9a-f]{40} # v4[\w.]*\n {8}with:\n {10}name: prova-aterrar\n/);
});

test('P25b: a matriz prova-stacks tem uma entrada por pasta de exemplos/stacks (lista feita no runner), sem fail-fast, prepara com os ci_preparacoes por source e corre a prova com as saídas', () => {
  const js = jobs();
  assert.match(js['stacks-da-matriz'], /run: echo "stacks=\$\(ls -1 exemplos\/stacks \| jq -R \. \| jq -cs \.\)" >> "\$GITHUB_OUTPUT"$/m);
  const p = js['prova-stacks'];
  assert.ok(p, 'falta o job prova-stacks');
  assert.match(p, /^ {4}needs: stacks-da-matriz$/m);
  assert.match(p, /^ {6}fail-fast: false$/m);
  assert.match(p, /^ {8}stack: \$\{\{ fromJSON\(needs\.stacks-da-matriz\.outputs\.stacks\) \}\}$/m);
  assert.match(p, /node evals\/prova-stack\.mjs "exemplos\/stacks\/\$STACK" --preparacoes > \/tmp\/preparar\.sh\n[\s\S]*source \/tmp\/preparar\.sh\n[\s\S]*node evals\/prova-stack\.mjs "exemplos\/stacks\/\$STACK" --saidas /);
  assert.match(p, /set -euo pipefail/);
  assert.match(p, /if: always\(\)\n {8}uses: actions\/upload-artifact@[0-9a-f]{40} # v4/);
  assert.match(semComentarios, /^ {2}workflow_dispatch:$/m, 'a matriz corre também à mão');
});

test('cada script que o workflow chama existe no repositório (salvo guardados com -f)', () => {
  for (const m of semComentarios.matchAll(/node ((?:scripts|evals)\/[\w./-]+\.mjs)/g)) {
    const antes = semComentarios.slice(Math.max(0, m.index - 80), m.index);
    if (antes.includes(`[ -f ${m[1]} ]`)) continue;
    assert.doesNotThrow(() => readFileSync(join(RAIZ, m[1])), m[1]);
  }
});
