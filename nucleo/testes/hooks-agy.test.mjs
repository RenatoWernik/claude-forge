// Ataques do ticket T11 (critérios M3 e M4): sincronização idempotente de `.agents/hooks.json` (`nucleo/hooks-agy.mjs`),
// execução real do comando com `cwd = <projeto>/.agents` (contrato hooks.json do Antigravity), e integração pela CLI real
// (`forge init`, `forge aterrar`, `forge doctor`, `forge sync-hooks`, `forge update`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARCAS_MD, acharBloco, main } from '../../bin/forge.mjs';
import { PREFIXO as PREFIXO_CLAUDE } from '../hooks-claude.mjs';

const RAIZ_REPO = fileURLToPath(new URL('../..', import.meta.url));
const BIN_FORGE = join(RAIZ_REPO, 'bin', 'forge.mjs');
const NUCLEO = join(RAIZ_REPO, 'nucleo');
const PORTAO = join(NUCLEO, 'portao');
const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));

const FERRAMENTAS_ORACULO = [
  'run_command',
  'write_to_file',
  'write_file',
  'replace_file_content',
  'multi_replace_file_content',
  'edit_file',
  'sed_file',
  'invoke_subagent',
];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const escreve = (raiz, f, t) => {
  mkdirSync(dirname(join(raiz, f)), { recursive: true });
  writeFileSync(join(raiz, f), t);
};

