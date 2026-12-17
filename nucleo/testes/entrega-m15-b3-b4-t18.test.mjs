// Ataques e controlos pré-código do ticket T18 (M15 nos adaptadores, B3 em entrega/perfis/verificador, B4 PT-PT).
// Só biblioteca padrão do Node; português europeu (ADR-0012).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as entrega from '../entrega/entrega.mjs';
import { validarPerfilBase, validarPerfilStack } from '../config.mjs';
import { validar as validarRisco } from '../motor/risco.mjs';
import { TERMOS, verificarTexto } from '../../scripts/verificar-agnostico.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { ErroEntrega, bashDe, lerAdaptador } = entrega;

const paraPosix = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, l) => `/${l.toLowerCase()}`);

const JQ_SHIM = `#!/usr/bin/env node
import { readFileSync } from 'node:fs';

function evalJq(expr, input, vars = {}) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    if (/\\s/.test(expr[i])) { i++; continue; }
    if (expr[i] === '"') {
      let j = i + 1;
      const parts = [];
      let cur = '';
      while (j < expr.length && expr[j] !== '"') {
        if (expr[j] === '\\\\' && expr[j + 1] === '(') {
          if (cur) { parts.push({ lit: cur }); cur = ''; }
          j += 2;
          let depth = 1;
          const start = j;
          while (j < expr.length && depth > 0) {
            if (expr[j] === '"') { j++; while (j < expr.length && expr[j] !== '"') { if (expr[j] === '\\\\') j++; j++; } }
            else if (expr[j] === '(') depth++;
            else if (expr[j] === ')') depth--;
            if (depth > 0) j++;
          }
          parts.push({ sub: expr.slice(start, j) });
          j++;
        } else if (expr[j] === '\\\\') {
          const n = expr[j + 1];
          cur += n === 'n' ? '\\n' : n === 't' ? '\\t' : n === 'r' ? '\\r' : n;
          j += 2;
        } else {
          cur += expr[j++];
        }
      }
      if (cur || parts.length === 0) parts.push({ lit: cur });
      tokens.push({ t: 'str', parts });
      i = j + 1;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '//'].includes(two)) { tokens.push({ t: 'op', v: two }); i += 2; continue; }
    if (expr[i] === '.') {
      const m = /^\\.([A-Za-z_]\\w*)/.exec(expr.slice(i));
      if (m) { tokens.push({ t: 'prop', v: m[1] }); i += m[0].length; continue; }
      tokens.push({ t: '.', v: '.' }); i++; continue;
    }
    if ('|()[],:+-<>?'.includes(expr[i])) { tokens.push({ t: expr[i], v: expr[i] }); i++; continue; }
    if (expr[i] === '$') {
      const m = /^\\$([A-Za-z_]\\w*)/.exec(expr.slice(i));
      tokens.push({ t: 'var', v: m[1] }); i += m[0].length; continue;
    }
    const num = /^\\d+(?:\\.\\d+)?/.exec(expr.slice(i));
    if (num) { tokens.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_]\\w*/.exec(expr.slice(i));
    if (id) { tokens.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    throw new Error('caractere inesperado: ' + expr[i]);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const eat = (t, v) => (peek()?.t === t && (v === undefined || peek().v === v) ? next() : null);
  const expect = (t, v) => { const r = eat(t, v); if (!r) throw new Error('token inesperado'); return r; };

  const parseExpr = () => parsePipe();
  function parsePipe() {
    let left = parseOr();
    while (eat('|')) left = { k: 'pipe', left, right: parseOr() };
    return left;
  }
  function parseOr() {
    let left = parseAlt();
    while (eat('id', 'or')) left = { k: 'or', left, right: parseAlt() };
    return left;
  }
  function parseAlt() {
    let left = parseAnd();
    while (eat('op', '//')) left = { k: 'alt', left, right: parseAnd() };
    return left;
  }
  function parseAnd() {
    let left = parseCmp();
    while (eat('id', 'and')) left = { k: 'and', left, right: parseCmp() };
    return left;
  }
  function parseCmp() {
    let left = parseAdd();
    while ((peek()?.t === 'op' && ['==', '!=', '<=', '>='].includes(peek().v)) || peek()?.t === '<' || peek()?.t === '>') {
      const op = next().v;
      left = { k: 'cmp', op, left, right: parseAdd() };
    }
    return left;
  }
  function parseAdd() {
    let left = parsePostfix();
    while (peek()?.t === '+' || peek()?.t === '-') {
      const op = next().v;
      left = { k: 'add', op, left, right: parsePostfix() };
    }
    return left;
  }
  function parsePostfix() {
    let node = parsePrimary();
    while (true) {
      if (eat('[')) { const idx = parseExpr(); expect(']'); node = { k: 'idx', node, idx, opt: !!eat('?') }; }
      else if (peek()?.t === 'prop') { const key = next().v; node = { k: 'prop', node, key, opt: !!eat('?') }; }
      else if (eat('?')) { node = { k: 'try', node }; }
      else break;
    }
    return node;
  }
  function parsePrimary() {
    if (eat('(')) { const e = parseExpr(); expect(')'); return e; }
    if (eat('id', 'if')) {
      const branches = [];
      const cond = parseExpr(); expect('id', 'then'); branches.push({ cond, body: parseExpr() });
      while (eat('id', 'elif')) { const c = parseExpr(); expect('id', 'then'); branches.push({ cond: c, body: parseExpr() }); }
      const elseBranch = eat('id', 'else') ? parseExpr() : { k: 'dot' };
      expect('id', 'end');
      return { k: 'if', branches, elseBranch };
    }
    if (peek()?.t === 'prop') return { k: 'prop', node: { k: 'dot' }, key: next().v, opt: !!eat('?') };
    if (eat('.')) {
      if (eat('[')) { const idx = parseExpr(); expect(']'); return { k: 'idx', node: { k: 'dot' }, idx, opt: !!eat('?') }; }
      return { k: 'dot' };
    }
    if (peek()?.t === 'str') return { k: 'str', parts: next().parts };
    if (peek()?.t === 'num') return { k: 'lit', v: next().v };
    if (peek()?.t === 'var') return { k: 'var', name: next().v };
    if (peek()?.t === 'id') {
      const id = next().v;
      if (id === 'null') return { k: 'lit', v: null };
      if (id === 'true') return { k: 'lit', v: true };
      if (id === 'false') return { k: 'lit', v: false };
      if (eat('(')) { const arg = peek()?.t === ')' ? null : parseExpr(); expect(')'); return { k: 'call', id, arg }; }
      return { k: 'call', id, arg: null };
    }
    throw new Error('expressão jq inválida');
  }

  const ast = parseExpr();
  if (pos < tokens.length) throw new Error('token restante');
  const truthy = (v) => v !== false && v !== null;
  const jqType = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
  const EMPTY = Symbol('empty');
  function run(node, val) {
    switch (node.k) {
      case 'dot': return val;
      case 'lit': return node.v;
      case 'var': return vars[node.name] ?? null;
      case 'str': return node.parts.map((p) => ('lit' in p ? p.lit : (() => { const r = evalJq(p.sub, val, vars); return typeof r === 'string' ? r : JSON.stringify(r); })())).join('');
      case 'prop': {
        const b = run(node.node, val);
        if (b === EMPTY) return EMPTY;
        if (b === null) return null;
        if (typeof b !== 'object' || Array.isArray(b)) { if (node.opt) return EMPTY; throw new Error('tipo inválido'); }
        return Object.hasOwn(b, node.key) ? b[node.key] : null;
      }
      case 'idx': {
        const b = run(node.node, val), idx = run(node.idx, val);
        if (b === EMPTY || idx === EMPTY) return EMPTY;
        if (b === null) return null;
        if (Array.isArray(b) && typeof idx === 'number') return idx < b.length ? b[idx] : null;
        if (typeof b === 'object' && !Array.isArray(b) && typeof idx === 'string') return Object.hasOwn(b, idx) ? b[idx] : null;
        if (node.opt) return EMPTY;
        throw new Error('índice inválido');
      }
      case 'pipe': { const l = run(node.left, val); return l === EMPTY ? EMPTY : run(node.right, l); }
      case 'or': return truthy(run(node.left, val)) || truthy(run(node.right, val));
      case 'and': return truthy(run(node.left, val)) && truthy(run(node.right, val));
      case 'alt': { const l = run(node.left, val); return l === EMPTY || l === null || l === false ? run(node.right, val) : l; }
      case 'cmp': {
        const l = run(node.left, val), r = run(node.right, val);
        if (node.op === '==') return JSON.stringify(l) === JSON.stringify(r);
        if (node.op === '!=') return JSON.stringify(l) !== JSON.stringify(r);
        return node.op === '<' ? l < r : node.op === '>' ? l > r : node.op === '<=' ? l <= r : l >= r;
      }
      case 'add': {
        const l = run(node.left, val), r = run(node.right, val);
        return node.op === '+' ? (l === null ? r : r === null ? l : l + r) : l - r;
      }
      case 'if': { for (const b of node.branches) if (truthy(run(b.cond, val))) return run(b.body, val); return run(node.elseBranch, val); }
      case 'try': { try { return run(node.node, val); } catch { return EMPTY; } }
      case 'call': {
        if (node.id === 'type') return jqType(val);
        if (node.id === 'length') return val === null ? 0 : (Array.isArray(val) || typeof val === 'string') ? val.length : Object.keys(val).length;
        if (node.id === 'not') return !truthy(val);
        if (node.id === 'empty') return EMPTY;
        if (node.id === 'tostring') return typeof val === 'string' ? val : JSON.stringify(val);
        if (node.id === 'has') { const k = run(node.arg, val); return val !== null && typeof val === 'object' && Object.hasOwn(val, k); }
        if (node.id === 'select') return truthy(run(node.arg, val)) ? val : EMPTY;
        if (node.id === 'error') throw new Error(String(node.arg ? run(node.arg, val) : val));
        throw new Error('função desconhecida: ' + node.id);
      }
    }
  }
  const out = run(ast, input);
  return { out, empty: out === EMPTY };
}

const args = process.argv.slice(2);
let raw = false, exitStatus = false, expr = null;
const vars = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--arg') { vars[args[++i]] = args[++i]; }
  else if (a.startsWith('-') && a.length > 1) {
    for (const c of a.slice(1)) {
      if (c === 'r') raw = true;
      else if (c === 'e') exitStatus = true;
      else { console.error('flag não suportada: -' + c); process.exit(2); }
    }
  } else if (expr === null) expr = a;
}
let data;
try {
  const txt = readFileSync(0, 'utf8').trim();
  if (!txt) throw new Error('entrada vazia');
  data = JSON.parse(txt);
} catch (e) {
  console.error('parse error: ' + e.message);
  process.exit(5);
}
try {
  const { out, empty } = evalJq(expr ?? '.', data, vars);
  if (empty) process.exit(exitStatus ? 4 : 0);
  console.log(raw && typeof out === 'string' ? out : JSON.stringify(out));
  if (exitStatus && (out === false || out === null)) process.exit(1);
} catch (e) {
  console.error('jq: error: ' + e.message);
  process.exit(5);
}
`;

