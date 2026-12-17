// Ataques e controlos do ticket T17 (M4 em risco.mjs/pre-entrega.mjs, B2 em portao/risco-push e seguimentos T14#3, T15#1).
// Só biblioteca padrão do Node; português europeu (ADR-0012).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { problemasDaEntrega } from '../motor/pre-entrega.mjs';
import { desafio, main as riscoMain, verificar } from '../motor/risco.mjs';
import { avalia } from '../portao/portao.mjs';

const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function criaRepoRisco(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t17-risco-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Sys', '-c', 'user.email=sys@example.invalid', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gIdent = (autorNome, autorEmail, committerNome, committerEmail, ...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', `user.name=${committerNome}`, '-c', `user.email=${committerEmail}`, ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: autorNome,
        GIT_AUTHOR_EMAIL: autorEmail,
        GIT_COMMITTER_NAME: committerNome,
        GIT_COMMITTER_EMAIL: committerEmail,
      },
    },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (
    ficheiros,
    {
      autorNome = 'Dev',
      autorEmail = 'dev@example.invalid',
      committerNome = autorNome,
      committerEmail = autorEmail,
      msg = 'obra',
    } = {},
  ) => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    gIdent(autorNome, autorEmail, committerNome, committerEmail, 'commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });
  g('init', '-q', '-b', 'main');
  return { raiz, g, gIdent, gravar, commit, chaves, pem };
}