function comBase(fn) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-hooks-agy-'));
  const home = join(base, 'home');
  mkdirSync(home);
  const pasta = join(base, 'proj');
  const responsavel = { env: {}, home };
  const opcoesCli = { responsavel, which: () => null, claudeDir: home, env: {} };
  try {
    return fn({ base, home, pasta, responsavel, opcoesCli });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

async function comBaseAsync(fn) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-hooks-agy-'));
  const home = join(base, 'home');
  mkdirSync(home);
  const pasta = join(base, 'proj');
  const responsavel = { env: {}, home };
  const opcoesCli = { responsavel, which: () => null, claudeDir: home, env: {} };
  try {
    return await fn({ base, home, pasta, responsavel, opcoesCli });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.email=t@exemplo.invalid', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

async function carregarHooksAgy() {
  const caminho = join(NUCLEO, 'hooks-agy.mjs');
  assert.ok(existsSync(caminho), `nucleo/hooks-agy.mjs em falta em ${caminho}`);
  return await import('../hooks-agy.mjs');
}

// Localiza o hook PreToolUse do Forge dentro de um objeto `.agents/hooks.json` (contrato Antigravity: chave nomeada → PreToolUse → grupos { matcher, hooks })
function acharHandlerPortaoAgy(hooksObj) {
  assert.ok(hooksObj && typeof hooksObj === 'object' && !Array.isArray(hooksObj), '.agents/hooks.json tem de ser um objeto JSON');
  const encontrados = [];
  for (const [nomeHook, spec] of Object.entries(hooksObj)) {
    if (!spec || typeof spec !== 'object' || !Array.isArray(spec.PreToolUse)) continue;
    for (const grupo of spec.PreToolUse) {
      if (!grupo || typeof grupo !== 'object' || !Array.isArray(grupo.hooks)) continue;
      for (const h of grupo.hooks) {
        if (typeof h?.command === 'string' && h.command.includes('portao-agy.mjs')) {
          encontrados.push({ nomeHook, spec, grupo, handler: h });
        }
      }
    }
  }
  assert.equal(encontrados.length, 1, `esperava exatamente 1 handler PreToolUse do Forge para portao-agy.mjs, encontrei ${encontrados.length}: ${JSON.stringify(hooksObj)}`);
  return encontrados[0];
}

function matcherCasaCom(matcher, ferramenta) {
  if (matcher === undefined || matcher === '' || matcher === '*') return true;
  return new RegExp(`^(?:${matcher})$`).test(ferramenta) || new RegExp(matcher).test(ferramenta);
}

function correCli(args, opcoes = {}) {
  let out = '';
  let err = '';
  const r = main(args, { ...opcoes, escrever: (t) => (out += t), erro: (t) => (err += t) });
  if (r && typeof r.then === 'function') return r.then((codigo) => ({ codigo, out, err }));
  return { codigo: r, out, err };
}

test('controlo (M5): forge init continua a gerar .claude/settings.json válido e sem caminhos da máquina', () => {
  comBase(({ pasta, opcoesCli }) => {
    const r = correCli(['init', pasta, '--perfil', 'rascunho', '--catalogo', FIX], opcoesCli);
    assert.equal(r.codigo, 0, r.err);
    const texto = readFileSync(join(pasta, '.claude', 'settings.json'), 'utf8');
    const s = JSON.parse(texto);
    assert.ok(s.hooks.PreToolUse.some((g) => g.hooks.some((h) => h.args?.[0] === `${PREFIXO_CLAUDE}portao/portao-forge.mjs`)));
    assert.doesNotMatch(texto, /[A-Za-z]:[\\/]|\/home\/|\/Users\//);
  });
});

test('M3: nucleo/hooks-agy.mjs gera .agents/hooks.json sem caminhos da máquina, cobre as 8 ferramentas e é idempotente', async () => {
  const mod = await carregarHooksAgy();
  const juntar = mod.juntarHooks ?? mod.juntarSettings;
  assert.equal(typeof juntar, 'function', 'nucleo/hooks-agy.mjs deve exportar juntarHooks (ou juntarSettings)');
  assert.equal(typeof mod.sincronizar, 'function', 'nucleo/hooks-agy.mjs deve exportar sincronizar');
  assert.equal(typeof mod.porSincronizar, 'function', 'nucleo/hooks-agy.mjs deve exportar porSincronizar');

  const texto = juntar(undefined);
  assert.equal(typeof texto, 'string');
  assert.doesNotMatch(texto, /[A-Za-z]:[\\/]|\/home\/|\/Users\//, 'sem caminhos absolutos da máquina (ADR-0014)');
  const obj = JSON.parse(texto);
  const { grupo, handler } = acharHandlerPortaoAgy(obj);
  assert.equal(handler.args, undefined, 'no Antigravity hooks.json o handler usa `command` (string única), sem `args`');
  for (const ferramenta of FERRAMENTAS_ORACULO) {
    assert.ok(matcherCasaCom(grupo.matcher, ferramenta), `matcher «${grupo.matcher}» tem de apanhar ${ferramenta}`);
  }
  assert.equal(juntar(texto), null, '2.ª junção tem de devolver null (idempotência)');

  comBase(({ pasta }) => {
    mkdirSync(pasta, { recursive: true });
    mod.sincronizar(pasta);
    const ficheiro = join(pasta, '.agents', 'hooks.json');
    assert.ok(existsSync(ficheiro), '.agents/hooks.json deve existir após sincronizar');
    const bytes1 = readFileSync(ficheiro, 'utf8');
    assert.ok(!bytes1.includes(pasta) && !bytes1.includes(pasta.split('\\').join('/')), 'sem o caminho absoluto da pasta do projeto');
    assert.deepEqual(mod.porSincronizar(pasta), [], 'após sincronizar, porSincronizar deve devolver []');
    mod.sincronizar(pasta);
    assert.equal(readFileSync(ficheiro, 'utf8'), bytes1, '2.ª chamada a sincronizar não altera .agents/hooks.json');
  });
});

test('M3: o comando gravado em .agents/hooks.json executa de facto o portão quando corrido com cwd = <projeto>/.agents', async () => {
  const mod = await carregarHooksAgy();
  comBase(({ pasta }) => {
    mkdirSync(pasta, { recursive: true });
    cpSync(PORTAO, join(pasta, 'forge', 'portao'), { recursive: true });
    mod.sincronizar(pasta);
    const hooksObj = JSON.parse(readFileSync(join(pasta, '.agents', 'hooks.json'), 'utf8'));
    const { handler } = acharHandlerPortaoAgy(hooksObj);
    const cwdHook = join(pasta, '.agents');

    const payload = (cmd) => JSON.stringify({
      conversationId: 'conv-cwd-test',
      hookEventName: 'PreToolUse',
      stepIdx: 1,
      cwd: pasta,
      toolCall: { id: 'toolu_cwd', name: 'run_command', args: { CommandLine: cmd } },
    });

    const rDeny = spawnSync(handler.command, { cwd: cwdHook, shell: true, input: payload('git reset --hard'), encoding: 'utf8', windowsHide: true });
    assert.equal(rDeny.status, 0, `comando «${handler.command}» com cwd=.agents falhou (status=${rDeny.status}, stderr=${rDeny.stderr})`);
    const outDeny = JSON.parse(rDeny.stdout);
    assert.equal(outDeny.decision, 'deny', `esperava deny para git reset --hard: ${rDeny.stdout}`);
    assert.ok(typeof outDeny.reason === 'string' && outDeny.reason.trim().length > 0);
    assert.ok(Object.keys(outDeny).every((k) => k === 'decision' || k === 'reason'));

    const rAllow = spawnSync(handler.command, { cwd: cwdHook, shell: true, input: payload('git status'), encoding: 'utf8', windowsHide: true });
    assert.equal(rAllow.status, 0, `comando «${handler.command}» falhou em allow (stderr=${rAllow.stderr})`);
    assert.deepEqual(JSON.parse(rAllow.stdout), { decision: 'allow' });
  });
});

test('M3: nucleo/hooks-agy.mjs preserva outros hooks nomeados do projeto e repara apenas o hook do Forge se alterado', async () => {
  const mod = await carregarHooksAgy();
  comBase(({ pasta }) => {
    const lintProjeto = {
      PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'echo lint-do-projeto', timeout: 10 }] }],
    };
    const guardaLocal = {
      enabled: false,
      PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: './meu-check.sh' }] }],
    };
    escreve(pasta, '.agents/hooks.json', JSON.stringify({ 'lint-do-projeto': lintProjeto, 'guarda-local': guardaLocal }, null, 2) + '\n');

    mod.sincronizar(pasta);
    const f = join(pasta, '.agents', 'hooks.json');
    const depois = JSON.parse(readFileSync(f, 'utf8'));
    assert.deepEqual(depois['lint-do-projeto'], lintProjeto, 'hook PostToolUse do projeto tem de ficar intacto');
    assert.deepEqual(depois['guarda-local'], guardaLocal, 'hook desativado do projeto tem de ficar intacto');
    const { nomeHook } = acharHandlerPortaoAgy(depois);
    const bytesEstavel = readFileSync(f, 'utf8');
    mod.sincronizar(pasta);
    assert.equal(readFileSync(f, 'utf8'), bytesEstavel, '2.ª corrida com hooks do projeto tem de ser idempotente');

    // Adulterar o hook do Forge deve ser reparado sem tocar nos do projeto
    depois[nomeHook].PreToolUse[0].hooks[0].timeout = 1;
    writeFileSync(f, JSON.stringify(depois, null, 2) + '\n');
    assert.ok(mod.porSincronizar(pasta).length > 0, 'porSincronizar deve detetar divergência no hook do Forge');
    mod.sincronizar(pasta);
    const reparado = JSON.parse(readFileSync(f, 'utf8'));
    assert.deepEqual(reparado['lint-do-projeto'], lintProjeto);
    assert.deepEqual(reparado['guarda-local'], guardaLocal);
    assert.deepEqual(mod.porSincronizar(pasta), []);
  });
});

