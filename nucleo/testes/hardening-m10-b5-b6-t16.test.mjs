// Ataques e controlos do ticket T16 (M10 em pre-entrega.mjs, B5 em suite.yml e B6 em interface.sh).
// Só biblioteca padrão do Node; português europeu (ADR-0012).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACOES, renderizar } from '../../bin/forge.mjs';
import { validarConfig } from '../config.mjs';
import { main as preEntregaMain, problemasDaEntrega } from '../motor/pre-entrega.mjs';
import { desafio, verificar } from '../motor/risco.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function criaRepoLoteRisco(t, { comPolitica = true, criticosExtra = [], ficheirosExtra = {} } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'forge-t16-m10-'));
  const origem = mkdtempSync(join(tmpdir(), 'forge-t16-m10-orig-'));
  t.after(() => {
    rmSync(raiz, { recursive: true, force: true });
    rmSync(origem, { recursive: true, force: true });
  });

  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origem], { windowsHide: true });

  const g = (autorNome, autorEmail, ...args) => execFileSync(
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
    g(autorNome, autorEmail, 'add', '-A');
    g(autorNome, autorEmail, 'commit', '-q', '-m', msg);
    return g(autorNome, autorEmail, 'rev-parse', 'HEAD');
  };

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const config = {
    versao: 1,
    projeto: { nome: 'loja-t16' },
    perfil_stack: 't',
    ramos: { principal: 'main', prefixo_lote: 'lote-' },
    entrega_e2e: { ligado: false },
  };
  const baseFicheiros = {
    'forge.config.json': JSON.stringify(config),
    'e2e/checkout.spec.mjs': "import assert from 'node:assert/strict';\nassert.equal(1, 1);\n",
    'app/checkout/pagar.mjs': 'export const pagar = () => 1;\n',
    'docs/guia.md': '# Guia\n',
    ...ficheirosExtra,
  };
  if (comPolitica) {
    baseFicheiros['forge.risco.json'] = JSON.stringify({
      chave: publicKey.export({ type: 'spki', format: 'pem' }),
      revisor: 'revisor@example.invalid',
      criticos: [
        {
          cenario: 'finalizar compra',
          caminhos: ['app/checkout/**'],
          testes_aceitacao: ['e2e/checkout.spec.mjs'],
        },
        ...criticosExtra,
      ],
    });
  }

  g('Autor Base', 'base@example.invalid', 'init', '-q', '-b', 'main');
  commit(baseFicheiros, { autorNome: 'Autor Base', autorEmail: 'base@example.invalid', msg: 'base' });
  g('Autor Base', 'base@example.invalid', 'remote', 'add', 'origin', origem);
  g('Autor Base', 'base@example.invalid', 'branch', 'lote-x');
  g('Autor Base', 'base@example.invalid', 'push', '-q', 'origin', 'main', 'lote-x');
  g('Autor Base', 'base@example.invalid', 'fetch', '-q', 'origin');

  const assinarEVerificar = (destino, ramoOrigem) => {
    const prova = desafio(raiz, destino, ramoOrigem);
    prova.revisor = 'revisor@example.invalid';
    prova.resultados = prova.resultados.map((r) => ({
      ...r,
      antes: 'antes',
      depois: 'depois',
      resultado: 'PASS',
    }));
    const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), privateKey).toString('base64');
    const parecer = join(raiz, '.git', 'parecer-t16.json');
    writeFileSync(parecer, JSON.stringify({ prova, assinatura }));
    verificar(raiz, destino, ramoOrigem, parecer);
  };

  return { raiz, g, commit, assinarEVerificar };
}

