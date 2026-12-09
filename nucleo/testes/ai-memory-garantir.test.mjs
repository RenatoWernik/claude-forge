// P17, critério 3: o hook SessionStart (nucleo/memoria/ai-memory-garantir.mjs) garante o servidor ai-memory do projeto: arranca-o se
// a porta do projeto não responde; nada faz se responde. Corre o hook como processo (como o Claude Code o corre), com o ai-memory falso,
// o perfil de teste (FORGE_RESPONSAVEL) e CLAUDE_PROJECT_DIR. Oráculos: o registo do binário falso (quantos `serve` e com que
// argumentos), o /healthz da porta depois, a saída 0 sempre, o tempo, e um ouvinte que conta as ligações na porta proibida.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FALSO, NOME, apaga, caixa, lerJsonl, ouvinte, paraServidores } from './apoio/memoria-caixa.mjs';
import { portaLivre } from '../memoria/memoria.mjs';

const HOOK = fileURLToPath(new URL('../memoria/ai-memory-garantir.mjs', import.meta.url));
const limpar = [];
after(async () => { for (const f of limpar.reverse()) await f(); });

// uma caixa com o projeto já instalado: a entrada ai-memory do .mcp.json com o falso, a porta dada e a pasta de dados da caixa
function instalado(porta, o = {}) {
  const c = caixa(o);
  limpar.push(() => apaga(c.dir), () => paraServidores(c));
  c.dd = `${c.dados}/${NOME}`;
  c.url = `http://127.0.0.1:${porta}`;
  writeFileSync(join(c.proj, '.mcp.json'), JSON.stringify({ mcpServers: { 'ai-memory': { type: 'stdio', command: 'node', args: [FALSO, 'mcp-bridge', '--server-url', `${c.url}/mcp`, '--data-dir', c.dd] } } }, null, 2));
  return c;
}
// assíncrono: os servidores falsos deste processo (o «outro», o ouvinte da proibida) têm de poder responder enquanto o hook corre.
// R10: prazos generosos, que só acabam se a condição nunca chegar: cada comando do ai-memory falso (um script node) 30 s em vez de 1,5 s (com a
// carga, o `--version` passava 1,5 s e o hook dizia «binário não encontrado»: 23 de 25 falhas em 30 corridas), a espera pela porta 60 s, o
// servidor falso vivo 180 s (a 2.ª chamada do C3 tem de o achar de pé) e o processo do hook morto só aos 150 s
const hook = (c, env = {}) => new Promise((res) => {
  const t = Date.now();
  const p = spawn(process.execPath, [HOOK], { env: { ...c.env, FORGE_RESPONSAVEL: c.perfilFicheiro, CLAUDE_PROJECT_DIR: c.proj, FORGE_AI_MEMORY_ESPERA_MS: '60000', FORGE_AI_MEMORY_COMANDO_MS: '30000', AIM_FALSO_VIDA_MS: '180000', ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  const morte = setTimeout(() => p.kill(), 150000);
  p.on('close', (status) => { clearTimeout(morte); res({ status, out, ms: Date.now() - t }); });
});
const serves = (c) => lerJsonl(c.registo).filter((x) => x.args.includes('serve'));
const responde = async (url) => { try { return (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) })).status === 200; } catch { return false; } };

test('C3 porta do projeto sem resposta: o hook arranca o servidor escondido (os argumentos do serve), sai 0 e a porta passa a responder', async () => {
  const c = instalado(await portaLivre());
  assert.equal(await responde(c.url), false);
  const r = await hook(c);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /ai-memory: arrancou em http:\/\/127\.0\.0\.1:\d+/);
  assert.deepEqual(serves(c).map((x) => x.args), [['--data-dir', c.dd, 'serve', '--transport', 'http', '--bind', c.url.replace('http://', ''), '--no-watcher']]);
  assert.equal(serves(c)[0].token, false, 'o servidor arrancou com o AI_MEMORY_AUTH_TOKEN no ambiente');
  assert.equal(await responde(c.url), true);
  // a seguir, com a porta a responder e o servidor a ser o deste projeto: nada a fazer, nada escrito, nada lançado
  const r2 = await hook(c);
  assert.equal(r2.status, 0, r2.out);
  assert.equal(r2.out, '');
  assert.equal(serves(c).length, 1, 'o hook lançou um 2.º servidor');
});

