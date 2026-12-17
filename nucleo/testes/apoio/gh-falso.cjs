// O `gh` falso dos testes (porta do gh falso do projeto anterior em versão anterior). Carrega-se por NODE_OPTIONS=--require numa cópia do node chamada gh (ver apoio/gh-falso.mjs),
// por isso funciona com spawn('gh'), execFile, shell, ou um script do projeto, sem rede. Em qualquer outro node (o próprio script testado) não faz nada.
// Regista cada chamada em $FAKE_GH_ESTADO/chamadas.jsonl e responde com as issues de $FAKE_GH_ESTADO/config.json:
//   { "existentes": [{ "number": 77, "title": "...", "body": "...", "state": "OPEN", "labels": ["flaky"] }], "falhar": ["issue create"] | "*" | null }
// Limite conhecido: o subcomando tem de vir primeiro (gh issue ..., gh api ..., gh search ...); `gh -R x issue ...` e --jq não são emulados.
'use strict';
const fs = require('fs');
const path = require('path');

const exe = path.basename(process.execPath).toLowerCase();
if (exe === 'gh.exe' || exe === 'gh') {
  const estado = process.env.FAKE_GH_ESTADO;
  const args = [path.basename(process.argv[1] || ''), ...process.argv.slice(2)];
  const cfg = JSON.parse(fs.readFileSync(path.join(estado, 'config.json'), 'utf8'));
  const valores = (...nomes) => {
    const r = [];
    for (let i = 0; i < args.length; i++) {
      for (const n of nomes) {
        if (args[i] === n && i + 1 < args.length) r.push(args[i + 1]);
        else if (n.startsWith('--') && args[i].startsWith(`${n}=`)) r.push(args[i].slice(n.length + 1));
      }
    }
    return r;
  };
  const valor = (...nomes) => valores(...nomes)[0];
  const lerFicheiro = (f) => (f === '-' ? fs.readFileSync(0, 'utf8') : fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
  let corpoFicheiro = null;
  let entrada = null;
  if (args[0] === 'issue') { const bf = valor('--body-file', '-F'); if (bf !== undefined) corpoFicheiro = lerFicheiro(bf); }
  if (args[0] === 'api') { const inp = valor('--input'); if (inp !== undefined) entrada = lerFicheiro(inp); }
  fs.appendFileSync(path.join(estado, 'chamadas.jsonl'), `${JSON.stringify({ args, corpoFicheiro, entrada, cwd: process.cwd() })}\n`);
  const sai = (codigo, texto = '', erro = '') => { if (texto) fs.writeSync(1, texto); if (erro) fs.writeSync(2, erro); process.exit(codigo); };
  const sub = `${args[0]} ${args[1] ?? ''}`.trim();
  const falhar = cfg.falhar;
  if (falhar && (falhar === '*' || falhar.includes(args[0]) || falhar.includes(sub))) sai(1, '', 'HTTP 502: Bad Gateway (gh falso)\n');
  if (args[0] === 'auth') sai(0, args[1] === 'token' ? 'FAKETOKEN_gh_falso\n' : '');
  if (args[0] === 'label' || args[0] === 'repo') sai(0, '');

  const issues = (cfg.existentes ?? []).map((i) => ({ state: 'OPEN', labels: ['flaky'], body: '', ...i }));
  const url = (n) => `https://github.com/exemplo/repo/issues/${n}`;
  // pesquisa: frases entre aspas e palavras; is:/state:/label:/in:/repo: são qualificadores
  const casa = (i, q, filtros) => {
    if (!q) return true;
    const partes = [...q.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]).filter(Boolean);
    const texto = `${i.title}\n${i.body}`.toLowerCase();
    for (const p of partes) {
      const m = /^(is|state|label|in|repo|type):(.*)$/i.exec(p);
      if (m) {
        const k = m[1].toLowerCase(), v = m[2].replace(/^"|"$/g, '').toLowerCase();
        if ((k === 'is' || k === 'state') && ['open', 'closed'].includes(v)) filtros.estado = v;
        if (k === 'label') filtros.label = v;
        continue;
      }
      if (!texto.includes(p.toLowerCase())) return false;
    }
    return true;
  };
  const filtra = (estadoPedido, label, q) => {
    const filtros = { estado: estadoPedido, label };
    const porTexto = issues.filter((i) => casa(i, q, filtros));
    const est = (filtros.estado ?? 'open').toLowerCase();
    return porTexto.filter((i) => (est === 'all' || i.state.toLowerCase() === est) && (!filtros.label || i.labels.map((l) => l.toLowerCase()).includes(String(filtros.label).toLowerCase())));
  };
  const campo = (i, f) => ({ number: i.number, title: i.title, body: i.body, state: i.state, url: url(i.number), id: `I_${i.number}`,
    labels: i.labels.map((name) => ({ name })), createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', closed: i.state === 'CLOSED',
    comments: [] })[f] ?? null;
  const formata = (lista) => {
    const campos = valor('--json');
    if (campos) return `${JSON.stringify(lista.map((i) => Object.fromEntries(campos.split(',').map((f) => [f, campo(i, f)]))))}\n`;
    return lista.map((i) => `${i.number}\t${i.state}\t${i.title}\t${i.labels.join(', ')}\t2026-11-01T00:00:00Z\n`).join('');
  };
  const rest = (i) => ({ number: i.number, title: i.title, body: i.body, state: i.state.toLowerCase(), labels: i.labels.map((name) => ({ name })), html_url: url(i.number), url: url(i.number) });
  const criadas = () => fs.readFileSync(path.join(estado, 'chamadas.jsonl'), 'utf8').split('\n').filter((l) => /"issue","create"|"api"/.test(l)).length;

  if (sub === 'issue list') sai(0, formata(filtra(valor('--state', '-s'), valor('--label', '-l'), valor('--search', '-S'))));
  if (sub === 'search issues') {
    const q = [];
    for (let i = 2; i < args.length; i++) { if (args[i].startsWith('-')) { if (!args[i].includes('=')) i++; continue; } q.push(args[i]); }
    sai(0, formata(filtra(valor('--state') ?? 'all', valor('--label'), q.join(' ')))); // o gh search issues procura abertas e fechadas
  }
  if (sub === 'issue view') {
    const i = issues.find((x) => String(x.number) === String(args[2]).replace(/^#/, '').replace(/.*\/issues\//, ''));
    if (!i) sai(1, '', 'GraphQL: Could not resolve to an issue (gh falso)\n');
    const campos = valor('--json');
    sai(0, campos ? `${JSON.stringify(Object.fromEntries(campos.split(',').map((f) => [f, campo(i, f)])))}\n` : `title:\t${i.title}\nstate:\t${i.state}\n--\n${i.body}\n`);
  }
  if (sub === 'issue create') sai(0, `${url(1000 + criadas())}\n`);
  if (['issue comment', 'issue edit', 'issue reopen', 'issue close'].includes(sub)) sai(0, `${url(String(args[2]).replace(/^#/, ''))}#issuecomment-1\n`);
  if (args[0] === 'api') {
    const alvo = args.slice(1).find((a) => !a.startsWith('-') && a.includes('/') && !a.includes('=')) ?? '';
    const temCampos = valores('-f', '-F', '--field', '--raw-field').length > 0 || entrada !== null;
    const metodo = (valor('-X', '--method') ?? (temCampos ? 'POST' : 'GET')).toUpperCase();
    if (metodo === 'GET' && /search\/issues/.test(alvo)) {
      const q = decodeURIComponent((/[?&]q=([^&]*)/.exec(alvo)?.[1] ?? '').replace(/\+/g, ' '));
      const l = filtra('all', null, q).map(rest);
      sai(0, `${JSON.stringify({ total_count: l.length, items: l })}\n`);
    }
    if (metodo === 'GET' && /issues\/\d+$/.test(alvo)) { const n = /issues\/(\d+)$/.exec(alvo)[1]; const i = issues.find((x) => String(x.number) === n); sai(i ? 0 : 1, i ? `${JSON.stringify(rest(i))}\n` : '', i ? '' : 'Not Found\n'); }
    if (metodo === 'GET' && /issues/.test(alvo)) {
      const est = /[?&]state=([a-z]+)/.exec(alvo)?.[1] ?? 'open';
      sai(0, `${JSON.stringify(filtra(est, /[?&]labels=([^&]+)/.exec(alvo)?.[1] ?? null, null).map(rest))}\n`);
    }
    if (metodo === 'POST' && /issues$/.test(alvo)) { const n = 1000 + criadas(); sai(0, `${JSON.stringify({ number: n, html_url: url(n) })}\n`); }
    sai(0, '{}\n');
  }
  sai(0, '');
}