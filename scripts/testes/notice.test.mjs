// Testes do verificador do NOTICE.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, pastasDeTerceiros, emFalta } from '../verificar-notice.mjs';

const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function corre(argv) {
  let out = '';
  const codigo = main(argv, { escrever: (t) => (out += t), erro: () => {} });
  return { codigo, out };
}

test('uma pasta com licença própria é material de terceiros; a licença da raiz não', () => {
  assert.deepEqual(
    pastasDeTerceiros(['LICENSE', 'skills/humanizer/LICENSE', 'skills/humanizer/SKILL.md', 'a/b/LICENCE.md', 'c/COPYING', 'd/licenses.md', 'e/MY-LICENSE']),
    ['a/b/', 'c/', 'skills/humanizer/'],
  );
});

test('a entrada conta só com o caminho exato entre crases', () => {
  assert.deepEqual(emFalta(['skills/humanizer/'], 'inclui `skills/humanizer/` (MIT)'), []);
  assert.deepEqual(emFalta(['skills/humanizer/'], 'inclui skills/humanizer/ (MIT)'), ['skills/humanizer/']);
  assert.deepEqual(emFalta(['skills/h/'], 'inclui `skills/humanizer/`'), ['skills/h/']);
});

test('no repositório: falta de NOTICE.md ou de uma entrada sai 1; declarado sai 0; fora de um repositório sai 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fv2-notice-'));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, windowsHide: true });
    mkdirSync(join(dir, 'skills', 'humanizer'), { recursive: true });
    writeFileSync(join(dir, 'skills', 'humanizer', 'LICENSE'), 'MIT\n');
    assert.equal(corre(['--raiz', dir]).codigo, 1, 'sem NOTICE.md');
    writeFileSync(join(dir, 'NOTICE.md'), '# NOTICE\n\nNenhum.\n');
    const r = corre(['--raiz', dir]);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /skills\/humanizer\/: tem licença própria/);
    writeFileSync(join(dir, 'NOTICE.md'), '# NOTICE\n\n- `skills/humanizer/`: blader/humanizer 3.1.0, MIT\n');
    assert.equal(corre(['--raiz', dir]).codigo, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const fora = mkdtempSync(join(tmpdir(), 'fv2-notice-nao-git-'));
  try {
    assert.equal(corre(['--raiz', fora]).codigo, 2);
  } finally {
    rmSync(fora, { recursive: true, force: true });
  }
});

test('o NOTICE.md do Forge v2 declara todo o material de terceiros incluído', () => {
  assert.equal(corre(['--raiz', RAIZ_FORGE]).codigo, 0);
});

// P18 e #3 (ADR-0011, emenda: o nucleo/skills-nucleo.json substitui o compat.json): um só ficheiro de versões, com a versão lida, onde se
// leu e a origem; o NOTICE.md e a cópia do humanizer dizem as mesmas versões; nenhum caminho da máquina.
test('o skills-nucleo.json é o único ficheiro de versões: versão lida, lido_com e origem; as do NOTICE.md e do humanizer copiado; sem caminhos da máquina', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const { REGRAS } = await import('../verificar-dados-pessoais.mjs');
  assert.equal(existsSync(join(RAIZ_FORGE, 'compat.json')), false, 'um segundo ficheiro de versões (compat.json) voltou');
  // nenhum leitor (código, modelos, guias, NOTICE, README) cita o compat.json; o registo (PLANO, docs/) e a nota do próprio ficheiro de versões ficam
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync('git', ['grep', '-l', 'compat\\.json', '--', 'nucleo', 'bin', 'scripts', 'modelos', 'perfis', 'observatorio', 'guias', 'NOTICE.md', 'README.md'], { cwd: RAIZ_FORGE, encoding: 'utf8', windowsHide: true });
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const citam = r.stdout.split('\n').filter(Boolean).filter((f) => !['scripts/testes/notice.test.mjs', 'nucleo/skills-nucleo.json'].includes(f));
  assert.deepEqual(citam, [], 'ficheiros que ainda leem ou citam o compat.json');
  const texto = readFileSync(join(RAIZ_FORGE, 'nucleo', 'skills-nucleo.json'), 'utf8');
  const itens = JSON.parse(texto).itens;
  const versao = Object.fromEntries(itens.map((i) => [i.nome, i.versao]));
  const notice = readFileSync(join(RAIZ_FORGE, 'NOTICE.md'), 'utf8');
  assert.deepEqual(itens.map((i) => i.nome).sort(), ['ai-memory', 'humanizer', 'mattpocock-skills', 'ponytail', 'spec-kit', 'specify-cli']);
  for (const i of itens) {
    assert.match(i.versao, /^\d+\.\d+\.\d+$/, `${i.nome}: versão lida (nunca «por verificar» sem PERGUNTA)`);
    assert.ok(i.lido_com && i.origem?.startsWith('https://github.com/'), `${i.nome}: sem lido_com ou origem`);
  }
  // o nome com que cada dependência aparece no NOTICE.md
  const NO_NOTICE = { 'mattpocock-skills': 'mattpocock-skills', ponytail: 'ponytail', humanizer: 'humanizer', 'spec-kit': 'Spec Kit', 'ai-memory': 'ai-memory' };
  for (const [nome, rotulo] of Object.entries(NO_NOTICE)) assert.ok(notice.includes(`${rotulo} ${versao[nome]}`), `NOTICE.md sem ${rotulo} ${versao[nome]}`);
  assert.equal(versao['specify-cli'], versao['spec-kit'], 'o CLI e as skills do Spec Kit vêm da mesma versão');
  const humanizer = readFileSync(join(RAIZ_FORGE, 'terceiros', 'skills', 'humanizer', 'SKILL.md'), 'utf8');
  assert.equal(/^\s+version:\s*"?([\d.]+)"?\s*$/m.exec(humanizer)?.[1], versao.humanizer, 'a cópia do humanizer não é a versão fixada');
  const caminhos = REGRAS.filter((r) => r.tipo === 'caminho').filter((r) => new RegExp(r.re.source, r.re.flags).test(texto));
  assert.deepEqual(caminhos.map((r) => r.id), []);
});
