// projeto anterior #710 (porta de ads:…/windows-seletivo-710.test.mjs no ramo fix-win-seletivo): o complemento Windows do merge verificado só corre quando a união dos
// diffs toca em código sensível ao Windows. Oráculos: (1) corpus fechado de uniões com veredito sim/não, sobre uma lista sintética; (2) a rede de segurança
// dos ficheiros só-Windows; (3) a decisão diz o motivo. O teste «todo o ficheiro só-Windows está na lista» deriva-se do manifesto e do mv-ci do projeto:
// passa ao P13 (complementosLocais) e ao perfil do projeto anterior (P19). O ponto de chamada no merge verificado está em merge-verificado-seams.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decideWindows, ficheirosDoComplemento, tocaWindows } from '../motor/mv-windows.mjs';

const { lista, casos } = JSON.parse(readFileSync(new URL('./mv-windows-corpus.json', import.meta.url), 'utf8'));
const CAMINHO = 'forge/windows-sensivel.json';

for (const c of casos) {
  test(`corpus #710: ${c.nome} → Windows ${c.windows ? 'corre' : 'salta'}`, () => {
    const r = tocaWindows(c.ficheiros, lista);
    assert.equal(r.sim, c.windows, JSON.stringify(r));
    if (c.windows) assert.ok(r.por.length > 0 && r.por.every((p) => p.ficheiro && p.glob), 'diz que ficheiro e que regra da lista');
  });
}

test('#710: rede de segurança: um ficheiro só-Windows tocado corre o complemento mesmo que a lista o esqueça', () => {
  const compl = [{ nome: 'x@windows', lancador: 'forge/perfil/pytest-bloco.mjs', comando: ['node', 'forge/perfil/pytest-bloco.mjs', 'forge/testes/novo.test.mjs', 'tests/novo_win.py'] }];
  const semLista = { globs: [] }, rel = { 'tests/': 'api/' };
  assert.deepEqual([...ficheirosDoComplemento(compl, rel)].sort(), ['api/tests/novo_win.py', 'forge/testes/novo.test.mjs'], 'o lançador do bloco não é um teste');
  assert.equal(decideWindows(['forge/testes/novo.test.mjs'], semLista, compl, CAMINHO, rel).corre, true);
  assert.equal(decideWindows(['api/tests/novo_win.py'], semLista, compl, CAMINHO, rel).corre, true);
  assert.equal(decideWindows(['api/tests/outro.py'], semLista, compl, CAMINHO, rel).corre, false);
});

test('P13: cada complemento pode trazer os seus `relativos` (o complementosLocais do mv-ci dá-os por grupo) e mandam sobre os da chamada', () => {
  const compl = [{ nome: 'backend@windows', lancador: 'x.mjs', relativos: { 'tests/': 'api/' }, comando: ['node', 'x.mjs', 'tests/w.py'] }, { nome: 'scr@windows', comando: ['node', '--test', 'testes/w.test.mjs'] }];
  assert.deepEqual([...ficheirosDoComplemento(compl, { 'tests/': 'outro/' })].sort(), ['api/tests/w.py', 'testes/w.test.mjs']);
  assert.equal(decideWindows(['api/tests/w.py'], { globs: [] }, compl, CAMINHO).corre, true, 'sem relativos na chamada (o merge verificado não os passa)');
});

test('#710: a decisão diz o motivo (correu: ficheiro e regra; saltou: porque nada é sensível)', () => {
  const sim = decideWindows(['forge/motor/executor.mjs'], lista, [], CAMINHO);
  assert.equal(sim.corre, true);
  assert.match(sim.motivo, /forge\/motor\/executor\.mjs.*forge\/\*\*/);
  const nao = decideWindows(['docs/x.md', 'web/a.ts'], lista, [], CAMINHO);
  assert.equal(nao.corre, false);
  assert.match(nao.motivo, /2 ficheiro\(s\).*nenhum.*Windows.*forge\/windows-sensivel\.json/);
});

test('#710: sem lista legível o complemento corre sempre (nunca saltar por falta de dados)', () => {
  const d = decideWindows(['docs/x.md'], null, [], CAMINHO);
  assert.equal(d.corre, true);
  assert.match(d.motivo, /sem a lista forge\/windows-sensivel\.json/);
});

// P19a (ADR-0020): os globs sensíveis ao Windows de uma stack vêm do `windows_sensivel` do perfil, somados à lista do projeto; sem a lista, corre sempre
test('P19a: windows_sensivel do perfil junta-se à lista do projeto; sem a lista do projeto continua null (corre sempre)', async () => {
  const { comSensiveisDoPerfil } = await import('../motor/mv-windows.mjs');
  const { PERFIL_TESTE } = await import('./apoio/perfil-de-teste.mjs');
  const projeto = { globs: [{ glob: 'tools/**', motivo: 'x' }] };
  assert.equal(tocaWindows(['scripts/correr.ps1'], projeto).sim, false, 'a lista do projeto sozinha não o conhece');
  assert.equal(tocaWindows(['scripts/correr.ps1'], comSensiveisDoPerfil(projeto, PERFIL_TESTE)).sim, true, 'o perfil acrescenta **/*.ps1');
  assert.equal(comSensiveisDoPerfil(null, PERFIL_TESTE), null);
  assert.deepEqual(comSensiveisDoPerfil(projeto, null), projeto);
});
