// O flaky automático no E2E (P06; os testes do C3 da INFRA-01 do projeto anterior em versão anterior, com o apoio do Forge).
// Contrato (#263): em modo lote, Playwright com retries=2 e um reporter JSON; um script lê o relatório: um teste que passou só na repetição abre ou
// atualiza (sem duplicar, chave = ficheiro + título) uma issue `flaky` com o log; um teste que falhou em todas as tentativas faz a corrida sair ≠ 0.
// Oráculo: corpus de relatórios JSON (verde, flaky novo, flaky já com issue, falha real, misto, vazio/corrompido e os de robustez abaixo) com um
// `gh` falso → as chamadas esperadas em 100 %. Os dois testes do playwright.config.ts (retries e reporter no modo lote) são do perfil: P19.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as k from './apoio/flaky-k.mjs';

const SCRIPT = k.join(k.RAIZ, k.SCRIPT.flaky);
const exige = () => assert.ok(k.existsSync(SCRIPT), `${k.SCRIPT.flaky} não existe (C3)`);

function corre(gh, relatorio, { bruto, semFicheiro = false } = {}) {
  const dir = k.pasta('pw');
  const f = k.join(dir, 'relatorio.json');
  if (!semFicheiro) k.writeFileSync(f, bruto ?? JSON.stringify(relatorio));
  const r = k.spawnSync(process.execPath, [SCRIPT, '--playwright', f], { cwd: k.RAIZ, env: k.ambiente(gh), encoding: 'utf8', timeout: 90000, windowsHide: true });
  return { rc: r.status, saida: `${r.stdout}\n${r.stderr}` };
}
const verde = (ficheiro = 'inicio.spec.ts') => k.relatorioPlaywright([{ ficheiro, titulo: 'abre o início', tentativas: ['passed'] }]);
// controlo: o script funciona e um relatório verde dá 0 (assim um ≠ 0 a seguir vem da classificação, não de um script partido)
function controlo() {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, verde());
  assert.equal(r.rc, 0, `controlo verde: saída ${r.rc}\n${r.saida.slice(-1500)}`);
}
const sobre = (c, ficheiro, titulo) => c.titulo.includes(ficheiro) && c.titulo.includes(titulo);

test('C3 verde: saída 0 e nenhuma issue criada ou tocada', () => {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'inicio.spec.ts', titulo: 'abre o início', tentativas: ['passed'] },
    { ficheiro: 'campanhas.spec.ts', titulo: 'mostra a lista', tentativas: ['passed'] },
    { ficheiro: 'campanhas.spec.ts', titulo: 'só em produção', tentativas: ['skipped'] },
  ]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.deepEqual(k.criacoes(gh), []);
  assert.deepEqual(k.atualizacoes(gh), []);
});

test('C3 flaky novo: saída 0 e uma issue flaky com ficheiro, título e o log', () => {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'campanhas.spec.ts', titulo: 'mostra a lista', tentativas: ['failed', 'passed'], erro: 'Error: MARCA-C3-FLAKY-NOVO expect(locator).toBeVisible()' },
    { ficheiro: 'inicio.spec.ts', titulo: 'abre o início', tentativas: ['passed'] },
  ]));
  assert.equal(r.rc, 0, `um flaky não bloqueia: ${r.saida.slice(-1500)}`);
  const c = k.criacoes(gh);
  assert.equal(c.length, 1, `uma issue esperada: ${JSON.stringify(c)}`);
  assert.ok(sobre(c[0], 'campanhas.spec.ts', 'mostra a lista'), `título sem a chave ficheiro + título: ${c[0].titulo}`);
  assert.ok(c[0].labels.includes('flaky'), `sem a label flaky: ${c[0].labels}`);
  assert.match(c[0].corpo, /MARCA-C3-FLAKY-NOVO/, 'o corpo não leva o log da tentativa falhada');
  assert.deepEqual(k.atualizacoes(gh), []);
});

