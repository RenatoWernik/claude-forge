// P13 (critério 4): o workflow modelo da suíte (modelos/.github/workflows/suite.yml), que o forge init instala em ci.workflow. Sem parser de YAML (só a
// biblioteca padrão): o ficheiro lê-se por blocos de job. Oráculos: o runner pela variável FORGE_RUNNER (ADR-0007), os disparos (à mão, lote e PR para a
// principal; nunca em cada push), nenhum segredo real (só o GITHUB_TOKEN; os de teste gerados por job), o contrato com o mv-ci.mjs (nome do passo e eco).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACOES, renderizar } from '../../bin/forge.mjs';
import { validarConfig } from '../config.mjs';
import { MARCA_FLUXO } from '../motor/mv-ci.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODELO = readFileSync(join(RAIZ, 'modelos', '.github', 'workflows', 'suite.yml'), 'utf8').replace(/\r\n/g, '\n');
const LISTA = JSON.parse(readFileSync(join(RAIZ, 'modelos', 'marcadores.json'), 'utf8')).marcadores;
const semComentarios = MODELO.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');
// os blocos dos jobs (dois espaços de indentação debaixo de `jobs:`)
const JOBS = Object.fromEntries([...semComentarios.split(/^jobs:\n/m)[1].matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n|\n)*)/gm)].map((m) => [m[1], m[2]]));
const renderizado = (config = {}) => renderizar(MODELO, { config: validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ...config }), perfil: {}, lista: LISTA });

// um PR vindo de um fork vai sempre para o ubuntu-latest, antes de qualquer runner do input, do manifesto ou da variável
const FORK = "\\(github\\.event_name == 'pull_request' && github\\.event\\.pull_request\\.head\\.repo\\.full_name != github\\.repository\\) && 'ubuntu-latest' \\|\\| ";
test('os três jobs (matriz, unidade, resumo) correm no runner do input, senão no de vars.FORGE_RUNNER, senão no do GitHub; a unidade aceita o ci_runner; um PR de fork nunca sai do ubuntu-latest', () => {
  assert.deepEqual(Object.keys(JOBS), ['matriz', 'unidade', 'resumo']);
  for (const nome of ['matriz', 'resumo']) assert.match(JOBS[nome], new RegExp(`^ {4}runs-on: \\$\\{\\{ ${FORK}github\\.event\\.inputs\\.runner \\|\\| vars\\.FORGE_RUNNER \\|\\| 'ubuntu-latest' \\}\\}$`, 'm'), nome);
  assert.match(JOBS.unidade, new RegExp(`^ {4}runs-on: \\$\\{\\{ ${FORK}github\\.event\\.inputs\\.runner \\|\\| matrix\\.runner \\|\\| vars\\.FORGE_RUNNER \\|\\| 'ubuntu-latest' \\}\\}$`, 'm'));
  assert.doesNotMatch(semComentarios, /ubicloud/i, 'o fornecedor do runner é da variável, nunca do modelo');
  assert.match(renderizado(), MARCA_FLUXO, 'o mv-ci reconhece o workflow instalado como o do Forge');
});

test('disparos: à mão (unidades e runner), push só nos ramos de lote e PR para a principal; nunca em cada push nem por eventos de terceiros', () => {
  const on = semComentarios.split(/^on:\n/m)[1].split(/^\S/m)[0];
  assert.match(on, /^ {2}workflow_call:$/m, 'a entrega exige a suíte da mesma versão');
  assert.ok(on.includes('value: ${{ jobs.matriz.outputs.fora }}'), 'a entrega precisa saber o que a CI excluiu');
  assert.match(on, /^ {2}workflow_dispatch:\n {4}inputs:\n {6}unidades:[\s\S]* {6}runner:/m);
  assert.match(on, /^ {2}push:\n {4}branches: \['\{\{config:ramos\.prefixo_lote\}\}\*'\]$/m);
  assert.match(on, /^ {2}pull_request:\n {4}branches: \['\{\{config:ramos\.principal\}\}'\]$/m);
  assert.doesNotMatch(semComentarios, /pull_request_target|workflow_run|schedule:/);
  const r = renderizado({ ramos: { principal: 'trunk', prefixo_lote: 'integra-' } });
  assert.match(r, /^ {4}branches: \['integra-\*'\]$/m);
  assert.match(r, /^ {4}branches: \['trunk'\]$/m);
  assert.match(r, /group: suite-\$\{\{ github\.ref \}\}/, 'as expressões do Actions ficam intactas');
  assert.doesNotMatch(r.replace(ACOES, ''), /\{\{|\}\}/, 'nenhum marcador por resolver');
  assert.ok(r.includes("format('-alvos-{0}', github.run_id)"), 'o {0} do format fica intacto');
});

test('uma corrida nova do mesmo ramo cancela a anterior, salvo os disparos com alvos ou via workflow_call (grupo único por run); o token só lê', () => {
  assert.match(semComentarios, /^concurrency:\n {2}group: suite-\$\{\{ github\.ref \}\}\$\{\{ github\.event_name == 'workflow_call' && format\('-call-\{0\}', github\.run_id\) \|\| \(github\.event\.inputs\.alvos != '' && format\('-alvos-\{0\}', github\.run_id\) \|\| ''\) \}\}\n {2}cancel-in-progress: true$/m);
  assert.match(semComentarios, /^permissions:\n {2}contents: read$/m);
});

