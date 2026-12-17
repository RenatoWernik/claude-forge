// A preparação das stacks na CI corre em qualquer runner Linux (Ubicloud 24.04 e ubuntu-latest 26.04). Caso de origem: o run 48301086421 do export
// público (ubuntu-latest = Image ubuntu-26.04) falhou nas stacks python, ruby e php porque os ci_preparacoes instalavam pelo apt pacotes com a
// versão no nome (python3.12-venv, ruby3.2, php8.3-cli), que só existem na 24.04 da Ubicloud. Oráculos:
//   1. corpus fechado do aptVersionados (positivos e negativos);
//   2. nenhum perfil do catálogo instala um pacote do apt versionado;
//   3. cada ação dos ci_acoes de um perfil tem, no job prova-stacks, o passo fixado por SHA, guardado pela saída dela e com as mesmas entradas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aptVersionados, saidaDaAcao } from '../prova-stack.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const PROVA = fileURLToPath(new URL('../prova-stack.mjs', import.meta.url));
const CATALOGO = join(RAIZ, 'perfis', 'stack');
const perfis = readdirSync(CATALOGO).filter((p) => existsSync(join(CATALOGO, p, 'perfil.json')))
  .map((p) => ({ p, json: JSON.parse(readFileSync(join(CATALOGO, p, 'perfil.json'), 'utf8')) }));

test('aptVersionados: o corpus (pacotes com a versão no nome contam; caminhos, tarballs e pacotes sem versão não)', () => {
  for (const [passo, maus] of [
    ['sudo apt-get update -qq && sudo apt-get install -y -qq python3.12-venv && python3.12 -m venv x', ['python3.12-venv']],
    ['{ sudo apt-get update -qq && sudo apt-get install -y -qq ruby3.2 ruby3.2-dev; }', ['ruby3.2', 'ruby3.2-dev']],
    ['sudo apt-get install -y -qq php8.3-cli php8.3-xml php8.3-mbstring', ['php8.3-cli', 'php8.3-xml', 'php8.3-mbstring']],
    ['sudo apt -y install libpython3.12-dev', ['libpython3.12-dev']],
    ['apt-get install -y foo=1.2.3 bar', ['foo=1.2.3']],
    ['python3 -m venv "$HOME/prova-python3.12"', []],
    ['curl -fsSL https://go.dev/dl/go1.23.4.linux-amd64.tar.gz -o /tmp/go1.23.4.tgz', []],
    ['sudo apt-get install -y -qq libyaml-dev libssl-dev zlib1g-dev', []],
    ['sudo apt-get install -y -qq libyaml-dev && echo 3.12', []],
  ]) assert.deepEqual(aptVersionados(passo), maus, passo);
});

test('nenhum perfil do catálogo instala pelo apt um pacote com a versão no nome (a stack instala-se por ci_acoes)', () => {
  const maus = perfis.flatMap(({ p, json }) => (json.ci_preparacoes ?? []).flatMap((l) => aptVersionados(l).map((m) => `${p}: ${m}`)));
  assert.deepEqual(maus, []);
});

// Os passos do job prova-stacks: cada `- ` a 6 espaços até ao seguinte.
function passosDoProvaStacks() {
  const linhas = readFileSync(join(RAIZ, '.github', 'workflows', 'forge.yml'), 'utf8').replace(/\r\n/g, '\n').split('\n');
  const ini = linhas.indexOf('  prova-stacks:');
  assert.ok(ini >= 0, 'falta o job prova-stacks');
  const fim = linhas.findIndex((l, i) => i > ini && /^ {2}\S/.test(l));
  const corpo = linhas.slice(ini + 1, fim < 0 ? undefined : fim);
  const passos = [];
  for (const l of corpo) {
    if (/^ {6}- /.test(l)) passos.push([l]);
    else if (passos.length && /^ {8}\S|^ {10}\S/.test(l)) passos.at(-1).push(l);
  }
  return passos.map((p) => p.join('\n'));
}

test('cada ação dos ci_acoes de um perfil tem no prova-stacks o passo fixado por SHA, guardado pela saída dela, com as mesmas entradas, antes da preparação', () => {
  const passos = passosDoProvaStacks();
  const iPrep = passos.findIndex((p) => p.includes('--preparacoes'));
  const iAcoes = passos.findIndex((p) => /^ {8}id: acoes$/m.test(p) && p.includes('--acoes >> "$GITHUB_OUTPUT"'));
  assert.ok(iAcoes >= 0 && iAcoes < iPrep, 'falta o passo `id: acoes` (prova-stack.mjs --acoes para o GITHUB_OUTPUT) antes da preparação');
  const declaradas = perfis.flatMap(({ p, json }) => (json.ci_acoes ?? []).map((a) => ({ p, ...a })));
  assert.ok(declaradas.length >= 3, `só ${declaradas.length} ações declaradas nos perfis`);
  for (const { p, uses, with: w } of declaradas) {
    const saida = saidaDaAcao(uses);
    const esc = uses.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const i = passos.findIndex((x) => new RegExp(`uses: ${esc}@[0-9a-f]{40} # v?\\d`).test(x));
    assert.ok(i >= 0, `${p}: o prova-stacks não tem o passo ${uses}@<sha>`);
    assert.ok(i > iAcoes && i < iPrep, `${p}: ${uses} tem de vir entre o passo acoes e a preparação`);
    const passo = passos[i];
    assert.match(passo, new RegExp(`^ {8}if: steps\\.acoes\\.outputs\\['${saida}'\\] != ''$`, 'm'), `${p}: ${uses} sem a guarda pela saída ${saida}`);
    const entradas = [...passo.matchAll(/^ {10}([\w-]+): (.*)$/gm)].map(([, k, v]) => [k, v]);
    assert.deepEqual(entradas.map(([k]) => k).sort(), Object.keys(w).sort(), `${p}: as entradas de ${uses} no workflow não são as do perfil`);
    for (const [k, v] of entradas) assert.equal(v, `\${{ fromJSON(steps.acoes.outputs['${saida}'])['${k}'] }}`, `${p}: ${uses}.${k}`);
  }
});

test('--acoes: a saída de cada ação dos perfis da proposta com as entradas em JSON (o python); sem ci_acoes, nada (o monorepo)', () => {
  const corre = (s) => spawnSync(process.execPath, [PROVA, join(RAIZ, 'exemplos', 'stacks', s), '--acoes'], { encoding: 'utf8', windowsHide: true });
  const py = corre('python');
  assert.equal(py.status, 0, py.stderr);
  const w = perfis.find((x) => x.p === 'python').json.ci_acoes[0];
  assert.equal(py.stdout, `${saidaDaAcao(w.uses)}=${JSON.stringify(w.with)}\n`);
  const mono = corre('monorepo');
  assert.equal(mono.status, 0, mono.stderr);
  assert.equal(mono.stdout, '');
});