test('C1 (M10, ataque): ticket-2 com código crítico após ticket-1 ter alterado o teste protegido em lote-x é recusado em problemasDaEntrega', (t) => {
  const { raiz, g, commit, assinarEVerificar } = criaRepoLoteRisco(t);

  // Ticket 1 altera só o teste protegido e recebe veredito válido contra main.
  g('Autor Um', 'dev1@example.invalid', 'checkout', '-q', '-b', 'ticket-1', 'lote-x');
  commit({ 'e2e/checkout.spec.mjs': "import assert from 'node:assert/strict';\nassert.equal(2, 2);\n" }, {
    autorNome: 'Autor Um',
    autorEmail: 'dev1@example.invalid',
    msg: 'ajusta teste protegido',
  });
  assinarEVerificar('origin/main', 'ticket-1');
  assert.deepEqual(problemasDaEntrega(raiz, { origem: 'ticket-1', destino: 'lote-x' }), []);

  // Integra ticket-1 em lote-x.
  g('Integrador', 'integrador@example.invalid', 'checkout', '-q', 'lote-x');
  g('Integrador', 'integrador@example.invalid', 'merge', '--ff-only', 'ticket-1');

  // Ticket 2 parte de lote-x, altera só o código crítico e recebe veredito válido contra lote-x.
  g('Autor Dois', 'dev2@example.invalid', 'checkout', '-q', '-b', 'ticket-2', 'lote-x');
  commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' }, {
    autorNome: 'Autor Dois',
    autorEmail: 'dev2@example.invalid',
    msg: 'altera codigo critico',
  });
  assinarEVerificar('lote-x', 'ticket-2');

  const problemas = problemasDaEntrega(raiz, { origem: 'ticket-2', destino: 'lote-x' });
  assert.ok(problemas.length >= 1, 'problemasDaEntrega deve recusar ticket-2 antes de entrar em lote-x');
  const texto = problemas.join('\n');
  assert.match(texto, /lote-x/);
  assert.match(texto, /alterou código e teste de aceitação/);
});

test('C1 (M10, controlo 1a): ticket-3 parte de lote-x (com ticket-1 dentro) e altera só docs/guia.md sem falso positivo', async (t) => {
  const { raiz, g, commit, assinarEVerificar } = criaRepoLoteRisco(t);

  g('Autor Um', 'dev1@example.invalid', 'checkout', '-q', '-b', 'ticket-1', 'lote-x');
  commit({ 'e2e/checkout.spec.mjs': "import assert from 'node:assert/strict';\nassert.equal(2, 2);\n" }, {
    autorNome: 'Autor Um',
    autorEmail: 'dev1@example.invalid',
    msg: 'ajusta teste protegido',
  });
  assinarEVerificar('origin/main', 'ticket-1');
  g('Integrador', 'integrador@example.invalid', 'checkout', '-q', 'lote-x');
  g('Integrador', 'integrador@example.invalid', 'merge', '--ff-only', 'ticket-1');

  g('Autor Tres', 'dev3@example.invalid', 'checkout', '-q', '-b', 'ticket-3', 'lote-x');
  commit({ 'docs/guia.md': '# Guia atualizado\n' }, {
    autorNome: 'Autor Tres',
    autorEmail: 'dev3@example.invalid',
    msg: 'documentacao nao critica',
  });

  assert.deepEqual(problemasDaEntrega(raiz, { origem: 'ticket-3', destino: 'lote-x' }), []);
  const saida = [];
  const codigo = await preEntregaMain(['ticket-3', 'lote-x', '--raiz', raiz], {
    escrever: (txt) => saida.push(txt),
    erro: (txt) => saida.push(txt),
  });
  assert.equal(codigo, 0, saida.join(''));
});

test('C1 (M10, controlo 1b): repositório sem forge.risco.json em main permite ticket-1 (teste) em lote-x e ticket-2 (código) sem erro', (t) => {
  const { raiz, g, commit } = criaRepoLoteRisco(t, { comPolitica: false });

  g('Autor Um', 'dev1@example.invalid', 'checkout', '-q', '-b', 'ticket-1', 'lote-x');
  commit({ 'e2e/checkout.spec.mjs': "import assert from 'node:assert/strict';\nassert.equal(2, 2);\n" }, {
    autorNome: 'Autor Um',
    autorEmail: 'dev1@example.invalid',
    msg: 'ajusta teste',
  });
  assert.deepEqual(problemasDaEntrega(raiz, { origem: 'ticket-1', destino: 'lote-x' }), []);

  g('Integrador', 'integrador@example.invalid', 'checkout', '-q', 'lote-x');
  g('Integrador', 'integrador@example.invalid', 'merge', '--ff-only', 'ticket-1');

  g('Autor Dois', 'dev2@example.invalid', 'checkout', '-q', '-b', 'ticket-2', 'lote-x');
  commit({ 'app/checkout/pagar.mjs': 'export const pagar = () => 2;\n' }, {
    autorNome: 'Autor Dois',
    autorEmail: 'dev2@example.invalid',
    msg: 'ajusta codigo',
  });
  assert.deepEqual(problemasDaEntrega(raiz, { origem: 'ticket-2', destino: 'lote-x' }), []);
});

