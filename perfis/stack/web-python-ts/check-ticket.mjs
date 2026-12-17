// O gancho `check_ticket` do perfil web-python-ts (P15): os passos de linguagem do check-ticket (forge/motor/check-ticket.mjs), tirados do check-ticket.mjs do projeto anterior
// (#205). Os caminhos vêm das `dependencias` do perfil (tipo node: package.json + package-lock.json + node_modules; tipo python: requirements + .lock), por convenção:
// as migrações SQL são <pasta do manifesto python>/migrations/NNNN_*.sql; os ataques da Ronda −1 são <pasta python>/tests/critico/** e <pasta node>/e2e/*critico*.
// Cada função recebe ctx = { raiz, base, mb, ficheiros, perfil, git(...args) } e devolve a lista dos problemas (vazia = ok). Só biblioteca padrão.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, posix, relative, resolve } from 'node:path';

const deps = (ctx, tipo) => (ctx.perfil?.dependencias ?? []).filter((d) => d.tipo === tipo);
const pastaDe = (d) => posix.dirname((d.manifesto ?? d.lock).replaceAll('\\', '/'));
const nomes = (txt) => txt.split('\0').filter(Boolean);
const real = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
const dentro = (pai, p) => { const r = relative(real(pai), real(p)); return !r.startsWith('..') && !isAbsolute(r); };
const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

// 2 (extras): a instalação do node em falta numa worktree nova (o eslint e o tsc falham) e um PYTHONPATH que aponta para outra worktree do mesmo repositório
// (os testes passam contra o código errado). Só nomes e caminhos: um valor de variável nunca sai daqui.
export function ambiente(ctx) {
  const maus = [];
  for (const d of deps(ctx, 'node')) {
    if (d.manifesto && existsSync(join(ctx.raiz, d.manifesto)) && !existsSync(join(ctx.raiz, d.ligacao))) maus.push(`${d.ligacao} em falta (node forge/motor/cache-deps.mjs): os testes que usam o eslint falham`);
  }
  const outras = ctx.git('worktree', 'list', '--porcelain').stdout.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)).filter((w) => real(w) !== real(ctx.raiz));
  const fora = (process.env.PYTHONPATH ?? '').split(delimiter).filter((p) => p && !dentro(ctx.raiz, p) && outras.some((w) => dentro(w, p)));
  if (fora.length) maus.push(`PYTHONPATH aponta para outra worktree: ${fora.join(', ')}`);
  return maus;
}

// 5: uma migração que o ticket acrescenta e cujo número já é de outra: uma existente neste ramo, outra nova, ou uma que a ponta da base já tem (outro ticket
// integrou o mesmo número depois de o ramo nascer). Os números repetidos que já vinham da base não são culpa do ticket.
export function migracoes(ctx) {
  const maus = [], num = (n) => /^(\d+)_/.exec(n)?.[1];
  for (const dir of [...new Set(deps(ctx, 'python').map((d) => posix.join(pastaDe(d), 'migrations')))]) {
    const novas = nomes(ctx.git('diff', '-z', '--name-only', '--no-renames', '--diff-filter=A', ctx.mb, 'HEAD', '--', dir).stdout).map((f) => posix.basename(f)).filter(num);
    let existentes = [];
    try { existentes = readdirSync(join(ctx.raiz, dir)); } catch { /* sem migrações */ }
    const t = ctx.git('ls-tree', '--name-only', '-z', `${ctx.base}:${dir}`); // a ponta da base; sem a pasta nela, só conta este ramo
    const todas = [...new Set([...existentes, ...(t.status === 0 ? nomes(t.stdout) : [])])].filter((n) => num(n) && n.endsWith('.sql'));
    maus.push(...[...new Set(novas.map(num))].map((n) => [n, todas.filter((o) => num(o) === n)]).filter(([, os]) => os.length > 1).map(([n, os]) => `migração ${n} repetida: ${os.join(', ')}`));
  }
  return maus;
}

// 6: os globs dos ataques da Ronda −1
export const ataques = (ctx) => [...deps(ctx, 'python').map((d) => `${pastaDe(d)}/tests/critico/**`), ...deps(ctx, 'node').map((d) => `${pastaDe(d)}/e2e/*critico*`)];