test('M3: .agents/hooks.json com JSON ou estrutura inválida falha com erro claro (saída 1) e nunca é sobrescrito', async () => {
  const mod = await carregarHooksAgy();
  assert.equal(typeof mod.main, 'function', 'nucleo/hooks-agy.mjs deve exportar main');
  comBase(({ pasta }) => {
    mkdirSync(join(pasta, '.agents'), { recursive: true });
    const f = join(pasta, '.agents', 'hooks.json');
    for (const mau of ['{ nao json', '[]', '"texto"', '{"forge": "nao-objeto"}', '{"forge": {"PreToolUse": {}}}']) {
      writeFileSync(f, mau);
      let err = '';
      const codigo = mod.main(['--raiz', pasta], { escrever: () => {}, erro: (t) => (err += t) });
      assert.equal(codigo, 1, `entrada inválida ${mau} devia sair 1`);
      assert.match(err, /\.agents\/hooks\.json/, `erro deve nomear .agents/hooks.json (${mau})`);
      assert.equal(readFileSync(f, 'utf8'), mau, `ficheiro inválido não pode ser sobrescrito (${mau})`);
    }
  });
});

test('M4: forge init --sim gera GEMINI.md e .agents/hooks.json, e copia portao-agy.mjs e hooks-agy.mjs para forge/', () => {
  comBase(({ pasta, opcoesCli }) => {
    const r = correCli(['init', pasta, '--sim', '--catalogo', FIX], opcoesCli);
    assert.equal(r.codigo, 0, r.err);

    const geminiPath = join(pasta, 'GEMINI.md');
    assert.ok(existsSync(geminiPath), 'forge init deve gerar GEMINI.md');
    const gemini = readFileSync(geminiPath, 'utf8');
    assert.match(gemini, /AGENTS\.md/, 'GEMINI.md deve importar ou referenciar AGENTS.md');
    assert.doesNotMatch(gemini, /\{\{|\}\}/, 'GEMINI.md não pode ter marcadores por resolver');

    const hooksPath = join(pasta, '.agents', 'hooks.json');
    assert.ok(existsSync(hooksPath), 'forge init deve gerar .agents/hooks.json');
    const hooksTxt = readFileSync(hooksPath, 'utf8');
    assert.doesNotMatch(hooksTxt, /[A-Za-z]:[\\/]|\/home\/|\/Users\//, '.agents/hooks.json sem caminhos da máquina');
    acharHandlerPortaoAgy(JSON.parse(hooksTxt));

    assert.ok(existsSync(join(pasta, 'forge', 'portao', 'portao-agy.mjs')), 'forge/portao/portao-agy.mjs deve ser copiado');
    assert.ok(existsSync(join(pasta, 'forge', 'hooks-agy.mjs')), 'forge/hooks-agy.mjs deve ser copiado');
    assert.ok(existsSync(join(pasta, '.forge', 'hooks', 'portao', 'portao-agy.mjs')), 'cópia em uso .forge/hooks/portao/portao-agy.mjs deve existir');

    const manifesto = JSON.parse(readFileSync(join(pasta, 'forge', 'MANIFESTO.json'), 'utf8'));
    assert.ok('portao/portao-agy.mjs' in manifesto.ficheiros, 'portao/portao-agy.mjs tem de constar no MANIFESTO.json');
    assert.ok('hooks-agy.mjs' in manifesto.ficheiros, 'hooks-agy.mjs tem de constar no MANIFESTO.json');

    // Regressão zero Claude Code e Codex
    assert.ok(existsSync(join(pasta, 'CLAUDE.md')));
    assert.ok(existsSync(join(pasta, 'AGENTS.md')));
    assert.ok(existsSync(join(pasta, '.claude', 'settings.json')));
    assert.ok(existsSync(join(pasta, '.codex', 'agents', 'desenvolvedor.toml')));

    // 2.ª corrida idempotente
    const r2 = correCli(['init', pasta, '--sim', '--catalogo', FIX], opcoesCli);
    assert.equal(r2.codigo, 0, r2.err);
    assert.equal(readFileSync(geminiPath, 'utf8'), gemini);
    assert.equal(readFileSync(hooksPath, 'utf8'), hooksTxt);
  });
});

test('M4: forge aterrar --aplicar --sim preserva GEMINI.md existente, junta bloco entre marcas, preserva hooks próprios e é idempotente', async () => {
  await comBaseAsync(async ({ pasta, opcoesCli }) => {
    const originalGemini = '# Instruções locais do projeto (Gemini)\n\nRegra própria que não pode desaparecer.\n';
    const hookProjeto = { PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'echo meu-hook' }] }] };
    escreve(pasta, 'README.md', '# projeto\n');
    escreve(pasta, 'GEMINI.md', originalGemini);
    escreve(pasta, '.agents/hooks.json', JSON.stringify({ 'meu-hook': hookProjeto }, null, 2) + '\n');
    git(pasta, 'init', '-q', '-b', 'main');
    git(pasta, 'add', '-A');
    git(pasta, 'commit', '-q', '-m', 'inicio');

    const r1 = await correCli(['aterrar', pasta, '--aplicar', '--sim', '--catalogo', FIX], {
      ...opcoesCli,
      detetor: () => [{ perfil: 'rascunho', pasta: '.' }],
    });
    assert.equal(r1.codigo, 0, r1.err);

    const gemini1 = readFileSync(join(pasta, 'GEMINI.md'), 'utf8');
    const bloco = acharBloco(gemini1, MARCAS_MD);
    assert.ok(bloco, 'GEMINI.md existente deve receber bloco <!-- forge:inicio --> ... <!-- forge:fim -->');
    assert.equal(gemini1.slice(0, bloco.inicio) + gemini1.slice(bloco.fim), originalGemini, 'conteúdo do utilizador fora das marcas tem de ficar byte a byte');
    assert.match(gemini1.slice(bloco.inicio, bloco.fim), /AGENTS\.md/, 'bloco em GEMINI.md deve referenciar AGENTS.md');

    const hooks1Txt = readFileSync(join(pasta, '.agents', 'hooks.json'), 'utf8');
    const hooks1 = JSON.parse(hooks1Txt);
    assert.deepEqual(hooks1['meu-hook'], hookProjeto, 'hook próprio do projeto em .agents/hooks.json tem de ser preservado');
    acharHandlerPortaoAgy(hooks1);

    // 2.ª corrida idempotente
    const r2 = await correCli(['aterrar', pasta, '--aplicar', '--sim', '--catalogo', FIX], {
      ...opcoesCli,
      detetor: () => [{ perfil: 'rascunho', pasta: '.' }],
    });
    assert.equal(r2.codigo, 0, r2.err);
    assert.equal(readFileSync(join(pasta, 'GEMINI.md'), 'utf8'), gemini1, '2.ª corrida do aterrar não pode duplicar nem alterar GEMINI.md');
    assert.equal(readFileSync(join(pasta, '.agents', 'hooks.json'), 'utf8'), hooks1Txt, '2.ª corrida do aterrar não pode alterar .agents/hooks.json');
  });
});

