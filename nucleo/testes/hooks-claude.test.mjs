// forge sync-hooks (P21, critério 6): os hooks do Claude Code no .claude/settings.json e a cópia em uso do portão. Casos de v1:scripts/hooks.test.mjs
// (fb08180, MIT: «a second run changes nothing», «the user keys and hooks stay», «a file that is not JSON is refused, never overwritten»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENTRADAS, PREFIXO, juntarSettings, main, refrescarPortao, sincronizar } from '../hooks-claude.mjs';

const comPasta = (fn) => {
  const d = mkdtempSync(join(tmpdir(), 'fv2-hooks-'));
  try {
    return fn(d);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
};
const g = (d, ...a) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: d, windowsHide: true }).status, 0, a.join(' '));

test('settings novo: uma entrada por hook, na forma node + args com ${CLAUDE_PROJECT_DIR}, sem caminhos da máquina; a 2.ª junção não muda nada', () => {
  const t = juntarSettings(undefined);
  const s = JSON.parse(t);
  const hooks = Object.values(s.hooks).flat().flatMap((gr) => gr.hooks);
  assert.equal(hooks.length, ENTRADAS.length);
  for (const h of hooks) {
    assert.equal(h.command, 'node');
    assert.ok(h.args[0].startsWith(PREFIXO), h.args[0]);
  }
  assert.deepEqual(Object.keys(s.hooks).sort(), ['PostToolUse', 'PreToolUse', 'SessionStart', 'SubagentStop', 'UserPromptSubmit']);
  assert.ok(s.hooks.PreToolUse.some((gr) => gr.matcher === 'Agent' && gr.hooks[0].args.join(' ') === `${PREFIXO}motor/limpar-testes.mjs --hook`), 'o --hook do limpar-testes (P14b)');
  assert.ok(s.hooks.PreToolUse.some((gr) => gr.matcher === 'Bash|PowerShell|Edit|Write|MultiEdit|Agent' && gr.hooks[0].args[0] === `${PREFIXO}portao/portao-forge.mjs`));
  assert.doesNotMatch(t, /[A-Za-z]:[\\/]|\/home\/|\/Users\//);
  assert.equal(juntarSettings(t), null);
});

test('as chaves e os hooks do utilizador ficam; só as entradas do Forge saem e voltam (incluindo as de uma versão antiga)', () => {
  const doUtilizador = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo', args: ['meu'] }] };
  const antigo = { hooks: [{ type: 'command', command: 'node', args: [`${PREFIXO}velho/ja-nao-existe.mjs`] }, { type: 'command', command: 'echo', args: ['junto'] }] };
  const previo = JSON.stringify({ model: 'x', permissions: { allow: ['Read'] }, hooks: { PreToolUse: [doUtilizador], Stop: [antigo] } });
  const s = JSON.parse(juntarSettings(previo));
  assert.equal(s.model, 'x');
  assert.deepEqual(s.permissions, { allow: ['Read'] });
  assert.deepEqual(s.hooks.PreToolUse[0], doUtilizador);
  assert.deepEqual(s.hooks.Stop, [{ hooks: [{ type: 'command', command: 'echo', args: ['junto'] }] }], 'o hook do Forge que já não existe saiu; o do utilizador no mesmo grupo ficou');
  assert.equal(juntarSettings(JSON.stringify(s)), null);
  // um hook do Forge mudado à mão volta ao do núcleo
  s.hooks.SubagentStop[0].hooks[0].timeout = 1;
  assert.equal(JSON.parse(juntarSettings(JSON.stringify(s))).hooks.SubagentStop[0].hooks[0].timeout, 30);
});

// v2.0.1 (aterrar num projeto real): o projeto já tinha hooks noutros eventos, por outra ordem (SessionStart primeiro). Depois do sync, o ficheiro
// tem as entradas do Forge e a junção seguinte tem de dar null; antes comparava-se a ordem das chaves e o doctor acusava «sem os hooks» para sempre.
test('a ordem dos eventos do projeto não conta: depois do sync, a junção seguinte é null em qualquer ordem', () => {
  const doProjeto = (n) => ({ hooks: [{ type: 'command', command: 'echo', args: [n] }] });
  const eventos = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PreCompact', 'Stop', 'SubagentStop'];
  for (const ordem of [eventos, [...eventos].reverse(), ['PreCompact', ...eventos.filter((e) => e !== 'PreCompact')]]) {
    const previo = JSON.stringify({ outro: 1, hooks: Object.fromEntries(ordem.map((e) => [e, [doProjeto(e)]])) }, null, 2);
    const t = juntarSettings(previo);
    assert.notEqual(t, null);
    assert.deepEqual(Object.keys(JSON.parse(t).hooks), ordem, 'a ordem do projeto fica');
    assert.equal(juntarSettings(t), null, ordem.join(','));
  }
});

test('um settings.json que não é JSON, ou sem a forma de um settings, é recusado com saída 1 e nunca é reescrito; com --hook sai 0', () => {
  comPasta((d) => {
    mkdirSync(join(d, '.claude'));
    for (const mau of ['{ nao json', '[]', '{"hooks": {"PreToolUse": {}}}']) {
      writeFileSync(join(d, '.claude', 'settings.json'), mau);
      let e = '';
      assert.equal(main(['--raiz', d], { escrever: () => {}, erro: (t) => (e += t) }), 1);
      assert.match(e, /forge sync-hooks: \.claude\/settings\.json .*Correção:/);
      assert.equal(readFileSync(join(d, '.claude', 'settings.json'), 'utf8'), mau);
      assert.equal(main(['--raiz', d, '--hook'], { escrever: () => {}, erro: () => {} }), 0);
    }
  });
});

test('o portão em uso vem da ponta da principal (origin/<principal>, senão <principal>, senão o disco); a 2.ª corrida não muda nada; o que sobra sai', () => {
  comPasta((d) => {
    const fp = (n, t) => {
      mkdirSync(join(d, 'forge', 'portao', 'regras'), { recursive: true });
      writeFileSync(join(d, 'forge', 'portao', n), t);
    };
    g(d, 'init', '-q', '-b', 'trunk');
    writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ ramos: { principal: 'trunk' } }));
    fp('portao.mjs', 'disco 1\n');
    // sem commits: do disco
    assert.equal(refrescarPortao(d), 1);
    assert.equal(readFileSync(join(d, '.forge', 'hooks', 'portao', 'portao.mjs'), 'utf8'), 'disco 1\n');
    fp('portao.mjs', 'principal\n');
    fp('regras/r.mjs', 'regra\n');
    g(d, 'add', '-A');
    g(d, 'commit', '-q', '-m', 'p');
    // a pasta do disco num ramo antigo não conta: a cópia é a da ponta da principal
    g(d, 'checkout', '-q', '-b', 'antigo');
    fp('portao.mjs', 'ramo antigo por commitar\n');
    writeFileSync(join(d, '.forge', 'hooks', 'portao', 'sobra.mjs'), 'x');
    assert.equal(refrescarPortao(d), 3, 'portao.mjs, regras/r.mjs e a sobra');
    assert.equal(readFileSync(join(d, '.forge', 'hooks', 'portao', 'portao.mjs'), 'utf8'), 'principal\n');
    assert.ok(!existsSync(join(d, '.forge', 'hooks', 'portao', 'sobra.mjs')));
    assert.equal(refrescarPortao(d), 0);
  });
});

test('sincronizar: escreve o settings.json e a cópia em uso; a 2.ª corrida é igual e o --hook fica calado', () => {
  comPasta((d) => {
    mkdirSync(join(d, 'forge', 'portao'), { recursive: true });
    writeFileSync(join(d, 'forge', 'portao', 'portao.mjs'), 'm\n');
    assert.deepEqual(sincronizar(d, { git: () => ({ status: 1, stdout: '' }) }), { settings: 'escrito', portao: 1 });
    const antes = readFileSync(join(d, '.claude', 'settings.json'), 'utf8');
    let out = '';
    assert.equal(main(['--raiz', d, '--hook'], { escrever: (t) => (out += t), git: () => ({ status: 1, stdout: '' }) }), 0);
    assert.equal(out, '');
    assert.equal(readFileSync(join(d, '.claude', 'settings.json'), 'utf8'), antes);
    out = '';
    assert.equal(main(['--raiz', d], { escrever: (t) => (out += t), git: () => ({ status: 1, stdout: '' }) }), 0);
    assert.match(out, /settings\.json igual; .*0 ficheiro/);
  });
});
