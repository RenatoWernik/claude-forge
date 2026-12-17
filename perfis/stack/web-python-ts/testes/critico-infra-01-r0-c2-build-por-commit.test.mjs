// INFRA-01, C2 (Ronda −1, crítico): build uma vez por commit.
// Contrato (#263): um script (o gancho e2e.servidor do perfil, perfis/stack/web-python-ts/e2e-servidor.mjs) arranca a API e a web de teste reusando o build quando o commit da worktree
// não mudou, e o playwright.config.ts usa reuseExistingServer: true quando esse servidor está de pé. Oráculo: 2 corridas seguidas no mesmo commit → o 2.º
// next build não corre (log); um commit novo → corre.
// O repositório falso tem um frontend cujo `npm run build`/`npm run start` são o critico-infra-01-r0-next-falso.mjs (regista cada build) e um backend cujo
// `tests.e2e_serve` é o critico-infra-01-r0-e2e-serve-falso.py; o script real do perfil é copiado para lá e corridos com o cwd na raiz dele.
// Interface assumida: critico-infra-01-r0-comum.mjs (SCRIPT.e2eServidor, E2E_API_PORT/E2E_WEB_PORT, E2E_PYTHON).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import * as k from './apoio-k.mjs';

const NEXT = k.FALSO('next-falso.mjs');