test('M4: forge doctor reporta ok para GEMINI.md e .agents/hooks.json em ordem, e FAIL com correção quando faltam ou divergem', () => {
  const estragos = [
    ['.agents/hooks.json em falta', (p) => rmSync(join(p, '.agents', 'hooks.json')), /Antigravity|\.agents\/hooks\.json/i],
    ['.agents/hooks.json sem hook do Forge', (p) => writeFileSync(join(p, '.agents', 'hooks.json'), '{}\n'), /Antigravity|\.agents\/hooks\.json/i],
    ['.agents/hooks.json JSON inválido', (p) => writeFileSync(join(p, '.agents', 'hooks.json'), '{ nao json'), /Antigravity|\.agents\/hooks\.json/i],
    [
      '.agents/hooks.json com caminho absoluto da máquina',
      (p) => {
        const f = join(p, '.agents', 'hooks.json');
        const h = JSON.parse(readFileSync(f, 'utf8'));
        const caminhoAbs = ['C:', 'Users', 'alguem', 'hook.mjs'].join('\\');
        h['local-abs'] = { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: `node ${caminhoAbs}` }] }] };
        writeFileSync(f, JSON.stringify(h, null, 2) + '\n');
      },
      /Antigravity|\.agents\/hooks\.json/i,
    ],
    ['GEMINI.md em falta', (p) => rmSync(join(p, 'GEMINI.md')), /GEMINI\.md/i],
    ['GEMINI.md divergente (sem referência a AGENTS.md)', (p) => writeFileSync(join(p, 'GEMINI.md'), '# Apenas texto solto sem apontar para nada\n'), /GEMINI\.md/i],
    ['GEMINI.md com marcas partidas', (p) => writeFileSync(join(p, 'GEMINI.md'), '# Projeto\n<!-- forge:inicio -->\nsem fim\n'), /GEMINI\.md/i],
  ];

  // Instalação limpa: doctor sai 0 com ok
  comBase(({ pasta, opcoesCli }) => {
    assert.equal(correCli(['init', pasta, '--perfil', 'rascunho', '--catalogo', FIX], opcoesCli).codigo, 0);
    const doc = correCli(['doctor', pasta, '--catalogo', FIX], opcoesCli);
    assert.equal(doc.codigo, 0, doc.out + doc.err);
    assert.doesNotMatch(doc.out, /^FAIL /m, doc.out);
    assert.match(doc.out, /^ok .*(?:Antigravity|\.agents\/hooks\.json)/im, `doctor deve reportar ok para hooks Antigravity:\n${doc.out}`);
    assert.match(doc.out, /^ok .*GEMINI\.md/im, `doctor deve reportar ok para GEMINI.md:\n${doc.out}`);
  });

  for (const [rotulo, estragar, padrao] of estragos) {
    comBase(({ pasta, opcoesCli }) => {
      assert.equal(correCli(['init', pasta, '--perfil', 'rascunho', '--catalogo', FIX], opcoesCli).codigo, 0);
      estragar(pasta);
      const doc = correCli(['doctor', pasta, '--catalogo', FIX], opcoesCli);
      assert.equal(doc.codigo, 1, `${rotulo}: doctor devia sair 1\n${doc.out}`);
      const linhasFail = doc.out.split(/\r?\n/).filter((l) => l.startsWith('FAIL '));
      assert.ok(linhasFail.length >= 1, `${rotulo}: esperava FAIL\n${doc.out}`);
      assert.ok(
        linhasFail.some((l) => padrao.test(l) && /Correção:/.test(l)),
        `${rotulo}: esperava linha FAIL com ${padrao} e "Correção:":\n${linhasFail.join('\n')}`,
      );
    });
  }
});

