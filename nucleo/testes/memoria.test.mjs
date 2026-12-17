// P17 (ADR-0006): `forge memoria --plano | --aplicar`, com o ai-memory FALSO (apoio/ai-memory-falso.mjs) e o perfil de teste.
// Critério 1 (--plano): mostra a pasta de dados, a porta livre escolhida e os ficheiros que escreve, sem escrever nada. Oráculo das
// portas: no perfil de teste, uma porta proibida OCUPADA (um ouvinte que conta as ligações) e uma proibida LIVRE; a fila do
// portaLivre devolve-as primeiro, depois uma porta ocupada não proibida e só então uma livre. O plano escolhe a livre, nunca
// testa as proibidas (nem para ver se estão livres) e o ouvinte da proibida fica com 0 ligações; o instantâneo (sha256) do
// projeto, da pasta do utilizador e da pasta dos dados é igual antes e depois.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANARIO_AMBIENTE, CANARIO_FICHEIRO, FALSO, FORGE, NOME, apaga, caixa, corre, git, instantaneo, lerJsonl, ouvinte, paraServidores, sysDaCaixa } from './apoio/memoria-caixa.mjs';
import { portaLivre } from '../memoria/memoria.mjs';

const limpar = [];
after(async () => { for (const f of limpar.reverse()) await f(); });
const nova = (o) => { const c = caixa(o); limpar.push(() => apaga(c.dir), () => paraServidores(c)); return c; };
const raizes = (c) => [c.proj, c.home, c.local, c.dados]; // o registo do falso fica fora: é o oráculo dos argumentos
const fwd = (p) => String(p).replace(/\\/g, '/');

test('C1 --plano: porta livre fora das proibidas (ocupada e livre) e de uma em uso; pasta de dados e ficheiros mostrados; nada escrito', async () => {
  const proibidaOcupada = await ouvinte();
  const emUso = await ouvinte();
  const proibidaLivre = await portaLivre();
  limpar.push(proibidaOcupada.fecha, emUso.fecha);
  const c = nova({ proibidas: [proibidaOcupada.porta, proibidaLivre] });
  const livre = await portaLivre();
  const sys = sysDaCaixa(c, { portas: [proibidaOcupada.porta, proibidaLivre, emUso.porta, livre] });
  const antes = instantaneo(raizes(c));
  const r = await corre(['--plano', '--raiz', c.proj], sys);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(instantaneo(raizes(c)), antes, 'o --plano escreveu');
  assert.ok(r.json, 'o --plano não imprimiu JSON: ' + r.out);
  assert.equal(r.json.porta, livre);
  assert.equal(r.json.server_url, `http://127.0.0.1:${livre}`);
  assert.deepEqual(sys.testadas, [emUso.porta, livre], 'o plano testou uma porta proibida (ou não testou a em uso)');
  assert.equal(proibidaOcupada.ligacoes.length, 0, 'houve ligações à porta proibida');
  assert.equal(r.json.pasta_dados, `${c.dados}/${NOME}`);
  assert.equal(fwd(r.json.binario), fwd(FALSO));
  assert.equal(r.json.versao, '3.3.0');
  assert.deepEqual(r.json.escreve_no_projeto.map((l) => l.split(':')[0]), ['.claude/settings.local.json', '.mcp.json']);
  assert.ok(r.json.fora_do_projeto.some((l) => l.includes(`${c.dados}/${NOME}/config.toml`) && l.includes(`127.0.0.1:${livre}`)), JSON.stringify(r.json.fora_do_projeto));
  assert.ok(r.json.comandos[0].includes('install-hooks --apply --agent claude-code --scope project') && r.json.comandos[0].includes('--project-strategy repo-root'), r.json.comandos[0]);
  assert.ok(!r.json.comandos.join(' ').includes('--auth-token'), 'o plano tem --auth-token');
  assert.deepEqual(lerJsonl(c.registo).map((x) => x.args), [['--version']], 'o --plano correu o binário com mais do que --version');
});