function repoE2e() {
  const raiz = k.repo('c2', {
    'frontend/package.json': `${JSON.stringify({ name: 'falso', private: true, scripts: { build: `node "${NEXT}" build`, start: `node "${NEXT}" start` } }, null, 2)}\n`,
    'frontend/app.txt': 'versão 1\n',
    'backend/tests/__init__.py': '',
    'backend/tests/e2e_serve.py': k.readFileSync(k.FALSO('e2e-serve-falso.py'), 'utf8'),
    '.gitignore': '.next/\n.next-*/\nnode_modules/\n.forge/\n__pycache__/\n*.log\n',
  });
  // o script real do perfil, no mesmo caminho relativo que tem no Forge; o mapa diz onde estão a API e a web
  k.escreve(raiz, { 'forge/mapa-suites.json': k.MAPA });
  k.cpSync(k.join(k.RAIZ, k.SCRIPT.e2eServidor), k.join(raiz, k.SCRIPT.e2eServidor));
  k.commita(raiz, 'script real');
  return raiz;
}
async function ambienteE2e(extra = {}) {
  const log = k.join(k.pasta('c2-log'), 'e2e.jsonl');
  k.writeFileSync(log, '');
  const env = k.ambiente(null, { E2E_API_PORT: String(await k.portaLivre()), E2E_WEB_PORT: String(await k.portaLivre()), E2E_PYTHON: k.python(),
    E2E_DB: 'critico_infra01_e2e_falso', E2E_SKIP_DEV: '1', FAKE_E2E_LOG: log, ...extra });
  return { env, log };
}
// arranca o script e espera até a API e a web responderem (ou o script falhar)
async function sobe(raiz, env, ms = 150000) {
  const script = k.join(raiz, k.SCRIPT.e2eServidor);
  const p = k.spawn(process.execPath, [script], { cwd: raiz, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let saida = '', rc = null;
  p.stdout.on('data', (b) => { saida += b; });
  p.stderr.on('data', (b) => { saida += b; });
  p.on('close', (c) => { rc = c; });
  const t0 = Date.now();
  let saiuEm = null;
  while (Date.now() - t0 < ms) {
    const [api, web] = await Promise.all([k.respondeHttp(`http://127.0.0.1:${env.E2E_API_PORT}/api/health`), k.respondeHttp(`http://127.0.0.1:${env.E2E_WEB_PORT}/login`)]);
    if (api.ok && web.ok && (rc === null || rc === 0)) return { ok: true, p, web: web.texto, saida: () => saida };
    if (rc !== null && rc !== 0) return { ok: false, rc, p, saida: () => saida };
    if (rc === 0) { saiuEm ??= Date.now(); if (Date.now() - saiuEm > 10000) return { ok: false, rc, p, saida: () => `${saida}\n(o script saiu com 0 e os servidores não responderam)` }; }
    await k.dorme(300);
  }
  return { ok: false, rc, p, saida: () => `${saida}\n(tempo esgotado)` };
}
function para(s, env) {
  if (s?.p) k.mataArvore(s.p.pid);
  for (const porta of [env.E2E_API_PORT, env.E2E_WEB_PORT]) for (const pid of k.pidsNaPorta(+porta)) k.mataArvore(pid);
}
const builds = (log) => k.lerJsonl(log).filter((e) => e.ev === 'build');
const exige = () => assert.ok(k.existsSync(k.join(k.RAIZ, k.SCRIPT.e2eServidor)), `${k.SCRIPT.e2eServidor} não existe (C2)`);

test('C2 duas corridas seguidas no mesmo commit: o 2.º build não corre e a web serve o build da 1.ª', async () => {
  exige();
  const raiz = repoE2e();
  const { env, log } = await ambienteE2e();
  let s1, s2;
  try {
    s1 = await sobe(raiz, env);
    assert.ok(s1.ok, `1.ª corrida: ${s1.saida().slice(-1500)}`);
    assert.equal(builds(log).length, 1, '1.ª corrida sem build');
    para(s1, env);
    s2 = await sobe(raiz, env);
    assert.ok(s2.ok, `2.ª corrida: ${s2.saida().slice(-1500)}`);
    assert.equal(builds(log).length, 1, 'o mesmo commit voltou a fazer o build');
    assert.equal(s2.web, builds(log)[0].id, 'a web da 2.ª corrida não serve o build da 1.ª');
  } finally { para(s1, env); para(s2, env); }
});

test('C2 commit novo: o build corre outra vez', async () => {
  exige();
  const raiz = repoE2e();
  const { env, log } = await ambienteE2e();
  let s1, s2;
  try {
    s1 = await sobe(raiz, env);
    assert.ok(s1.ok, s1.saida().slice(-1500));
    para(s1, env);
    k.escreve(raiz, { 'frontend/app.txt': 'versão 2\n' });
    k.commita(raiz, 'muda o frontend');
    s2 = await sobe(raiz, env);
    assert.ok(s2.ok, s2.saida().slice(-1500));
    assert.equal(builds(log).length, 2, 'um commit novo reusou o build do anterior');
    assert.equal(s2.web, builds(log)[1].id, 'a web serve o build velho');
  } finally { para(s1, env); para(s2, env); }
});

test('C2 servidor ainda de pé: a 2.ª corrida reusa-o sem build e sem erro de porta', async () => {
  exige();
  const raiz = repoE2e();
  const { env, log } = await ambienteE2e();
  let s1, s2;
  try {
    s1 = await sobe(raiz, env);
    assert.ok(s1.ok, s1.saida().slice(-1500));
    s2 = await sobe(raiz, env);
    assert.ok(s2.ok, `com o servidor de pé a 2.ª corrida falhou: ${s2.saida().slice(-1500)}`);
    assert.equal(builds(log).length, 1);
  } finally { para(s1, env); para(s2, env); }
});

test('C2 build que falha não marca o commit como construído: a corrida seguinte faz o build', async () => {
  exige();
  const raiz = repoE2e();
  const { env, log } = await ambienteE2e();
  let s1, s2;
  try {
    s1 = await sobe(raiz, { ...env, FAKE_BUILD_FALHA: '1' }, 60000);
    assert.ok(!s1.ok, 'com o build a falhar o servidor «subiu»');
    para(s1, env);
    s2 = await sobe(raiz, env);
    assert.ok(s2.ok, s2.saida().slice(-1500));
    assert.equal(builds(log).length, 2, 'o build falhado ficou a contar como feito');
    assert.equal(s2.web, builds(log)[1].id);
  } finally { para(s1, env); para(s2, env); }
});

test('C2 alteração por commitar no frontend: o build corre (nunca serve código velho como se fosse o atual)', async () => {
  exige();
  const raiz = repoE2e();
  const { env, log } = await ambienteE2e();
  let s1, s2;
  try {
    s1 = await sobe(raiz, env);
    assert.ok(s1.ok, s1.saida().slice(-1500));
    para(s1, env);
    k.escreve(raiz, { 'frontend/app.txt': 'versão 2 por commitar\n' });
    s2 = await sobe(raiz, env);
    assert.ok(s2.ok, s2.saida().slice(-1500));
    assert.equal(builds(log).length, 2, 'a árvore mudou (sem commit) e o build velho foi reusado: o E2E testaria código que já não é o da worktree');
  } finally { para(s1, env); para(s2, env); }
});

// O caso «C2 playwright.config.ts: reuseExistingServer» do projeto anterior testa a configuração do Playwright do PROJETO (não o perfil): está em
// config-playwright-real.mjs, que o job perfil-web-python-ts corre sobre o projeto de exemplo instalado (P19-CI; E1 de 09/12).
