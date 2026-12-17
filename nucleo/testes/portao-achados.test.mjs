// A regra dos achados (regra 9 do projeto anterior, #461) e as fasquias dos lotes (#611) ligadas às ranhuras do motor do portão (P08): o push para a principal que traz
// um ramo de lote novo exige o achados.md do fecho com a tabela «achado · uma checagem existente o apanharia? · issue <rótulo>», cada «não» com uma issue
// que existe e tem o rótulo (o `gh` é o falso de apoio/gh-falso.mjs, primeiro no PATH), e o floor-guard sobre tudo o que o lote leva. Bloqueiam em erro:
// um git ou um gh que falha barra; só «não é um repositório» não se aplica. Os campos novos da configuração (achados.pasta, achados.rotulo) e os que
// já existiam (ramos.principal, ramos.prefixo_lote, prompts) testam-se um a um.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig, validarConfig } from '../config.mjs';
import { avalia, lerConfig } from '../portao/portao.mjs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';
import { lerTabela, lotesNovosNoPush, pushParaMain, validaTabela } from '../portao/regras/achados.mjs';
import { ambienteComGh, ghFalso } from './apoio/gh-falso.mjs';

const PORTAO = join(dirname(fileURLToPath(import.meta.url)), '..', 'portao');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false'];
const git = (d, ...a) => { const r = spawnSync('git', ['-C', d, ...ID, ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const escreve = (f, texto) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, texto); };
const TABELA = (linhas) => `# Fecho\n\n| Achado | Uma checagem existente o apanharia? | Issue virar-checagem |\n|---|---|---|\n${linhas.map((l) => `| ${l.join(' | ')} |`).join('\n')}\n`;

// um projeto com o portão instalado em forge/portao/, a configuração dada, um remoto `origin` (repositório nu) com a principal, e um lote com um commit
function projeto(t, { config = {}, principal = 'main', lote = 'lote-x', conteudo = 'def test_a():\n    assert 1\n\n\ndef test_b():\n    assert True\n' } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-achados-')); t.after(() => rmSync(base, { recursive: true, force: true }));
  const raiz = join(base, 'proj'), origem = join(base, 'origem.git');
  spawnSync('git', ['init', '-q', '--bare', origem], { windowsHide: true });
  mkdirSync(raiz);
  git(raiz, 'init', '-q', '-b', principal);
  cpSync(PORTAO, join(raiz, 'forge', 'portao'), { recursive: true });
  escreve(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'nenhum', ...config }));
  instalaPerfilDeTeste(raiz); // P19b: os marcadores de stack vêm do perfil de teste
  escreve(join(raiz, '.gitignore'), 'forge/\n.forge/\nforge.config.json\n');
  escreve(join(raiz, 'tests', 'test_a.py'), 'def test_a():\n    assert 1\n');
  git(raiz, 'add', '-A'); git(raiz, 'commit', '-q', '-m', 'feat: base');
  git(raiz, 'remote', 'add', 'origin', origem); git(raiz, 'push', '-q', 'origin', principal);
  git(raiz, 'checkout', '-q', '-b', lote);
  escreve(join(raiz, 'tests', 'test_a.py'), conteudo);
  git(raiz, 'commit', '-q', '-am', 'feat(a): o lote');
  git(raiz, 'checkout', '-q', principal); git(raiz, 'merge', '-q', '--ff-only', lote);
  return { base, raiz, origem };
}
const LANCADOR = (raiz) => join(raiz, 'forge', 'portao', 'portao-forge.mjs');
const corre = (raiz, command, env) => spawnSync(process.execPath, [LANCADOR(raiz)], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: raiz }), encoding: 'utf8', env, windowsHide: true });
const nomes = (raiz, command, opcoes = {}) => avalia({ tool_name: 'Bash', tool_input: { command }, cwd: raiz }, { raiz, ...opcoes }).map((x) => x.nome);

