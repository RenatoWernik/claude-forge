// As vagas partilhadas do executor (P04). Os dois primeiros testes são os do C5 do projeto anterior (critico-infra-01-r0-c5-vagas, INFRA-01 #263), com o
// apoio próprio do Forge: 3 vagas partilhadas por todas as worktrees (trava em ficheiro numa pasta comum fora do repo, libertada também se o
// processo morrer); a 4.ª suíte pesada espera. Oráculo: 5 corridas falsas em paralelo de 5 worktrees → nunca mais de 3 ao mesmo tempo
// (registo de entradas e saídas), as 5 terminam, e uma trava órfã de um PID morto é recuperada. Cada «worktree» tem o seu TEMP próprio
// (como cada agente tem o seu): a vaga não pode depender do TEMP de quem chama. O terceiro é a cascata da pasta das vagas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pastaDasVagas } from '../motor/executor.mjs';
import * as k from './apoio/executor-real.mjs';
import { limpo, registaRaiz } from './apoio/motor-robustez.mjs'; // R11: a limpeza do motor no fim de cada teste que lança o executor; R8 (i): a worktree() regista a raiz e atira fora de um test('…', limpo(fn))

// projeto anterior #594: a 1.ª «suíte pesada» espera pelas outras (sai logo que há 3 entradas); com a máquina carregada as executoras demoram a arrancar
const TETO_MS = 90000;

function worktree(nome, registo, alvo, tetoMs) {
  return registaRaiz(k.repo(nome, {
    'forge/suites.json': k.manifesto([{ nome: 'pesada', tipo: 'comando', formato: 'codigo', limite_s: 150, comando: ['node', k.REGISTO, registo, nome, String(alvo), String(tetoMs)] }]),
  }));
}
const envDe = (vagas) => {
  const tmp = k.pasta('tmp');
  return k.ambiente({ FORGE_VAGAS_DIR: vagas, TEMP: tmp, TMP: tmp, TMPDIR: tmp });
};

test('5 worktrees em paralelo: nunca mais de 3 ao mesmo tempo, chega a 3 e as 5 terminam', limpo(async () => {
  const vagas = k.pasta('c5-vagas');
  const registo = join(k.pasta('c5-reg'), 'registo.jsonl');
  const corridas = Array.from({ length: 5 }, (_, i) => k.lancaExecutor(worktree(`c5-wt${i}`, registo, 3, TETO_MS), envDe(vagas)));
  const rcs = await Promise.all(corridas.map((p) => p.fim));
  const ev = k.lerJsonl(registo);
  const max = k.concorrenciaMax(ev);
  assert.ok(max <= 3, `chegaram a correr ${max} suítes pesadas ao mesmo tempo (vagas_globais 3 partilhadas entre worktrees)`);
  assert.deepEqual(rcs, [0, 0, 0, 0, 0], corridas.map((p) => p.saida.slice(-300)).join('\n---\n'));
  assert.equal(ev.filter((e) => e.ev === 'sai').length, 5, 'nem todas as 5 terminaram');
  assert.equal(max, 3, `a fila nunca usou as 3 vagas (máximo ${max})`);
}));

test('trava órfã: o dono da vaga morre (morte da árvore, sem saída limpa) e a vaga volta à fila', limpo(async () => {
  const vagas = k.pasta('c5o-vagas');
  const registo = join(k.pasta('c5o-reg'), 'registo.jsonl');
  const raizDono = worktree('c5o-dono', registo, 999, 120000);
  const dono = k.lancaExecutor(raizDono, envDe(vagas));
  const t0 = Date.now();
  while (!k.lerJsonl(registo).some((e) => e.id === 'c5o-dono' && e.ev === 'entra') && Date.now() - t0 < 60000) await k.dorme(200);
  const entrada = k.lerJsonl(registo).find((e) => e.id === 'c5o-dono');
  assert.ok(entrada, `o dono nunca entrou na vaga: ${dono.saida.slice(-500)}`);
  const motores = readdirSync(join(raizDono, '.forge', 'motor')).filter((f) => f.endsWith('.json'));
  const pidMotor = motores.map((f) => k.lerJson(join(raizDono, '.forge', 'motor', f)).pid).find(Boolean);
  k.mataArvore(pidMotor); // morte a meio: nada de saída limpa
  k.mataArvore(dono.pid);
  k.mataArvore(entrada.pid);
  await dono.fim;
  const t1 = Date.now();
  while (k.vivo(entrada.pid) && Date.now() - t1 < 10000) await k.dorme(200);
  assert.ok(!k.vivo(entrada.pid), 'a suíte do dono continuou viva');

  const reg2 = join(k.pasta('c5o-reg2'), 'registo.jsonl');
  const corridas = Array.from({ length: 4 }, (_, i) => k.lancaExecutor(worktree(`c5o-wt${i}`, reg2, 3, TETO_MS), envDe(vagas)));
  const rcs = await Promise.all(corridas.map((p) => p.fim));
  const ev = k.lerJsonl(reg2);
  const max = k.concorrenciaMax(ev);
  assert.ok(max <= 3, `com uma trava órfã e 4 corridas chegaram a ${max} ao mesmo tempo`);
  assert.deepEqual(rcs, [0, 0, 0, 0], corridas.map((p) => p.saida.slice(-300)).join('\n---\n'));
  assert.equal(ev.filter((e) => e.ev === 'sai').length, 4);
  assert.equal(max, 3, `a vaga do PID morto não foi recuperada (máximo ${max} em 3 vagas)`);
}));

test('a pasta das vagas: FORGE_VAGAS_DIR, senão pastas.vagas do perfil do responsável, senão <checkout principal>/.forge/vagas (também a partir de uma worktree)', () => {
  const principal = k.repo('cascata', {});
  const wt = join(k.pasta('cascata-wt'), 'wt');
  k.git(principal, 'worktree', 'add', '-q', wt, '-b', 'ramo');
  const perfilDir = k.pasta('perfil');
  const perfil = join(perfilDir, 'responsavel.json');
  writeFileSync(perfil, JSON.stringify({ versao: 1, pastas: { vagas: join(perfilDir, 'vagas-do-perfil') } }));
  const home = k.pasta('home');
  mkdirSync(join(home, '.forge'), { recursive: true });
  const sem = { HOME: home, USERPROFILE: home };
  assert.equal(pastaDasVagas(wt, { env: { ...sem, FORGE_VAGAS_DIR: 'X', FORGE_RESPONSAVEL: perfil } }), 'X');
  assert.equal(pastaDasVagas(wt, { env: { ...sem, FORGE_RESPONSAVEL: perfil } }), join(perfilDir, 'vagas-do-perfil'));
  const norm = (p) => p.replaceAll('\\', '/').toLowerCase();
  for (const de of [principal, wt]) assert.equal(norm(pastaDasVagas(de, { env: sem })), norm(join(principal, '.forge', 'vagas')), de);
  // o ficheiro do utilizador (o perfil sem FORGE_RESPONSAVEL) também conta
  writeFileSync(join(home, '.forge', 'responsavel.json'), JSON.stringify({ versao: 1, pastas: { vagas: join(home, 'vagas-do-utilizador') } }));
  assert.equal(pastaDasVagas(wt, { env: sem }), join(home, 'vagas-do-utilizador'));
});
