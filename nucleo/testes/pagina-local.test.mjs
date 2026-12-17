// P23 (critério 2): a página local dos formulários (nucleo/formularios/pagina-local.mjs).
// Oráculos fechados:
//   - «nunca escuta fora de 127.0.0.1»: o endereço do servidor é 127.0.0.1; a única chamada a listen usa a constante HOST, que é
//     o literal '127.0.0.1'; e toda a opção de host da lista FORA_DA_LISTA é recusada pela CLI com saída 2;
//   - «nunca grava o que a página não pediu»: corpus de envios inválidos (opção, campo, corpo grande), cada um sem ficheiro gravado;
//   - pedidos de outra origem ou com outro Host (DNS rebinding): corpus de cabeçalhos, cada um com 403.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroFormulario, HOST, main, paginaHtml, servir, validarPerguntas } from '../formularios/pagina-local.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'formularios', 'pagina-local.mjs');
const FORM = {
  titulo: 'Escolha <script>alert(1)</script>',
  perguntas: [
    { id: 'q1', titulo: 'Base de dados', contexto: 'Onde ficam os dados.', opcoes: [{ id: 'a', texto: 'Postgres', o_que_muda: 'um contentor' }, { id: 'b', texto: 'SQLite' }], recomendacao: 'a', porque: 'já existe', origem: 'ADR-0001' },
    { id: 'q2', titulo: 'Deploy', opcoes: [{ id: 'x', texto: 'mais tarde' }] },
  ],
};

const pasta = () => mkdtempSync(join(tmpdir(), 'fv2-pagina-'));

function pedir(url, { method = 'GET', headers = {}, corpo } = {}) {
  return new Promise((ok, falha) => {
    const r = request(url, { method, headers }, (res) => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (t += c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, corpo: t }));
    });
    r.on('error', falha);
    r.end(corpo);
  });
}
const enviar = (url, corpo, headers = {}) =>
  pedir(new URL('/respostas', url), { method: 'POST', corpo, headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } }).catch((e) => ({ status: e.code }));

async function comServidor(fn) {
  const d = pasta();
  const ficheiro = join(d, 'sub', 'respostas.json');
  const { servidor, url } = await servir({ formulario: FORM, ficheiroRespostas: ficheiro });
  try {
    await fn({ url, ficheiro, servidor });
  } finally {
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
    rmSync(d, { recursive: true, force: true });
  }
}

test('as perguntas validam-se: corpus de formulários inválidos, cada um com o campo no erro', () => {
  assert.equal(validarPerguntas(structuredClone(FORM)).titulo, FORM.titulo);
  const com = (f) => { const c = structuredClone(FORM); f(c); return c; };
  for (const [f, campo] of [
    [{}, 'titulo'],
    [{ titulo: 'x', perguntas: [] }, 'perguntas'],
    [com((c) => (c.perguntas[1].id = 'q1')), 'perguntas[1].id'],
    [com((c) => (c.perguntas[0].id = 'Q 1')), 'perguntas[0].id'],
    [com((c) => (c.perguntas[0].opcoes = [])), 'perguntas[0].opcoes'],
    [com((c) => (c.perguntas[0].opcoes[1].id = 'a')), 'perguntas[0].opcoes[1].id'],
    [com((c) => (c.perguntas[0].recomendacao = 'z')), 'perguntas[0].recomendacao'],
    [com((c) => (c.perguntas[0].imagem = 'https://exemplo.invalid/a.png')), 'perguntas[0].imagem'],
    [com((c) => (c.perguntas[0].contexto = '')), 'perguntas[0].contexto'],
  ]) assert.throws(() => validarPerguntas(f), (e) => e instanceof ErroFormulario && e.message.startsWith(campo), campo);
});

test('a página escapa o texto das perguntas, marca a recomendada e só aceita imagens embutidas', () => {
  const html = paginaHtml(FORM);
  assert.ok(!html.includes('<script>'), 'texto das perguntas por escapar');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.match(html, /value="a"> Postgres <strong>\(recomendada\)<\/strong>/);
  assert.match(html, /name="n\.q2"/);
  const img = `data:image/png;base64,${'iVBORw0KGgo='}`;
  assert.ok(paginaHtml({ ...FORM, perguntas: [{ ...FORM.perguntas[0], imagem: img }] }).includes(`<img src="${img}"`));
});

test('o servidor escuta só em 127.0.0.1 e a única chamada a listen usa o literal', async () => {
  assert.equal(HOST, '127.0.0.1');
  const fonte = readFileSync(SCRIPT, 'utf8');
  assert.deepEqual([...fonte.matchAll(/\.listen\(([^)]*)\)/g)].map((m) => m[1].split(',')[1]?.trim()), ['HOST']);
  await comServidor(async ({ url, servidor }) => {
    assert.equal(servidor.address().address, '127.0.0.1');
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const r = await pedir(url);
    assert.equal(r.status, 200);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.ok(r.corpo.includes('Base de dados'));
  });
});

