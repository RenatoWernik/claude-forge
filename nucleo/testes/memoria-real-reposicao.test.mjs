// R5 (P17 2b): o caminho de REPOSIÇÃO do nucleo/testes/memoria-real.mjs, sem tocar em nenhum ficheiro real do utilizador.
// O script corre como processo filho (nunca importado: o import corre-o já, com o HOME real) com a raiz do «utilizador» numa caixa
// temporária: HOME/USERPROFILE, CLAUDE_CONFIG_DIR, LOCALAPPDATA/APPDATA/XDG_DATA_HOME e TEMP/TMP/TMPDIR, com cópias sintéticas dos
// ficheiros que o 2b guarda. O binário é um invólucro gerado do ai-memory falso (apoio/ai-memory-falso.mjs, importado no mesmo
// processo, para o PID que o script pára ser o do servidor): os caminhos da caixa vão escritos no próprio invólucro (o rascunho do
// script tira as AIM_FALSO_* do ambiente) e ele recusa escrever fora da caixa. No install-hooks, o invólucro «suja» o utilizador como
// um instalador o faria; o script tem de repor as cópias, sair ≠ 0 e dizer QUE mudou, nunca os valores.
// O PATH do filho fica sem as pastas que têm um ai-memory: se o invólucro falhasse o --version, o resolveBin cairia no real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FALSO } from './apoio/memoria-caixa.mjs';

const SCRIPT = fileURLToPath(new URL('./memoria-real.mjs', import.meta.url));
const PROIBIDAS = JSON.parse(readFileSync(fileURLToPath(new URL('../../perfis/exemplo-responsavel/responsavel.json', import.meta.url)), 'utf8')).portas_proibidas;
const CANARIO = 'CANARIO-R5-VALOR-7f3a'; // curto: nunca é o redator do script (cadeias ≥ 32) que o esconde
const fwd = (p) => String(p).replace(/\\/g, '/');
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));

// a caixa: nomes curtos (o redator do script corta cadeias ≥ 32 sem / \ . :)
function caixa({ sem = [] } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'r5-'));
  const c = { raiz, home: join(raiz, 'u'), cfg: join(raiz, 'cfg'), loc: join(raiz, 'loc'), ad: join(raiz, 'ad'), tmp: join(raiz, 'tmp'), portas: join(raiz, 'portas.txt'), inv: join(raiz, 'inv.mjs') };
  for (const p of [c.home, c.cfg, c.loc, c.ad, c.tmp]) mkdirSync(p, { recursive: true });
  // a pasta global do ai-memory, como o script a resolve (dirs::data_local_dir)
  c.aim = join(process.platform === 'win32' ? c.loc : process.platform === 'darwin' ? join(c.home, 'Library', 'Application Support') : c.loc, 'ai-memory');
  mkdirSync(c.aim, { recursive: true });
  mkdirSync(join(c.home, '.claude'), { recursive: true });
  // as cópias sintéticas (o que existe antes; o resto não existe)
  c.f = {
    settings: join(c.cfg, 'settings.json'),
    settingsLocal: join(c.cfg, 'settings.local.json'),
    claudeJson: join(c.cfg, '.claude.json'),
    homeSettings: join(c.home, '.claude', 'settings.json'),
    homeClaudeJson: join(c.home, '.claude.json'),
    aimConfig: join(c.aim, 'config.toml'),
    aimNovo: join(c.aim, 'hooks.json'),
  };
  writeFileSync(c.f.settings, JSON.stringify({ permissions: { allow: ['Read'] }, hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'eco' }] }] } }, null, 2) + '\n');
  writeFileSync(c.f.claudeJson, JSON.stringify({ numStartups: 1, mcpServers: { outro: { command: 'outro' } }, projects: { '/outro/projeto': { allowedTools: [], mcpServers: {} } } }, null, 2));
  writeFileSync(c.f.homeSettings, JSON.stringify({ theme: 'dark' }) + '\n');
  writeFileSync(c.f.homeClaudeJson, JSON.stringify({ numStartups: 5 }));
  writeFileSync(c.f.aimConfig, '# sintético\nbind = "127.0.0.1:1"\n');
  for (const k of sem) rmSync(c.f[k]);
  c.existentes = ['settings', 'claudeJson', 'homeSettings', 'homeClaudeJson', 'aimConfig'].filter((k) => !sem.includes(k));
  c.shas = Object.fromEntries(c.existentes.map((k) => [k, sha(c.f[k])]));
  return c;
}

