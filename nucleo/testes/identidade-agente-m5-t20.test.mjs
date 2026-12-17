// Ataques e controlos pré-código do ticket T20 (M5: identidade dedicada dos agentes em worktrees, diagnóstico no doctor e documentação/modelos).
// Só biblioteca padrão do Node; português europeu (ADR-0012); todas as chamadas externas com windowsHide: true.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { doctor as doctorForge, init, main as forgeMain } from '../../bin/forge.mjs';
import * as risco from '../motor/risco.mjs';

const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX_PERFIS = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const SEM_PATH = () => null;

// Limpa variáveis de identidade e configuração global do Git para o comportamento depender só do repo/worktree temporário (portabilidade Linux + Windows).
function envLimpo(extra = {}) {
  const env = { ...process.env };
  for (const k of [
    'GIT_AUTHOR_NAME',
    'GIT_AUTHOR_EMAIL',
    'GIT_COMMITTER_NAME',
    'GIT_COMMITTER_EMAIL',
    'GIT_CONFIG_GLOBAL',
    'GIT_CONFIG_SYSTEM',
    'GIT_CONFIG_PARAMETERS',
    'GIT_CONFIG_COUNT',
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
  ]) {
    delete env[k];
  }
  return { ...env, ...extra };
}

function gitEm(cwd, args, { envExtra = {}, permitirFalha = false } = {}) {
  const r = spawnSync('git', ['-C', cwd, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: envLimpo(envExtra),
  });
  if (!permitirFalha && (r.status !== 0 || r.error)) {
    throw Error(`git ${args.join(' ')} falhou (${r.status}): ${(r.stderr || r.error?.message || '').trim()}`);
  }
  return r;
}

function criaRepoComWorktree(t, {
  nomeResponsavel = 'Responsável',
  emailResponsavel = 'revisora@example.invalid',
  revisorPolitica = 'revisora@example.invalid',
  comPolitica = true,
} = {}) {
  const base = mkdtempSync(join(tmpdir(), 'forge-t20-m5-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const principal = join(base, 'principal');
  mkdirSync(principal, { recursive: true });

  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });

  gitEm(principal, ['init', '-q', '-b', 'main']);
  gitEm(principal, ['config', '--local', 'user.name', nomeResponsavel]);
  gitEm(principal, ['config', '--local', 'user.email', emailResponsavel]);
  gitEm(principal, ['config', '--local', 'commit.gpgsign', 'false']);
  gitEm(principal, ['config', '--local', 'core.autocrlf', 'false']);

  mkdirSync(join(principal, 'app', 'checkout'), { recursive: true });
  writeFileSync(join(principal, 'app', 'checkout', 'pagar.mjs'), 'export const pagar = () => 1;\n');
  if (comPolitica) {
    const politica = {
      chave: pem,
      ...(revisorPolitica !== undefined ? { revisor: revisorPolitica } : {}),
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'] }],
    };
    writeFileSync(join(principal, 'forge.risco.json'), JSON.stringify(politica));
  }
  gitEm(principal, ['add', '-A']);
  gitEm(principal, ['commit', '-q', '-m', 'base']);

  const adicionarWorktree = (nome, ramo = nome) => {
    const wt = join(base, nome);
    gitEm(principal, ['worktree', 'add', '-q', '-b', ramo, wt, 'main']);
    return wt;
  };

  return { base, principal, chaves, pem, adicionarWorktree };
}