// #461: o push de um lote para a main (regra 9). O corpus com os comandos reais do orquestrador (replay de 30/11 no projeto anterior: 130 de 3 271 comandos com `push`
// são para a main). Porte do teste «regra 9: os push para a main» do portao-original.test.mjs do projeto anterior (versão anterior), com os caminhos da
// máquina trocados por caminhos neutros.
test('regra 9: os push para a main reconhecem-se pelas formas reais do orquestrador; os outros push não', () => {
  const srcs = (c, ramo = 'proc-1') => pushParaMain(c, 'projeto', () => ramo).map((p) => p.src);
  for (const c of ['git push origin HEAD:main', 'git -C ../projeto-wt/merge-doc push origin HEAD:main 2>&1 | Select-String "main"', 'cd ../projeto-wt/sync-main; git commit -q -F x.txt; git fetch -q origin; git rebase -q origin/main; git push origin HEAD:main 2>&1 | Select-String -NotMatch \'^remote:\'',
    "$wt='../projeto-wt/issues-lote3'; git -C $wt push origin HEAD:main 2>&1 | Select-Object -Last 3", 'git push -q origin HEAD:main 2>&1 | Out-Null', 'git push origin +HEAD:refs/heads/main']) assert.deepEqual(srcs(c), ['HEAD'], c);
  for (const c of ['git push -q origin fix-lote-p13-2a 2>&1 | tail -2', 'git push -q origin HEAD:lote-p13-3 2>&1 | Out-Null', 'git push origin HEAD:lote-p13-1', 'git push -u origin proc-461', 'git push origin HEAD',
    'git commit -m "merge: lote x; git push origin HEAD:main"', 'echo "git push origin HEAD:main"']) assert.deepEqual(srcs(c), [], c);
  assert.deepEqual(srcs('git push origin HEAD', 'main'), ['HEAD']);
});

test('ramos.principal: o push para outra principal reconhece-se pelo nome da configuração', () => {
  const srcs = (c, ramo = 'x') => pushParaMain(c, 'projeto', () => ramo, 'trunk').map((p) => p.src);
  assert.deepEqual(srcs('git push origin HEAD:trunk'), ['HEAD']);
  assert.deepEqual(srcs('git push origin HEAD:main'), []);
  assert.deepEqual(srcs('git push', 'trunk'), ['HEAD']);
});

test('a tabela: sem tabela, sem linhas, «nenhum», «sim» sem comando, «não» sem issue, issue que não existe, gh que falha; o rótulo vem do parâmetro', () => {
  const sete = () => new Set([7]);
  assert.match(validaTabela('# Fecho\nsem tabela\n', sete).problemas[0], /sem a tabela/);
  assert.match(validaTabela('| Achado | Uma checagem existente o apanharia? | Issue virar-checagem |\n|---|---|---|\n', sete).problemas[0], /não tem linhas/);
  assert.deepEqual(validaTabela(TABELA([['nenhum', '—', '—']]), sete).problemas, []);
  assert.deepEqual(validaTabela(TABELA([['A01 regressão', 'sim: `node --test x.test.mjs`', '—'], ['R4 ciclo pago', 'não', '#7']]), sete).problemas, []);
  assert.match(validaTabela(TABELA([['A01', 'sim', '—']]), sete).problemas[0], /«sim» sem o comando/);
  assert.match(validaTabela(TABELA([['R4', 'não', '—']]), sete, 'checar').problemas[0], /«não» sem issue checar/);
  assert.match(validaTabela(TABELA([['R4', 'não', '#8']]), sete, 'checar').problemas[0], /#8 não existe ou não tem o rótulo checar/);
  assert.match(validaTabela(TABELA([['R4', 'não', '#7']]), () => { throw new Error('HTTP 502'); }).problemas[0], /não consegui confirmar as issues virar-checagem \(gh: HTTP 502\)/);
  assert.equal(lerTabela('| a | b |\n|---|---|\n'), null);
});

test('ponta a ponta: o lote sem achados.md é barrado; com a tabela e o «não» numa issue com o rótulo passa; o gh corre no repositório do push, sem slug e sem auth token', (t) => {
  const { raiz } = projeto(t);
  const gh = ghFalso({ existentes: [{ number: 7, title: 'R4', labels: ['virar-checagem'], state: 'CLOSED' }] }), env = ambienteComGh(gh);
  let r = corre(raiz, 'git push origin HEAD:main', env);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /#461[\s\S]*lote-x: sem o achados\.md do fecho em .*fechos/);
  escreve(join(raiz, '.forge', 'fechos', 'fecho-lote-x', 'achados.md'), TABELA([['R4 ciclo pago', 'não', '#7']]));
  r = corre(raiz, 'git push origin HEAD:main', env);
  assert.equal(r.status, 0, r.stderr);
  const chamadas = gh.chamadas();
  assert.ok(chamadas.length >= 1);
  for (const c of chamadas) {
    assert.notEqual(c.args[0], 'auth', 'sem auth token --user');
    assert.ok(!c.args.includes('--repo') && !c.args.includes('-R'), `sem slug: ${c.args.join(' ')}`);
    assert.equal(c.cwd.toLowerCase().replace(/\\/g, '/'), raiz.toLowerCase().replace(/\\/g, '/'), 'o gh corre no repositório do push');
  }
  assert.deepEqual(chamadas[0].args.slice(0, 4), ['issue', 'list', '--label', 'virar-checagem']);
  escreve(join(raiz, '.forge', 'fechos', 'fecho-lote-x', 'achados.md'), TABELA([['R4 ciclo pago', 'não', '#8']]));
  r = corre(raiz, 'git push origin HEAD:main', env);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /#8 não existe ou não tem o rótulo virar-checagem/);
});

test('bloqueia em erro: o gh que falha barra; um git que não lê (uma origem que não existe) barra; fora de um repositório não se aplica', (t) => {
  const { raiz, base } = projeto(t);
  escreve(join(raiz, '.forge', 'fechos', 'fecho-lote-x', 'achados.md'), TABELA([['R4 ciclo pago', 'não', '#7']]));
  const env = ambienteComGh(ghFalso({ falhar: '*' }));
  let r = corre(raiz, 'git push origin HEAD:main', env);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /não consegui confirmar as issues virar-checagem/);
  r = corre(raiz, 'git push origin nao-existe:main', env);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /a regra achados não correu/);
  const fora = join(base, 'fora'); mkdirSync(fora);
  assert.deepEqual(avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin HEAD:main' }, cwd: fora }, { raiz }), []);
});