function criarShims(t, shims) {
  const dir = mkdtempSync(join(tmpdir(), 't18-shims-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [nome, conteudo] of Object.entries(shims)) {
    const f = join(dir, nome);
    writeFileSync(f, conteudo.replace(/\r\n/g, '\n'));
    chmodSync(f, 0o755);
  }
  const posixDir = paraPosix(dir);
  writeFileSync(join(dir, 'env.sh'), `export PATH="${posixDir}:$PATH"\n`);
  const env = { ...process.env, BASH_ENV: join(dir, 'env.sh') };
  delete env.Path;
  env.PATH = `${dir}${delimiter}${process.env.PATH ?? process.env.Path ?? ''}`;
  return { dir, posixDir, env };
}

function correrAtual(nomeAdaptador, env) {
  const cmd = lerAdaptador(null, nomeAdaptador).comandos.atual;
  return spawnSync(bashDe(env), ['-c', cmd], { env, encoding: 'utf8', windowsHide: true });
}

const temJqReal = () => spawnSync('jq', ['--version'], { encoding: 'utf8', windowsHide: true }).status === 0;

// --- C1 (M15): primeira publicação (@ausente) nos adaptadores vps, fly, railway, render ---

test('C1 (M15): nenhum adaptador usa || true e qualquer pipeline mantém pipefail', () => {
  for (const nome of ['cloud-run', 'fly', 'railway', 'render', 'vps']) {
    const atual = lerAdaptador(null, nome).comandos.atual;
    assert.doesNotMatch(atual, /\|\|\s*true\b/, nome);
    if (atual.includes(' | ')) assert.match(atual, /set -e?o pipefail/, nome);
  }
});

test('C1 (M15, vps): controlo, primeira publicação (@ausente) e falha fechada de SSH com shim real no PATH', (t) => {
  const pastaVps = mkdtempSync(join(tmpdir(), 't18-vps-'));
  t.after(() => rmSync(pastaVps, { recursive: true, force: true }));
  const sshShim = `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
if (process.env.SHIM_SSH_MODO === 'erro') {
  console.error('ssh: connect to host vps.example.invalid: Connection refused');
  process.exit(255);
}
const args = process.argv.slice(2);
const comValor = new Set(['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w']);
let i = 0;
while (i < args.length && args[i].startsWith('-')) {
  i += comValor.has(args[i]) ? 2 : 1;
}
const cmd = args.slice(i + 1).join(' ');
const r = spawnSync('sh', ['-c', cmd], { stdio: 'inherit', windowsHide: true });
process.exit(r.status ?? 1);
`;
  const { env, posixDir } = criarShims(t, { ssh: sshShim });
  const whichSsh = spawnSync(bashDe(env), ['-c', 'command -v ssh'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(whichSsh.stdout.trim(), `${posixDir}/ssh`, 'o shim ssh tem de interceptar o comando do bash');

  const envVps = {
    ...env,
    VPS_UTILIZADOR: 'deploy',
    VPS_HOST: 'vps.example.invalid',
    VPS_PASTA: paraPosix(pastaVps),
  };

  // Controlo 1: serviço existente com .forge-imagem preenchido
  writeFileSync(join(pastaVps, '.forge-imagem'), 'ghcr.io/dona/proj:v1\n');
  let r = correrAtual('vps', { ...envVps, SHIM_SSH_MODO: 'ok' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ghcr.io/dona/proj:v1');

  // Controlo 2 (erro real de SSH): falha fechado sem imprimir @ausente (mesmo com ficheiro ausente)
  rmSync(join(pastaVps, '.forge-imagem'));
  r = correrAtual('vps', { ...envVps, SHIM_SSH_MODO: 'erro' });
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /@ausente/);
  assert.match(r.stderr, /Connection refused/);

  // Ataque pré-código: ficheiro ausente na primeira publicação -> @ausente e saída 0
  r = correrAtual('vps', { ...envVps, SHIM_SSH_MODO: 'ok' });
  assert.equal(r.status, 0, `vps ausente devia sair 0 com @ausente (stderr: ${r.stderr})`);
  assert.equal(r.stdout.trim(), '@ausente');
});

test('C1 (M15, fly): controlo, @ausente (null e []) e erros reais de flyctl/JSON/campos com shim no PATH', (t) => {
  const flyShim = `#!/usr/bin/env node
if (process.env.SHIM_FLY_ERRO) {
  console.error(process.env.SHIM_FLY_ERRO);
  process.exit(1);
}
process.stdout.write(process.env.SHIM_FLY_OUT ?? '');
`;
  const shims = { flyctl: flyShim };
  if (!temJqReal()) shims.jq = JQ_SHIM;
  const { env, posixDir } = criarShims(t, shims);
  const whichFly = spawnSync(bashDe(env), ['-c', 'command -v flyctl'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(whichFly.stdout.trim(), `${posixDir}/flyctl`, 'o shim flyctl tem de interceptar o comando');

  const envFly = { ...env, FLY_APP: 'app-teste' };

  // Controlo 1: array e objeto com imagem válida
  for (const out of [
    JSON.stringify([{ Registry: 'registry.fly.io', Repository: 'app-teste', Tag: 'v1' }]),
    JSON.stringify({ Registry: 'registry.fly.io', Repository: 'app-teste', Tag: 'v2' }),
  ]) {
    const r = correrAtual('fly', { ...envFly, SHIM_FLY_OUT: out });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout.trim(), /^registry\.fly\.io\/app-teste:v[12]$/);
  }

  // Controlo 2 (falha fechada): flyctl sai 1 e JSON inválido saem != 0 sem @ausente
  for (const extra of [{ SHIM_FLY_ERRO: 'Error: unauthorized' }, { SHIM_FLY_OUT: '{nao-e-json' }]) {
    const r = correrAtual('fly', { ...envFly, ...extra });
    assert.notEqual(r.status, 0, `fly devia falhar fechado para ${JSON.stringify(extra)}, obteve stdout=${r.stdout}`);
    assert.doesNotMatch(r.stdout, /@ausente/);
  }

  // Ataques pré-código: campos ausentes devem falhar fechado, e [] / null devem devolver @ausente
  for (const out of ['{}', JSON.stringify([{ Registry: 'registry.fly.io' }])]) {
    const r = correrAtual('fly', { ...envFly, SHIM_FLY_OUT: out });
    assert.notEqual(r.status, 0, `fly devia falhar fechado com campos em falta (${out}), obteve stdout=${r.stdout}`);
    assert.doesNotMatch(r.stdout, /@ausente/);
  }
  for (const out of ['[]', 'null']) {
    const r = correrAtual('fly', { ...envFly, SHIM_FLY_OUT: out });
    assert.equal(r.status, 0, `fly com ${out} devia sair 0 (stderr: ${r.stderr})`);
    assert.equal(r.stdout.trim(), '@ausente', `fly com ${out} devia imprimir @ausente`);
  }
});

for (const nomeAdaptador of ['railway', 'render']) {
  test(`C1 (M15, ${nomeAdaptador}): controlo, not found / manifest unknown -> @ausente, e erros reais falham fechado`, (t) => {
    const dockerShim = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] !== 'buildx' || args[1] !== 'imagetools' || args[2] !== 'inspect') {
  console.error('chamada inesperada: ' + args.join(' '));
  process.exit(2);
}
if (process.env.SHIM_DOCKER_ERR) console.error(process.env.SHIM_DOCKER_ERR);
if (process.env.SHIM_DOCKER_OUT) process.stdout.write(process.env.SHIM_DOCKER_OUT);
process.exit(Number(process.env.SHIM_DOCKER_CODE ?? '0'));
`;
    const { env, posixDir } = criarShims(t, { docker: dockerShim });
    const whichDocker = spawnSync(bashDe(env), ['-c', 'command -v docker'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(whichDocker.stdout.trim(), `${posixDir}/docker`, 'o shim docker tem de interceptar o comando');

    const envReg = { ...env, FORGE_ENTREGA_REPOSITORIO: 'ghcr.io/dona/proj' };
    const digest = `sha256:${'a'.repeat(64)}`;

    // Controlo 1: digest existente
    let r = correrAtual(nomeAdaptador, { ...envReg, SHIM_DOCKER_OUT: `${digest}\n`, SHIM_DOCKER_CODE: '0' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), `ghcr.io/dona/proj@${digest}`);

    // Controlo 2 (erros reais): autenticação, daemon parado, rate limit -> saída != 0 e sem @ausente
    for (const errMsg of [
      'ERROR: unauthorized: authentication required\n',
      'Cannot connect to the Docker daemon at unix:///var/run/docker.sock\n',
      'ERROR: toomanyrequests: You have reached your pull rate limit\n',
    ]) {
      r = correrAtual(nomeAdaptador, { ...envReg, SHIM_DOCKER_ERR: errMsg, SHIM_DOCKER_CODE: '1' });
      assert.notEqual(r.status, 0, `${nomeAdaptador} devia falhar fechado para "${errMsg.trim()}"`);
      assert.doesNotMatch(r.stdout, /@ausente/);
      assert.match(r.stderr, /unauthorized|Docker daemon|toomanyrequests/);
    }

    // Ataques pré-código: ausência explícita da tag :producao (not found / manifest unknown, caixa mista)
    for (const errMsg of [
      'ERROR: ghcr.io/dona/proj:producao: not found\n',
      'ERROR: Manifest Unknown: ghcr.io/dona/proj:producao\n',
    ]) {
      r = correrAtual(nomeAdaptador, { ...envReg, SHIM_DOCKER_ERR: errMsg, SHIM_DOCKER_CODE: '1' });
      assert.equal(r.status, 0, `${nomeAdaptador} devia devolver @ausente para "${errMsg.trim()}" (stderr: ${r.stderr})`);
      assert.equal(r.stdout.trim(), '@ausente');
    }

    // Erros de CLI/ambiente que citam "not found" ou flags/subcomandos inválidos falham fechado (Ronda 2, M15)
    for (const [errMsg, code] of [
      ['bash: docker: command not found\n', '127'],
      ['docker: executable file not found in $PATH\n', '125'],
      ['open /tmp/cfg: No such file or directory\n', '1'],
      ['unknown flag: --format\n', '125'],
      ["docker: 'buildx' is not a docker command.\n", '1'],
    ]) {
      r = correrAtual(nomeAdaptador, { ...envReg, SHIM_DOCKER_ERR: errMsg, SHIM_DOCKER_CODE: code });
      assert.equal(r.status, Number(code), `${nomeAdaptador} devia propagar código ${code} para "${errMsg.trim()}"`);
      assert.doesNotMatch(r.stdout, /@ausente/);
      assert.ok(r.stderr.includes(errMsg.trim()), `${nomeAdaptador} devia propagar stderr para "${errMsg.trim()}"`);
    }

    // Reprodução real sem shim: docker ausente do PATH (rc=127, command not found) falha fechado
    const semDockerDir = mkdtempSync(join(tmpdir(), 't18-sem-docker-'));
    t.after(() => rmSync(semDockerDir, { recursive: true, force: true }));
    const bashBruto = bashDe(env);
    const bashReal = process.platform !== 'win32' && !bashBruto.includes('/')
      ? (['/bin/bash', '/usr/bin/bash'].find((p) => existsSync(p)) ?? bashBruto)
      : bashBruto;
    const pathSemDocker = [];
    let idxEspelho = 0;
    for (const d of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
      if (!d) continue;
      const temDocker = existsSync(join(d, 'docker')) || existsSync(join(d, 'docker.exe'));
      if (!temDocker) {
        pathSemDocker.push(d);
        continue;
      }
      if (process.platform === 'win32') continue;
      const espelho = join(semDockerDir, `p${idxEspelho++}`);
      mkdirSync(espelho);
      try {
        for (const nome of readdirSync(d)) {
          if (nome === 'docker' || nome === 'docker.exe' || nome.startsWith('docker-')) continue;
          try { symlinkSync(join(d, nome), join(espelho, nome)); } catch {}
        }
        pathSemDocker.push(espelho);
      } catch {}
    }
    writeFileSync(join(semDockerDir, 'env.sh'), `export PATH="${pathSemDocker.map(paraPosix).join(':')}"\n`);
    const envSemDocker = {
      ...envReg,
      FORGE_ENTREGA_BASH: bashReal,
      BASH_ENV: join(semDockerDir, 'env.sh'),
      PATH: pathSemDocker.join(delimiter),
    };
    const semDockerCheck = spawnSync(bashReal, ['-c', 'command -v docker'], { env: envSemDocker, encoding: 'utf8', windowsHide: true });
    assert.notEqual(semDockerCheck.status, 0, 'docker não devia estar acessível no PATH de envSemDocker');
    r = correrAtual(nomeAdaptador, envSemDocker);
    assert.equal(r.status, 127, `${nomeAdaptador} sem docker no PATH devia sair 127 (stdout=${r.stdout}, stderr=${r.stderr})`);
    assert.doesNotMatch(r.stdout, /@ausente/);
    assert.match(r.stderr, /command not found|not found/i);
  });
}

test('C1 (M15, docs): docs/entrega-segura.md atualizado refletindo @ausente nos cinco adaptadores entregues', () => {
  const doc = readFileSync(join(RAIZ, 'docs', 'entrega-segura.md'), 'utf8');
  const sec = doc.split(/^## O que o resultado significa\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  assert.ok(sec.length > 0, 'secção «O que o resultado significa» em falta');
  assert.doesNotMatch(sec, /não implementam a criação inicial/i);
  assert.match(sec, /@ausente/);
  assert.match(sec, /cinco adaptadores/i);
  assert.match(sec, /aus[êe]ncia/i);
  assert.match(sec, /erro/i);
  assert.match(doc, /verificado:\s*false/);
});

// --- C2 (B3): desacoplar VERCEL_* e interface.sh do núcleo ---

test('C2 (B3, esquema): perfil-stack.schema.json aceita entrega.interface válida e rejeita travessia e nomes inválidos', () => {
  const base = { versao: 1, nome: 'custom', suites: 'suites.json', mapa: 'mapa.json' };
  assert.doesNotThrow(() => validarPerfilStack({
    ...base,
    entrega: {
      imagem: { dockerfile: 'Dockerfile', contexto: '.' },
      interface: { script: 'entrega/meu-front.sh', variaveis: ['MINHA_URL'], segredos: ['MEU_TOKEN'] },
    },
  }));
  assert.doesNotThrow(() => validarPerfilStack({
    ...base,
    entrega: { interface: { script: 'meu-front.sh' } },
  }));
  for (const iface of [
    { script: '../fora.sh' },
    { script: 'entrega/../../fora.sh' },
    { script: '/abs/front.sh' },
    { script: 'Z:fora.sh' },
    { script: 'entrega/front.sh', variaveis: ['minha_var'] },
    { script: 'entrega/front.sh', variaveis: ['DUP', 'DUP'] },
    { script: 'entrega/front.sh', segredos: ['segredo-mau'] },
    { script: 'entrega/front.sh', segredos: ['SEG', 'SEG'] },
    { variaveis: ['MINHA_URL'] },
    { script: 'entrega/front.sh', extra: true },
  ]) {
    assert.throws(
      () => validarPerfilStack({ ...base, entrega: { interface: iface } }),
      /perfil\.json:/,
      `devia rejeitar ${JSON.stringify(iface)}`,
    );
  }
});

test('C2 (B3, web-python-ts): perfil.json declara entrega.interface e valida em validarPerfilStack e validarPerfilBase', () => {
  const pasta = join(RAIZ, 'perfis', 'stack', 'web-python-ts');
  const perfil = JSON.parse(readFileSync(join(pasta, 'perfil.json'), 'utf8'));
  assert.deepEqual(perfil.entrega.interface, {
    script: 'entrega/interface.sh',
    variaveis: ['VERCEL_ORG_ID', 'VERCEL_PROJECT_ID', 'FORGE_ENTREGA_URL_INTERFACE'],
    segredos: ['VERCEL_TOKEN'],
  });
  assert.doesNotThrow(() => validarPerfilStack(perfil));
  assert.doesNotThrow(() => validarPerfilBase(pasta));
});

test('C2 (B3, núcleo): entrega.mjs sem literais de Vercel/interface.sh e prepararInterface funciona com perfil genérico', (t) => {
  const codigo = readFileSync(join(RAIZ, 'nucleo', 'entrega', 'entrega.mjs'), 'utf8');
  assert.doesNotMatch(codigo, /vercel/i, 'entrega.mjs não pode nomear vercel');
  assert.doesNotMatch(codigo, /VERCEL_/, 'entrega.mjs não pode citar VERCEL_*');
  assert.doesNotMatch(codigo, /interface\.sh/, 'entrega.mjs não pode fixar interface.sh');
  assert.equal(typeof entrega.prepararInterface, 'function', 'entrega.mjs tem de exportar prepararInterface');

  const raiz = mkdtempSync(join(tmpdir(), 't18-b3-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const pastaPerfil = join(raiz, 'forge', 'perfis', 'meu-perfil');
  mkdirSync(join(pastaPerfil, 'entrega'), { recursive: true });
  mkdirSync(join(raiz, 'apps', 'web'), { recursive: true });
  writeFileSync(
    join(pastaPerfil, 'entrega', 'meu-front.sh'),
    '#!/usr/bin/env bash\nprintf "%s|%s|%s|%s\\n" "$MINHA_URL" "$MEU_TOKEN" "${EXTRA_BACKEND:-ausente}" "$(pwd)" > front.out\n',
  );
  chmodSync(join(pastaPerfil, 'entrega', 'meu-front.sh'), 0o755);

  const perfil = {
    nome: 'meu-perfil',
    entrega: {
      imagem: { dockerfile: 'Dockerfile', contexto: '.' },
      interface: { script: 'entrega/meu-front.sh', variaveis: ['MINHA_URL'], segredos: ['MEU_TOKEN'] },
    },
  };

  // Desligada quando FORGE_ENTREGA_INTERFACE !== '1'
  assert.equal(entrega.prepararInterface({ raiz, perfil, pastaDoPerfil: 'apps/web', env: { FORGE_ENTREGA_INTERFACE: '0' } }), null);

  // Sucesso com perfil genérico: isola env, remove segredo de env do backend e executa script no cwd certo
  const env = {
    PATH: process.env.PATH ?? process.env.Path ?? '',
    HOME: process.env.HOME ?? tmpdir(),
    CI: 'true',
    FORGE_ENTREGA_INTERFACE: '1',
    MINHA_URL: 'https://front.example.test',
    MEU_TOKEN: 'tok-front',
    EXTRA_BACKEND: 'seg-back',
  };
  const fn = entrega.prepararInterface({ raiz, perfil, pastaDoPerfil: 'apps/web', env });
  assert.equal(typeof fn, 'function');
  assert.equal(env.MEU_TOKEN, undefined, 'o segredo da interface tem de sair do env antes do entregar() do backend');
  assert.equal(env.EXTRA_BACKEND, 'seg-back');

  const res = fn();
  assert.equal(res.status, 0);
  const gravado = readFileSync(join(raiz, 'apps', 'web', 'front.out'), 'utf8').trim();
  assert.match(gravado, /^https:\/\/front\.example\.test\|tok-front\|ausente\|/);
  assert.ok(gravado.endsWith('/apps/web') || gravado.endsWith('\\apps\\web'), `cwd inesperado: ${gravado}`);

  // Erros esperados com ErroEntrega
  assert.throws(
    () => entrega.prepararInterface({ raiz, perfil: { nome: 'meu-perfil', entrega: {} }, pastaDoPerfil: '.', env: { FORGE_ENTREGA_INTERFACE: '1' } }),
    (e) => e instanceof ErroEntrega && /entrega\.interface/.test(e.message),
  );
  writeFileSync(join(raiz, 'forge', 'perfis', 'fora.sh'), '#!/usr/bin/env bash\nexit 0\n');
  assert.throws(
    () => entrega.prepararInterface({
      raiz,
      perfil: { nome: 'meu-perfil', entrega: { interface: { script: '../fora.sh' } } },
      pastaDoPerfil: '.',
      env: { FORGE_ENTREGA_INTERFACE: '1' },
    }),
    (e) => e instanceof ErroEntrega,
  );
  assert.throws(
    () => entrega.prepararInterface({
      raiz,
      perfil: { nome: 'meu-perfil', entrega: { interface: { script: 'entrega/nao-existe.sh' } } },
      pastaDoPerfil: '.',
      env: { FORGE_ENTREGA_INTERFACE: '1' },
    }),
    (e) => e instanceof ErroEntrega && /falta o script de publicação da interface/.test(e.message),
  );
  assert.throws(
    () => entrega.prepararInterface({
      raiz,
      perfil,
      pastaDoPerfil: '.',
      env: { FORGE_ENTREGA_INTERFACE: '1', MINHA_URL: 'https://front.example.test' },
    }),
    (e) => e instanceof ErroEntrega && /faltam configuração ou credenciais da interface/.test(e.message) && /MEU_TOKEN/.test(e.message),
  );
});

test('C2 (B3, verificador agnóstico): TERMOS inclui vercel e verificarTexto acusa VAR=VERCEL_TOKEN', () => {
  assert.ok(TERMOS.some((t) => t.id === 'vercel'), 'TERMOS em scripts/verificar-agnostico.mjs precisa da regra vercel');
  assert.ok(verificarTexto('VAR=VERCEL_TOKEN').some((a) => a.termo === 'vercel'));
  assert.ok(verificarTexto('deploy via vercel').some((a) => a.termo === 'vercel'));
});

// --- C3 (B4): consistência PT-PT conforme ADR-0012 ---

test('C3 (B4, risco.mjs): validar() com testes_aceitacao relativo inválido menciona ficheiros (não arquivos)', () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const politica = {
    chave: publicKey.export({ type: 'spki', format: 'pem' }),
    criticos: [{ cenario: 'pagar', caminhos: ['app/**'], testes_aceitacao: ['../a'] }],
  };
  assert.throws(
    () => validarRisco(politica),
    (e) => /caminhos relativos de ficheiros/.test(e.message) && !/\barquivos?\b/i.test(e.message),
  );
});

test('C3 (B4, atualizar.mjs): mensagem de erro usa ficheiro especial (não arquivo especial)', () => {
  const src = readFileSync(join(RAIZ, 'bin', 'atualizar.mjs'), 'utf8');
  assert.match(src, /throw Error\('ficheiro especial: '/);
  assert.doesNotMatch(src, /\barquivo especial\b/i);
});

test('C3 (B4, docs): docs/confiabilidade.md e docs/entrega-segura.md em PT-PT sem arquivos, registros ou usuários na prosa', () => {
  const erros = [];
  for (const rel of ['docs/confiabilidade.md', 'docs/entrega-segura.md']) {
    const bruto = readFileSync(join(RAIZ, rel), 'utf8');
    // Preserva literais de código inline e alvos de link markdown
    const prosa = bruto.replace(/`[^`\n]+`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    const achados = prosa.match(/\b(?:arquivos?|registros?|usu[aá]rios?)\b/gi) ?? [];
    if (achados.length) erros.push(`${rel}: ${achados.join(', ')}`);
  }
  assert.deepEqual(erros, []);
});