function assinarProva(raiz, destino, origem, privateKey, { revisor = 'revisora@example.invalid', antes = 'antes', depois = 'depois', resultado = 'PASS', opcoes = undefined } = {}) {
  const prova = opcoes === undefined ? desafio(raiz, destino, origem) : desafio(raiz, destino, origem, opcoes);
  prova.revisor = revisor;
  for (const r of prova.resultados) Object.assign(r, { antes, depois, resultado });
  const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), privateKey).toString('base64');
  const payload = JSON.stringify({ prova, assinatura });
  const f = join(raiz, '.git', `parecer-t17-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(f, payload);
  return { f, payload };
}

function criaRepoM4(t, { revisorPolitica = 'revisora@example.invalid', extraCriticos = [] } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t17-m4-'));
  const origem = mkdtempSync(join(tmpdir(), 'forge-t17-m4-orig-'));
  t.after(() => {
    rmSync(raiz, { recursive: true, force: true });
    rmSync(origem, { recursive: true, force: true });
  });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origem], { windowsHide: true });

  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Sys', '-c', 'user.email=sys@example.invalid', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gIdent = (autorNome, autorEmail, committerNome, committerEmail, ...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', `user.name=${committerNome}`, '-c', `user.email=${committerEmail}`, ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: autorNome,
        GIT_AUTHOR_EMAIL: autorEmail,
        GIT_COMMITTER_NAME: committerNome,
        GIT_COMMITTER_EMAIL: committerEmail,
      },
    },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (
    ficheiros,
    {
      autorNome = 'Dev',
      autorEmail = 'dev@example.invalid',
      committerNome = autorNome,
      committerEmail = autorEmail,
      msg = 'obra',
    } = {},
  ) => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    gIdent(autorNome, autorEmail, committerNome, committerEmail, 'commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };

  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });
  const config = {
    versao: 1,
    projeto: { nome: 'loja-t17' },
    perfil_stack: 't',
    ramos: { principal: 'main', prefixo_lote: 'lote-' },
    entrega_e2e: { ligado: false },
  };
  const politica = {
    chave: pem,
    ...(revisorPolitica ? { revisor: revisorPolitica } : {}),
    criticos: [
      { cenario: 'finalizar compra', caminhos: ['app/checkout/**'] },
      ...extraCriticos,
    ],
  };

  g('init', '-q', '-b', 'main');
  commit({
    'forge.config.json': JSON.stringify(config),
    'forge.risco.json': JSON.stringify(politica),
    'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
    'docs/leia.md': '# Guia v1\n',
    'docs/conflito.md': 'linha base\n',
  }, { autorNome: 'Autor Base', autorEmail: 'base@example.invalid', msg: 'base' });
  g('remote', 'add', 'origin', origem);
  g('branch', 'lote-x');
  g('push', '-q', 'origin', 'main', 'lote-x');
  g('fetch', '-q', 'origin');

  return { raiz, g, gIdent, gravar, commit, chaves };
}

function criaRepoPortaoPush(t, { comPolitica = true, scriptMotor = 'forge', mudancaCritica = true, comOriginMain = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'forge-t17-b2-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const raiz = join(base, 'repo');
  const origem = join(base, 'origem.git');
  mkdirSync(raiz, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origem], { windowsHide: true });

  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Sys', '-c', 'user.email=sys@example.invalid', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gIdent = (autorNome, autorEmail, ...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', `user.name=${autorNome}`, '-c', `user.email=${autorEmail}`, ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: autorNome,
        GIT_AUTHOR_EMAIL: autorEmail,
        GIT_COMMITTER_NAME: autorNome,
        GIT_COMMITTER_EMAIL: autorEmail,
      },
    },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (ficheiros, { autorNome = 'Dev', autorEmail = 'dev@example.invalid', msg = 'obra' } = {}) => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    gIdent(autorNome, autorEmail, 'commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };

  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });
  const config = {
    versao: 1,
    projeto: { nome: 't17-b2' },
    perfil_stack: 'nenhum',
    ramos: { principal: 'main', prefixo_lote: 'lote-' },
    entrega_e2e: { ligado: false },
  };

  g('init', '-q', '-b', 'main');
  const iniciais = {
    'forge.config.json': JSON.stringify(config),
    'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
    'docs/leia.md': '# Guia v1\n',
  };
  if (comPolitica) {
    iniciais['forge.risco.json'] = JSON.stringify({
      chave: pem,
      revisor: 'revisora@example.invalid',
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'] }],
    });
  }
  for (const [rel, txt] of Object.entries(iniciais)) gravar(rel, txt);
  if (scriptMotor === 'forge') {
    mkdirSync(join(raiz, 'forge', 'motor'), { recursive: true });
    cpSync(join(RAIZ_FORGE, 'nucleo', 'motor', 'risco.mjs'), join(raiz, 'forge', 'motor', 'risco.mjs'));
  } else if (scriptMotor === 'nucleo') {
    mkdirSync(join(raiz, 'nucleo', 'motor'), { recursive: true });
    cpSync(join(RAIZ_FORGE, 'nucleo', 'motor', 'risco.mjs'), join(raiz, 'nucleo', 'motor', 'risco.mjs'));
  }

  g('add', '-A');
  gIdent('Autor Base', 'base@example.invalid', 'commit', '-q', '-m', 'base');
  const remoteMainSha = g('rev-parse', 'HEAD');
  g('remote', 'add', 'origin', origem);
  if (comOriginMain) {
    g('push', '-q', 'origin', 'main');
    g('fetch', '-q', 'origin');
  }

  g('checkout', '-q', '-b', 'ticket');
  const ticketSha = commit(
    mudancaCritica ? { 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' } : { 'docs/leia.md': '# Guia v2\n' },
    { autorNome: 'Dev', autorEmail: 'dev@example.invalid', msg: 'ticket' },
  );

  const gravarNote = (shaAlvo, payload) => {
    gIdent('Revisora', 'revisora@example.invalid', 'notes', '--ref=refs/notes/forge-vereditos', 'add', '-f', '-m', payload, shaAlvo);
  };

  return { base, raiz, origem, g, gIdent, chaves, remoteMainSha, ticketSha, gravarNote };
}

// ---- C1 (M4): herança legítima da principal (`principal`) sem abertura de contorno ----

test('C1 (M4) ataque 1 (G-main-no-ticket): ticket que traz main (crítico pela revisora) e edita só docs/leia.md não exige prova nem recusa revisora', (t) => {
  const r = criaRepoM4(t);

  // main recebe mudança crítica aprovada cujo commit é da revisora
  r.g('checkout', '-q', 'main');
  r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' }, {
    autorNome: 'Revisora',
    autorEmail: 'revisora@example.invalid',
    msg: 'feat(checkout): atualiza pagamento na main',
  });
  r.g('push', '-q', 'origin', 'main');
  r.g('fetch', '-q', 'origin');

  // ticket parte do lote-x atrasado, junta main e edita só docs/leia.md
  r.g('checkout', '-q', '-b', 'ticket', 'lote-x');
  r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'merge', '-q', '--no-ff', '-m', 'merge main em ticket', 'main');
  r.commit({ 'docs/leia.md': '# Guia v2\n' }, { autorNome: 'Dev', autorEmail: 'dev@example.invalid', msg: 'docs: atualiza guia' });

  const d = desafio(r.raiz, 'lote-x', 'ticket', { principal: 'main' });
  assert.deepEqual(d.resultados, []);
  assert.doesNotThrow(() => verificar(r.raiz, 'lote-x', 'ticket', null, { principal: 'main' }));

  const dCli = riscoMain(['desafio', 'lote-x', 'ticket', '--principal', 'main'], r.raiz);
  assert.deepEqual(dCli.resultados, []);
  const vCli = riscoMain(['verificar', 'lote-x', 'ticket', '--principal', 'main'], r.raiz);
  assert.equal(vCli.verificado, true);

  assert.deepEqual(problemasDaEntrega(r.raiz, { origem: 'ticket', destino: 'lote-x' }), []);
});

test('C1 (M4) ataque 2: ticket que traz main e altera caminho crítico próprio ou faz evil merge exige prova; commit histórico da revisora na main não bloqueia, mas commit da revisora no ticket recusa', (t) => {
  // Subcaso A: caminho crítico próprio no ticket + commit histórico da revisora na main
  {
    const r = criaRepoM4(t);
    r.g('checkout', '-q', 'main');
    r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' }, {
      autorNome: 'Revisora',
      autorEmail: 'revisora@example.invalid',
      msg: 'feat(checkout): main pela revisora',
    });
    r.g('push', '-q', 'origin', 'main');
    r.g('fetch', '-q', 'origin');

    r.g('checkout', '-q', '-b', 'ticket-proprio', 'lote-x');
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'merge', '-q', '--no-ff', '-m', 'merge main', 'main');
    r.commit({ 'app/checkout/desconto.mjs': 'export const desconto = () => 5;\n' }, {
      autorNome: 'Dev',
      autorEmail: 'dev@example.invalid',
      msg: 'feat(checkout): desconto no ticket',
    });

    const d = desafio(r.raiz, 'lote-x', 'ticket-proprio', { principal: 'main' });
    assert.deepEqual(d.resultados.map((x) => x.cenario), ['finalizar compra']);
    assert.throws(() => verificar(r.raiz, 'lote-x', 'ticket-proprio', null, { principal: 'main' }), /falta prova independente/);

    const { f } = assinarProva(r.raiz, 'lote-x', 'ticket-proprio', r.chaves.privateKey, {
      revisor: 'revisora@example.invalid',
      opcoes: { principal: 'main' },
    });
    assert.doesNotThrow(() => riscoMain(['aceitar', 'lote-x', 'ticket-proprio', f, '--principal', 'main'], r.raiz));
    assert.deepEqual(problemasDaEntrega(r.raiz, { origem: 'ticket-proprio', destino: 'lote-x' }), []);
  }

  // Subcaso B: evil merge alterando o próprio ficheiro crítico trazido da main
  {
    const r = criaRepoM4(t);
    r.g('checkout', '-q', 'main');
    r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' }, {
      autorNome: 'Revisora',
      autorEmail: 'revisora@example.invalid',
      msg: 'feat(checkout): main pela revisora',
    });
    r.g('push', '-q', 'origin', 'main');
    r.g('fetch', '-q', 'origin');

    // Evil merge feito por Dev: altera pagar.mjs no próprio commit de merge
    r.g('checkout', '-q', '-b', 'ticket-evil-dev', 'lote-x');
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'merge', '-q', '--no-ff', '--no-commit', 'main');
    r.gravar('app/checkout/pagar.mjs', 'export const pagar = () => 999;\n');
    r.g('add', 'app/checkout/pagar.mjs');
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'merge main com ajuste malicioso');

    const dEvil = desafio(r.raiz, 'lote-x', 'ticket-evil-dev', { principal: 'main' });
    assert.deepEqual(dEvil.resultados.map((x) => x.cenario), ['finalizar compra']);
    assert.throws(() => verificar(r.raiz, 'lote-x', 'ticket-evil-dev', null, { principal: 'main' }), /falta prova independente/);

    const { f: fDev } = assinarProva(r.raiz, 'lote-x', 'ticket-evil-dev', r.chaves.privateKey, {
      revisor: 'revisora@example.invalid',
      opcoes: { principal: 'main' },
    });
    assert.doesNotThrow(() => verificar(r.raiz, 'lote-x', 'ticket-evil-dev', fDev, { principal: 'main' }));

    // Commit de merge/edição no próprio ticket feito pela revisora: RECUSA!
    r.g('checkout', '-q', '-b', 'ticket-evil-rev', 'lote-x');
    r.gIdent('Revisora', 'revisora@example.invalid', 'Revisora', 'revisora@example.invalid', 'merge', '-q', '--no-ff', '--no-commit', 'main');
    r.gravar('app/checkout/pagar.mjs', 'export const pagar = () => 777;\n');
    r.g('add', 'app/checkout/pagar.mjs');
    r.gIdent('Revisora', 'revisora@example.invalid', 'Revisora', 'revisora@example.invalid', 'commit', '-q', '-m', 'merge pela revisora');

    const { f: fRev, payload: payloadRev } = assinarProva(r.raiz, 'lote-x', 'ticket-evil-rev', r.chaves.privateKey, {
      revisor: 'revisora@example.invalid',
      opcoes: { principal: 'main' },
    });
    assert.throws(() => verificar(r.raiz, 'lote-x', 'ticket-evil-rev', fRev, { principal: 'main' }), /o revisor consta como autor desta mudança/);
    r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'notes', '--ref=refs/notes/forge-vereditos', 'add', '-f', '-m', payloadRev, 'ticket-evil-rev');
    const probs = problemasDaEntrega(r.raiz, { origem: 'ticket-evil-rev', destino: 'lote-x' });
    assert.ok(probs.some((x) => /o revisor consta como autor desta mudança/.test(x)), probs.join(' | '));
  }
});

test('C1 (M4) ataque 3 (anti-bypass por reversão): ticket traz main e reverte mudança crítica que estava no lote-x aparece em tAM..b', (t) => {
  const r = criaRepoM4(t);

  // lote-x já tinha uma alteração crítica própria em pagar.mjs
  r.g('checkout', '-q', 'lote-x');
  r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 42;\n' }, {
    autorNome: 'Dev Lote',
    autorEmail: 'dev-lote@example.invalid',
    msg: 'feat(checkout): alteracao no lote',
  });
  r.g('push', '-q', 'origin', 'lote-x');

  // main avança apenas em docs (mantendo pagar.mjs na v1 original)
  r.g('checkout', '-q', 'main');
  r.commit({ 'docs/leia.md': '# Guia na main\n' }, {
    autorNome: 'Outro',
    autorEmail: 'outro@example.invalid',
    msg: 'docs: avanca main',
  });
  r.g('push', '-q', 'origin', 'main');
  r.g('fetch', '-q', 'origin');

  // ticket parte de lote-x, junta main e desfaz pagar.mjs de volta para a v1 (igual à main)
  r.g('checkout', '-q', '-b', 'ticket-reversao', 'lote-x');
  r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'merge', '-q', '--no-ff', '-m', 'merge main', 'main');
  r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n' }, {
    autorNome: 'Dev',
    autorEmail: 'dev@example.invalid',
    msg: 'reverte pagar para versao da main',
  });

  const d = desafio(r.raiz, 'lote-x', 'ticket-reversao', { principal: 'main' });
  assert.deepEqual(d.resultados.map((x) => x.cenario), ['finalizar compra']);
  assert.throws(() => verificar(r.raiz, 'lote-x', 'ticket-reversao', null, { principal: 'main' }), /falta prova independente/);
  const probs = problemasDaEntrega(r.raiz, { origem: 'ticket-reversao', destino: 'lote-x' });
  assert.ok(probs.some((x) => /falta prova independente/.test(x)), probs.join(' | '));
});

test('C1 (M4) ataque 4 (falha fechada em conflito merge-tree): conflito entre lote e main cai no diff conservador a...b', (t) => {
  const r = criaRepoM4(t);

  // lote-x altera docs/conflito.md
  r.g('checkout', '-q', 'lote-x');
  r.commit({ 'docs/conflito.md': 'versao do lote\n' }, {
    autorNome: 'Dev Lote',
    autorEmail: 'dev-lote@example.invalid',
    msg: 'docs: edita conflito no lote',
  });
  r.g('push', '-q', 'origin', 'lote-x');

  // main altera docs/conflito.md em conflito real com o lote E traz mudança crítica em pagar.mjs
  r.g('checkout', '-q', 'main');
  r.commit({
    'docs/conflito.md': 'versao da main\n',
    'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
  }, {
    autorNome: 'Dev Main',
    autorEmail: 'dev-main@example.invalid',
    msg: 'feat: conflito e checkout na main',
  });
  r.g('push', '-q', 'origin', 'main');
  r.g('fetch', '-q', 'origin');

  // ticket parte de lote-x, junta main e resolve conflito (pagar.mjs fica igual à main)
  r.g('checkout', '-q', '-b', 'ticket-conflito', 'lote-x');
  const tentativa = spawnSync(
    'git',
    ['-C', r.raiz, '-c', 'commit.gpgsign=false', '-c', 'user.name=Dev', '-c', 'user.email=dev@example.invalid', 'merge', '--no-commit', '--no-ff', 'main'],
    { encoding: 'utf8', windowsHide: true },
  );
  assert.equal(tentativa.status, 1, `o merge entre lote-x e main deve conflitar (status=${tentativa.status}, stderr=${tentativa.stderr})`);
  r.gravar('docs/conflito.md', 'versao resolvida\n');
  r.g('add', 'docs/conflito.md');
  r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'merge main com conflito resolvido');
  assert.equal(r.g('rev-list', '--parents', '-n', '1', 'ticket-conflito').split(/\s+/).length, 3, 'ticket-conflito tem de ser merge de 2 pais');

  const d = desafio(r.raiz, 'lote-x', 'ticket-conflito', { principal: 'main' });
  assert.deepEqual(d.resultados.map((x) => x.cenario), ['finalizar compra']);
  assert.throws(() => verificar(r.raiz, 'lote-x', 'ticket-conflito', null, { principal: 'main' }), /falta prova independente/);
});

test('C1 (M4) controlo: sem opcoes.principal, desafio e verificar mantêm o comportamento padrão (a...b e a..b)', (t) => {
  const r = criaRepoM4(t);

  r.g('checkout', '-q', 'main');
  r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' }, {
    autorNome: 'Revisora',
    autorEmail: 'revisora@example.invalid',
    msg: 'feat(checkout): main pela revisora',
  });
  r.g('checkout', '-q', '-b', 'ticket', 'lote-x');
  r.gIdent('Dev', 'dev@example.invalid', 'Dev', 'dev@example.invalid', 'merge', '-q', '--no-ff', '-m', 'merge main', 'main');
  r.commit({ 'docs/leia.md': '# Guia v2\n' }, { autorNome: 'Dev', autorEmail: 'dev@example.invalid', msg: 'docs' });

  const dPadrao = desafio(r.raiz, 'lote-x', 'ticket');
  assert.deepEqual(dPadrao.resultados.map((x) => x.cenario), ['finalizar compra']);
  assert.throws(() => verificar(r.raiz, 'lote-x', 'ticket'), /falta prova independente/);

  const { f } = assinarProva(r.raiz, 'lote-x', 'ticket', r.chaves.privateKey, { revisor: 'revisora@example.invalid' });
  assert.throws(() => verificar(r.raiz, 'lote-x', 'ticket', f), /o revisor consta como autor desta mudança/);
});

// ---- C2 (B2): verificação de risco no portão no `git push` para a principal ----

test('C2 (B2) ataque 5: push para main sem veredito válido barra na regra risco-push (forge/motor/risco.mjs e fallback nucleo/motor/risco.mjs)', (t) => {
  for (const scriptMotor of ['forge', 'nucleo']) {
    const { raiz } = criaRepoPortaoPush(t, { comPolitica: true, scriptMotor, mudancaCritica: true });
    const repoSlash = raiz.replaceAll('\\', '/');

    // git -C <repo> push origin ticket:main (com HEAD em ticket)
    const foraC = avalia(
      { tool_name: 'Bash', tool_input: { command: `git -C "${repoSlash}" push origin ticket:main` }, cwd: tmpdir() },
      { raiz },
    );
    assert.ok(foraC.map((x) => x.nome).includes('risco-push'), `${scriptMotor} (-C): esperava risco-push, obteve ${JSON.stringify(foraC)}`);
    const msgC = foraC.find((x) => x.nome === 'risco-push').msg;
    assert.doesNotMatch(msgC, /não correu/, `${scriptMotor}: erro inesperado de execução: ${msgC}`);

    // git push origin main e git push solto na main
    execFileSync('git', ['-C', raiz, 'checkout', '-q', 'main'], { windowsHide: true });
    execFileSync('git', ['-C', raiz, 'merge', '-q', '--ff-only', 'ticket'], { windowsHide: true });

    for (const cmd of ['git push origin main', 'git push']) {
      const fora = avalia({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: raiz }, { raiz });
      assert.ok(fora.map((x) => x.nome).includes('risco-push'), `${scriptMotor} (${cmd}): esperava risco-push, obteve ${JSON.stringify(fora)}`);
    }
  }
});

test('C2 (B2) ataque 6: push para main COM git note assinada válida em refs/notes/forge-vereditos passa; assinatura inválida barra', (t) => {
  for (const scriptMotor of ['forge', 'nucleo']) {
    const { raiz, chaves, remoteMainSha, ticketSha, gravarNote } = criaRepoPortaoPush(t, {
      comPolitica: true,
      scriptMotor,
      mudancaCritica: true,
    });
    const repoSlash = raiz.replaceAll('\\', '/');

    // Assinatura com chave errada continua a barrar em risco-push
    const chaveErrada = generateKeyPairSync('ed25519').privateKey;
    const { payload: invalido } = assinarProva(raiz, remoteMainSha, ticketSha, chaveErrada, { revisor: 'revisora@example.invalid' });
    gravarNote(ticketSha, invalido);
    const foraErrada = avalia(
      { tool_name: 'Bash', tool_input: { command: `git -C "${repoSlash}" push origin ticket:main` }, cwd: tmpdir() },
      { raiz },
    );
    assert.ok(foraErrada.map((x) => x.nome).includes('risco-push'), `${scriptMotor}: chave errada devia barrar`);

    // Assinatura válida passa sem barrar em risco-push
    const { payload: valido } = assinarProva(raiz, remoteMainSha, ticketSha, chaves.privateKey, { revisor: 'revisora@example.invalid' });
    gravarNote(ticketSha, valido);

    const okC = avalia(
      { tool_name: 'Bash', tool_input: { command: `git -C "${repoSlash}" push origin ticket:main` }, cwd: tmpdir() },
      { raiz },
    );
    assert.deepEqual(okC, [], `${scriptMotor} (-C): esperava passar com git note válida, obteve ${JSON.stringify(okC)}`);

    execFileSync('git', ['-C', raiz, 'checkout', '-q', 'main'], { windowsHide: true });
    execFileSync('git', ['-C', raiz, 'merge', '-q', '--ff-only', 'ticket'], { windowsHide: true });
    for (const cmd of ['git push origin main', 'git push']) {
      const ok = avalia({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: raiz }, { raiz });
      assert.deepEqual(ok, [], `${scriptMotor} (${cmd}): esperava passar com git note válida, obteve ${JSON.stringify(ok)}`);
    }
  }
});

test('C2 (B2) controlo: push para outro ramo, repo sem origin/main, repo sem forge.risco.json e comando não-push não barram em risco-push', (t) => {
  // 1) Push para ramo que não é main e comando não-push (mesmo com política e sem veredito)
  {
    const { raiz } = criaRepoPortaoPush(t, { comPolitica: true, scriptMotor: 'forge', mudancaCritica: true });
    for (const cmd of ['git push origin ticket:lote-1', 'git push -u origin ticket', 'git status', 'echo "git push origin main"']) {
      const fora = avalia({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: raiz }, { raiz });
      assert.ok(!fora.some((x) => x.nome === 'risco-push'), `não devia barrar em risco-push para ${cmd}: ${JSON.stringify(fora)}`);
    }
  }

  // 2) Repo sem origin/main
  {
    const { raiz } = criaRepoPortaoPush(t, { comPolitica: true, scriptMotor: 'forge', mudancaCritica: true, comOriginMain: false });
    const fora = avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin ticket:main' }, cwd: raiz }, { raiz });
    assert.ok(!fora.some((x) => x.nome === 'risco-push'), `sem origin/main não devia barrar: ${JSON.stringify(fora)}`);
  }

  // 3) Repo com origin/main mas sem forge.risco.json
  {
    const { raiz } = criaRepoPortaoPush(t, { comPolitica: false, scriptMotor: 'forge', mudancaCritica: true });
    const fora = avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin ticket:main' }, cwd: raiz }, { raiz });
    assert.ok(!fora.some((x) => x.nome === 'risco-push'), `sem forge.risco.json não devia barrar: ${JSON.stringify(fora)}`);
  }
});

test('C2 (B2) ataque 7 (falha fechada): origin/main tem forge.risco.json mas sem forge/motor/risco.mjs nem nucleo/motor/risco.mjs barra o push', (t) => {
  const { raiz } = criaRepoPortaoPush(t, { comPolitica: true, scriptMotor: 'nenhum', mudancaCritica: false });
  const fora = avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin ticket:main' }, cwd: raiz }, { raiz });
  assert.ok(fora.map((x) => x.nome).includes('risco-push'), `sem script verificador devia barrar em risco-push: ${JSON.stringify(fora)}`);
  assert.deepEqual(avalia({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: raiz }, { raiz }), []);
});

test('C2 (B2) ataque 8 (autonomia do portão): cópia isolada de nucleo/portao/ fora do repositório importa portao.mjs e executa risco-push sem imports externos', async (t) => {
  const isolado = mkdtempSync(join(tmpdir(), 'forge-t17-portao-isolado-'));
  t.after(() => rmSync(isolado, { recursive: true, force: true }));
  const pastaPortao = join(isolado, 'portao');
  cpSync(join(RAIZ_FORGE, 'nucleo', 'portao'), pastaPortao, { recursive: true });

  const mod = await import(pathToFileURL(join(pastaPortao, 'portao.mjs')).href);
  assert.ok(Object.hasOwn(mod.RANHURAS, 'risco-push'), 'RANHURAS deve incluir risco-push');
  assert.equal(mod.RANHURAS['risco-push'].pacote, 'B2');
  assert.equal(mod.RANHURAS['risco-push'].push, true);
  assert.equal(mod.RANHURAS['risco-push'].bloqueiaEmErro, true);

  const { raiz, chaves, remoteMainSha, ticketSha, gravarNote } = criaRepoPortaoPush(t, {
    comPolitica: true,
    scriptMotor: 'forge',
    mudancaCritica: true,
  });

  const barrado = mod.avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin ticket:main' }, cwd: raiz }, { raiz });
  const achado = barrado.find((x) => x.nome === 'risco-push');
  assert.ok(achado, `cópia isolada devia barrar em risco-push: ${JSON.stringify(barrado)}`);
  assert.doesNotMatch(achado.msg, /não correu/, `cópia isolada teve erro interno em vez de correr risco-push: ${achado.msg}`);

  const { payload } = assinarProva(raiz, remoteMainSha, ticketSha, chaves.privateKey, { revisor: 'revisora@example.invalid' });
  gravarNote(ticketSha, payload);
  assert.deepEqual(mod.avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin ticket:main' }, cwd: raiz }, { raiz }), []);
});

test('C2 (B2) ataque 8b (subpasta, B2-1): push para main a partir de subpasta (cwd, cd e git -C) barra sem veredito e passa com git note válida', (t) => {
  const { raiz, chaves, remoteMainSha, ticketSha, gravarNote } = criaRepoPortaoPush(t, {
    comPolitica: true,
    scriptMotor: 'forge',
    mudancaCritica: true,
  });
  const subpasta = join(raiz, 'app');
  const subpastaSlash = subpasta.replaceAll('\\', '/');
  const casos = [
    ['cwd subpasta', { command: 'git push origin ticket:main' }, subpasta],
    ['cd subpasta', { command: 'cd app && git push origin ticket:main' }, raiz],
    ['git -C subpasta', { command: `git -C "${subpastaSlash}" push origin ticket:main` }, tmpdir()],
  ];

  for (const [rotulo, tool_input, cwd] of casos) {
    const fora = avalia({ tool_name: 'Bash', tool_input, cwd }, { raiz });
    const achado = fora.find((x) => x.nome === 'risco-push');
    assert.ok(achado, `${rotulo} (sem veredito): esperava risco-push, obteve ${JSON.stringify(fora)}`);
    assert.doesNotMatch(achado.msg, /não correu/, `${rotulo}: erro interno inesperado: ${achado.msg}`);
  }

  const { payload } = assinarProva(raiz, remoteMainSha, ticketSha, chaves.privateKey, { revisor: 'revisora@example.invalid' });
  gravarNote(ticketSha, payload);

  for (const [rotulo, tool_input, cwd] of casos) {
    const ok = avalia({ tool_name: 'Bash', tool_input, cwd }, { raiz });
    assert.deepEqual(ok, [], `${rotulo} (com veredito): esperava passar, obteve ${JSON.stringify(ok)}`);
  }
});

// ---- C3 (T14#3 e T15#1): seguimentos fora da barra em nucleo/motor/risco.mjs ----

test('C3 (T14#3) ataque 9 + controlo: commit bruto em testes_aceitacao com autor preenchido e committer vazio recusa com autoria indisponível', (t) => {
  // Ataque: autor (%an/%ae) preenchido, committer (%cn/%ce) vazio
  {
    const r = criaRepoRisco(t);
    r.gravar('forge.risco.json', JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
    }));
    r.gravar('e2e/checkout.spec.mjs', 'export const esperado = 1;\n');
    r.g('add', '-A');
    const tree = r.g('write-tree');
    const commitBruto = [
      `tree ${tree}`,
      'author Autora Teste <autora-teste@example.invalid> 1700000000 +0000',
      'committer  <> 1700000000 +0000',
      '',
      'commit com committer vazio',
      '',
    ].join('\n');
    const a = execFileSync('git', ['-C', r.raiz, 'hash-object', '-t', 'commit', '-w', '--stdin'], {
      input: commitBruto,
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
    r.g('update-ref', 'refs/heads/main', a);
    r.g('reset', '-q', '--hard', a);

    const b = r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' }, {
      autorNome: 'Dev',
      autorEmail: 'dev@example.invalid',
    });
    const { f } = assinarProva(r.raiz, a, b, r.chaves.privateKey, { revisor: 'Terceira Independente' });
    assert.throws(() => verificar(r.raiz, a, b, f), /autoria indisponível/);
  }

  // Controlo: autor e committer preenchidos (distintos da revisora) passam
  {
    const r = criaRepoRisco(t);
    r.commit({ 'e2e/checkout.spec.mjs': 'export const esperado = 1;\n' }, {
      autorNome: 'Autora Teste',
      autorEmail: 'autora-teste@example.invalid',
      committerNome: 'Comitador Teste',
      committerEmail: 'comitador-teste@example.invalid',
    });
    const a = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });
    const b = r.commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' });
    const { f } = assinarProva(r.raiz, a, b, r.chaves.privateKey, { revisor: 'Terceira Independente' });
    assert.doesNotThrow(() => verificar(r.raiz, a, b, f));
  }
});

test('C3 (T15#1) ataque 10 + controlo: importações relativas sem aspas (from .apoio_sem_aspas e from ..comum.helper) protegem apoios em testesProtegidos', async (t) => {
  await t.test('import relativo direto (from .apoio_sem_aspas import helper) alterado com código crítico recusa', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
      'e2e/apoio_sem_aspas.mjs': 'export const helper = () => 1;\n',
      'e2e/checkout.spec.mjs': 'from .apoio_sem_aspas import helper\nassert helper() == 1\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-rel-1');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
      'e2e/apoio_sem_aspas.mjs': 'export const helper = () => 2;\n',
    });

    assert.throws(() => desafio(r.raiz, destino, 'fix-rel-1'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-rel-1'), /alterou código e teste de aceitação/);
  });

  await t.test('import relativo em subpasta/pai (from ..comum.helper import fn) alterado com código crítico recusa', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/sub/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
      'e2e/comum/helper.mjs': 'export const fn = () => 1;\n',
      'e2e/sub/apoio.mjs': 'from ..comum.helper import fn\nexport const usar = () => fn()\n',
      'e2e/sub/checkout.spec.mjs': 'from .apoio import usar\nassert usar() == 1\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-rel-2');
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
      'e2e/comum/helper.mjs': 'export const fn = () => 2;\n',
    });

    assert.throws(() => desafio(r.raiz, destino, 'fix-rel-2'), /alterou código e teste de aceitação/);
    assert.throws(() => verificar(r.raiz, destino, 'fix-rel-2'), /alterou código e teste de aceitação/);
  });

  await t.test('controlo: alterar só o apoio sem código ou alterar código com ficheiro não importado não lança', (st) => {
    const r = criaRepoRisco(st);
    const destino = r.commit({
      'forge.risco.json': JSON.stringify({
        chave: r.pem,
        criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/sub/checkout.spec.mjs'] }],
      }),
      'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
      'e2e/comum/helper.mjs': 'export const fn = () => 1;\n',
      'e2e/nao_usado.mjs': 'export const x = 1;\n',
      'e2e/sub/apoio.mjs': 'from ..comum.helper import fn\nexport const usar = () => fn()\n',
      'e2e/sub/checkout.spec.mjs': 'from .apoio import usar\nassert usar() == 1\n',
    }, { autorNome: 'Resp', autorEmail: 'resp@example.invalid' });

    r.g('checkout', '-q', '-b', 'fix-so-helper');
    r.commit({ 'e2e/comum/helper.mjs': 'export const fn = () => 2;\n' });
    assert.doesNotThrow(() => desafio(r.raiz, destino, 'fix-so-helper'));

    r.g('checkout', '-q', '-b', 'fix-nao-usado', destino);
    r.commit({
      'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n',
      'e2e/nao_usado.mjs': 'export const x = 2;\n',
    });
    assert.doesNotThrow(() => desafio(r.raiz, destino, 'fix-nao-usado'));
  });
});