test('C1 --plano: com a entrada ai-memory no .mcp.json reusa a porta e a pasta de dados (nenhuma porta nova)', async () => {
  const c = nova();
  const porta = await portaLivre();
  const dd = `${c.dados}/outra-pasta`;
  writeFileSync(join(c.proj, '.mcp.json'), JSON.stringify({ mcpServers: { 'ai-memory': { type: 'stdio', command: 'node', args: [FALSO, 'mcp-bridge', '--server-url', `http://127.0.0.1:${porta}/mcp`, '--data-dir', dd] } } }));
  const sys = sysDaCaixa(c);
  const antes = instantaneo(raizes(c));
  const r = await corre(['--plano', '--raiz', c.proj], sys);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.porta, porta);
  assert.equal(r.json.pasta_dados, dd);
  assert.deepEqual(sys.testadas, []);
  assert.deepEqual(instantaneo(raizes(c)), antes);
});

test('C1 --plano: uma porta proibida no .mcp.json ou no config.toml da pasta de dados que já existe é recusada (saída 1, nada escrito, nenhuma ligação)', async () => {
  const proibida = await ouvinte();
  limpar.push(proibida.fecha);
  for (const onde of ['mcp', 'config']) {
    const c = nova({ proibidas: [proibida.porta] });
    if (onde === 'mcp') writeFileSync(join(c.proj, '.mcp.json'), JSON.stringify({ mcpServers: { 'ai-memory': { command: 'node', args: [FALSO, 'mcp-bridge', '--server-url', `http://127.0.0.1:${proibida.porta}/mcp`, '--data-dir', `${c.dados}/x`] } } }));
    else { mkdirSync(join(c.dados, NOME), { recursive: true }); writeFileSync(join(c.dados, NOME, 'config.toml'), `bind = "127.0.0.1:${proibida.porta}"\n`); }
    const sys = sysDaCaixa(c);
    const antes = instantaneo(raizes(c));
    const r = await corre(['--plano', '--raiz', c.proj], sys);
    assert.equal(r.code, 1, `${onde}: ${r.out}`);
    assert.match(r.out, /proibida|portas_proibidas/);
    assert.deepEqual(instantaneo(raizes(c)), antes);
    assert.deepEqual(sys.testadas, []);
  }
  assert.equal(proibida.ligacoes.length, 0);
});

test('C1 --plano: a pasta de dados que já existe traz a sua porta; a porta de outra pasta de dados ao lado nunca é escolhida', async () => {
  const c = nova();
  const sua = await portaLivre(), deOutro = await portaLivre(), livre = await portaLivre();
  mkdirSync(join(c.dados, NOME), { recursive: true });
  writeFileSync(join(c.dados, NOME, 'config.toml'), `bind = "127.0.0.1:${sua}"\n`);
  let r = await corre(['--plano', '--raiz', c.proj], sysDaCaixa(c));
  assert.equal(r.json?.porta, sua, r.out);
  const c2 = nova();
  mkdirSync(join(c2.dados, 'outro-projeto'), { recursive: true });
  writeFileSync(join(c2.dados, 'outro-projeto', 'config.toml'), `# outro\nbind = "127.0.0.1:${deOutro}"\n`);
  const sys = sysDaCaixa(c2, { portas: [deOutro, livre] });
  r = await corre(['--plano', '--raiz', c2.proj], sys);
  assert.equal(r.json?.porta, livre, r.out);
  assert.deepEqual(sys.testadas, [livre]);
});

test('C1 --plano: o nome da pasta de dados vem do .ai-memory.toml (workspace--project) quando o marcador o tem', async () => {
  const c = nova();
  writeFileSync(join(c.proj, '.ai-memory.toml'), 'workspace = "acme"\nproject = "billing"\n\n[capture]\nignore_paths = []\n');
  const r = await corre(['--plano', '--raiz', c.proj], sysDaCaixa(c));
  assert.equal(r.json?.pasta_dados, `${c.dados}/acme--billing`, r.out);
});

test('C1 --plano sem binário (perfil sem binário, nada no PATH): saída 1, «ai-memory não encontrado», nada escrito', async () => {
  const c = nova();
  c.perfil.pastas.ai_memory_binario = null;
  c.env.PATH = '';
  c.env.Path = '';
  const sys = sysDaCaixa(c);
  const antes = instantaneo(raizes(c));
  const r = await corre(['--plano', '--raiz', c.proj], sys);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ai-memory não encontrado/);
  assert.deepEqual(instantaneo(raizes(c)), antes);
});

test('C1 uso: sem --plano nem --aplicar, ou com os dois, sai 2', async () => {
  const c = nova();
  for (const a of [[], ['--plano', '--aplicar'], ['--outro']]) assert.equal((await corre(a, sysDaCaixa(c))).code, 2, a.join(' '));
});

