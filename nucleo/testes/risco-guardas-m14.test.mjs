// Ataques M14 (T13, critério I2): 14 testes dedicados para as 14 guardas de nucleo/motor/risco.mjs
// que sobreviviam à mutação segundo analise/revisao-codigo.md:276-297.
// Só biblioteca padrão do Node; português europeu (ADR-0012).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cenariosNoDestino, desafio, validar, verificar } from '../motor/risco.mjs';

function criaRepo(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-m14-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Sys', '-c', 'user.email=sys@example.invalid', ...args],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  const gAutor = (nome, email, ...args) => execFileSync(
    'git',
    ['-C', raiz, '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', `user.name=${nome}`, '-c', `user.email=${email}`, ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, GIT_AUTHOR_NAME: nome, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: nome, GIT_COMMITTER_EMAIL: email },
    },
  ).trim();
  const gravar = (rel, conteudo) => {
    const f = join(raiz, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, conteudo);
  };
  const commit = (ficheiros, { nome = 'Dev', email = 'dev@example.invalid', msg = 'c' } = {}) => {
    for (const [rel, txt] of Object.entries(ficheiros)) gravar(rel, txt);
    g('add', '-A');
    gAutor(nome, email, 'commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const chaves = generateKeyPairSync('ed25519');
  const pem = chaves.publicKey.export({ type: 'spki', format: 'pem' });
  g('init', '-q', '-b', 'main');
  return { raiz, g, gAutor, gravar, commit, chaves, pem };
}

function assinar(raiz, destino, origem, privateKey, { revisor = 'Avaliadora', antes = 'antes', depois = 'depois', resultado = 'PASS', transformar = null } = {}) {
  const prova = desafio(raiz, destino, origem);
  prova.revisor = revisor;
  for (const r of prova.resultados) Object.assign(r, { antes, depois, resultado });
  if (transformar) transformar(prova);
  const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), privateKey).toString('base64');
  const f = join(raiz, '.git', 'parecer-m14.json');
  writeFileSync(f, JSON.stringify({ prova, assinatura }));
  return f;
}

test('M14 guarda 1: origem que não contém o destino (merge-base !== destino) recusa com «atualize a origem com o destino»', (t) => {
  const r = criaRepo(t);
  const politica = { chave: r.pem, criticos: [{ cenario: 'finalizar compra', caminhos: ['app/**'] }] };
  const a1 = r.commit({ 'forge.risco.json': JSON.stringify(politica), 'app/pagar.mjs': 'export const v = 1;\n' }, { nome: 'Resp', email: 'resp@example.invalid' });
  r.g('checkout', '-q', '-b', 'fix-1');
  const b = r.commit({ 'app/pagar.mjs': 'export const v = 2;\n' });
  r.g('checkout', '-q', 'main');
  const a2 = r.commit({ 'README.md': 'avanço na main\n' }, { nome: 'Resp', email: 'resp@example.invalid' });

  const f = assinar(r.raiz, a2, b, r.chaves.privateKey);
  assert.throws(() => verificar(r.raiz, a2, b, f), /atualize a origem com o destino/);

  r.g('checkout', '-q', 'fix-1');
  r.gAutor('Dev', 'dev@example.invalid', 'merge', '-q', '--no-ff', '-m', 'merge main', 'main');
  const b2 = r.g('rev-parse', 'HEAD');
  const f2 = assinar(r.raiz, a2, b2, r.chaves.privateKey);
  assert.doesNotThrow(() => verificar(r.raiz, a2, b2, f2));
});