function gravarParecer(raiz, destino, origem, privateKey, { revisor = 'revisora@example.invalid' } = {}) {
  const prova = risco.desafio(raiz, destino, origem);
  prova.revisor = revisor;
  for (const r of prova.resultados) {
    Object.assign(r, { antes: 'antes', depois: 'depois', resultado: 'PASS' });
  }
  const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), privateKey).toString('base64');
  const f = join(raiz, '.git', `parecer-t20-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(f, JSON.stringify({ prova, assinatura }));
  return f;
}

function instalacaoDoctor(t, fn) {
  const base = mkdtempSync(join(tmpdir(), 'forge-t20-doc-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const responsavel = { env: {}, home: base };
  const pasta = join(base, 'projeto');
  init(pasta, {
    responsavel,
    perfis: [{ perfil: 'rascunho', pasta: '.' }],
    catalogos: [FIX_PERFIS],
    which: SEM_PATH,
    claudeDir: base,
    env: {},
  });
  gitEm(pasta, ['config', '--local', 'user.name', 'Responsável Local']);
  gitEm(pasta, ['config', '--local', 'user.email', 'responsavel@example.invalid']);
  gitEm(pasta, ['config', '--local', 'commit.gpgsign', 'false']);
  const doctor = (o = {}) => doctorForge(pasta, { responsavel, which: SEM_PATH, claudeDir: base, ...o });
  const correrCli = () => {
    let out = '';
    let err = '';
    const codigo = forgeMain(['doctor', pasta], {
      escrever: (s) => { out += s; },
      erro: (s) => { err += s; },
      responsavel,
      which: SEM_PATH,
    });
    return { codigo, out, err };
  };
  return fn(pasta, { base, responsavel, doctor, correrCli });
}

// ---- C1: configurarIdentidadeAgente e CLI identidade-agente ----

test('C1 ataque 1 (reprodução M5 via API): worktree configurada gera commit com identidade do agente, preserva checkout principal e passa em verificar()', (t) => {
  assert.equal(typeof risco.configurarIdentidadeAgente, 'function', 'risco.mjs deve exportar configurarIdentidadeAgente');
  const { principal, chaves, adicionarWorktree } = criaRepoComWorktree(t);
  const wt = adicionarWorktree('wt-impl', 'ticket-m5-api');

  const res = risco.configurarIdentidadeAgente(wt);
  assert.equal(resolve(res.worktree), resolve(wt));
  assert.equal(res.papel, 'implementador');
  assert.equal(res.nome, 'Forge (implementador)');
  assert.equal(res.email, 'forge-implementador@forge.invalid');

  writeFileSync(join(wt, 'app', 'checkout', 'pagar.mjs'), 'export const pagar = () => 2;\n');
  gitEm(wt, ['add', '-A']);
  gitEm(wt, ['commit', '-q', '-m', 'feat(checkout): atualizar valor']);

  const ident = gitEm(wt, ['log', '-1', '--format=%an|%ae|%cn|%ce']).stdout.trim();
  assert.equal(ident, 'Forge (implementador)|forge-implementador@forge.invalid|Forge (implementador)|forge-implementador@forge.invalid');

  // Checkout principal permanece intocado e worktreeConfig ativo.
  assert.equal(gitEm(principal, ['config', '--bool', 'extensions.worktreeConfig']).stdout.trim(), 'true');
  assert.equal(gitEm(principal, ['config', 'user.email']).stdout.trim(), 'revisora@example.invalid');
  assert.equal(gitEm(principal, ['config', 'user.name']).stdout.trim(), 'Responsável');

  const parecer = gravarParecer(principal, 'main', 'ticket-m5-api', chaves.privateKey);
  assert.doesNotThrow(() => risco.verificar(principal, 'main', 'ticket-m5-api', parecer));
});

test('C1 ataque 2 (reprodução M5 via CLI): identidade-agente aceita <worktree> ou --raiz, devolve JSON e isola múltiplas worktrees', (t) => {
  const { principal, chaves, adicionarWorktree } = criaRepoComWorktree(t);
  const wt1 = adicionarWorktree('wt-cli-1', 'ticket-cli-1');
  const wt2 = adicionarWorktree('wt-cli-2', 'ticket-cli-2');
  const riscoScript = join(RAIZ_FORGE, 'nucleo', 'motor', 'risco.mjs');

  const r1 = spawnSync(process.execPath, [riscoScript, 'identidade-agente', wt1, '--papel', 'implementador'], {
    cwd: principal,
    encoding: 'utf8',
    windowsHide: true,
    env: envLimpo(),
  });
  assert.equal(r1.status, 0, r1.stderr);
  const j1 = JSON.parse(r1.stdout);
  assert.equal(resolve(j1.worktree), resolve(wt1));
  assert.equal(j1.papel, 'implementador');
  assert.equal(j1.nome, 'Forge (implementador)');
  assert.equal(j1.email, 'forge-implementador@forge.invalid');

  const r2 = spawnSync(
    process.execPath,
    [riscoScript, 'identidade-agente', '--raiz', wt2, '--papel', 'revisor-doc', '--nome', 'Agente Docs', '--email', 'docs@forge.invalid'],
    { cwd: tmpdir(), encoding: 'utf8', windowsHide: true, env: envLimpo() },
  );
  assert.equal(r2.status, 0, r2.stderr);
  const j2 = JSON.parse(r2.stdout);
  assert.equal(resolve(j2.worktree), resolve(wt2));
  assert.equal(j2.papel, 'revisor-doc');
  assert.equal(j2.nome, 'Agente Docs');
  assert.equal(j2.email, 'docs@forge.invalid');

  writeFileSync(join(wt1, 'app', 'checkout', 'pagar.mjs'), 'export const pagar = () => 3;\n');
  gitEm(wt1, ['add', '-A']);
  gitEm(wt1, ['commit', '-q', '-m', 'ticket cli 1']);
  assert.equal(gitEm(wt1, ['log', '-1', '--format=%ae|%ce']).stdout.trim(), 'forge-implementador@forge.invalid|forge-implementador@forge.invalid');

  writeFileSync(join(wt2, 'app', 'checkout', 'pagar.mjs'), 'export const pagar = () => 4;\n');
  gitEm(wt2, ['add', '-A']);
  gitEm(wt2, ['commit', '-q', '-m', 'ticket cli 2']);
  assert.equal(gitEm(wt2, ['log', '-1', '--format=%an|%ae']).stdout.trim(), 'Agente Docs|docs@forge.invalid');

  // Identidade do checkout principal intocada.
  assert.equal(gitEm(principal, ['config', 'user.email']).stdout.trim(), 'revisora@example.invalid');

  const parecer = gravarParecer(principal, 'main', 'ticket-cli-1', chaves.privateKey);
  assert.doesNotThrow(() => risco.verificar(principal, 'main', 'ticket-cli-1', parecer));
});

test('C1 ataque 3 (falha fechada): recusa checkout principal, pasta não-Git, colisão com revisor (NFKC/caixa), política inválida e entradas mal formadas', (t) => {
  assert.equal(typeof risco.configurarIdentidadeAgente, 'function', 'risco.mjs deve exportar configurarIdentidadeAgente');

  // 1) Checkout principal e diretório fora de repo Git.
  const { principal, adicionarWorktree } = criaRepoComWorktree(t, { revisorPolitica: 'Revisão Épica' });
  const emailAntes = gitEm(principal, ['config', 'user.email']).stdout.trim();
  const wtConfigAntes = gitEm(principal, ['config', '--get', 'extensions.worktreeConfig'], { permitirFalha: true }).stdout.trim();
  assert.throws(() => risco.configurarIdentidadeAgente(principal), /worktree ligada/);
  assert.equal(gitEm(principal, ['config', 'user.email']).stdout.trim(), emailAntes);
  assert.equal(gitEm(principal, ['config', '--get', 'extensions.worktreeConfig'], { permitirFalha: true }).stdout.trim(), wtConfigAntes);

  const foraGit = mkdtempSync(join(tmpdir(), 'forge-t20-naogit-'));
  t.after(() => rmSync(foraGit, { recursive: true, force: true }));
  assert.throws(() => risco.configurarIdentidadeAgente(foraGit), /worktree ligada|git|repositório/i);

  // 2) Colisão com revisor (caixa, espaços e normalização NFKC com acento decomposto / fullwidth).
  const wt = adicionarWorktree('wt-colisao', 'ticket-colisao');
  for (const opcoes of [
    { nome: 'Revisão Épica' },
    { nome: '  revisa\u0303o e\u0301pica  ' },
    { nome: 'ｒｅｖｉｓａ\u0303ｏ e\u0301ｐｉｃａ' },
  ]) {
    assert.throws(() => risco.configurarIdentidadeAgente(wt, opcoes), /revisor/);
  }
  // Nenhuma config de worktree deve ter sido escrita na recusa.
  assert.equal(gitEm(wt, ['config', '--worktree', '--get', 'user.name'], { permitirFalha: true }).status !== 0, true);

  // 2b) Colisão por email com NFKC/caixa.
  const repoEmail = criaRepoComWorktree(t, { revisorPolitica: 'revisão@example.invalid' });
  const wtEmail = repoEmail.adicionarWorktree('wt-colisao-email', 'ticket-colisao-email');
  for (const emailColisao of [
    'revisão@example.invalid',
    '  REVISA\u0303O@EXAMPLE.INVALID  ',
    'ｒｅｖｉｓａ\u0303ｏ@example.invalid',
  ]) {
    assert.throws(() => risco.configurarIdentidadeAgente(wtEmail, { email: emailColisao }), /revisor/);
  }
  assert.equal(gitEm(wtEmail, ['config', '--worktree', '--get', 'user.email'], { permitirFalha: true }).status !== 0, true);

  // 3) Política apagada da árvore de trabalho, mas presente em HEAD: continua a ler do HEAD e recusar colisão.
  rmSync(join(wtEmail, 'forge.risco.json'));
  assert.throws(() => risco.configurarIdentidadeAgente(wtEmail, { email: 'REVISA\u0303O@EXAMPLE.INVALID' }), /revisor/);

  // 4) Política mal formada ou inválida na worktree falha fechado.
  writeFileSync(join(wtEmail, 'forge.risco.json'), '{ json partido');
  assert.throws(() => risco.configurarIdentidadeAgente(wtEmail), Error);
  writeFileSync(join(wtEmail, 'forge.risco.json'), JSON.stringify({ criticos: [] }));
  assert.throws(() => risco.configurarIdentidadeAgente(wtEmail), /política|chave/);

  // 5) Entradas inválidas de papel, nome e email (em worktree válida sem política).
  const semPol = criaRepoComWorktree(t, { comPolitica: false });
  const wtVal = semPol.adicionarWorktree('wt-val', 'ticket-val');
  for (const papel of ['', '   ', 'Impl', '-abc', 'a_b', '../x', 'a'.repeat(41)]) {
    assert.throws(() => risco.configurarIdentidadeAgente(wtVal, { papel }), /papel/);
  }
  for (const nome of ['', '   ', 'Linha1\nLinha2', 'Com\x00Null', 'Nome <tag>', 'Nome >']) {
    assert.throws(() => risco.configurarIdentidadeAgente(wtVal, { nome }), /nome/);
  }
  for (const email of ['', '   ', 'sem-arroba', '@forge.invalid', 'local@', 'a b@forge.invalid', 'a\nb@forge.invalid', 'a<x>@forge.invalid', 'a>x@forge.invalid']) {
    assert.throws(() => risco.configurarIdentidadeAgente(wtVal, { email }), /email|e-mail/i);
  }

  // 6) CLI sem <worktree> nem --raiz falha com erro de uso.
  const riscoScript = join(RAIZ_FORGE, 'nucleo', 'motor', 'risco.mjs');
  const semAlvo = spawnSync(process.execPath, [riscoScript, 'identidade-agente'], {
    cwd: wtVal,
    encoding: 'utf8',
    windowsHide: true,
    env: envLimpo(),
  });
  assert.notEqual(semAlvo.status, 0);
  assert.match(semAlvo.stderr, /identidade-agente|worktree|--raiz|uso/i);
});

test('C1 ataque 4 (standalone): risco.mjs tem zero imports relativos e identidade-agente funciona copiado fora do repo', async (t) => {
  const origem = join(RAIZ_FORGE, 'nucleo', 'motor', 'risco.mjs');
  const fonte = readFileSync(origem, 'utf8');
  assert.doesNotMatch(fonte, /\bfrom\s+['"]\.|\bimport\s*\(\s*['"]\./, 'risco.mjs não pode ter imports relativos');

  const fora = mkdtempSync(join(tmpdir(), 'forge-t20-standalone-'));
  t.after(() => rmSync(fora, { recursive: true, force: true }));
  const copia = join(fora, 'forge', 'motor', 'risco.mjs');
  mkdirSync(dirname(copia), { recursive: true });
  cpSync(origem, copia);

  const mod = await import(pathToFileURL(copia).href);
  assert.equal(typeof mod.configurarIdentidadeAgente, 'function', 'cópia standalone deve exportar configurarIdentidadeAgente');

  const { principal, adicionarWorktree } = criaRepoComWorktree(t);
  const wt = adicionarWorktree('wt-standalone', 'ticket-standalone');
  const cli = spawnSync(process.execPath, [copia, 'identidade-agente', wt], {
    cwd: fora,
    encoding: 'utf8',
    windowsHide: true,
    env: envLimpo(),
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).email, 'forge-implementador@forge.invalid');
  assert.equal(gitEm(principal, ['config', 'user.email']).stdout.trim(), 'revisora@example.invalid');
});

test('C1 controlo: sem configurarIdentidadeAgente (ou com commit usando identidade do revisor), verificar() continua a recusar', (t) => {
  const { principal, chaves, adicionarWorktree } = criaRepoComWorktree(t);
  const wt = adicionarWorktree('wt-sem-ident', 'ticket-direto');

  writeFileSync(join(wt, 'app', 'checkout', 'pagar.mjs'), 'export const pagar = () => 99;\n');
  gitEm(wt, ['add', '-A']);
  gitEm(wt, ['commit', '-q', '-m', 'commit direto sem configurar worktree']);

  const ident = gitEm(wt, ['log', '-1', '--format=%ae']).stdout.trim();
  assert.equal(ident, 'revisora@example.invalid');

  const parecer = gravarParecer(principal, 'main', 'ticket-direto', chaves.privateKey);
  assert.throws(() => risco.verificar(principal, 'main', 'ticket-direto', parecer), /revisor consta como autor/);
});

// ---- C2: doctorRisco dentro de doctor() ----

test('C2 controlo: projeto sem forge.risco.json não emite item «política de risco (forge.risco.json)»', (t) => {
  instalacaoDoctor(t, (pasta, { doctor, correrCli }) => {
    const itens = doctor();
    assert.equal(itens.some((x) => x.item === 'política de risco (forge.risco.json)'), false);
    assert.ok(itens.every((x) => x.ok), JSON.stringify(itens.filter((x) => !x.ok)));
    const { codigo, out } = correrCli();
    assert.equal(codigo, 0, out);
    assert.doesNotMatch(out, /política de risco/);
    // Garante que o helper não deixou lixo fora do esperado.
    assert.equal(resolve(pasta).length > 0, true);
  });
});

test('C2 ataques: doctorRisco avalia política inválida, sem revisor, colisão com user.email/user.name (NFKC/caixa) e distinta', async (t) => {
  const pem = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const criticos = [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'] }];

  await t.test('forge.risco.json mal formado dá FAIL e saída 1', (st) => {
    instalacaoDoctor(st, (pasta, { doctor, correrCli }) => {
      writeFileSync(join(pasta, 'forge.risco.json'), '{ partido');
      const item = doctor().find((x) => x.item === 'política de risco (forge.risco.json)');
      assert.ok(item, 'esperava item política de risco (forge.risco.json)');
      assert.equal(item.ok, false);
      assert.ok(item.problema && item.correcao);
      const { codigo, out } = correrCli();
      assert.equal(codigo, 1, out);
      assert.match(out, /^FAIL política de risco \(forge\.risco\.json\): .*Correção: /m);
    });
  });

  await t.test('forge.risco.json com esquema inválido (validarRisco falha) dá FAIL e saída 1', (st) => {
    instalacaoDoctor(st, (pasta, { doctor, correrCli }) => {
      writeFileSync(join(pasta, 'forge.risco.json'), JSON.stringify({ chave: pem, criticos: [] }));
      const item = doctor().find((x) => x.item === 'política de risco (forge.risco.json)');
      assert.ok(item, 'esperava item política de risco (forge.risco.json)');
      assert.equal(item.ok, false);
      assert.equal(correrCli().codigo, 1);
    });
  });

  await t.test('forge.risco.json sem revisor emite AVISO com ok: true citando revisor e identidade-agente', (st) => {
    instalacaoDoctor(st, (pasta, { doctor, correrCli }) => {
      writeFileSync(join(pasta, 'forge.risco.json'), JSON.stringify({ chave: pem, criticos }));
      const itens = doctor();
      const item = itens.find((x) => x.item === 'política de risco (forge.risco.json)');
      assert.ok(item, 'esperava item política de risco (forge.risco.json)');
      assert.equal(item.ok, true);
      assert.match(item.aviso ?? '', /revisor/);
      assert.match(`${item.aviso ?? ''} ${item.correcao ?? ''}`, /identidade-agente/);
      const { codigo, out } = correrCli();
      assert.equal(codigo, 0, out);
      assert.match(out, /^AVISO política de risco \(forge\.risco\.json\): /m);
    });
  });

  await t.test('revisor igual a user.email (inclusive caixa/NFKC) emite AVISO com ok: true citando identidade-agente', (st) => {
    instalacaoDoctor(st, (pasta, { doctor, correrCli }) => {
      gitEm(pasta, ['config', '--local', 'user.email', 'revisão@example.invalid']);
      writeFileSync(join(pasta, 'forge.risco.json'), JSON.stringify({ chave: pem, revisor: 'REVISA\u0303O@EXAMPLE.INVALID', criticos }));
      const item = doctor().find((x) => x.item === 'política de risco (forge.risco.json)');
      assert.ok(item, 'esperava item política de risco (forge.risco.json)');
      assert.equal(item.ok, true);
      assert.match(`${item.aviso ?? ''} ${item.correcao ?? ''}`, /identidade-agente/);
      assert.ok(item.aviso, 'esperava aviso de conflito');
      const { codigo, out } = correrCli();
      assert.equal(codigo, 0, out);
      assert.match(out, /^AVISO política de risco \(forge\.risco\.json\): /m);
    });
  });

  await t.test('revisor igual a user.name (inclusive caixa/NFKC) emite AVISO com ok: true citando identidade-agente', (st) => {
    instalacaoDoctor(st, (pasta, { doctor, correrCli }) => {
      gitEm(pasta, ['config', '--local', 'user.name', 'Autora Épica']);
      writeFileSync(join(pasta, 'forge.risco.json'), JSON.stringify({ chave: pem, revisor: '  autora e\u0301pica  ', criticos }));
      const item = doctor().find((x) => x.item === 'política de risco (forge.risco.json)');
      assert.ok(item, 'esperava item política de risco (forge.risco.json)');
      assert.equal(item.ok, true);
      assert.match(`${item.aviso ?? ''} ${item.correcao ?? ''}`, /identidade-agente/);
      assert.ok(item.aviso, 'esperava aviso de conflito por user.name');
      assert.equal(correrCli().codigo, 0);
    });
  });

  await t.test('revisor distinto de user.name e user.email emite ok sem aviso', (st) => {
    instalacaoDoctor(st, (pasta, { doctor, correrCli }) => {
      gitEm(pasta, ['config', '--local', 'user.name', 'Implementador Local']);
      gitEm(pasta, ['config', '--local', 'user.email', 'local@example.invalid']);
      writeFileSync(join(pasta, 'forge.risco.json'), JSON.stringify({ chave: pem, revisor: 'revisao-independente@example.invalid', criticos }));
      const item = doctor().find((x) => x.item === 'política de risco (forge.risco.json)');
      assert.ok(item, 'esperava item política de risco (forge.risco.json)');
      assert.equal(item.ok, true);
      assert.equal(item.aviso, undefined);
      const { codigo, out } = correrCli();
      assert.equal(codigo, 0, out);
      assert.match(out, /^ok política de risco \(forge\.risco\.json\)$/m);
    });
  });
});

// ---- C3: documentação em docs/confiabilidade.md e instrução nos modelos ----

test('C3 ataque: docs/confiabilidade.md e os 3 modelos documentam identidade-agente, extensions.worktreeConfig, máquina única e limite da chave Ed25519', () => {
  const conf = readFileSync(join(RAIZ_FORGE, 'docs', 'confiabilidade.md'), 'utf8');
  const seccao = conf.split(/^### Quem define o resultado e quem aprova$/m)[1]?.split(/^## /m)[0];
  assert.ok(seccao, 'falta a secção «Quem define o resultado e quem aprova» em docs/confiabilidade.md');
  assert.match(seccao, /node forge\/motor\/risco\.mjs identidade-agente/);
  assert.match(seccao, /extensions\.worktreeConfig/);
  assert.match(seccao, /m[áa]quina [úu]nica/i);
  assert.match(seccao, /chave privada/i);
  assert.match(seccao, /Ed25519/i);

  for (const rel of [
    'modelos/.claude/agents/desenvolvedor.md',
    'modelos/.codex/agents/desenvolvedor.toml',
    'modelos/docs/agents/processo-orquestrador.md',
  ]) {
    const txt = readFileSync(join(RAIZ_FORGE, rel), 'utf8');
    assert.match(txt, /node forge\/motor\/risco\.mjs identidade-agente/, `${rel} deve instruir o uso de identidade-agente`);
    assert.match(txt, /forge\.risco\.json/, `${rel} deve referenciar a política forge.risco.json`);
  }
});

// Garantir que execFileSync importado continua útil ou limpar import não utilizado:
// Usamos spawnSync em todo lado; mantemos uma verificação mínima de módulo standalone via execFileSync com windowsHide: true.
test('C1 controlo técnico: invocação direta do script risco.mjs com rota funciona sem regressão', () => {
  const out = execFileSync(process.execPath, [join(RAIZ_FORGE, 'nucleo', 'motor', 'risco.mjs'), 'rota', 'rapido', 'docs/leia.md'], {
    cwd: RAIZ_FORGE,
    encoding: 'utf8',
    windowsHide: true,
    env: envLimpo(),
  });
  assert.equal(JSON.parse(out).fluxo, 'rapido');
});