test('C1 CLI real: `node bin/forge.mjs memoria --plano --raiz <projeto>` com o perfil de teste (FORGE_RESPONSAVEL) imprime o plano e não escreve nada', async () => {
  const proibida = await ouvinte();
  limpar.push(proibida.fecha);
  const c = nova({ proibidas: [proibida.porta] });
  writeFileSync(c.perfilFicheiro, JSON.stringify(c.perfil, null, 2));
  const antes = instantaneo([c.proj, c.home, c.local]);
  const r = spawnSync(process.execPath, [FORGE, 'memoria', '--plano', '--raiz', c.proj], { env: { ...c.env, FORGE_RESPONSAVEL: c.perfilFicheiro }, encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const plano = JSON.parse(r.stdout);
  assert.ok(Number.isInteger(plano.porta) && !c.perfil.portas_proibidas.includes(plano.porta), String(plano.porta));
  assert.equal(plano.pasta_dados, `${c.dados}/${NOME}`);
  assert.deepEqual(instantaneo([c.proj, c.home, c.local]), antes);
  assert.equal(proibida.ligacoes.length, 0);
});

// Critério 2 (--aplicar): corre `install-hooks --apply --agent claude-code --scope project` com --data-dir, --server-url e
// --project-strategy repo-root, sem --auth-token e sem o AI_MEMORY_AUTH_TOKEN no ambiente; escreve só ficheiros que o git ignora
// (oráculo: `git status --porcelain` vazio depois, num repositório com commit); arranca o servidor escondido e corre o doctor.
// O oráculo dos argumentos é o registo do binário falso. Os canários do token (no ambiente e no ficheiro do init) nunca aparecem
// nos ficheiros do projeto, na saída nem nos argumentos.
const semCanario = (c, texto, onde) => { for (const k of [CANARIO_AMBIENTE, CANARIO_FICHEIRO]) assert.ok(!String(texto).includes(k), `canário ${k} em ${onde}`); };
const porComando = (c, sub) => lerJsonl(c.registo).filter((x) => x.args.includes(sub));

test('C2 CLI real `forge memoria --aplicar`: install-hooks com os argumentos exatos e sem token, só ficheiros ignorados, servidor ligado, doctor', async () => {
  const proibida = await ouvinte();
  limpar.push(proibida.fecha);
  const c = nova({ proibidas: [proibida.porta] });
  const casaAntes = instantaneo([c.home, c.local]);
  // o init (falso) deixa o config.toml com o server_url e o bind numa porta proibida: o --aplicar troca-os antes de falar com o servidor
  const r = spawnSync(process.execPath, [FORGE, 'memoria', '--aplicar', '--raiz', c.proj], { env: { ...c.env, FORGE_RESPONSAVEL: c.perfilFicheiro, AIM_FALSO_BIND_INICIAL: String(proibida.porta) }, encoding: 'utf8', timeout: 90000, windowsHide: true });
  const out = r.stdout + r.stderr;
  assert.equal(r.status, 0, out);
  const mcp = JSON.parse(readFileSync(join(c.proj, '.mcp.json'), 'utf8'))['mcpServers']['ai-memory'];
  const url = mcp.args[mcp.args.indexOf('--server-url') + 1].replace(/\/mcp$/, '');
  const dd = mcp.args[mcp.args.indexOf('--data-dir') + 1];
  const porta = Number(url.split(':').pop());
  assert.equal(dd, `${c.dados}/${NOME}`);
  assert.ok(!c.perfil.portas_proibidas.includes(porta), String(porta));
  const ih = porComando(c, 'install-hooks');
  assert.equal(ih.length, 1, JSON.stringify(ih));
  assert.deepEqual(ih[0].args, ['install-hooks', '--apply', '--agent', 'claude-code', '--scope', 'project', '--data-dir', dd, '--server-url', url, '--project-strategy', 'repo-root']);
  assert.equal(fwd(realpathSync.native(ih[0].cwd)).toLowerCase(), fwd(realpathSync.native(c.proj)).toLowerCase(), 'o install-hooks não correu na raiz do projeto');
  for (const x of lerJsonl(c.registo)) {
    assert.ok(!x.args.includes('--auth-token'), 'um comando com --auth-token: ' + x.args.join(' '));
    assert.equal(x.token, false, 'o AI_MEMORY_AUTH_TOKEN chegou a: ' + x.args.join(' '));
  }
  assert.deepEqual(porComando(c, 'init').map((x) => x.args), [['init', '--data-dir', dd]]);
  assert.deepEqual(porComando(c, 'serve').map((x) => x.args), [['--data-dir', dd, 'serve', '--transport', 'http', '--bind', `127.0.0.1:${porta}`, '--no-watcher']]);
  assert.deepEqual(porComando(c, 'doctor').map((x) => x.args), [['doctor', '--data-dir', dd]]);
  assert.match(out, /arrancou em http:\/\/127\.0\.0\.1:\d+/);
  assert.match(out, /ai-memory doctor: ok/);
  assert.equal((await fetch(`${url}/healthz`)).status, 200, 'o servidor não está ligado');
  assert.equal(git(c.proj, 'status', '--porcelain', '--untracked-files=all'), '', 'o --aplicar escreveu ficheiros que o git não ignora');
  const s = JSON.parse(readFileSync(join(c.proj, '.claude', 'settings.local.json'), 'utf8'));
  assert.equal(Object.keys(s.hooks).length, 9);
  assert.deepEqual(s.enabledMcpjsonServers, ['ai-memory']);
  assert.deepEqual(instantaneo([c.home, c.local]), casaAntes, 'o --aplicar escreveu na pasta do utilizador');
  const cfg = readFileSync(join(dd, 'config.toml'), 'utf8');
  assert.deepEqual(cfg.match(/127\.0\.0\.1:\d+/g), [`127.0.0.1:${porta}`, `127.0.0.1:${porta}`], 'o config.toml ainda nomeia outra porta: ' + cfg);
  for (const f of ['.mcp.json', '.claude/settings.local.json']) semCanario(c, readFileSync(join(c.proj, f), 'utf8'), f);
  semCanario(c, out, 'a saída');
  semCanario(c, readFileSync(c.registo, 'utf8'), 'os argumentos');
  assert.equal(proibida.ligacoes.length, 0);
});

test('C2 segundo --aplicar: a mesma porta e pasta, sem init nem segundo servidor, e os ficheiros do projeto iguais byte a byte', async () => {
  const c = nova();
  // o servidor falso acaba sozinho ao fim de AIM_FALSO_VIDA_MS (30 s na caixa), contados desde o serve do 1.º --aplicar: com a carga, os dois
  // --aplicar (cada um lança o binário falso, um node, 4–5 vezes) passavam os 30 s e o 2.º encontrava a porta morta e arrancava outro servidor
  // («arrancou em …» em vez de «já ligado», 1× na suíte com carga, R7). Aqui vive 5 min; o after pára-o pelo /falso-parar como sempre
  c.env.AIM_FALSO_VIDA_MS = '300000';
  assert.equal((await corre(['--aplicar', '--raiz', c.proj], sysDaCaixa(c))).code, 0);
  const antes = instantaneo([c.proj]);
  const r = await corre(['--aplicar', '--raiz', c.proj], sysDaCaixa(c));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /já ligado/);
  assert.deepEqual(instantaneo([c.proj]), antes);
  assert.equal(porComando(c, 'init').length, 1);
  assert.equal(porComando(c, 'serve').length, 1);
  assert.equal(porComando(c, 'install-hooks').length, 2);
});

test('C2 recusa antes de escrever: ficheiro por ignorar, ficheiro versionado, fora da raiz do repositório, JSON inválido', async () => {
  const casos = [
    ['o .gitignore não ignora o .mcp.json', { gitignore: '.claude/settings.local.json\n' }, () => {}, /não está ignorado/],
    ['o .mcp.json está versionado', {}, (c) => { writeFileSync(join(c.proj, '.mcp.json'), '{}\n'); git(c.proj, 'add', '-f', '.mcp.json'); git(c.proj, 'commit', '-q', '-m', 'mcp'); }, /não está ignorado/],
    ['--raiz numa subpasta', {}, (c) => { mkdirSync(join(c.proj, 'sub')); c.raiz = join(c.proj, 'sub'); }, /não é a raiz do repositório/],
    ['settings.local.json que não é JSON', {}, (c) => { mkdirSync(join(c.proj, '.claude')); writeFileSync(join(c.proj, '.claude', 'settings.local.json'), '{ isto não é json'); }, /não é JSON válido/],
  ];
  for (const [nome, o, prepara, msg] of casos) {
    const c = nova(o);
    prepara(c);
    const antes = instantaneo([c.proj, c.home, c.local, c.dados]);
    const r = await corre(['--aplicar', '--raiz', c.raiz ?? c.proj], sysDaCaixa(c));
    assert.equal(r.code, 1, `${nome}: ${r.out}`);
    assert.match(r.out, msg, nome);
    assert.deepEqual(instantaneo([c.proj, c.home, c.local, c.dados]), antes, `${nome}: escreveu`);
    assert.deepEqual(lerJsonl(c.registo).map((x) => x.args), [['--version']], `${nome}: correu mais do que --version`);
  }
});

test('C2 o install-hooks falha: saída 1, nenhum servidor; o doctor falha: saída 3 com o servidor ligado', async () => {
  let c = nova();
  c.env.AIM_FALSO_INSTALL_SAIDA = '1';
  let r = await corre(['--aplicar', '--raiz', c.proj], sysDaCaixa(c));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /install-hooks falhou \(saída 1\)/);
  assert.equal(porComando(c, 'serve').length, 0);
  c = nova();
  c.env.AIM_FALSO_DOCTOR_SAIDA = '2';
  r = await corre(['--aplicar', '--raiz', c.proj], sysDaCaixa(c));
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /doctor saiu com 2/);
  assert.equal(porComando(c, 'serve').length, 1);
});
// Oráculos do v1 cujo mecanismo ficou (f-20b-r0 c1-plano, c2-c3-settings-local e c3 do .mcp.json, trazidos para o mecanismo novo).
test('C1/C2 caminho da pasta de dados com aspas ou carácter de controlo: recusado no --plano e no --aplicar, saída 1, nada escrito', async () => {
  for (const mau of ['a"b', 'a\tb', 'a\nb']) {
    for (const modo of ['--plano', '--aplicar']) {
      const c = nova();
      c.perfil.pastas.ai_memory_dados = `${c.dados}/${mau}`;
      const antes = instantaneo(raizes(c));
      const r = await corre([modo, '--raiz', c.proj], sysDaCaixa(c));
      assert.equal(r.code, 1, `${modo} ${JSON.stringify(mau)}: ${r.out}`);
      assert.match(r.out, /aspas ou um carácter de controlo/);
      assert.deepEqual(instantaneo(raizes(c)), antes);
      assert.deepEqual(lerJsonl(c.registo).map((x) => x.args), [['--version']]);
    }
  }
});