// o ambiente do filho: tudo o que o script usa para achar o utilizador e a pasta temporária aponta para a caixa
function ambiente(c) {
  const fora = new Set(['HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'TEMP', 'TMP', 'TMPDIR', 'PATH']);
  const env = {};
  let path = '';
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toUpperCase() === 'PATH') path = v;
    if (fora.has(k.toUpperCase()) || /^(AI_MEMORY_|AIM_FALSO_|FORGE_|CLAUDE_|NODE_TEST_CONTEXT$)/i.test(k)) continue;
    env[k] = v;
  }
  const semAim = path.split(delimiter).filter((d) => d && !['ai-memory', 'ai-memory.exe'].some((n) => existsSync(join(d, n))));
  Object.assign(env, { PATH: semAim.join(delimiter), HOME: c.home, USERPROFILE: c.home, CLAUDE_CONFIG_DIR: c.cfg, LOCALAPPDATA: c.loc, APPDATA: c.ad, XDG_DATA_HOME: c.loc, XDG_CONFIG_HOME: join(c.home, '.config'), TEMP: c.tmp, TMP: c.tmp, TMPDIR: c.tmp });
  return env;
}

// o invólucro do falso: regista a porta do serve, suja o utilizador no install-hooks (só dentro da caixa) e corre o falso em processo
function involucro(c, sujar) {
  const C = { raiz: fwd(c.raiz).toLowerCase(), portas: c.portas, falso: pathToFileURL(FALSO).href, sujar };
  writeFileSync(c.inv, `const C = ${JSON.stringify(C)};
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
const args = process.argv.slice(2);
const dentro = (p) => { const r = resolve(p).replace(/\\\\/g, '/').toLowerCase(); if (!r.startsWith(C.raiz + '/')) throw new Error('invólucro: recusa escrever fora da caixa: ' + p); return p; };
if (args.includes('serve')) { const b = args[args.indexOf('--bind') + 1] ?? ''; appendFileSync(C.portas, b.split(':').pop() + '\\n'); }
if (args.includes('install-hooks')) {
  for (const s of C.sujar) {
    if (s.apaga) { rmSync(dentro(s.apaga), { recursive: true, force: true }); continue; }
    const f = dentro(s.f);
    mkdirSync(dirname(f), { recursive: true });
    if (s.texto) { appendFileSync(f, s.texto); continue; }
    const v = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
    Object.assign(v, s.json ?? {});
    if (s.projetoDaPasta) v.projects = { ...(v.projects ?? {}), [process.cwd()]: s.projetoDaPasta };
    writeFileSync(f, JSON.stringify(v, null, 2));
  }
}
await import(C.falso);
`);
}