test('M14 guarda 2: troca de forge.risco.json exige aprovação assinada pela chave anterior do destino', (t) => {
  const r = criaRepo(t);
  const chavesNovas = generateKeyPairSync('ed25519');
  const pemNovo = chavesNovas.publicKey.export({ type: 'spki', format: 'pem' });
  const a = r.commit({
    'forge.risco.json': JSON.stringify({ chave: r.pem, criticos: [{ cenario: 'finalizar compra', caminhos: ['app/**'] }] }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  r.g('checkout', '-q', '-b', 'troca-chave');
  const b = r.commit({
    'forge.risco.json': JSON.stringify({ chave: pemNovo, criticos: [{ cenario: 'nada', caminhos: ['nada/**'] }] }),
  });

  assert.deepEqual(desafio(r.raiz, a, b).resultados.map((x) => x.cenario), ['mudança da política']);
  assert.throws(() => verificar(r.raiz, a, b), /falta prova independente.*mudança da política/);

  const fChaveNova = assinar(r.raiz, a, b, chavesNovas.privateKey);
  assert.throws(() => verificar(r.raiz, a, b, fChaveNova), /assinatura inválida/);

  const fChaveAnterior = assinar(r.raiz, a, b, r.chaves.privateKey);
  assert.doesNotThrow(() => verificar(r.raiz, a, b, fChaveAnterior));
});

test('M14 guarda 3: erro de Git nunca dispensa a política (politicaEm / ls-tree com falha lança erro)', (t) => {
  // Caso A: blob de forge.risco.json corrompido/removido (show falha após ls-tree achar o nome)
  const r1 = criaRepo(t);
  r1.commit({
    'forge.risco.json': JSON.stringify({ chave: r1.pem, criticos: [{ cenario: 'finalizar', caminhos: ['app/**'] }] }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  r1.g('checkout', '-q', '-b', 'fix-1');
  r1.commit({ 'README.md': 'mudança neutra\n' });
  const blobPolitica = r1.g('rev-parse', 'main:forge.risco.json');
  const objBlob = join(r1.raiz, '.git', 'objects', blobPolitica.slice(0, 2), blobPolitica.slice(2));
  chmodSync(objBlob, 0o644);
  rmSync(objBlob, { force: true });

  assert.throws(() => cenariosNoDestino(r1.raiz, 'main'));
  assert.throws(() => desafio(r1.raiz, 'main', 'fix-1'));
  assert.throws(() => verificar(r1.raiz, 'main', 'fix-1'));

  // Caso B: tree do destino corrompida/removida com SHA completo (ls-tree da pré-verificação falha)
  const r2 = criaRepo(t);
  const a = r2.commit({
    'forge.risco.json': JSON.stringify({ chave: r2.pem, criticos: [{ cenario: 'finalizar', caminhos: ['app/**'] }] }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  r2.g('checkout', '-q', '-b', 'fix-1');
  const b = r2.commit({ 'README.md': 'mudança neutra\n' });
  const tree = r2.g('rev-parse', `${a}^{tree}`);
  const objTree = join(r2.raiz, '.git', 'objects', tree.slice(0, 2), tree.slice(2));
  chmodSync(objTree, 0o644);
  rmSync(objTree, { force: true });

  assert.throws(() => verificar(r2.raiz, a, b));
});

test('M14 guarda 4: resultado diferente de PASS recusa mesmo com assinatura válida e antes/depois preenchidos', (t) => {
  const r = criaRepo(t);
  const a = r.commit({
    'forge.risco.json': JSON.stringify({ chave: r.pem, criticos: [{ cenario: 'finalizar', caminhos: ['app/**'] }] }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  const b = r.commit({ 'app/pagar.mjs': 'export const ok = 1;\n' });

  for (const mau of ['FAIL', 'SKIP', 'ERROR', 'pass', 'PASS ', '']) {
    const f = assinar(r.raiz, a, b, r.chaves.privateKey, { resultado: mau });
    assert.throws(() => verificar(r.raiz, a, b, f), /incompleta ou reprovada/, `resultado=${JSON.stringify(mau)}`);
  }
});

test('M14 guarda 5: antes vazio sozinho e depois vazio sozinho recusam mesmo com resultado PASS', (t) => {
  const r = criaRepo(t);
  const a = r.commit({
    'forge.risco.json': JSON.stringify({ chave: r.pem, criticos: [{ cenario: 'finalizar', caminhos: ['app/**'] }] }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  const b = r.commit({ 'app/pagar.mjs': 'export const ok = 1;\n' });

  for (const vazio of ['', '   ']) {
    const semAntes = assinar(r.raiz, a, b, r.chaves.privateKey, { antes: vazio, depois: 'passou' });
    assert.throws(() => verificar(r.raiz, a, b, semAntes), /incompleta/);
    const semDepois = assinar(r.raiz, a, b, r.chaves.privateKey, { antes: 'falhava', depois: vazio });
    assert.throws(() => verificar(r.raiz, a, b, semDepois), /incompleta/);
  }
});

test('M14 guarda 6: apagar na origem um ficheiro listado em testes_aceitacao recusa', (t) => {
  const r = criaRepo(t);
  const a = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'estoque', caminhos: ['app/**'], testes_aceitacao: ['specs/aceitacao.mjs'] }],
    }),
    'specs/aceitacao.mjs': 'export const esperado = 1;\n',
    'app/estoque.mjs': 'export const atual = 1;\n',
  }, { nome: 'Resp', email: 'resp@example.invalid' });

  r.g('rm', '-q', 'specs/aceitacao.mjs');
  r.gAutor('Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'apaga teste de aceitacao');
  const b = r.g('rev-parse', 'HEAD');

  assert.throws(() => desafio(r.raiz, a, b), /teste de aceitação ausente ou inválido: specs\/aceitacao\.mjs/);
  assert.throws(() => verificar(r.raiz, a, b), /teste de aceitação ausente ou inválido: specs\/aceitacao\.mjs/);
});

test('M14 guarda 7: histórico de autoria vazio dos testes_aceitacao recusa', (t) => {
  const r = criaRepo(t);
  r.gravar('forge.risco.json', JSON.stringify({
    chave: r.pem,
    criticos: [{ cenario: 'estoque', caminhos: ['app/**'], testes_aceitacao: ['specs/aceitacao.mjs'] }],
  }));
  r.gravar('specs/aceitacao.mjs', 'export const esperado = 1;\n');
  r.g('add', '-A');
  const tree = r.g('write-tree');
  const commitBruto = [
    `tree ${tree}`,
    'author  <> 1700000000 +0000',
    'committer Sys <sys@example.invalid> 1700000000 +0000',
    '',
    'commit inicial sem autor',
    '',
  ].join('\n');
  const a = execFileSync('git', ['-C', r.raiz, 'hash-object', '-t', 'commit', '-w', '--stdin'], {
    input: commitBruto, encoding: 'utf8', windowsHide: true,
  }).trim();
  r.g('update-ref', 'refs/heads/main', a);
  r.g('reset', '-q', '--hard', a);

  const b = r.commit({ 'app/estoque.mjs': 'export const atual = 2;\n' });
  const f = assinar(r.raiz, a, b, r.chaves.privateKey, { revisor: 'Avaliadora' });
  assert.throws(() => verificar(r.raiz, a, b, f), /autoria indisponível/);
});

test('M14 guarda 8: --full-history deteta revisor que alterou teste_aceitacao num ramo lateral já mergido antes do destino', (t) => {
  const r = criaRepo(t);
  r.commit({ 'specs/aceitacao.mjs': 'export const esperado = 1;\n' }, { nome: 'Autora Original', email: 'autora@example.invalid' });
  r.g('checkout', '-q', '-b', 'ramo-lateral');
  r.commit({ 'specs/aceitacao.mjs': 'export const esperado = 999;\n' }, { nome: 'Avaliadora', email: 'avaliadora@example.invalid' });
  r.g('checkout', '-q', 'main');
  // Merge preservando v1 de main: sem --full-history o git poda o ramo lateral da história do ficheiro.
  r.gAutor('Integrador', 'integrador@example.invalid', 'merge', '-q', '--no-ff', '-s', 'ours', '-m', 'merge lateral', 'ramo-lateral');
  const a = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'estoque', caminhos: ['app/**'], testes_aceitacao: ['specs/aceitacao.mjs'] }],
    }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  const b = r.commit({ 'app/estoque.mjs': 'export const atual = 1;\n' });

  for (const id of ['Avaliadora', 'avaliadora@example.invalid']) {
    const f = assinar(r.raiz, a, b, r.chaves.privateKey, { revisor: id });
    assert.throws(() => verificar(r.raiz, a, b, f), /autor de teste de aceitação/);
  }
  const fOk = assinar(r.raiz, a, b, r.chaves.privateKey, { revisor: 'Terceiro Independente' });
  assert.doesNotThrow(() => verificar(r.raiz, a, b, fOk));
});

test('M14 guarda 9: --no-renames no diff deteta mudança crítica quando um ficheiro protegido é renomeado', (t) => {
  const r = criaRepo(t);
  r.g('config', 'diff.renames', 'true');
  const conteudo = Array.from({ length: 20 }, (_, i) => `export const linha${i} = ${i};`).join('\n') + '\n';
  const a = r.commit({
    'forge.risco.json': JSON.stringify({ chave: r.pem, criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'] }] }),
    'app/checkout/pagar.mjs': conteudo,
    'docs/marcador.txt': 'ok\n',
  }, { nome: 'Resp', email: 'resp@example.invalid' });

  r.g('mv', 'app/checkout/pagar.mjs', 'docs/pagar.mjs');
  r.gAutor('Dev', 'dev@example.invalid', 'commit', '-q', '-m', 'move ficheiro critico para docs');
  const b = r.g('rev-parse', 'HEAD');

  assert.deepEqual(desafio(r.raiz, a, b).resultados.map((x) => x.cenario), ['finalizar compra']);
  assert.throws(() => verificar(r.raiz, a, b), /falta prova independente.*finalizar compra/);
});

test('M14 guarda 10: número de cenários no veredito divergente do esperado recusa', (t) => {
  const r = criaRepo(t);
  const a = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [
        { cenario: 'finalizar', caminhos: ['app/a/**'] },
        { cenario: 'notificar', caminhos: ['app/b/**'] },
      ],
    }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });

  // Cenário único esperado, veredito com cenário extra além do esperado
  const b1 = r.commit({ 'app/a/x.mjs': 'export const x = 1;\n' });
  const fExcesso = assinar(r.raiz, a, b1, r.chaves.privateKey, {
    transformar: (p) => { p.resultados.push({ cenario: 'extra', antes: 'a', depois: 'b', resultado: 'PASS' }); },
  });
  assert.throws(() => verificar(r.raiz, a, b1, fExcesso), /incompleta/);

  // Dois cenários esperados, veredito com apenas um
  const b2 = r.commit({ 'app/b/y.mjs': 'export const y = 1;\n' });
  const fFalta = assinar(r.raiz, a, b2, r.chaves.privateKey, {
    transformar: (p) => { p.resultados.pop(); },
  });
  assert.throws(() => verificar(r.raiz, a, b2, fFalta), /incompleta/);
});

test('M14 guarda 11: nome de cenário divergente no veredito (mesmo número de cenários) recusa', (t) => {
  const r = criaRepo(t);
  const a = r.commit({
    'forge.risco.json': JSON.stringify({ chave: r.pem, criticos: [{ cenario: 'finalizar compra', caminhos: ['app/**'] }] }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  const b = r.commit({ 'app/x.mjs': 'export const x = 1;\n' });

  const f = assinar(r.raiz, a, b, r.chaves.privateKey, {
    transformar: (p) => { p.resultados[0].cenario = 'outro cenário'; },
  });
  assert.throws(() => verificar(r.raiz, a, b, f), /incompleta/);
});

test('M14 guarda 12: chave pública não-Ed25519 (RSA e EC SPKI em PEM) recusa em validar', () => {
  const rsaPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
  const ecPem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'pem' });
  for (const chave of [rsaPem, ecPem]) {
    assert.throws(() => validar({ chave, criticos: [{ cenario: 'finalizar', caminhos: ['app/**'] }] }), /Ed25519/);
  }
});

test('M14 guarda 13: cenários com nomes repetidos na política recusam em validar', (t) => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const chave = publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => validar({
    chave,
    criticos: [
      { cenario: 'finalizar', caminhos: ['app/a/**'] },
      { cenario: 'finalizar', caminhos: ['app/b/**'] },
    ],
  }), /política de cenários incompleta/);
});

test('M14 guarda 14: normalização NFKC da identidade do revisor e do autor impede contorno por Unicode compatível', (t) => {
  const r = criaRepo(t);
  const a = r.commit({
    'forge.risco.json': JSON.stringify({
      chave: r.pem,
      criticos: [{ cenario: 'estoque', caminhos: ['app/**'], testes_aceitacao: ['specs/aceitacao.mjs'] }],
    }),
    'specs/aceitacao.mjs': 'export const esperado = 1;\n',
  }, { nome: 'Autora', email: 'autora@example.invalid' });
  const b = r.commit({ 'app/estoque.mjs': 'export const atual = 2;\n' }, { nome: 'Autor', email: 'autor@example.invalid' });

  // Fullwidth Unicode compatível ('Ａｕｔｏｒ' -> NFKC 'Autor', 'ａｕｔｏｒａ@example.invalid' -> 'autora@example.invalid')
  const fAutorMudanca = assinar(r.raiz, a, b, r.chaves.privateKey, { revisor: 'Ａｕｔｏｒ' });
  assert.throws(() => verificar(r.raiz, a, b, fAutorMudanca), /autor desta mudança/);

  const fAutorTeste = assinar(r.raiz, a, b, r.chaves.privateKey, { revisor: 'ａｕｔｏｒａ@example.invalid' });
  assert.throws(() => verificar(r.raiz, a, b, fAutorTeste), /autor de teste de aceitação/);

  // Revisor fixado também aceita equivalência NFKC
  const r2 = criaRepo(t);
  const a2 = r2.commit({
    'forge.risco.json': JSON.stringify({
      chave: r2.pem,
      revisor: 'Avaliadora',
      criticos: [{ cenario: 'pagar', caminhos: ['app/**'] }],
    }),
  }, { nome: 'Resp', email: 'resp@example.invalid' });
  const b2 = r2.commit({ 'app/pagar.mjs': 'export const v = 1;\n' }, { nome: 'Dev', email: 'dev@example.invalid' });
  const fNfkc = assinar(r2.raiz, a2, b2, r2.chaves.privateKey, { revisor: 'Ａｖａｌｉａｄｏｒａ' });
  assert.doesNotThrow(() => verificar(r2.raiz, a2, b2, fNfkc));
});