test('C1 sem pastas.ai_memory_dados no perfil: a pasta da plataforma (win32, darwin, linux com e sem XDG_DATA_HOME) + o nome', async () => {
  const casos = [
    ['win32', {}, (c) => `${fwd(c.local)}/forge/ai-memory/${NOME}`],
    ['darwin', {}, (c) => `${fwd(c.home)}/Library/Application Support/forge/ai-memory/${NOME}`],
    ['linux', {}, (c) => `${fwd(c.env.XDG_DATA_HOME)}/forge/ai-memory/${NOME}`],
    ['linux', { XDG_DATA_HOME: undefined }, (c) => `${fwd(c.home)}/.local/share/forge/ai-memory/${NOME}`],
  ];
  for (const [plat, env, esperado] of casos) {
    const c = nova();
    c.perfil.pastas.ai_memory_dados = null;
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete c.env[k];
    const sys = sysDaCaixa(c);
    sys.platform = plat;
    const r = await corre(['--plano', '--raiz', c.proj], sys);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.json.pasta_dados, esperado(c), `${plat} ${JSON.stringify(env)}`);
  }
});

test('C2 pasta de dados que já existe: nenhum init; os outros ficheiros dela com o mesmo sha256; o config.toml só muda nas linhas bind e server_url do topo', async () => {
  const c = nova();
  const dd = join(c.dados, NOME), porta = await portaLivre(), antiga = await portaLivre();
  mkdirSync(join(dd, 'auth-tokens'), { recursive: true });
  mkdirSync(join(dd, 'db'), { recursive: true });
  const cfg = `# do utilizador\nserver_url = "http://127.0.0.1:${antiga}"\nbind = "127.0.0.1:${porta}"\n\n[auth]\nmode = "token"\nbind = "fica"\n`;
  writeFileSync(join(dd, 'config.toml'), cfg);
  writeFileSync(join(dd, 'auth-tokens', 'default'), `${CANARIO_FICHEIRO}\n`);
  writeFileSync(join(dd, 'db', 'memory.sqlite'), Buffer.from([0, 1, 2, 3, 255]));
  writeFileSync(join(dd, 'notas.md'), '# não mexer\n');
  const semCfg = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.endsWith('|config.toml')));
  const antes = instantaneo([dd]);
  for (let i = 0; i < 2; i++) assert.equal((await corre(['--aplicar', '--raiz', c.proj], sysDaCaixa(c))).code, 0);
  assert.deepEqual(semCfg(instantaneo([dd])), semCfg(antes));
  assert.equal(porComando(c, 'init').length, 0, 'correu o init com o config.toml já lá');
  const depois = readFileSync(join(dd, 'config.toml'), 'utf8');
  const topo = (t) => t.split('\n').filter((l) => !/^(bind|server_url) =/.test(l));
  assert.deepEqual(topo(depois), topo(cfg));
  assert.match(depois, new RegExp(`^server_url = "http://127\\.0\\.0\\.1:${porta}"$`, 'm'));
  assert.match(depois, new RegExp(`^bind = "127\\.0\\.0\\.1:${porta}"$`, 'm'));
  assert.match(depois, /^bind = "fica"$/m);
});