test('M4: forge sync-hooks (CLI real em processo filho) restaura .agents/hooks.json apagado ou desatualizado e mantém .claude/settings.json funcional', () => {
  comBase(({ pasta, opcoesCli }) => {
    assert.equal(correCli(['init', pasta, '--perfil', 'rascunho', '--catalogo', FIX], opcoesCli).codigo, 0);
    const hooksAgy = join(pasta, '.agents', 'hooks.json');
    const settingsClaude = join(pasta, '.claude', 'settings.json');
    const claudeAntes = readFileSync(settingsClaude, 'utf8');

    // Caso 1: .agents/hooks.json apagado
    rmSync(hooksAgy, { force: true });
    const r1 = spawnSync(process.execPath, [BIN_FORGE, 'sync-hooks', pasta], { encoding: 'utf8', windowsHide: true });
    assert.equal(r1.status, 0, r1.stderr);
    assert.ok(existsSync(hooksAgy), 'forge sync-hooks deve recriar .agents/hooks.json');
    const { nomeHook, handler } = acharHandlerPortaoAgy(JSON.parse(readFileSync(hooksAgy, 'utf8')));
    assert.equal(readFileSync(settingsClaude, 'utf8'), claudeAntes, '.claude/settings.json deve permanecer funcional e coerente');

    // Caso 2: .agents/hooks.json desatualizado com hook próprio do projeto
    const hookProjeto = { PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'echo ok' }] }] };
    const adulterado = JSON.parse(readFileSync(hooksAgy, 'utf8'));
    adulterado['projeto-x'] = hookProjeto;
    adulterado[nomeHook].PreToolUse[0].hooks[0].command = 'node ../forge/portao/portao-agy.mjs --velho';
    writeFileSync(hooksAgy, JSON.stringify(adulterado, null, 2) + '\n');

    const r2 = spawnSync(process.execPath, [BIN_FORGE, 'sync-hooks', pasta], { encoding: 'utf8', windowsHide: true });
    assert.equal(r2.status, 0, r2.stderr);
    const restaurado = JSON.parse(readFileSync(hooksAgy, 'utf8'));
    assert.deepEqual(restaurado['projeto-x'], hookProjeto, 'sync-hooks deve preservar hooks próprios do projeto');
    const { handler: handlerRestaurado } = acharHandlerPortaoAgy(restaurado);
    assert.equal(handlerRestaurado.command, handler.command, 'sync-hooks deve restaurar o comando do hook do Forge');
  });
});