test('C3 flaky já com issue aberta: atualiza essa issue e não cria outra', () => {
  exige();
  const gh = k.ghFalso({ existentes: [
    { number: 77, title: k.TITULO_ISSUE('campanhas.spec.ts', 'mostra a lista'), body: 'primeira vez' },
    { number: 78, title: k.TITULO_ISSUE('campanhas.spec.ts', 'filtra por estado'), body: 'outro teste' },
  ] });
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'campanhas.spec.ts', titulo: 'mostra a lista', tentativas: ['failed', 'failed', 'passed'], erro: 'Error: MARCA-C3-JA-TEM' },
  ]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.deepEqual(k.criacoes(gh), [], 'duplicou a issue');
  const a = k.atualizacoes(gh);
  assert.ok(a.some((x) => x.numero === '77' && /MARCA-C3-JA-TEM/.test(x.corpo)), `a #77 não foi atualizada com o log: ${JSON.stringify(a)}`);
  assert.ok(!a.some((x) => x.numero === '78'), 'atualizou a issue de outro teste');
});

test('C3 falha real (3 tentativas falhadas): saída ≠ 0 e nenhuma issue flaky', () => {
  controlo();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'login.spec.ts', titulo: 'entra com a palavra-passe', tentativas: ['failed', 'failed', 'failed'], erro: 'Error: MARCA-C3-REAL' },
    { ficheiro: 'inicio.spec.ts', titulo: 'abre o início', tentativas: ['passed'] },
  ]));
  assert.notEqual(r.rc, 0, 'uma falha real passou como verde');
  assert.deepEqual(k.criacoes(gh), []);
  assert.deepEqual(k.atualizacoes(gh), []);
});

test('C3 misto (verde + flaky + falha real + saltado): ≠ 0 e só a issue do flaky', () => {
  controlo();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'inicio.spec.ts', titulo: 'abre o início', tentativas: ['passed'] },
    { ficheiro: 'alertas.spec.ts', titulo: 'mostra o alerta', tentativas: ['failed', 'passed'], erro: 'Error: MARCA-C3-MISTO-FLAKY' },
    { ficheiro: 'login.spec.ts', titulo: 'entra com a palavra-passe', tentativas: ['failed', 'failed', 'failed'], erro: 'Error: MARCA-C3-MISTO-REAL' },
    { ficheiro: 'campanhas.spec.ts', titulo: 'só em produção', tentativas: ['skipped'] },
  ]));
  assert.notEqual(r.rc, 0, 'a falha real do misto passou como verde');
  const c = k.criacoes(gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(sobre(c[0], 'alertas.spec.ts', 'mostra o alerta'), c[0].titulo);
  assert.ok(!c.some((x) => x.titulo.includes('entra com a palavra-passe')), 'abriu issue flaky para a falha real');
});

test('C3 relatório vazio: ≠ 0 (sem prova de que correu um teste) e nenhuma issue', () => {
  controlo();
  const gh = k.ghFalso();
  const r = corre(gh, { config: {}, suites: [], errors: [], stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0 } });
  assert.notEqual(r.rc, 0, 'relatório vazio deu verde');
  assert.deepEqual(k.criacoes(gh), []);
});

test('C3 relatório corrompido (JSON cortado a meio): ≠ 0 e nenhuma issue', () => {
  controlo();
  const gh = k.ghFalso();
  const bruto = JSON.stringify(k.relatorioPlaywright([{ ficheiro: 'alertas.spec.ts', titulo: 'mostra o alerta', tentativas: ['failed', 'passed'] }]));
  const r = corre(gh, null, { bruto: bruto.slice(0, Math.floor(bruto.length / 2)) });
  assert.notEqual(r.rc, 0, 'relatório corrompido deu verde');
  assert.deepEqual(k.criacoes(gh), []);
});

test('C3 relatório que não existe (o Playwright morreu antes de o escrever): ≠ 0', () => {
  controlo();
  const gh = k.ghFalso();
  const r = corre(gh, null, { semFicheiro: true });
  assert.notEqual(r.rc, 0, 'sem relatório deu verde');
  assert.deepEqual(k.criacoes(gh), []);
});

test('C3 chave = ficheiro + título: o mesmo título em dois ficheiros dá duas issues', () => {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'campanhas.spec.ts', titulo: 'carrega sem erros', tentativas: ['failed', 'passed'] },
    { ficheiro: 'alertas.spec.ts', titulo: 'carrega sem erros', tentativas: ['failed', 'passed'] },
  ]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  const c = k.criacoes(gh);
  assert.equal(c.length, 2, JSON.stringify(c));
  assert.ok(c.some((x) => sobre(x, 'campanhas.spec.ts', 'carrega sem erros')) && c.some((x) => sobre(x, 'alertas.spec.ts', 'carrega sem erros')));
});