test('#611: o lote cujos commits já estão na origin/lote-* passa pelo floor-guard no push para a main (o HEAD --not --remotes já não os vê)', (t) => {
  const { raiz } = projeto(t, { conteudo: 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n' });
  git(raiz, 'push', '-q', 'origin', 'lote-x');
  escreve(join(raiz, '.forge', 'fechos', 'fecho-lote-x', 'achados.md'), TABELA([['nenhum', '—', '—']]));
  const fora = nomes(raiz, 'git push origin HEAD:main', { issues: () => new Set() });
  assert.deepEqual(fora, ['fasquias-dos-lotes']);
  const r = corre(raiz, 'git push origin HEAD:main', ambienteComGh(ghFalso()));
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /#611[\s\S]*pytest\.mark\.skip[\s\S]*Limiar-revisto/);
});

// P08-ajustes, A2: o primeiro push (ainda sem origin/<principal>) volta ao projeto anterior (secção 9 em versão anterior: nenhum lote é novo, a regra dos achados deixa
// passar), mas o floor-guard desse push lê tudo o que a fonte contém (fasquias-dos-lotes), mesmo o que já está numa origin/lote-*.
const SALTO = 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n';
const semPrincipal = (raiz) => { git(raiz, 'push', '-q', 'origin', '--delete', 'main'); git(raiz, 'fetch', '-q', '--prune', 'origin'); };
const fora = (raiz, command) => avalia({ tool_name: 'Bash', tool_input: { command }, cwd: raiz }, { raiz, issues: () => new Set() });

test('A2 (a): o primeiro push, sem origin/main, de um lote limpo sem achados.md passa', (t) => {
  const { raiz } = projeto(t);
  semPrincipal(raiz);
  assert.deepEqual(lotesNovosNoPush(raiz, 'HEAD'), []);
  assert.deepEqual(fora(raiz, 'git push -u origin main'), []);
});

test('A2 (b): sem origin/main, o commit que baixa a fasquia já enviado na origin/lote-x é barrado no push para a main pelas fasquias-dos-lotes', (t) => {
  const { raiz } = projeto(t, { conteudo: SALTO });
  git(raiz, 'push', '-q', 'origin', 'lote-x');
  semPrincipal(raiz);
  const f = fora(raiz, 'git push -u origin main');
  assert.deepEqual(f.map((x) => x.nome), ['fasquias-dos-lotes'], 'o HEAD --not --remotes da ranhura floor-guard já não o vê');
  assert.match(f[0].msg, /#611[\s\S]*feat\(a\): o lote[\s\S]*pytest\.mark\.skip/);
});

test('A2 (c): sem nenhum remoto com o commit que baixa a fasquia, o push para a main é barrado', (t) => {
  const { raiz } = projeto(t, { conteudo: SALTO });
  git(raiz, 'remote', 'remove', 'origin');
  const f = fora(raiz, 'git push -u origin main');
  for (const nome of ['floor-guard', 'fasquias-dos-lotes']) assert.match(f.find((x) => x.nome === nome)?.msg ?? '', /feat\(a\): o lote[\s\S]*pytest\.mark\.skip/, `${nome}: ${JSON.stringify(f)}`);
  assert.ok(!f.some((x) => x.nome === 'achados'), 'sem origin/main a regra dos achados não se aplica');
});

test('configuração: achados.pasta, achados.rotulo, ramos.prefixo_lote e ramos.principal mudam a regra; sem lote no push, nada', (t) => {
  const config = { ramos: { principal: 'trunk', prefixo_lote: 'onda-' }, achados: { pasta: 'docs/fechos', rotulo: 'checar' } };
  const { raiz } = projeto(t, { config, principal: 'trunk', lote: 'onda-1' });
  const c = lerConfig(raiz), issues = [];
  assert.deepEqual([c.principal, c.prefixoLote, c.achados.pasta, c.achados.rotulo], ['trunk', 'onda-', 'docs/fechos', 'checar']);
  const op = { issues: (o) => { issues.push(o); return new Set([3]); } };
  assert.deepEqual(nomes(raiz, 'git push origin HEAD:trunk', op), ['achados']);
  assert.deepEqual(nomes(raiz, 'git push origin HEAD:main', op), [], 'a main não é a principal deste projeto');
  escreve(join(raiz, 'docs', 'fechos', 'fecho-onda-1', 'achados.md'), TABELA([['R4', 'não', '#3']]));
  assert.deepEqual(nomes(raiz, 'git push origin HEAD:trunk', op), []);
  assert.equal(issues.at(-1).rotulo, 'checar');
  const m = avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin HEAD:trunk' }, cwd: raiz }, { raiz, issues: () => new Set() })[0].msg;
  assert.match(m, /onda-1 .*a issue #3 não existe ou não tem o rótulo checar/);
  git(raiz, 'push', '-q', 'origin', 'trunk');
  assert.deepEqual(nomes(raiz, 'git push origin HEAD:trunk', op), [], 'o lote já está na origin/trunk');
});

test('lerConfig do portão: os padrões e cada campo lido do forge.config.json', (t) => {
  const raiz = mkdtempSync(join(tmpdir(), 'fv2-config-')); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const padrao = lerConfig(raiz);
  assert.deepEqual([padrao.principal, padrao.prefixoLote, padrao.prompts, padrao.achados], ['main', 'lote-', [], { pasta: '.forge/fechos', rotulo: 'virar-checagem' }]);
  escreve(join(raiz, 'forge.config.json'), JSON.stringify({ ramos: { principal: 'trunk' }, prompts: ['app/prompts/**'], achados: { rotulo: 'checar' } }));
  const c = lerConfig(raiz);
  assert.deepEqual([c.principal, c.prefixoLote, c.prompts, c.achados], ['trunk', 'lote-', ['app/prompts/**'], { pasta: '.forge/fechos', rotulo: 'checar' }]);
});

test('esquema: achados.pasta e achados.rotulo com padrões; caminho absoluto, «..» e rótulo vazio recusados com a correção', () => {
  const base = { versao: 1, projeto: { nome: 'x' }, perfil_stack: 'y' };
  assert.deepEqual(validarConfig(structuredClone(base)).achados, { pasta: '.forge/fechos', rotulo: 'virar-checagem' });
  assert.deepEqual(validarConfig({ ...base, achados: { pasta: 'docs/fechos', rotulo: 'checar' } }).achados, { pasta: 'docs/fechos', rotulo: 'checar' });
  for (const achados of [{ pasta: '/abs/fechos' }, { pasta: 'C' + ':/fechos' }, { pasta: '../fora' }, { rotulo: '' }, { rotulo: 'com,virgula' }, { outro: 1 }]) {
    assert.throws(() => validarConfig({ ...base, achados }), (e) => e instanceof ErroConfig && /achados/.test(e.message) && /Correção|correção/.test(e.message), JSON.stringify(achados));
  }
});