test('M4: forge update atualiza portao-agy.mjs e hooks-agy.mjs como parte do núcleo', () => {
  comBase(({ pasta, opcoesCli }) => {
    assert.equal(correCli(['init', pasta, '--perfil', 'rascunho', '--catalogo', FIX], opcoesCli).codigo, 0);
    // Simula um projeto vindo da versão anterior sem portao-agy.mjs nem hooks-agy.mjs
    const manPath = join(pasta, 'forge', 'MANIFESTO.json');
    const versaoPath = join(pasta, 'forge', 'VERSAO');
    const manAtual = JSON.parse(readFileSync(manPath, 'utf8'));
    assert.ok('portao/portao-agy.mjs' in manAtual.ficheiros, 'o núcleo atual tem de incluir portao/portao-agy.mjs');
    assert.ok('hooks-agy.mjs' in manAtual.ficheiros, 'o núcleo atual tem de incluir hooks-agy.mjs');

    const ficheirosAntigos = { ...manAtual.ficheiros };
    delete ficheirosAntigos['portao/portao-agy.mjs'];
    delete ficheirosAntigos['hooks-agy.mjs'];
    rmSync(join(pasta, 'forge', 'portao', 'portao-agy.mjs'), { force: true });
    rmSync(join(pasta, 'forge', 'hooks-agy.mjs'), { force: true });
    const versaoAntiga = `2.1.0+${sha256(JSON.stringify(ficheirosAntigos)).slice(0, 12)}`;
    writeFileSync(manPath, JSON.stringify({ versao: versaoAntiga, ficheiros: ficheirosAntigos }, null, 2) + '\n');
    writeFileSync(versaoPath, versaoAntiga + '\n');

    // Ensaio (sem --aplicar)
    const ensaio = correCli(['update', pasta], opcoesCli);
    assert.equal(ensaio.codigo, 0, ensaio.err);
    const plano = JSON.parse(ensaio.out);
    assert.deepEqual(plano.conflitos, []);
    assert.ok(plano.mudancas.some((m) => m.arquivo === 'portao/portao-agy.mjs' && m.acao === 'adicionar'));
    assert.ok(plano.mudancas.some((m) => m.arquivo === 'hooks-agy.mjs' && m.acao === 'adicionar'));
    assert.ok(!existsSync(join(pasta, 'forge', 'portao', 'portao-agy.mjs')), 'ensaio não pode escrever');

    // Aplicar
    const aplicar = correCli(['update', pasta, '--aplicar'], opcoesCli);
    assert.equal(aplicar.codigo, 0, aplicar.err);
    assert.ok(readFileSync(join(pasta, 'forge', 'portao', 'portao-agy.mjs')).equals(readFileSync(join(NUCLEO, 'portao', 'portao-agy.mjs'))));
    assert.ok(readFileSync(join(pasta, 'forge', 'hooks-agy.mjs')).equals(readFileSync(join(NUCLEO, 'hooks-agy.mjs'))));
  });
});