test('C2 o que não é do ai-memory fica: outros servidores e chaves do .mcp.json; permissões, ambiente, hooks e servidores ativos do settings.local.json', async () => {
  const c = nova();
  const mcp = { outra: 1, mcpServers: { outro: { command: 'x', args: ['y'] } } };
  const local = { permissions: { allow: ['Bash(ls)'] }, env: { A: 'b' }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['meu.mjs'] }] }] }, enabledMcpjsonServers: ['outro'] };
  writeFileSync(join(c.proj, '.mcp.json'), JSON.stringify(mcp));
  mkdirSync(join(c.proj, '.claude'));
  writeFileSync(join(c.proj, '.claude', 'settings.local.json'), JSON.stringify(local));
  const r = await corre(['--aplicar', '--raiz', c.proj], sysDaCaixa(c));
  assert.equal(r.code, 0, r.out);
  const m = JSON.parse(readFileSync(join(c.proj, '.mcp.json'), 'utf8'));
  assert.equal(m.outra, 1);
  assert.deepEqual(m.mcpServers.outro, mcp.mcpServers.outro);
  assert.ok(m.mcpServers['ai-memory']);
  const s = JSON.parse(readFileSync(join(c.proj, '.claude', 'settings.local.json'), 'utf8'));
  assert.deepEqual(s.permissions, local.permissions);
  assert.deepEqual(s.env, local.env);
  assert.ok(s.hooks.PreToolUse.some((g) => JSON.stringify(g) === JSON.stringify(local.hooks.PreToolUse[0])), 'perdeu o hook do utilizador');
  assert.deepEqual(s.enabledMcpjsonServers, ['outro', 'ai-memory']);
});