// decisão do orquestrador de 09/12 (R10): o prazo de cada comando do ai-memory no hook é 1,5 s por omissão e FORGE_AI_MEMORY_COMANDO_MS
// muda-o. Um `--version` que leva 4 s (mais do que 1,5 s com qualquer carga): sem o botão o hook não acha o binário e não arranca nada; com o
// botão a 30 s (o do hook()) acha-o e arranca o servidor. Os dois saem 0
test('FORGE_AI_MEMORY_COMANDO_MS: sem ele cada comando tem 1,5 s (um --version de 4 s dá «binário não encontrado»); com 30 s o mesmo binário lento arranca o servidor', async () => {
  const c = instalado(await portaLivre());
  const sem = await hook(c, { AIM_FALSO_VERSAO_ATRASO_MS: '4000', FORGE_AI_MEMORY_COMANDO_MS: '' }); // vazio: o hook usa o valor por omissão
  assert.equal(sem.status, 0, sem.out);
  assert.match(sem.out, /binário não encontrado/);
  assert.equal(serves(c).length, 0, 'sem o botão o hook arrancou um servidor');
  const com = await hook(c, { AIM_FALSO_VERSAO_ATRASO_MS: '4000' });
  assert.equal(com.status, 0, com.out);
  assert.match(com.out, /ai-memory: arrancou em http:\/\/127\.0\.0\.1:\d+/);
  assert.equal(serves(c).length, 1);
});

test('C3 a porta responde mas é de outro servidor: não arranca nada, diz o conflito, sai 0', async () => {
  const outro = createServer((_q, s) => s.end('{}'));
  await new Promise((r) => outro.listen(0, '127.0.0.1', r));
  limpar.push(() => new Promise((r) => outro.close(r)));
  const c = instalado(outro.address().port);
  const r = await hook(c);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /CONFLITO/);
  assert.equal(serves(c).length, 0);
});

test('C3 porta proibida pelo perfil no .mcp.json: nenhuma ligação a ela, nada arrancado, sai 0', async () => {
  const proibida = await ouvinte();
  limpar.push(proibida.fecha);
  const c = instalado(proibida.porta, { proibidas: [proibida.porta] });
  const r = await hook(c);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /proibida pelo perfil/);
  assert.equal(serves(c).length, 0);
  assert.equal(proibida.ligacoes.length, 0, 'o hook ligou-se à porta proibida');
});

test('C3 sem a entrada no .mcp.json, ou sem binário: diz uma linha, nada arrancado, sai 0', async () => {
  const c = caixa();
  limpar.push(() => apaga(c.dir));
  let r = await hook(c);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /não instalado neste projeto/);
  assert.deepEqual(lerJsonl(c.registo), []);
  const c2 = instalado(await portaLivre());
  c2.perfil.pastas.ai_memory_binario = null;
  writeFileSync(c2.perfilFicheiro, JSON.stringify(c2.perfil));
  writeFileSync(join(c2.proj, '.mcp.json'), JSON.stringify({ mcpServers: { 'ai-memory': { command: join(c2.dir, 'nao-existe', 'ai-memory'), args: ['mcp-bridge', '--server-url', `${c2.url}/mcp`, '--data-dir', c2.dd] } } }));
  r = await hook(c2, { PATH: '', Path: '' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /binário não encontrado/);
  assert.equal(serves(c2).length, 0);
});

test('C3 o servidor nunca chega a responder: o hook desiste dentro do orçamento, diz-o e sai 0', async () => {
  const c = instalado(await portaLivre());
  const r = await hook(c, { AIM_FALSO_SERVE_SAIDA: '1', FORGE_AI_MEMORY_ESPERA_MS: '1500' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /não arrancou em http:\/\/127\.0\.0\.1:\d+ em 1\.5 s/);
  assert.ok(r.ms < 15000, `${r.ms} ms`);
  assert.equal(serves(c).length, 1);
});