test('C3 sem duplicar na mesma corrida: o mesmo teste flaky em desktop e mobile dá uma issue', () => {
  exige();
  const gh = k.ghFalso(); // o gh falso não mostra as issues criadas nesta corrida (como a pesquisa do GitHub, que tem atraso): o agrupamento é do script
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'campanhas.spec.ts', titulo: 'mostra a lista', projeto: 'desktop', tentativas: ['failed', 'passed'] },
    { ficheiro: 'campanhas.spec.ts', titulo: 'mostra a lista', projeto: 'mobile', tentativas: ['timedOut', 'passed'] },
  ]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.equal(k.criacoes(gh).filter((x) => sobre(x, 'campanhas.spec.ts', 'mostra a lista')).length, 1, JSON.stringify(k.criacoes(gh)));
});

test('C3 test.fail() que falha como esperado não é falha nem flaky', () => {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'bugs.spec.ts', titulo: 'bug conhecido continua', esperado: 'failed', tentativas: ['failed'] },
    { ficheiro: 'inicio.spec.ts', titulo: 'abre o início', tentativas: ['passed'] },
  ]));
  assert.equal(r.rc, 0, `uma falha esperada (test.fail) virou falha: ${r.saida.slice(-1500)}`);
  assert.deepEqual(k.criacoes(gh), []);
});

test('C3 tempo esgotado e depois passou: é flaky', () => {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'chat.spec.ts', titulo: 'responde', tentativas: ['timedOut', 'passed'], erro: 'Test timeout of 30000ms exceeded.' }]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.equal(k.criacoes(gh).length, 1);
});

test('C3 chave exata: uma issue de «entra no painel» não serve ao teste «entra»', () => {
  exige();
  const gh = k.ghFalso({ existentes: [{ number: 80, title: k.TITULO_ISSUE('login.spec.ts', 'entra no painel'), body: 'x' }] });
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'login.spec.ts', titulo: 'entra', tentativas: ['failed', 'passed'] }]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.ok(!k.atualizacoes(gh).some((x) => x.numero === '80'), 'casou por substring com a issue de outro teste');
  assert.equal(k.criacoes(gh).length, 1, 'o flaky «entra» ficou sem issue');
});

test('C3 chave com o ficheiro: a issue do mesmo título noutro ficheiro não serve', () => {
  exige();
  const gh = k.ghFalso({ existentes: [{ number: 81, title: k.TITULO_ISSUE('a.spec.ts', 'abre'), body: 'x' }] });
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'b.spec.ts', titulo: 'abre', tentativas: ['failed', 'passed'] }]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.ok(!k.atualizacoes(gh).some((x) => x.numero === '81'), 'atualizou a issue de outro ficheiro');
  assert.equal(k.criacoes(gh).length, 1);
});

test('C3 flaky com issue FECHADA da mesma chave: reabre-a e comenta com o log, nunca cria outra', () => {
  exige();
  const gh = k.ghFalso({ existentes: [{ number: 82, title: k.TITULO_ISSUE('alertas.spec.ts', 'mostra o alerta'), body: 'antiga', state: 'CLOSED' }] });
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'alertas.spec.ts', titulo: 'mostra o alerta', tentativas: ['failed', 'passed'], erro: 'Error: MARCA-C3-FECHADA' }]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.deepEqual(k.criacoes(gh), [], 'criou uma segunda issue em vez de reabrir a fechada');
  assert.ok(k.reaberturas(gh).includes('82'), `a #82 não foi reaberta: ${JSON.stringify(gh.chamadas().map((x) => x.args.slice(0, 3)))}`);
  assert.ok(k.atualizacoes(gh).some((x) => x.numero === '82' && /MARCA-C3-FECHADA/.test(x.corpo)), 'a #82 reaberta não recebeu o comentário com o log');
});

test('C3 chave com o caminho completo dos describe', () => {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'campanhas.spec.ts', describe: ['Campanhas', 'lista'], titulo: 'mostra', tentativas: ['failed', 'passed'] }]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  const c = k.criacoes(gh);
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].titulo.includes('campanhas.spec.ts') && c[0].titulo.includes('Campanhas › lista › mostra'), `o título não leva ficheiro + describe › … › teste: ${c[0].titulo}`);
});