// 7: o lock tem de dizer o mesmo que quem o pede. node: o `packages[""]` do package-lock é o package.json. python: cada pacote de cada <x>.txt com um <x>.lock ao lado
// (com os `-r`) está no .lock, na versão que o .txt aceita (==, >=, <=, !=, ~=, >, < sobre os números da versão; um specifier que não se lê conta como cumprido).
const norm = (n) => n.toLowerCase().replace(/[-_.]+/g, '-');
const vers = (v) => v.split('.').map((x) => parseInt(x, 10)).map((x) => (Number.isNaN(x) ? 0 : x));
const cmp = (a, b) => { const x = vers(a), y = vers(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1; return 0; };
export function satisfaz(v, spec) {
  return spec.split(',').map((s) => s.trim()).filter(Boolean).every((c) => {
    const m = /^(==|>=|<=|!=|~=|>|<)\s*([\w.]+)(\.\*)?$/.exec(c);
    if (!m) return true;
    const [, op, alvo, coringa] = m, r = cmp(v, alvo), base = alvo.split('.').slice(0, coringa ? undefined : -1).join('.');
    if (op === '==') return coringa ? v.startsWith(`${alvo}.`) || v === alvo : r === 0;
    return { '>=': r >= 0, '<=': r <= 0, '>': r > 0, '<': r < 0, '!=': r !== 0, '~=': r >= 0 && (alvo.includes('.') ? v === base || v.startsWith(`${base}.`) : true) }[op];
  });
}
function requisitos(raiz, rel, vistos = new Set()) {
  if (vistos.has(rel)) return [];
  vistos.add(rel);
  return readFileSync(join(raiz, rel), 'utf8').split(/\r?\n/).flatMap((l) => {
    const linha = l.replace(/(^|\s)#.*$/, '').trim(), inc = /^-r\s+(\S+)/.exec(linha);
    if (inc) return requisitos(raiz, posix.join(posix.dirname(rel), inc[1]), vistos);
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*([^;]*)/.exec(linha);
    return m ? [{ nome: norm(m[1]), spec: m[2].trim() }] : [];
  });
}
export function locks(ctx) {
  const maus = [], { raiz } = ctx;
  for (const d of deps(ctx, 'node')) {
    if (!d.manifesto || !existsSync(join(raiz, d.manifesto)) || !existsSync(join(raiz, d.lock))) continue;
    const p = lerJson(join(raiz, d.manifesto)), l = lerJson(join(raiz, d.lock)).packages?.[''] ?? {};
    for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const n of new Set([...Object.keys(p[k] ?? {}), ...Object.keys(l[k] ?? {})])) {
        if ((p[k] ?? {})[n] !== (l[k] ?? {})[n]) maus.push(`${posix.basename(d.lock)} diverge do ${posix.basename(d.manifesto)} em ${n} (${(p[k] ?? {})[n] ?? 'ausente'} contra ${(l[k] ?? {})[n] ?? 'ausente'})`);
      }
    }
  }
  for (const dir of [...new Set(deps(ctx, 'python').map(pastaDe))]) {
    let pares = [];
    try { pares = readdirSync(join(raiz, dir)).filter((f) => f.endsWith('.txt') && existsSync(join(raiz, dir, f.replace(/\.txt$/, '.lock')))).map((f) => f.replace(/\.txt$/, '')); } catch { continue; }
    for (const par of pares) {
      const lock = new Map(readFileSync(join(raiz, dir, `${par}.lock`), 'utf8').split(/\r?\n/).flatMap((l) => { const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+)/.exec(l); return m ? [[norm(m[1]), m[2]]] : []; }));
      for (const { nome, spec } of requisitos(raiz, posix.join(dir, `${par}.txt`))) {
        if (!lock.has(nome)) maus.push(`${par}.lock sem ${nome} (pedido em ${par}.txt)`);
        else if (!satisfaz(lock.get(nome), spec)) maus.push(`${par}.lock tem ${nome}==${lock.get(nome)}, que ${par}.txt (${spec}) não aceita`);
      }
    }
  }
  return maus;
}