test('C1 (M10, controlo 1c): ticket-4 que altera código de outro cenário crítico sem teste alterado no lote passa com o seu veredito', (t) => {
  const { raiz, g, commit, assinarEVerificar } = criaRepoLoteRisco(t, {
    comPolitica: true,
    criticosExtra: [
      {
        cenario: 'editar perfil',
        caminhos: ['app/perfil/**'],
        testes_aceitacao: ['e2e/perfil.spec.mjs'],
      },
    ],
    ficheirosExtra: {
      'e2e/perfil.spec.mjs': "import assert from 'node:assert/strict';\nassert.equal(1, 1);\n",
      'app/perfil/editar.mjs': 'export const editar = () => 1;\n',
    },
  });

  g('Autor Um', 'dev1@example.invalid', 'checkout', '-q', '-b', 'ticket-1', 'lote-x');
  commit({ 'e2e/checkout.spec.mjs': "import assert from 'node:assert/strict';\nassert.equal(2, 2);\n" }, {
    autorNome: 'Autor Um',
    autorEmail: 'dev1@example.invalid',
    msg: 'ajusta teste checkout',
  });
  assinarEVerificar('origin/main', 'ticket-1');

  g('Integrador', 'integrador@example.invalid', 'checkout', '-q', 'lote-x');
  g('Integrador', 'integrador@example.invalid', 'merge', '--ff-only', 'ticket-1');

  g('Autor Quatro', 'dev4@example.invalid', 'checkout', '-q', '-b', 'ticket-4', 'lote-x');
  commit({ 'app/perfil/editar.mjs': 'export const editar = () => 2;\n' }, {
    autorNome: 'Autor Quatro',
    autorEmail: 'dev4@example.invalid',
    msg: 'ajusta perfil',
  });
  assinarEVerificar('lote-x', 'ticket-4');

  assert.deepEqual(problemasDaEntrega(raiz, { origem: 'ticket-4', destino: 'lote-x' }), []);
});

test('C2 (B5, ataque): concurrency.group em modelos/.github/workflows/suite.yml isola workflow_call com -call-<run_id> mantendo -alvos-<run_id>', () => {
  const modelo = readFileSync(join(RAIZ, 'modelos', '.github', 'workflows', 'suite.yml'), 'utf8').replace(/\r\n/g, '\n');
  const lista = JSON.parse(readFileSync(join(RAIZ, 'modelos', 'marcadores.json'), 'utf8')).marcadores;
  const semComentarios = modelo.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');

  const bloco = semComentarios.match(/^concurrency:\n((?: {2}.*\n)*)/m)?.[1] ?? '';
  assert.match(bloco, /^ {2}cancel-in-progress: true$/m);
  const grupo = bloco.match(/^ {2}group: (.+)$/m)?.[1] ?? '';
  assert.equal(
    grupo,
    "suite-${{ github.ref }}${{ github.event_name == 'workflow_call' && format('-call-{0}', github.run_id) || (github.event.inputs.alvos != '' && format('-alvos-{0}', github.run_id) || '') }}",
  );

  // Confirma que a renderização do modelo mantém intactos ambos os sufixos e sem marcadores soltos.
  const renderizado = renderizar(modelo, {
    config: validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }),
    perfil: {},
    lista,
  });
  assert.ok(renderizado.includes("format('-call-{0}', github.run_id)"));
  assert.ok(renderizado.includes("format('-alvos-{0}', github.run_id)"));
  assert.doesNotMatch(renderizado.replace(ACOES, ''), /\{\{|\}\}/);
});

test('C3 (B6, ataque): interface.sh não usa --token na linha de comando e preserva set -euo pipefail, vercel@39.3.0 e curl', () => {
  const sh = readFileSync(join(RAIZ, 'perfis', 'stack', 'web-python-ts', 'entrega', 'interface.sh'), 'utf8').replace(/\r\n/g, '\n');

  assert.doesNotMatch(sh, /--token\b/, 'interface.sh não pode expor --token em argumentos de processo');
  assert.match(sh, /^set -euo pipefail$/m);
  assert.match(sh, /^npx --yes vercel@39\.3\.0 pull --yes --environment=production$/m);
  assert.match(sh, /^npx --yes vercel@39\.3\.0 build --prod$/m);
  assert.match(sh, /^npx --yes vercel@39\.3\.0 deploy --prebuilt --prod$/m);
  assert.match(sh, /^curl\b.*"\$FORGE_ENTREGA_URL_INTERFACE"/m);
});