test('C1/C2 um .mcp.json que não é JSON: saída 1 no --plano e no --aplicar, e os bytes ficam', async () => {
  for (const modo of ['--plano', '--aplicar']) {
    const c = nova();
    writeFileSync(join(c.proj, '.mcp.json'), '{ "mcpServers": ');
    const antes = instantaneo(raizes(c));
    const r = await corre([modo, '--raiz', c.proj], sysDaCaixa(c));
    assert.equal(r.code, 1, `${modo}: ${r.out}`);
    assert.match(r.out, /\.mcp\.json não é JSON válido/);
    assert.deepEqual(instantaneo(raizes(c)), antes);
    assert.equal(porComando(c, 'init').length, 0);
  }
});

test('C2 outro servidor responde na porta do projeto: --aplicar sai 2 e não arranca nenhum servidor', async () => {
  const outro = createServer((_q, s) => s.end('{}'));
  await new Promise((r) => outro.listen(0, '127.0.0.1', r));
  limpar.push(() => new Promise((r) => outro.close(r)));
  const c = nova();
  writeFileSync(join(c.proj, '.mcp.json'), JSON.stringify({ mcpServers: { 'ai-memory': { type: 'stdio', command: 'node', args: [FALSO, 'mcp-bridge', '--server-url', `http://127.0.0.1:${outro.address().port}/mcp`, '--data-dir', `${c.dados}/${NOME}`] } } }));
  const r = await corre(['--aplicar', '--raiz', c.proj], sysDaCaixa(c));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /CONFLITO/);
  assert.equal(porComando(c, 'serve').length, 0);
});