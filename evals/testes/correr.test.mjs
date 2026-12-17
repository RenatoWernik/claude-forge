// Testes do evals/correr.mjs (P25, critério 2): evals de roteamento (pedido → skill ou papel certo) com ratchet contra
// evals/linha-de-base.json, e o modo com modelo atrás do teto de custo do perfil do responsável. Raiz de fixture por teste
// (skills/, modelos/.claude/agents/, observatorio/, evals/casos.json, evals/linha-de-base.json) e o Claude Code falso, cujo
// registo é o oráculo das chamadas pagas: 0 linhas = nenhuma chamada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORRER = fileURLToPath(new URL('../correr.mjs', import.meta.url));
const FALSO = fileURLToPath(new URL('./apoio/claude-falso.mjs', import.meta.url));

const ALVOS = {
  'skills/instalar/SKILL.md': ['instalar', 'Instala a ferramenta num projeto novo, vazio, do zero.'],
  'modelos/.claude/agents/revisor.md': ['revisor', 'Revê o código de um pedido de alteração e aponta erros de segurança.'],
  'observatorio/vigia.md': ['vigia', 'Vigia as corridas da integração contínua e regista métricas de tempo.'],
};
const caso = (id, pedido, espera) => ({ id, pedido, espera });
const neg = (id, pedido, nao, dono) => ({ id, pedido, nao, dono });
const CASOS = [
  caso('i1', 'instala a ferramenta neste projeto novo', 'instalar'),
  caso('i2', 'quero começar do zero num projeto vazio', 'instalar'),
  caso('i3', 'instalar no projeto', 'instalar'),
  neg('i4', 'revê o código deste pedido', 'instalar', 'revisor'),
  neg('i5', 'regista as métricas de tempo da integração', 'instalar', 'vigia'),
  caso('r1', 'revê este código', 'revisor'),
  caso('r2', 'há erros de segurança neste pedido de alteração?', 'revisor'),
  caso('r3', 'faz a revisão do código', 'revisor'),
  neg('r4', 'instala a ferramenta num projeto vazio', 'revisor', 'instalar'),
  neg('r5', 'vigia as corridas', 'revisor', 'vigia'),
  caso('v1', 'vigia as corridas da integração contínua', 'vigia'),
  caso('v2', 'regista as métricas de tempo', 'vigia'),
  caso('v3', 'quanto tempo levam as corridas?', 'vigia'),
  neg('v4', 'revê o código', 'vigia', 'revisor'),
  neg('v5', 'instala do zero', 'vigia', 'instalar'),
];

function raiz({ alvos = ALVOS, casos = CASOS, linha = null, perfil = null } = {}) {
  const r = mkdtempSync(join(tmpdir(), 'fv2-evals-'));
  for (const [f, [nome, descricao]] of Object.entries(alvos)) {
    mkdirSync(join(r, f, '..'), { recursive: true });
    writeFileSync(join(r, f), `---\nname: ${nome}\ndescription: ${descricao}\nmodel: {{config:modelos.x}}\n---\n\nCorpo que não conta.\n`);
  }
  mkdirSync(join(r, 'evals'), { recursive: true });
  writeFileSync(join(r, 'evals', 'casos.json'), JSON.stringify({ versao: 1, casos }, null, 2));
  if (linha) writeFileSync(join(r, 'evals', 'linha-de-base.json'), JSON.stringify(linha, null, 2));
  if (perfil) writeFileSync(join(r, 'responsavel.json'), JSON.stringify(perfil));
  return r;
}

function corre(r, args, envExtra = {}) {
  const log = join(r, 'chamadas.jsonl');
  const env = { ...process.env, FORGE_CLAUDE: JSON.stringify([process.execPath, FALSO]), FALSO_LOG: log, HOME: r, USERPROFILE: r };
  delete env.CI; // a própria CI do Forge define-as: o teste escolhe-as
  delete env.GITHUB_ACTIONS;
  delete env.FORGE_RESPONSAVEL;
  if (existsSync(join(r, 'responsavel.json'))) env.FORGE_RESPONSAVEL = join(r, 'responsavel.json');
  Object.assign(env, envExtra);
  const x = spawnSync(process.execPath, [CORRER, '--raiz', r, ...args], { env, encoding: 'utf8', windowsHide: true });
  const chamadas = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { ...x, chamadas };
}
const linhaDe = (r) => JSON.parse(readFileSync(join(r, 'evals', 'linha-de-base.json'), 'utf8'));
const LINHA_CHEIA = { versao: 1, sem_modelo: { pontuacao: 100, certos: 15, total: 15 }, com_modelo: null };

