// INFRA-01 R1 (dev), C2: com `E2E_SERVIDOR_EXTERNO=1` o banco do E2E começa de um estado conhecido em cada corrida: o build reusa-se, os dados não.
// `e2e-servidor.mjs --repor` reinicia a API (o `tests.e2e_serve` recria o banco vazio) sem novo build; o banco (com o prefixo) fica no registo e o
// a configuração do Playwright do projeto usa o mesmo. Repositório falso e servidores falsos do crítico (Ronda −1), com um e2e_serve que regista o E2E_DB recebido.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as k from './apoio-k.mjs';

const NEXT = k.FALSO('next-falso.mjs');

function repoE2e() {
  const raiz = k.repo('repor', {
    'frontend/package.json': `${JSON.stringify({ name: 'falso', private: true, scripts: { build: `node "${NEXT}" build`, start: `node "${NEXT}" start` } }, null, 2)}\n`,
    'frontend/app.txt': 'versão 1\n',
    'backend/tests/__init__.py': '',
    'backend/tests/e2e_serve.py': k.readFileSync(k.join(k.TESTES, 'infra-01-e2e-serve-falso.py'), 'utf8'),
    '.gitignore': '.next/\nnode_modules/\n.forge/\n__pycache__/\n*.log\n',
  });
  // o script real do perfil, no mesmo caminho relativo que tem no Forge; o mapa diz onde estão a API e a web
  k.escreve(raiz, { 'forge/mapa-suites.json': k.MAPA });
  k.cpSync(k.join(k.RAIZ, k.SCRIPT.e2eServidor), k.join(raiz, k.SCRIPT.e2eServidor));
  k.commita(raiz, 'script real');
  return raiz;
}
async function ambiente(extra = {}) {
  const log = k.join(k.pasta('repor-log'), 'e2e.jsonl');
  k.writeFileSync(log, '');
  const env = k.ambiente(null, { E2E_API_PORT: String(await k.portaLivre()), E2E_WEB_PORT: String(await k.portaLivre()), E2E_PYTHON: k.python(), E2E_SKIP_DEV: '1', FAKE_E2E_LOG: log, ...extra });
  return { env, log };
}
// corre o script até ao fim (saída 0 = servidores prontos) e devolve o código e o texto
async function corre(raiz, env, ...args) {
  const p = k.spawn(process.execPath, [k.join(raiz, k.SCRIPT.e2eServidor), ...args], { cwd: raiz, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let saida = '';
  p.stdout.on('data', (b) => { saida += b; });
  p.stderr.on('data', (b) => { saida += b; });
  const rc = await new Promise((ok) => { const t = setTimeout(() => { k.mataArvore(p.pid); ok(null); }, 120000); p.on('close', (c) => { clearTimeout(t); ok(c); }); });
  return { rc, saida };
}
function para(env) { for (const porta of [env.E2E_API_PORT, env.E2E_WEB_PORT]) for (const pid of k.pidsNaPorta(+porta)) k.mataArvore(pid); }
const rcZero = (r) => assert.equal(r.rc, 0, `e2e-servidor saiu ${r.rc}: ${r.saida}`); // #594: sem a saída, um «1 !== 0» num merge não diz o que o script recusou
const eventos = (log, ev) => k.lerJsonl(log).filter((e) => e.ev === ev);

test('--repor: a API reinicia-se (processo novo, mesmo banco), sem novo build e com os servidores a responder', async () => {
  const raiz = repoE2e();
  const { env, log } = await ambiente();
  try {
    const a = await corre(raiz, env);
    assert.equal(a.rc, 0, a.saida);
    const [api1] = eventos(log, 'api');
    const r = await corre(raiz, env, '--repor');
    assert.equal(r.rc, 0, r.saida);
    const apis = eventos(log, 'api');
    assert.equal(apis.length, 2, 'a API não foi reiniciada');
    assert.notEqual(apis[1].pid, api1.pid);
    assert.equal(apis[1].db, apis[0].db, 'o banco mudou entre corridas');
    assert.ok(!k.vivo(api1.pid), 'a API velha continua de pé');
    assert.equal(eventos(log, 'build').length, 1, 'o --repor voltou a fazer o build');
    assert.ok((await k.respondeHttp(`http://127.0.0.1:${env.E2E_API_PORT}/api/health`)).ok);
    assert.ok((await k.respondeHttp(`http://127.0.0.1:${env.E2E_WEB_PORT}/login`)).ok);
  } finally { para(env); }
});

test('--repor sem a API de pé: sobe-a como uma corrida normal; sem --repor a API de pé mantém-se', async () => {
  const raiz = repoE2e();
  const { env, log } = await ambiente();
  try {
    rcZero(await corre(raiz, env, '--repor'));
    assert.equal(eventos(log, 'api').length, 1);
    rcZero(await corre(raiz, env));
    assert.equal(eventos(log, 'api').length, 1, 'sem --repor a API de pé foi reiniciada');
  } finally { para(env); }
});

test('--repor sem o PID registado da API de pé: recusa (sai 1) e não toca na API', async () => {
  const raiz = repoE2e();
  const { env, log } = await ambiente();
  try {
    rcZero(await corre(raiz, env));
    const reg = k.join(raiz, 'frontend', '.next', 'e2e-servidor.json');
    const j = k.lerJson(reg);
    delete j.apiPid;
    k.writeFileSync(reg, JSON.stringify(j));
    const r = await corre(raiz, env, '--repor');
    assert.equal(r.rc, 1, r.saida);
    assert.match(r.saida, /não registou o PID/);
    assert.equal(eventos(log, 'api').length, 1);
    assert.ok((await k.respondeHttp(`http://127.0.0.1:${env.E2E_API_PORT}/api/health`)).ok, 'a API de outro foi parada');
  } finally { para(env); }
});

test('o banco do servidor leva o prefixo sem _ final, fica no registo e uma segunda corrida reusa-o; E2E_DB explícito ganha', async () => {
  const raiz = repoE2e();
  const { env, log } = await ambiente({ FORGE_TEST_PREFIXO: 'dev_x_' });
  try {
    rcZero(await corre(raiz, env));
    const [api] = eventos(log, 'api');
    assert.match(api.db, /^dev_x_e2e_[a-f0-9]{8}$/);
    assert.equal(k.lerJson(k.join(raiz, 'frontend', '.next', 'e2e-servidor.json')).db, api.db);
    rcZero(await corre(raiz, env, '--repor'));
    assert.equal(eventos(log, 'api')[1].db, api.db, 'a corrida seguinte mudou de banco');
  } finally { para(env); }
  const outro = await ambiente({ E2E_DB: 'dev_y_e2e_0a0b0c0d' });
  try {
    assert.equal((await corre(repoE2e(), outro.env)).rc, 0);
    assert.equal(eventos(outro.log, 'api')[0].db, 'dev_y_e2e_0a0b0c0d');
  } finally { para(outro.env); }
});

// O caso «playwright.config.ts: em modo externo lê o banco do registo» do projeto anterior testa a configuração do Playwright do PROJETO (não o perfil): está em
// config-playwright-real.mjs, que o job perfil-web-python-ts corre sobre o projeto de exemplo instalado (P19-CI; E1 de 09/12).