test('um envio válido grava as respostas no ficheiro fixado no arranque; o último envio vale', async () => {
  await comServidor(async ({ url, ficheiro }) => {
    assert.equal((await enviar(url, 'r.q1=b&n.q1=prefiro+simples')).status, 200);
    assert.equal((await enviar(url, 'r.q1=a&n.q2=depois', { origin: url.slice(0, -1) })).status, 200);
    const j = JSON.parse(readFileSync(ficheiro, 'utf8'));
    assert.equal(j.formulario, FORM.titulo);
    assert.match(j.enviado_em, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual(j.respostas, { q1: { opcao: 'a', nota: '' }, q2: { opcao: null, nota: 'depois' } });
  });
});

test('nunca grava o que a página não pediu: corpus de envios inválidos, nenhum ficheiro', async () => {
  await comServidor(async ({ url, ficheiro }) => {
    for (const [corpo, status] of [
      ['r.q1=z', 400],
      ['r.q9=a', 400],
      ['outro=1', 400],
      ['r.q2=a', 400],
      [`n.q1=${'x'.repeat(70 * 1024)}`, 413],
    ]) {
      const r = await enviar(url, corpo);
      // o 413 fecha a ligação a meio do envio: o cliente pode ver o 413 ou a ligação cortada
      assert.ok(r.status === status || (status === 413 && ['ECONNRESET', 'EPIPE'].includes(r.status)), `${corpo.slice(0, 20)} → ${r.status}`);
      assert.equal(existsSync(ficheiro), false, `${corpo.slice(0, 20)} gravou`);
    }
  });
});

test('recusa outro Host (DNS rebinding) e um POST de outra origem: corpus de cabeçalhos, cada um com 403', async () => {
  await comServidor(async ({ url, ficheiro }) => {
    const porta = new URL(url).port;
    for (const host of ['exemplo.invalid', `exemplo.invalid:${porta}`, `127.0.0.1:${Number(porta) + 1}`, '127.0.0.1']) {
      assert.equal((await pedir(url, { headers: { host } })).status, 403, host);
    }
    assert.equal((await pedir(url, { headers: { host: `localhost:${porta}` } })).status, 200);
    for (const origin of ['http://exemplo.invalid', 'null', `http://127.0.0.1:${Number(porta) + 1}`, `https://127.0.0.1:${porta}`]) {
      assert.equal((await enviar(url, 'r.q1=a', { origin })).status, 403, origin);
    }
    assert.equal(existsSync(ficheiro), false);
  });
});

// as opções de host que alguém poderia tentar; todas são recusadas (não existe opção de host)
const FORA_DA_LISTA = [['--host', '0.0.0.0'], ['--host', '::'], ['--host', 'localhost'], ['--host', '192.168.1.10'], ['--endereco', '0.0.0.0'], ['--bind', '0.0.0.0'], ['--porta', 'abc'], ['--porta', '70000']];

test('a CLI recusa toda a opção de host e as perguntas inválidas com saída 2', async () => {
  const d = pasta();
  try {
    const p = join(d, 'p.json');
    writeFileSync(p, JSON.stringify(FORM));
    for (const extra of FORA_DA_LISTA) {
      let e = '';
      assert.equal(await main(['--perguntas', p, '--respostas', join(d, 'r.json'), ...extra], { escrever: () => {}, erro: (t) => (e += t) }), 2, extra.join(' '));
      assert.match(e, /argumento desconhecido/);
    }
    writeFileSync(p, JSON.stringify({ titulo: 'x' }));
    let e = '';
    assert.equal(await main(['--perguntas', p, '--respostas', join(d, 'r.json')], { escrever: () => {}, erro: (t) => (e += t) }), 2);
    assert.match(e, /perguntas inválidas/);
    assert.equal(await main(['--respostas', join(d, 'r.json')], { escrever: () => {}, erro: () => {} }), 2);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('ponta a ponta: o processo com --uma-vez escreve o endereço, grava o envio e sai 0', async () => {
  const d = pasta();
  try {
    const p = join(d, 'p.json'), r = join(d, 'r.json');
    writeFileSync(p, '﻿' + JSON.stringify(FORM));
    const filho = spawn(process.execPath, [SCRIPT, '--perguntas', p, '--respostas', r, '--uma-vez'], { windowsHide: true });
    let saida = '';
    filho.stdout.setEncoding('utf8');
    const url = await new Promise((ok, falha) => {
      filho.stdout.on('data', (c) => {
        saida += c;
        const m = saida.match(/pagina-local: (http:\/\/127\.0\.0\.1:\d+\/)/);
        if (m) ok(m[1]);
      });
      filho.once('exit', (c) => falha(new Error(`saiu ${c} antes do endereço: ${saida}`)));
    });
    const fim = new Promise((ok) => filho.once('exit', ok));
    assert.equal((await enviar(url, 'r.q1=a&r.q2=x')).status, 200);
    assert.equal(await fim, 0);
    assert.deepEqual(JSON.parse(readFileSync(r, 'utf8')).respostas, { q1: { opcao: 'a', nota: '' }, q2: { opcao: 'x', nota: '' } });
    assert.match(saida, /respostas gravadas em /);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
