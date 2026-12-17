#!/usr/bin/env node
// O `gh` falso da prova P26a (decisão E3 do orquestrador, 09/12): o projeto de exemplo não tem o GitHub, por isso as issues e o PR do fluxo
// vivem aqui, com estado, numa pasta ($FORGE_GH_FALSO): issues.json, prs.json e chamadas.jsonl (cada chamada, para a evidência). Sem rede.
// Só no PATH do job `prova-lote` (um `gh` que faz `exec node <este ficheiro>`). O que não emula sai com 1 e di-lo: nada passa calado.
//   issue create --title T (--body B | --body-file F) [--label L]...   → imprime a URL; números 1, 2, 3… pela ordem
//   issue list [--label L] [--state open|closed|all] [--limit N] [--json campos]
//   issue view N [--json campos] · issue close N [--comment C] · issue comment N --body B
//   pr create --base B --head H --title T --body B [--draft] · pr ready <head> · pr list [--json campos]
//   label create|list · auth status (sai 1: não há sessão, nada pode julgar que o GitHub está ligado)
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL_BASE = 'https://github.invalid/exemplo/prova-lote';

export function gh(args, { estado, stdin = () => '' }) {
  mkdirSync(estado, { recursive: true });
  appendFileSync(join(estado, 'chamadas.jsonl'), `${JSON.stringify({ args, quando: new Date().toISOString() })}\n`);
  const ler = (f, v) => (existsSync(join(estado, f)) ? JSON.parse(readFileSync(join(estado, f), 'utf8')) : v);
  const gravar = (f, v) => writeFileSync(join(estado, f), `${JSON.stringify(v, null, 1)}\n`);
  const valores = (...nomes) => { const r = []; for (let i = 0; i < args.length; i++) for (const n of nomes) { if (args[i] === n && i + 1 < args.length) r.push(args[i + 1]); else if (args[i].startsWith(`${n}=`)) r.push(args[i].slice(n.length + 1)); } return r; };
  const valor = (...n) => valores(...n)[0];
  const ok = (texto = '') => ({ codigo: 0, saida: texto, erro: '' });
  const falha = (erro) => ({ codigo: 1, saida: '', erro: `${erro}\n` });
  const corpo = () => { const f = valor('--body-file', '-F'); return f === undefined ? valor('--body', '-b') ?? '' : f === '-' ? stdin() : readFileSync(f, 'utf8'); };
  const campos = (o, json) => (json ? Object.fromEntries(json.split(',').map((c) => [c, o[c] ?? null])) : o);
  const vista = (i) => ({ number: i.number, title: i.title, body: i.body, state: i.state, url: `${URL_BASE}/issues/${i.number}`, labels: i.labels.map((name) => ({ name })) });
  const [a, b] = args, sub = `${a ?? ''} ${b ?? ''}`.trim();

  if (a === 'auth') return falha('gh falso: sem sessão (o projeto de exemplo não tem o GitHub)');
  if (sub === 'label create' || sub === 'label list') return ok();
  if (a === 'issue') {
    const issues = ler('issues.json', []);
    const achar = () => issues.find((i) => String(i.number) === String(args[2] ?? '').replace(/^#/, ''));
    if (b === 'create') {
      const titulo = valor('--title', '-t');
      if (!titulo) return falha('gh falso: issue create sem --title');
      const n = issues.length + 1;
      issues.push({ number: n, title: titulo, body: corpo(), state: 'OPEN', labels: valores('--label', '-l').flatMap((l) => l.split(',')).map((l) => l.trim()).filter(Boolean) });
      gravar('issues.json', issues);
      return ok(`${URL_BASE}/issues/${n}\n`);
    }
    if (b === 'list') {
      const rotulo = valor('--label', '-l'), est = (valor('--state', '-s') ?? 'open').toLowerCase(), lim = Number(valor('--limit', '-L') ?? 30);
      const l = issues.filter((i) => (est === 'all' || i.state.toLowerCase() === est) && (!rotulo || i.labels.includes(rotulo))).slice(0, lim).map(vista);
      const json = valor('--json');
      return ok(json ? `${JSON.stringify(l.map((i) => campos(i, json)))}\n` : l.map((i) => `${i.number}\t${i.state}\t${i.title}\n`).join(''));
    }
    if (b === 'view') { const i = achar(); return i ? ok(`${JSON.stringify(campos(vista(i), valor('--json')))}\n`) : falha(`gh falso: a issue ${args[2]} não existe`); }
    if (b === 'close' || b === 'comment' || b === 'reopen') {
      const i = achar();
      if (!i) return falha(`gh falso: a issue ${args[2]} não existe`);
      if (b !== 'comment') { i.state = b === 'close' ? 'CLOSED' : 'OPEN'; gravar('issues.json', issues); }
      return ok(`${URL_BASE}/issues/${i.number}\n`);
    }
  }
  if (a === 'pr') {
    const prs = ler('prs.json', []);
    if (b === 'create') {
      const n = prs.length + 1;
      prs.push({ number: n, base: valor('--base', '-B'), head: valor('--head', '-H'), title: valor('--title', '-t'), body: corpo(), draft: args.includes('--draft') || args.includes('-d'), state: 'OPEN' });
      gravar('prs.json', prs);
      return ok(`${URL_BASE}/pull/${n}\n`);
    }
    if (b === 'ready' || b === 'close') {
      const p = prs.find((x) => x.head === args[2] || String(x.number) === String(args[2]));
      if (!p) return falha(`gh falso: o PR ${args[2]} não existe`);
      if (b === 'ready') p.draft = false; else p.state = 'CLOSED';
      gravar('prs.json', prs);
      return ok(`${URL_BASE}/pull/${p.number}\n`);
    }
    if (b === 'list') { const json = valor('--json'); return ok(`${JSON.stringify(prs.map((p) => campos(p, json)))}\n`); }
  }
  return falha(`gh falso: «gh ${args.join(' ')}» não é emulado`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const estado = process.env.FORGE_GH_FALSO;
  if (!estado) { process.stderr.write('gh falso: defina FORGE_GH_FALSO\n'); process.exit(2); }
  const r = gh(process.argv.slice(2), { estado, stdin: () => readFileSync(0, 'utf8') });
  if (r.saida) process.stdout.write(r.saida);
  if (r.erro) process.stderr.write(r.erro);
  process.exitCode = r.codigo;
}