test('sem modelo: cada pedido no 1.º lugar, os negativos com o dono à frente → 100 %, sai 0 e nenhuma chamada ao Claude Code', () => {
  const r = raiz({ linha: LINHA_CHEIA });
  try {
    const x = corre(r, ['--sem-modelo']);
    assert.equal(x.status, 0, x.stdout + x.stderr);
    assert.match(x.stdout, /^pontuação: 100% \(15\/15 casos certos\); linha de base: 100% \(15\)$/m);
    assert.match(x.stdout, /^PASSOU$/m);
    assert.equal(x.chamadas.length, 0);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('ratchet: uma descrição estragada baixa a pontuação abaixo da linha de base → sai 1', () => {
  const alvos = { ...ALVOS, 'observatorio/vigia.md': ['vigia', 'Instala revê vigia.'] };
  const r = raiz({ alvos, linha: LINHA_CHEIA });
  try {
    const x = corre(r, ['--sem-modelo']);
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stdout, /abaixo da linha de base/);
    assert.match(x.stdout, /^FALHOU$/m);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('ratchet: tirar casos certos (a percentagem igual, menos certos) também falha', () => {
  const casos = CASOS.filter((c) => !['i3', 'r3', 'v3'].includes(c.id));
  const r = raiz({ casos, linha: LINHA_CHEIA });
  try {
    const x = corre(r, ['--sem-modelo']);
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stdout, /casos certos desceram de 15 para 12/);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('--atualizar: a linha de base só sobe (sobe de 50 % para 100 %; depois, com a descrição estragada, recusa e o ficheiro fica)', () => {
  const r = raiz({ linha: { versao: 1, sem_modelo: { pontuacao: 50, certos: 7, total: 15 }, com_modelo: null } });
  try {
    const x = corre(r, ['--sem-modelo', '--atualizar']);
    assert.equal(x.status, 0, x.stdout + x.stderr);
    assert.deepEqual(linhaDe(r).sem_modelo, { pontuacao: 100, certos: 15, total: 15 });
    const antes = readFileSync(join(r, 'evals', 'linha-de-base.json'), 'utf8');
    writeFileSync(join(r, 'observatorio', 'vigia.md'), '---\nname: vigia\ndescription: Instala revê vigia.\n---\n');
    const y = corre(r, ['--sem-modelo', '--atualizar']);
    assert.equal(y.status, 1, y.stdout + y.stderr);
    assert.match(y.stdout, /a linha de base só sobe/);
    assert.equal(readFileSync(join(r, 'evals', 'linha-de-base.json'), 'utf8'), antes);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('sem linha de base: sai 1 a pedir o --atualizar (o ratchet precisa de um ponto de partida)', () => {
  const r = raiz();
  try {
    const x = corre(r, ['--sem-modelo']);
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stdout, /sem linha de base.*--atualizar/);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('cobertura: um alvo sem casos (3 positivos e 2 negativos no mínimo) e um caso para um alvo que não existe falham', () => {
  const alvos = { ...ALVOS, 'skills/novo/SKILL.md': ['novo', 'Uma skill nova sem casos.'] };
  const casos = [...CASOS, caso('x1', 'qualquer coisa', 'fantasma')];
  const r = raiz({ alvos, casos, linha: LINHA_CHEIA });
  try {
    const x = corre(r, ['--sem-modelo']);
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stdout, /novo: 0 positivos e 0 negativos \(mínimo 3 e 2\)/);
    assert.match(x.stdout, /x1: o alvo «fantasma» não existe/);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('um positivo fora dos 3 primeiros e um negativo no 1.º lugar são erros, mesmo acima da linha de base', () => {
  const casos = CASOS.map((c) => (c.id === 'i3' ? caso('i3', 'vigia as corridas da integração contínua', 'instalar') : c.id === 'v4' ? neg('v4', 'vigia as corridas', 'vigia', 'revisor') : c));
  const r = raiz({ casos, linha: { versao: 1, sem_modelo: { pontuacao: 0, certos: 0, total: 15 }, com_modelo: null } });
  try {
    const x = corre(r, ['--sem-modelo']);
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stdout, /✗ {2}i3: «instalar» sem nenhuma palavra em comum com o pedido/); // com 3 alvos, «fora dos 3 primeiros» = nota 0
    assert.match(x.stdout, /v4: «vigia» em 1\.º lugar num pedido que não é dele/);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('o repositório do Forge: os casos de evals/casos.json passam sem modelo contra a linha de base versionada', () => {
  const x = spawnSync(process.execPath, [CORRER, '--sem-modelo'], { encoding: 'utf8', windowsHide: true });
  assert.equal(x.status, 0, x.stdout + x.stderr);
  assert.match(x.stdout, /^PASSOU$/m);
});

// --- o modo com modelo: recusas (saída 2) SEM nenhuma chamada ---
const PERFIL = (usd) => ({ versao: 1, teto_de_prova: { usd_por_ticket: 0, usd_por_corrida_evals: usd } });
for (const [nome, opcoes, args, env, msg] of [
  ['sem --orcamento', { perfil: PERFIL(0.5) }, ['--com-modelo'], {}, /--orcamento/],
  ['--orcamento 0', { perfil: PERFIL(0.5) }, ['--com-modelo', '--orcamento', '0'], {}, /--orcamento/],
  ['--orcamento que não é número', { perfil: PERFIL(0.5) }, ['--com-modelo', '--orcamento', 'muito'], {}, /--orcamento/],
  ['o perfil neutro (teto 0)', {}, ['--com-modelo', '--orcamento', '0.5'], {}, /teto .*0 USD/],
  ['orçamento acima do teto do perfil', { perfil: PERFIL(0.5) }, ['--com-modelo', '--orcamento', '0.8'], {}, /acima do teto .*0\.5 USD/],
  ['teto do perfil acima de 1 USD: o máximo por corrida é 1', { perfil: PERFIL(5) }, ['--com-modelo', '--orcamento', '2'], {}, /acima do teto .*1 USD/],
  ['na CI (CI=true)', { perfil: PERFIL(0.5) }, ['--com-modelo', '--orcamento', '0.3'], { CI: 'true' }, /só à mão/],
  ['no GitHub Actions', { perfil: PERFIL(0.5) }, ['--com-modelo', '--orcamento', '0.3'], { GITHUB_ACTIONS: 'true' }, /só à mão/],
]) {
  test(`com modelo recusado (${nome}): sai 2 e o Claude Code nunca é chamado`, () => {
    const r = raiz({ linha: LINHA_CHEIA, ...opcoes });
    try {
      const x = corre(r, args, env);
      assert.equal(x.status, 2, x.stdout + x.stderr);
      assert.match(x.stderr, msg);
      assert.equal(x.chamadas.length, 0, 'uma chamada paga sem orçamento autorizado');
    } finally {
      rmSync(r, { recursive: true, force: true });
    }
  });
}

test('uso: sem modo, ou os dois modos, sai 2 sem chamar nada', () => {
  const r = raiz({ linha: LINHA_CHEIA, perfil: PERFIL(0.5) });
  try {
    for (const args of [[], ['--sem-modelo', '--com-modelo', '--orcamento', '0.3'], ['--sem-modelo', '--xpto']]) {
      const x = corre(r, args);
      assert.equal(x.status, 2, `${args.join(' ')}\n${x.stdout}${x.stderr}`);
      assert.equal(x.chamadas.length, 0);
    }
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('com modelo autorizado: UMA chamada, com --max-budget-usd igual ao orçamento e os pedidos pelo stdin; pontua as escolhas e mostra o custo', () => {
  const r = raiz({ linha: LINHA_CHEIA, perfil: PERFIL(0.5) });
  try {
    const escolhas = Object.fromEntries(CASOS.map((c) => [c.id, c.espera ?? c.dono]));
    escolhas.i1 = 'revisor'; // um positivo errado
    const x = corre(r, ['--com-modelo', '--orcamento', '0.3', '--modelo', 'haiku'], { FALSO_RESULTADO: `Aqui está:\n${JSON.stringify(escolhas)}`, FALSO_CUSTO: '0.02' });
    assert.equal(x.status, 0, x.stdout + x.stderr);
    assert.equal(x.chamadas.length, 1);
    const a = x.chamadas[0].args;
    assert.equal(a[a.indexOf('--max-budget-usd') + 1], '0.3');
    assert.equal(a[a.indexOf('--model') + 1], 'haiku');
    assert.ok(a.includes('-p') && a.includes('--output-format'));
    for (const c of CASOS) assert.ok(x.chamadas[0].stdin.includes(c.pedido), c.id);
    assert.match(x.stdout, /^pontuação: 93\.3% \(14\/15 casos certos\); sem linha de base com modelo$/m);
    assert.match(x.stdout, /^custo: 0\.02 USD \(orçamento 0\.3 USD\)$/m);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('F4: negativos exigem o dono. Inventado, terceiro alvo, nulo e ausente não pontuam', () => {
  const r = raiz({ linha: LINHA_CHEIA, perfil: PERFIL(0.5) });
  try {
    for (const incorreta of ['inexistente', 'vigia', null, undefined]) {
      const escolhas = Object.fromEntries(CASOS.map((c) => [c.id, c.espera ?? c.dono]));
      escolhas.i4 = incorreta;
      const x = corre(r, ['--com-modelo', '--orcamento', '0.3'], { FALSO_RESULTADO: JSON.stringify(escolhas) });
      assert.match(x.stdout, /14\/15 casos certos/);
      if (incorreta !== 'vigia') assert.equal(x.status, 1, x.stdout);
    }
  } finally { rmSync(r, { recursive: true, force: true }); }
});

test('com modelo: uma resposta sem o JSON das escolhas sai 1', () => {
  const r = raiz({ linha: LINHA_CHEIA, perfil: PERFIL(0.5) });
  try {
    const x = corre(r, ['--com-modelo', '--orcamento', '0.3'], { FALSO_RESULTADO: 'não sei' });
    assert.equal(x.status, 1, x.stdout + x.stderr);
    assert.match(x.stderr, /resposta do modelo sem o JSON das escolhas/);
    assert.equal(x.chamadas.length, 1);
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});