test('P13b (projeto anterior #632): o input alvos chega à ci-matriz por variável de ambiente (nunca interpolado na linha do shell)', () => {
  const on = semComentarios.split(/^on:\n/m)[1].split(/^\S/m)[0];
  assert.match(on, /^ {6}alvos:\n {8}description: .*\n {8}required: false\n {8}default: ''$/m);
  assert.match(JOBS.matriz, /ALVOS: \$\{\{ github\.event\.inputs\.alvos \}\}\n\s+run: node forge\/motor\/ci-matriz\.mjs --unidades "\$UNIDADES" --alvos "\$ALVOS"$/m);
  assert.doesNotMatch(semComentarios, /run:.*\$\{\{ (?:github\.event\.inputs|matrix)\./, 'nenhum input nem campo da matriz interpolado num run');
});

test('aviso no cabeçalho: sem FORGE_RUNNER, num repositório privado, os jobs gastam os minutos pagos do GitHub (o forge doctor avisa)', () => {
  const cabeca = MODELO.split(/^name:/m)[0];
  assert.match(cabeca, /FORGE_RUNNER[\s\S]*privado gasta os minutos pagos[\s\S]*forge doctor avisa/);
});

test('nenhum segredo real: só o GITHUB_TOKEN do Actions; os de teste geram-se aleatórios em cada job e mascaram-se', () => {
  assert.deepEqual([...semComentarios.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]), ['GITHUB_TOKEN']);
  assert.match(JOBS.unidade, /NOMES: \$\{\{ matrix\.sinteticas \}\}[\s\S]*for n in \$NOMES; do\n\s+v=\$\(openssl rand -hex 24\)\n\s+echo "::add-mask::\$v"\n\s+echo "\$n=\$v" >> "\$GITHUB_ENV"/);
  assert.doesNotMatch(semComentarios, /(?:PASSWORD|SENHA|KEY|TOKEN)\s*[:=]\s*['"]?[A-Za-z0-9+/]{8,}/, 'nenhum valor escrito no modelo');
});

test('contrato com o mv-ci.mjs: o passo do comando chama-se como a unidade e ecoa «+ <comando>» antes de o correr; a preparação vem antes', () => {
  const u = JOBS.unidade;
  assert.match(u, /^ {4}name: 'unidade: \$\{\{ matrix\.nome \}\}'$/m, 'o mv-ci procura os jobs «unidade: <nome>»');
  // num job de alvos (P13b), a linha `forge-alvos:` (depois do eco, antes do comando) diz ao runDeCi que ficheiros correram
  assert.match(u, /- name: \$\{\{ matrix\.nome \}\}\n\s+env:\n\s+CMD: \$\{\{ matrix\.cmd \}\}\n\s+ALVOS: \$\{\{ matrix\.alvos \}\}\n\s+run: \|\n\s+echo "\+ \$CMD"\n\s+if \[ -n "\$ALVOS" \]; then echo "forge-alvos: \$ALVOS"; fi\n\s+bash -eo pipefail -c "\$CMD"/);
  const ordem = ['Segredos de teste', 'Preparação da unidade', 'Ambiente da unidade', 'name: ${{ matrix.nome }}'].map((p) => u.indexOf(p));
  assert.ok(ordem.every((i, k) => i > 0 && (k === 0 || i > ordem[k - 1])), `ordem dos passos: ${ordem}`);
  assert.match(u, /fail-fast: false/);
  assert.match(u, /include: \$\{\{ fromJson\(needs\.matriz\.outputs\.matriz\) \}\}/);
});

test('cada script que o workflow chama existe no núcleo (forge/<x> no projeto = nucleo/<x>)', () => {
  const chamados = [...semComentarios.matchAll(/node (forge\/\S+\.mjs)/g)].map((m) => m[1]);
  assert.deepEqual(chamados, ['forge/motor/ci-matriz.mjs', 'forge/motor/ci-resumo.mjs']);
  for (const f of chamados) assert.ok(existsSync(join(RAIZ, f.replace(/^forge\//, 'nucleo/'))), f);
});

// Caso de origem (achado do P20, 09/12): o upload-artifact v4 (desde a 4.4) salta as pastas escondidas por omissão; sem include-hidden-files,
// o .forge/relatorios de uma unidade vermelha nunca era enviado (e o if-no-files-found: ignore calava-o).
test('todo o upload-artifact de uma pasta escondida leva include-hidden-files: true', () => {
  const ups = [...MODELO.matchAll(/uses: actions\/upload-artifact@[0-9a-f]{40} # v\d[\w.]*\n((?: {8,}.*\n)*)/g)].map((m) => m[1]);
  assert.ok(ups.length >= 1);
  for (const u of ups) if (/path: \.|path: .*\/\./.test(u)) assert.match(u, /^ +include-hidden-files: true$/m, u);
});