// confirma, antes de correr o script, que o filho só vê a caixa e não acha nenhum ai-memory real
function confereCaixa(c, env) {
  const r = spawnSync(process.execPath, ['-e', "const o=require('os');console.log(JSON.stringify({h:o.homedir(),t:o.tmpdir(),e:['CLAUDE_CONFIG_DIR','LOCALAPPDATA','APPDATA','XDG_DATA_HOME'].map(k=>process.env[k])}))"], { env, encoding: 'utf8', windowsHide: true });
  const v = JSON.parse(r.stdout);
  for (const p of [v.h, v.t, ...v.e]) assert.ok(fwd(p).toLowerCase().startsWith(`${fwd(c.raiz).toLowerCase()}/`), `o filho vê ${p} fora da caixa ${c.raiz}`);
  const real = spawnSync('ai-memory', ['--version'], { env, encoding: 'utf8', windowsHide: true });
  assert.ok(real.error, `há um ai-memory no PATH do filho (${real.stdout}): o teste recusa correr`);
  const inv = spawnSync(process.execPath, [c.inv, '--version'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(inv.stdout.trim(), 'ai-memory 3.3.0', `o invólucro não responde ao --version: ${inv.stderr}`);
}

function correScript(c, sujar) {
  involucro(c, sujar);
  const env = ambiente(c);
  confereCaixa(c, env);
  const r = spawnSync(process.execPath, [SCRIPT, '--rascunho', '--binario', c.inv], { env, encoding: 'utf8', timeout: 170000, windowsHide: true });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.ok(out.includes(`binário ${c.inv}`) || fwd(out).includes(`binário ${fwd(c.inv)}`), `o script não usou o invólucro:\n${out}`);
  return { code: r.status, out, falhas: out.split(/\r?\n/).filter((l) => l.startsWith('FALHA: ')) };
}

async function limpa(c) {
  // os servidores falsos que sobrem: pede-se /falso-parar à porta que o invólucro registou (nunca se mata um processo)
  const portas = existsSync(c.portas) ? readFileSync(c.portas, 'utf8').split('\n').map(Number).filter((p) => p && !PROIBIDAS.includes(p)) : [];
  for (const p of new Set(portas)) await fetch(`http://127.0.0.1:${p}/falso-parar`, { signal: AbortSignal.timeout(2000) }).catch(() => {});
  try { rmSync(c.raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch {}
}

const bases = (c) => readdirSync(c.tmp).filter((n) => n.startsWith('p17-real-')).map((n) => join(c.tmp, n));

test('2b, controlo: sem nada a mudar no utilizador, sai 0 com «utilizador: sem diferenças» e as cópias intactas', { timeout: 200000 }, async () => {
  const c = caixa();
  try {
    const r = correScript(c, []);
    assert.deepEqual(r.falhas, [], r.out);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^utilizador: sem diferenças$/m);
    assert.match(r.out, new RegExp(`cópias de segurança: ${c.existentes.length} ficheiros do utilizador`), r.out);
    for (const k of c.existentes) assert.equal(sha(c.f[k]), c.shas[k], `${k} mudou numa corrida sem sujidade`);
    assert.deepEqual(bases(c), [], 'o rascunho devia ter sido apagado');
  } finally { await limpa(c); }
});

test('2b, reposição: uma diferença a nível de utilizador é reposta, o script sai ≠ 0 e diz o quê mudou, sem valores', { timeout: 200000 }, async () => {
  const c = caixa();
  try {
    const sujar = [
      { f: c.f.settings, json: { hooks: { SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: `ai-memory --token ${CANARIO}` }] }] } } },
      { f: c.f.settingsLocal, json: { env: { AI_MEMORY_AUTH_TOKEN: CANARIO } } },
      // .claude.json: as partes de um instalador mudam (mcpServers, a entrada do projeto do rascunho), e uma que não é de instalador
      // (numStartups, das sessões vivas do Claude Code) também: só as primeiras se repõem
      { f: c.f.claudeJson, json: { numStartups: 99, mcpServers: { 'ai-memory': { command: 'ai-memory', env: { AI_MEMORY_AUTH_TOKEN: CANARIO } } } }, projetoDaPasta: { mcpServers: { 'ai-memory': { command: CANARIO } } } },
      { f: c.f.aimConfig, texto: `token = "${CANARIO}"\n` },
      { f: c.f.aimNovo, json: { token: CANARIO } },
    ];
    const r = correScript(c, sujar);
    assert.notEqual(r.code, 0, r.out);
    assert.equal(r.code, 1, r.out);
    // a única razão da falha é o utilizador: o resto da prova (com o falso) passou
    const doUtilizador = r.falhas.filter((l) => l.startsWith('FALHA: utilizador: mudou e foi reposto: '));
    assert.deepEqual(r.falhas, doUtilizador, `falhas que não são do utilizador:\n${r.out}`);
    // diz QUE mudou: cada ficheiro sujo, com o caminho da caixa, e as partes do .claude.json pelo nome
    const nomeia = (f) => doUtilizador.some((l) => fwd(l).toLowerCase().includes(fwd(f).toLowerCase()));
    for (const k of ['settings', 'settingsLocal', 'claudeJson', 'aimConfig', 'aimNovo']) assert.ok(nomeia(c.f[k]), `não diz que ${k} mudou:\n${r.out}`);
    assert.equal(doUtilizador.length, 5, r.out);
    for (const l of doUtilizador) assert.ok(fwd(l).toLowerCase().includes(`${fwd(c.raiz).toLowerCase()}/`), `caminho fora da caixa: ${l}`);
    assert.match(r.out, /\.claude\.json \(partes: [^)]*mcpServers[^)]*projects\[/);
    // sem valores: o canário nunca chega à saída
    assert.ok(!r.out.includes(CANARIO), `um valor chegou à saída:\n${r.out}`);
    // repôs: os estritos byte a byte; o criado foi apagado; o novo da pasta do ai-memory saiu
    for (const k of ['settings', 'aimConfig']) assert.equal(sha(c.f[k]), c.shas[k], `${k} não foi reposto`);
    assert.equal(existsSync(c.f.settingsLocal), false, 'o settings.local.json criado pelo instalador ficou');
    assert.equal(existsSync(c.f.aimNovo), false, 'o ficheiro novo na pasta do ai-memory ficou');
    // o .claude.json: as partes do instalador voltam às da cópia; o resto (das sessões vivas) fica
    const cj = json(c.f.claudeJson);
    assert.deepEqual(cj.mcpServers, { outro: { command: 'outro' } });
    assert.deepEqual(Object.keys(cj.projects), ['/outro/projeto']);
    assert.equal(cj.numStartups, 99, 'a reposição apagou o que não era do instalador');
    assert.ok(!readFileSync(c.f.claudeJson, 'utf8').includes(CANARIO));
    // os que não se sujaram ficam iguais
    for (const k of ['homeSettings', 'homeClaudeJson']) assert.equal(sha(c.f[k]), c.shas[k], `${k} mudou`);
    // as cópias (com credenciais) saem sempre; o rascunho fica (falhou) e é a caixa que o apaga
    const b = bases(c);
    assert.equal(b.length, 1, `rascunho: ${b.join(', ')}`);
    assert.equal(existsSync(join(b[0], 'copias')), false, 'as cópias de segurança ficaram no disco');
  } finally { await limpa(c); }
});

