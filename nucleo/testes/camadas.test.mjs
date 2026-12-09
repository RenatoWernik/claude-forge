// As camadas de skills e plugins no projeto (P21b; ADR-0011): o que o forge init instala (plugins no settings.json, comando, cópia) e o que o doctor
// confere. Falsos: which, correr e a pasta do Claude Code do utilizador (nunca a real).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { estadoDoItem, instalarCamadas, juntarPlugins } from '../camadas.mjs';
import { SettingsInvalido } from '../hooks-claude.mjs';
import { lerSkillsNucleo } from '../skills.mjs';

const FORGE = fileURLToPath(new URL('../../', import.meta.url));
const NUCLEO = lerSkillsNucleo();
const comPasta = (fn) => {
  const d = mkdtempSync(join(tmpdir(), 'fv2-camadas-'));
  try {
    mkdirSync(join(d, 'proj'));
    mkdirSync(join(d, 'claude'));
    return fn(join(d, 'proj'), join(d, 'claude'));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
};
const item = (o) => ({ nome: 'x', tipo: 'skill', fonte: 'github a/b', versao: '1.0.0', licenca: 'MIT', acao: 'conferir', ...o });

test('a camada do núcleo: cada item instalar-no-projeto (menos o MCP, que tem o seu passo) diz como se instala; as cópias existem com a licença', () => {
  for (const it of NUCLEO.filter((i) => i.acao === 'instalar-no-projeto' && i.tipo !== 'mcp')) assert.ok(it.instalar, it.nome);
  for (const it of NUCLEO.filter((i) => i.instalar?.copia)) {
    for (const f of ['SKILL.md', 'LICENSE']) assert.ok(existsSync(join(FORGE, it.instalar.copia, f)), `${it.nome}: ${f}`);
    assert.match(readFileSync(join(FORGE, it.instalar.copia, 'SKILL.md'), 'utf8'), new RegExp(`version: "${it.versao.replace(/\./g, '\\.')}"`), 'a cópia é a versão fixada');
  }
});

test('juntarPlugins: acrescenta enabledPlugins e o marketplace; a 2.ª junção não muda nada; as chaves do utilizador ficam; um ficheiro que não é JSON é recusado', () => {
  const previo = JSON.stringify({ hooks: { Stop: [] }, enabledPlugins: { 'meu@meu': false } });
  const s = JSON.parse(juntarPlugins(previo, NUCLEO));
  assert.deepEqual(s.enabledPlugins, { 'meu@meu': false, 'mattpocock-skills@mattpocock': true, 'ponytail@ponytail': true });
  assert.deepEqual(s.extraKnownMarketplaces, { mattpocock: { source: { source: 'github', repo: 'mattpocock/skills' } }, ponytail: { source: { source: 'github', repo: 'DietrichGebert/ponytail' } } });
  assert.deepEqual(s.hooks, { Stop: [] });
  assert.equal(juntarPlugins(JSON.stringify(s), NUCLEO), null);
  assert.throws(() => juntarPlugins('{ nao', NUCLEO), SettingsInvalido);
});

test('o comando (spec-kit): corre só com o executável no PATH, com {script} pelo sistema, uma vez (a marca); uma falha diz a correção; sem o executável é AVISO', () => {
  comPasta((pasta, claudeDir) => {
    const spec = NUCLEO.find((i) => i.nome === 'spec-kit');
    const chamadas = [];
    const correr = (args, cwd) => {
      chamadas.push(args.join(' '));
      mkdirSync(join(cwd, '.specify'));
      return { status: 0 };
    };
    assert.deepEqual(estadoDoItem(spec, { pasta, which: () => null, claudeDir }), { ok: false, nivel: 'AVISO', problema: '.specify/ em falta e specify não está no PATH', correcao: `instale specify (${spec.fonte}) e corra forge init` });
    instalarCamadas(pasta, [spec], { which: () => null, correr: () => assert.fail('correu sem o executável'), claudeDir });
    instalarCamadas(pasta, [spec], { which: () => '/bin/specify', correr, plataforma: 'win32', claudeDir });
    instalarCamadas(pasta, [spec], { which: () => '/bin/specify', correr, plataforma: 'win32', claudeDir });
    assert.deepEqual(chamadas, ['specify init --here --force --non-interactive --integration claude --script ps --ignore-agent-tools']);
    rmSync(join(pasta, '.specify'), { recursive: true });
    instalarCamadas(pasta, [spec], { which: () => '/bin/specify', correr, plataforma: 'linux', claudeDir });
    assert.match(chamadas[1], /--script sh /);
    rmSync(join(pasta, '.specify'), { recursive: true });
    assert.throws(() => instalarCamadas(pasta, [spec], { which: () => '/bin/specify', correr: () => ({ status: 3, stderr: 'sem rede' }), claudeDir }), /specify init .* saiu com 3: sem rede\. Correção: /);
  });
});

test('a cópia (humanizer): copiada com a licença; uma cópia mexida é FAIL e o init repõe-na', () => {
  comPasta((pasta, claudeDir) => {
    const h = NUCLEO.find((i) => i.nome === 'humanizer');
    assert.equal(estadoDoItem(h, { pasta, which: () => null, claudeDir }).nivel, 'FAIL');
    instalarCamadas(pasta, [h], { which: () => null, claudeDir });
    assert.deepEqual(estadoDoItem(h, { pasta, which: () => null, claudeDir }), { ok: true });
    writeFileSync(join(pasta, '.claude', 'skills', 'humanizer', 'SKILL.md'), 'mexida');
    assert.equal(estadoDoItem(h, { pasta, which: () => null, claudeDir }).instalavel, true);
    instalarCamadas(pasta, [h], { which: () => null, claudeDir });
    assert.equal(readFileSync(join(pasta, '.claude', 'skills', 'humanizer', 'LICENSE'), 'utf8'), readFileSync(join(FORGE, 'terceiros', 'skills', 'humanizer', 'LICENSE'), 'utf8'));
    assert.deepEqual(estadoDoItem(h, { pasta, which: () => null, claudeDir }), { ok: true });
  });
});

test('conferir (a camada do responsável): cli no PATH, skill na pasta de skills do utilizador ou do projeto, skill de um plugin ativo, MCP não verificado; o que falta é AVISO com a fonte e a versão', () => {
  comPasta((pasta, claudeDir) => {
    const e = (it, which = () => null) => estadoDoItem(it, { pasta, which, claudeDir });
    assert.deepEqual(e(item({ nome: 'specify-cli', tipo: 'cli' }), (n) => (n === 'specify' ? '/bin/specify' : null)), { ok: true });
    const sk = item({ nome: 'minha-skill' });
    assert.deepEqual(e(sk), { ok: false, nivel: 'AVISO', problema: 'skill minha-skill não encontrado', correcao: 'instale-o (github a/b, versão 1.0.0)' });
    mkdirSync(join(claudeDir, 'skills', 'minha-skill'), { recursive: true });
    writeFileSync(join(claudeDir, 'skills', 'minha-skill', 'SKILL.md'), 'x');
    assert.deepEqual(e(sk), { ok: true });
    const dePlugin = item({ nome: 'grilling', fonte: 'plugin mattpocock-skills@mattpocock (camada do núcleo)' });
    assert.match(e(dePlugin).problema, /o plugin mattpocock-skills@mattpocock não está ativo/);
    writeFileSync(join(claudeDir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'mattpocock-skills@mattpocock': true } }));
    assert.deepEqual(e(dePlugin), { ok: true });
    assert.deepEqual(e(item({ tipo: 'mcp' })), { ok: true, nota: 'não verificado (MCP)' });
  });
});

test('plugin: a versão fixada no skills-nucleo.json confere-se na cache de plugins do Claude Code; outra versão é AVISO; sem cache, nota «não verificada»', () => {
  comPasta((pasta, claudeDir) => {
    const pt = NUCLEO.find((i) => i.nome === 'ponytail');
    instalarCamadas(pasta, [pt], { which: () => null, claudeDir });
    assert.match(estadoDoItem(pt, { pasta, which: () => null, claudeDir }).nota, /versão não verificada/);
    mkdirSync(join(claudeDir, 'plugins', 'cache', 'ponytail', 'ponytail', '0.0.1'), { recursive: true });
    const e = estadoDoItem(pt, { pasta, which: () => null, claudeDir });
    assert.equal(e.nivel, 'AVISO');
    assert.match(e.problema, new RegExp(`a versão fixada ${pt.versao.replace(/\./g, '\\.')} não está na cache do Claude Code \\(há 0\\.0\\.1\\)`));
    mkdirSync(join(claudeDir, 'plugins', 'cache', 'ponytail', 'ponytail', pt.versao));
    assert.deepEqual(estadoDoItem(pt, { pasta, which: () => null, claudeDir }), { ok: true });
  });
});