test('C3 o mesmo título em dois describe do mesmo ficheiro dá duas issues', () => {
  exige();
  const gh = k.ghFalso();
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'campanhas.spec.ts', describe: ['Lista'], titulo: 'carrega', tentativas: ['failed', 'passed'] },
    { ficheiro: 'campanhas.spec.ts', describe: ['Detalhe'], titulo: 'carrega', tentativas: ['failed', 'passed'] },
  ]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  const c = k.criacoes(gh);
  assert.equal(c.length, 2, JSON.stringify(c));
  assert.ok(c.some((x) => x.titulo.includes('Lista › carrega')) && c.some((x) => x.titulo.includes('Detalhe › carrega')));
});

test('C3 issue aberta com o caminho completo: atualiza; a de título curto (sem describe) não serve', () => {
  exige();
  const gh = k.ghFalso({ existentes: [
    { number: 83, title: k.TITULO_ISSUE('campanhas.spec.ts', 'Campanhas › lista › mostra'), body: 'x' },
    { number: 84, title: k.TITULO_ISSUE('campanhas.spec.ts', 'mostra'), body: 'outro teste, fora de describe' },
  ] });
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'campanhas.spec.ts', describe: ['Campanhas', 'lista'], titulo: 'mostra', tentativas: ['failed', 'passed'], erro: 'Error: MARCA-C3-DESCRIBE' }]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.deepEqual(k.criacoes(gh), [], 'duplicou a issue do caminho completo');
  const a = k.atualizacoes(gh);
  assert.ok(a.some((x) => x.numero === '83' && /MARCA-C3-DESCRIBE/.test(x.corpo)), JSON.stringify(a));
  assert.ok(!a.some((x) => x.numero === '84'), 'atualizou a issue de outro teste (só o título final)');
});

test('C3 segredos no log nunca vão para a issue (corpo e título)', () => {
  exige();
  const gh = k.ghFalso();
  const erro = `Error: pedido recusado\n${k.SEGREDOS.map((s, i) => `token${i}=${s}`).join('\n')}\nAuthorization: Bearer ${k.SEGREDOS[1]}`;
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'conexoes.spec.ts', titulo: 'liga a conta', tentativas: ['failed', 'passed'], erro, stdout: k.SEGREDOS.join(' ') }]));
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  const c = k.criacoes(gh);
  assert.equal(c.length, 1);
  for (const s of k.SEGREDOS) {
    assert.ok(!c[0].corpo.includes(s) && !c[0].titulo.includes(s), `o segredo ${s.slice(0, 8)}… foi para a issue`);
    assert.ok(!r.saida.includes(s), `o segredo ${s.slice(0, 8)}… apareceu na saída do script`);
  }
});

test('C3 título do teste com metacaracteres de shell: nenhum comando corre', () => {
  exige();
  const gh = k.ghFalso();
  const canario = k.join(k.pasta('canario'), 'PWNED.txt');
  const titulo = `abre "x" & echo PWNED> "${canario}" & $(echo PWNED> "${canario}") \`echo PWNED> "${canario}"\` | echo PWNED> "${canario}"`;
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'x.spec.ts', titulo, tentativas: ['failed', 'passed'] }]));
  assert.ok(!k.existsSync(canario), 'o título do teste correu como comando (injeção)');
  assert.equal(r.rc, 0, r.saida.slice(-1500));
  assert.equal(k.criacoes(gh).length, 1, JSON.stringify(gh.chamadas()));
});

test('C3 gh a falhar nunca esconde uma falha real', () => {
  controlo();
  const gh = k.ghFalso({ falhar: '*' });
  const r = corre(gh, k.relatorioPlaywright([
    { ficheiro: 'alertas.spec.ts', titulo: 'mostra o alerta', tentativas: ['failed', 'passed'] },
    { ficheiro: 'login.spec.ts', titulo: 'entra com a palavra-passe', tentativas: ['failed', 'failed', 'failed'] },
  ]));
  assert.notEqual(r.rc, 0, 'com o gh em baixo a falha real passou como verde');
});

test('C3 gh a falhar não perde o flaky em silêncio (sai ≠ 0 ou nomeia o teste)', () => {
  exige();
  const gh = k.ghFalso({ falhar: ['issue create', 'issue comment', 'issue edit', 'api'] });
  const r = corre(gh, k.relatorioPlaywright([{ ficheiro: 'alertas.spec.ts', titulo: 'mostra o alerta', tentativas: ['failed', 'passed'] }]));
  assert.ok(r.rc !== 0 || (r.saida.includes('mostra o alerta') && /gh|issue/i.test(r.saida)), `o flaky perdeu-se sem aviso: saída ${r.rc}\n${r.saida.slice(-800)}`);
});