// Os casos de borda da reposição: (1) um .claude.json que não existia e que o instalador cria — as partes de um instalador saem
// e o resto (que uma sessão viva do Claude Code pode ter escrito entretanto) fica; (2) o instalador apaga a pasta de um ficheiro
// guardado, ou (3) apaga um .claude.json — a reposição recria a pasta e o ficheiro em vez de rebentar com as cópias (credenciais)
// ainda no disco e o resto por repor.
test('2b, reposição: um .claude.json criado perde só as partes do instalador; um ficheiro ou uma pasta apagados voltam', { timeout: 200000 }, async () => {
  const c = caixa({ sem: ['homeClaudeJson'] });
  try {
    const sujar = [
      { f: c.f.homeClaudeJson, json: { numStartups: 3, mcpServers: { 'ai-memory': { command: 'ai-memory', env: { AI_MEMORY_AUTH_TOKEN: CANARIO } } } }, projetoDaPasta: { mcpServers: { 'ai-memory': { command: CANARIO } } } },
      { apaga: join(c.home, '.claude') },
      { apaga: c.f.claudeJson },
    ];
    const r = correScript(c, sujar);
    assert.equal(r.code, 1, r.out);
    const doUtilizador = r.falhas.filter((l) => l.startsWith('FALHA: utilizador: mudou e foi reposto: '));
    assert.deepEqual(r.falhas, doUtilizador, `falhas que não são do utilizador:\n${r.out}`);
    const nomeia = (f) => doUtilizador.some((l) => fwd(l).toLowerCase().includes(fwd(f).toLowerCase()));
    for (const k of ['homeClaudeJson', 'homeSettings', 'claudeJson']) assert.ok(nomeia(c.f[k]), `não diz que ${k} mudou:\n${r.out}`);
    assert.equal(doUtilizador.length, 3, r.out);
    assert.ok(!r.out.includes(CANARIO), `um valor chegou à saída:\n${r.out}`);
    assert.equal(sha(c.f.homeSettings), c.shas.homeSettings, 'o settings.json cuja pasta foi apagada não voltou');
    assert.equal(sha(c.f.claudeJson), c.shas.claudeJson, 'o .claude.json apagado não voltou');
    const cj = json(c.f.homeClaudeJson);
    assert.equal(cj.mcpServers, undefined, 'o mcpServers do instalador ficou no .claude.json que não existia');
    assert.deepEqual(Object.keys(cj.projects ?? {}), [], 'a entrada do projeto do rascunho ficou');
    assert.equal(cj.numStartups, 3, 'a reposição apagou o que não era do instalador');
    assert.ok(!readFileSync(c.f.homeClaudeJson, 'utf8').includes(CANARIO));
    for (const k of ['settings', 'aimConfig']) assert.equal(sha(c.f[k]), c.shas[k], `${k} mudou`);
    const b = bases(c);
    assert.equal(b.length, 1, `rascunho: ${b.join(', ')}`);
    assert.equal(existsSync(join(b[0], 'copias')), false, 'as cópias de segurança ficaram no disco');
  } finally { await limpa(c); }
});

// Um .claude.json que não existia conta sempre como mudança (saída 1), mesmo sem nenhuma parte de instalador: o que lá está fica.
test('2b, reposição: um .claude.json criado sem partes de instalador conta como mudança e fica como está', { timeout: 200000 }, async () => {
  const c = caixa({ sem: ['homeClaudeJson'] });
  try {
    const r = correScript(c, [{ f: c.f.homeClaudeJson, json: { numStartups: 7 } }]);
    assert.equal(r.code, 1, r.out);
    assert.equal(r.falhas.length, 1, r.out);
    assert.ok(fwd(r.falhas[0]).toLowerCase().includes(fwd(c.f.homeClaudeJson).toLowerCase()) && r.falhas[0].includes('não existia'), r.out);
    assert.deepEqual(json(c.f.homeClaudeJson), { numStartups: 7 });
    for (const k of c.existentes) assert.equal(sha(c.f[k]), c.shas[k], `${k} mudou`);
  } finally { await limpa(c); }
});
