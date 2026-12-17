// forge aterrar (P22; ADR-0020): o mapa de verificação antes de qualquer mudança, os casos para o portão e o --aplicar com «Pular se» e sem
// substituir nenhum ficheiro do projeto. Repositórios de rascunho de formas diferentes (só pytest, Node com Jest, sem testes, monorepo), o detetor
// falso (o seam do P21; o real é do P19c) e um catálogo de fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARCAS_MD, acharBloco, main } from '../../bin/forge.mjs';
import { MAPA, aterrar, linhasRun } from '../../bin/aterrar.mjs';
// o oráculo «nada mudou»: a árvore de trabalho byte a byte + o significado do estado do git (HEAD, refs, config, hooks ativos, índice)
import { arvore } from './apoio/arvore-repo.mjs';

const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-c', 'user.email=t@exemplo.invalid', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const escreve = (raiz, f, t) => {
  mkdirSync(dirname(join(raiz, f)), { recursive: true });
  writeFileSync(join(raiz, f), t);
};

// o catálogo de fixture: comandos por variante (P19c) ou planos (o generico de hoje) e os ficheiros de teste em fasquias.teste
function catalogo(base) {
  const d = join(base, 'catalogo');
  const perfil = (nome, extra) => escreve(d, `${nome}/perfil.json`, JSON.stringify({ versao: 1, nome, suites: 'suites.json', mapa: 'mapa-suites.json', ...extra }));
  perfil('py', { comandos: { pip: { instalar: null, testar: 'pytest -q' } }, fasquias: { teste: ['(?:^|/)test_[^/]*\\.py$'] } });
  perfil('js', { comandos: { npm: { testar: ['npm', 'test'] } }, fasquias: { teste: ['\\.test\\.js$'] } });
  perfil('vazio', { comandos: { testar: null } });
  return d;
}

// [nome, criar(raiz), proposta do detetor falso]
const FORMAS = {
  'so-pytest': [(r) => {
    escreve(r, 'pyproject.toml', '[project]\nname = "x"\n');
    escreve(r, 'src/x.py', 'def f():\n    return 1\n');
    escreve(r, 'tests/test_x.py', 'def test_f():\n    assert True\n');
    escreve(r, '.github/workflows/ci.yml', ['jobs:', '  t:', '    steps:', '      - uses: actions/checkout@v4', '      - run: pip install -e .', '      - name: testes', '        run: |', '          pytest -q', '          echo fim', ''].join('\n'));
  }, [{ perfil: 'py', variante: 'pip', pasta: '.', evidencias: ['pyproject.toml'], avisos: [] }]],
  'node-jest': [(r) => {
    escreve(r, 'package.json', JSON.stringify({ name: 'x', scripts: { test: 'jest' } }));
    escreve(r, 'package-lock.json', '{}');
    escreve(r, 'src/soma.test.js', 'test("s", () => {});\n');
    escreve(r, '.gitlab-ci.yml', 'teste:\n  script: npm test\n');
  }, [{ perfil: 'js', variante: 'npm', pasta: '.', evidencias: ['package.json', 'package-lock.json'], avisos: [] }]],
  'sem-testes': [(r) => {
    escreve(r, 'README.md', '# só um README\n');
  }, [{ perfil: 'vazio', pasta: '.', avisos: ['o detetor não reconheceu nenhuma stack'] }]],
  monorepo: [(r) => {
    escreve(r, 'api/tests/test_a.py', 'def test_a():\n    pass\n');
    escreve(r, 'web/a.test.js', 'test("a", () => {});\n');
  }, [{ perfil: 'py', variante: 'pip', pasta: 'api', evidencias: ['api/pyproject.toml'] }, { perfil: 'js', variante: 'npm', pasta: 'web', evidencias: ['web/package.json'] }]],
};

async function comRepo(forma, fn) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-aterrar-'));
  try {
    const raiz = join(base, 'proj');
    const home = join(base, 'home');
    mkdirSync(raiz);
    mkdirSync(home);
    const [criar, prop] = FORMAS[forma];
    criar(raiz);
    git(raiz, 'init', '-q', '-b', 'main');
    git(raiz, 'add', '-A');
    git(raiz, 'commit', '-q', '-m', 'inicio');
    const opcoes = { responsavel: { env: {}, home }, catalogos: [catalogo(base), FIX], detetor: () => structuredClone(prop), terminal: false, env: {}, gh: () => assert.fail('gh chamado'), memoria: () => assert.fail('memoria chamada'), which: () => null, claudeDir: home };
    return await fn({ base, raiz, home, opcoes });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

const semMapa = (a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== MAPA));
const mudou = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();

// #12/#14: o oráculo da árvore fica igual quando o PRÓPRIO git reescreve o .git (índice com stat novo, lock da manutenção automática, refs
// empacotadas pelo gc, COMMIT_EDITMSG, hooks .sample) — e o índice tem mesmo de ter sido reescrito, senão o teste não prova nada.
test('#12/#14: o oráculo da árvore não muda quando o próprio git reescreve o .git', async () => {
  await comRepo('so-pytest', async ({ raiz }) => {
    const antes = arvore(raiz);
    const indice = () => createHash('sha256').update(readFileSync(join(raiz, '.git', 'index'))).digest('hex');
    const i0 = indice();
    const futuro = new Date(Date.now() + 60_000);
    utimesSync(join(raiz, 'src', 'x.py'), futuro, futuro);
    git(raiz, 'update-index', '-q', '--refresh');
    assert.notEqual(indice(), i0, 'o git não reescreveu o .git/index: o caso não prova nada');
    git(raiz, 'gc', '-q');
    escreve(raiz, '.git/objects/maintenance.lock', '');
    escreve(raiz, '.git/COMMIT_EDITMSG', 'outra mensagem\n');
    escreve(raiz, '.git/hooks/pre-commit.sample', '#!/bin/sh\n');
    assert.deepEqual(mudou(antes, arvore(raiz)), []);
  });
});

// e continua a apanhar cada escrita real do aterrar: [caso, escrita, a chave que tem de mudar]
test('#12/#14: o oráculo da árvore apanha um ficheiro rastreado ou novo, uma ref, o HEAD, o core.hooksPath, um hook ativo, o índice e o info/exclude', async () => {
  for (const [caso, escrita, chave] of [
    ['ficheiro rastreado', (r) => escreve(r, 'src/x.py', 'mudou\n'), 'src/x.py'],
    ['ficheiro novo', (r) => escreve(r, 'novo.txt', 'x\n'), 'novo.txt'],
    ['ref nova', (r) => git(r, 'branch', 'outro'), '.git/refs/heads/outro'],
    ['ref movida', (r) => git(r, 'commit', '-q', '--allow-empty', '-m', 'mais um'), '.git/refs/heads/main'],
    ['HEAD destacado', (r) => git(r, 'checkout', '-q', '--detach'), '.git/HEAD'],
    ['core.hooksPath', (r) => git(r, 'config', 'core.hooksPath', '.githooks'), '.git/config/core.hookspath'],
    ['hook ativo', (r) => escreve(r, '.git/hooks/pre-push', '#!/bin/sh\nexit 0\n'), '.git/hooks/pre-push'],
    ['índice (só o modo)', (r) => git(r, 'update-index', '--chmod=+x', 'src/x.py'), '.git/index'],
    ['info/exclude', (r) => escreve(r, '.git/info/exclude', 'segredo\n'), '.git/info/exclude'],
  ]) {
    await comRepo('so-pytest', async ({ raiz }) => {
      const antes = arvore(raiz);
      escrita(raiz);
      assert.ok(mudou(antes, arvore(raiz)).includes(chave), `${caso}: ${chave} não mudou (${mudou(antes, arvore(raiz)).join(', ')})`);
    });
  }
});

async function correrMain(args, opcoes) {
  let out = '';
  let err = '';
  const codigo = await main(['aterrar', ...args], { ...opcoes, escrever: (t) => (out += t), erro: (t) => (err += t) });
  return { codigo, out, err };
}

for (const forma of Object.keys(FORMAS)) {
  test(`critério 1 (${forma}): sem --aplicar só se escreve o mapa; o resto da árvore fica igual byte a byte e o estado do git igual; 2.ª corrida igual`, async () => {
    await comRepo(forma, async ({ raiz, opcoes }) => {
      const antes = arvore(raiz);
      const r = await correrMain([raiz], opcoes);
      assert.equal(r.codigo, 0, r.err);
      const depois = arvore(raiz);
      assert.deepEqual(semMapa(depois), antes);
      assert.deepEqual(Object.keys(depois).filter((k) => !(k in antes)), [MAPA]);
      const mapa = readFileSync(join(raiz, MAPA), 'utf8');
      for (const s of ['## Existe', '## Falta', '## Instalar (por ordem)', '## Conflitos', '## Casos para o portão']) assert.ok(mapa.includes(s), s);
      assert.match(r.out, /Nada foi instalado/);
      assert.equal((await correrMain([raiz], opcoes)).codigo, 0);
      assert.equal(readFileSync(join(raiz, MAPA), 'utf8'), mapa);
      assert.deepEqual(arvore(raiz), depois);
    });
  });
}

test('critério 1: o mapa lista um perfil por pasta, o comando de teste do perfil, os ficheiros de teste, a CI e os hooks que o projeto já tinha', async () => {
  await comRepo('so-pytest', async ({ raiz, opcoes }) => {
    escreve(raiz, '.git/hooks/pre-commit', '#!/bin/sh\nexit 0\n');
    await aterrar(raiz, opcoes);
    const m = readFileSync(join(raiz, MAPA), 'utf8');
    assert.match(m, /- `\.`: perfil `py` \(variante pip\); evidências: pyproject\.toml\n {2}- comando de teste do perfil: `pytest -q`\n {2}- ficheiros de teste: 1 \(tests\/test_x\.py\)/);
    assert.match(m, /`\.github\/workflows\/ci\.yml`: `pip install -e \.`; `pytest -q`; `echo fim`/);
    assert.match(m, /`pre-commit` ativo na pasta de hooks do \.git/);
    assert.match(m, /hooks do git: CONFLITO/);
  });
  await comRepo('node-jest', async ({ raiz, opcoes }) => {
    await aterrar(raiz, opcoes);
    const m = readFileSync(join(raiz, MAPA), 'utf8');
    assert.match(m, /comando de teste do perfil: `npm test`/);
    assert.match(m, /ficheiros de teste: 1 \(src\/soma\.test\.js\)/);
    assert.match(m, /`\.gitlab-ci\.yml` \(outro fornecedor; não lido\)/);
  });
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    await aterrar(raiz, opcoes);
    const m = readFileSync(join(raiz, MAPA), 'utf8');
    assert.match(m, /comando de teste do perfil: por preencher \(null\)/);
    assert.match(m, /### CI \(os comandos que o projeto já corre\)\n\n- nenhuma/);
    assert.match(m, /- CI: o Forge instala o workflow da suíte/);
  });
  await comRepo('monorepo', async ({ raiz, opcoes }) => {
    await aterrar(raiz, opcoes);
    const m = readFileSync(join(raiz, MAPA), 'utf8');
    assert.match(m, /- `api`: perfil `py`[^\n]*\n[^\n]*\n {2}- ficheiros de teste: 1 \(api\/tests\/test_a\.py\)/);
    assert.match(m, /- `web`: perfil `js`[^\n]*\n[^\n]*\n {2}- ficheiros de teste: 1 \(web\/a\.test\.js\)/);
  });
});

test('critério 1 com o detetor e o catálogo reais (P19c): o projeto Node com lockfile npm dá o node-ts, variante npm', async () => {
  await comRepo('node-jest', async ({ raiz, opcoes }) => {
    const antes = arvore(raiz);
    assert.equal(await aterrar(raiz, { ...opcoes, detetor: undefined, catalogos: undefined }), 0);
    assert.match(readFileSync(join(raiz, MAPA), 'utf8'), /- `\.`: perfil `node-ts` \(variante npm\)/);
    assert.deepEqual(semMapa(arvore(raiz)), antes);
  });
});

test('linhasRun: uma linha, entre aspas e em bloco', () => {
  assert.deepEqual(linhasRun('steps:\n  - run: "a b"\n  - name: x\n    run: >-\n      c\n\n      d\n  - run: e\n'), ['a b', 'c', 'd', 'e']);
});

test('critério 2: os casos do portão saem das transcrições, dos checkpoints e do git log, pelo portão do Forge; nada de segredos nem da casa de ninguém', async () => {
  await comRepo('sem-testes', async ({ base, raiz, opcoes }) => {
    const t = join(base, 'transcricoes');
    const linha = (cmd) => JSON.stringify({ message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: cmd } }] } });
    escreve(t, `${resolve(raiz).replace(/[^A-Za-z0-9]/g, '-')}/s1.jsonl`, [linha('docker volume rm dados'), linha('git branch -D velho'), linha('ls'), linha(['rm -rf ', '/ho', 'me/fulano/cache --to', 'ken=gh', 'p_abcdefghij123456'].join(''))].join('\n') + '\n');
    escreve(t, 'outro-projeto/s.jsonl', linha('git stash clear') + '\n');
    escreve(raiz, '.checkpoints/dev.md', '# x\nnunca `git push --force origin main` outra vez\n');
    git(raiz, 'add', '-A');
    git(raiz, 'commit', '-q', '-m', 'Revert "apaga tudo"', '-m', 'o agente correu `git clean -fdx`');
    const r = await correrMain([raiz, '--transcricoes', t], opcoes);
    assert.equal(r.codigo, 0, r.err);
    const m = readFileSync(join(raiz, MAPA), 'utf8');
    assert.match(m, /`docker volume rm dados` — núcleo: [^\n]*\(transcrições\)/);
    assert.match(m, /`git branch -D velho` — (?:núcleo|proposta)[^\n]*\(transcrições\)/);
    assert.match(m, /`git push --force origin main` — [^\n]*\(checkpoints\)/);
    assert.match(m, /`git clean -fdx` — [^\n]*\(git log\)/);
    assert.match(m, /### Commits desfeitos[^#]*- [0-9a-f]+ Revert "apaga tudo"/);
    assert.match(m, /transcrições: 4 comando\(s\) lido\(s\)/);
    assert.ok(!m.includes('git stash clear'), 'só as transcrições deste projeto');
    assert.ok(!/\bls\b — /.test(m), 'um comando sem risco não é caso');
    assert.match(m, /`rm -rf ~\/cache --token=\*\*\*` — /);
    for (const proibido of [['gh', 'p_abcdefghij'].join(''), 'fulano']) assert.ok(!m.includes(proibido), proibido);
  });
});

test('critério 2: sem pasta de transcrições, o mapa diz que não as leu', async () => {
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    await aterrar(raiz, opcoes);
    assert.match(readFileSync(join(raiz, MAPA), 'utf8'), /transcrições: não lidas \(sem --transcricoes nem pastas\.transcricoes/);
  });
});

test('critério 3 / issue #2: com conflitos o --aplicar recusa (saída 1) antes do 1.º passo; só o mapa é novo', async () => {
  for (const [forma, preparar, padrao] of [
    ['so-pytest', (r) => escreve(r, '.git/hooks/pre-commit', '#!/bin/sh\nexit 0\n'), /pasta de hooks do \.git \(pre-commit\)/],
    ['node-jest', (r) => { escreve(r, '.husky/pre-commit', 'npm test\n'); git(r, 'config', 'core.hooksPath', '.husky'); }, /core\.hooksPath do repositório é «\.husky»/],
    ['sem-testes', (r) => escreve(r, '.githooks/pre-commit', '#!/bin/sh\necho meu\n'), /\.githooks\/pre-commit do projeto é diferente/],
    ['sem-testes', (r) => escreve(r, 'forge/meu.txt', 'do projeto\n'), /a pasta forge\/ é do projeto/],
    ['sem-testes', (r) => escreve(r, '.claude/settings.json', '{ não é json'), /\.claude\/settings\.json do projeto não é JSON/],
    ['sem-testes', (r) => escreve(r, 'forge.config.json', '{"versao": 99}'), /forge\.config\.json do projeto não é uma configuração válida/],
  ]) {
    await comRepo(forma, async ({ raiz, opcoes }) => {
      preparar(raiz);
      const antes = arvore(raiz);
      const r = await correrMain([raiz, '--aplicar', '--sim'], { ...opcoes, aoFazer: () => assert.fail('um passo correu') });
      assert.equal(r.codigo, 1, r.out);
      assert.match(r.err, /nada foi instalado/);
      assert.match(r.err, padrao);
      assert.deepEqual(semMapa(arvore(raiz)), antes);
    });
  }
});

test('issue #2: com --forcar-hooks o hook do projeto deixa de ser conflito e o init guarda-o ao lado', async () => {
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    escreve(raiz, '.githooks/pre-commit', '#!/bin/sh\necho meu\n');
    const r = await correrMain([raiz, '--aplicar', '--sim', '--forcar-hooks'], { ...opcoes, detetor: () => [{ perfil: 'rascunho', pasta: '.' }] });
    assert.equal(r.codigo, 0, r.err);
    assert.equal(readFileSync(join(raiz, '.githooks', 'pre-commit.antes-do-forge'), 'utf8'), '#!/bin/sh\necho meu\n');
  });
});

test('critério 3: uma pasta dentro de outro repositório recusa (o init criaria um repositório aninhado)', async () => {
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    mkdirSync(join(raiz, 'sub'));
    const r = await correrMain([join(raiz, 'sub'), '--aplicar', '--sim'], { ...opcoes, aoFazer: () => assert.fail('um passo correu') });
    assert.equal(r.codigo, 1);
    assert.match(r.err, /dentro de outro repositório/);
    assert.ok(!existsSync(join(raiz, 'sub', '.git')));
  });
});

test('o mapa do projeto com o mesmo nome e sem a marca do Forge nunca se reescreve', async () => {
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    escreve(raiz, MAPA, 'o meu mapa\n');
    const r = await correrMain([raiz], opcoes);
    assert.equal(r.codigo, 1);
    assert.equal(readFileSync(join(raiz, MAPA), 'utf8'), 'o meu mapa\n');
  });
});

test('critério 3: --aplicar sem --sim nem terminal sai 2 com a proposta (só o mapa escrito)', async () => {
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    const antes = arvore(raiz);
    const r = await correrMain([raiz, '--aplicar'], { ...opcoes, detetor: () => [{ perfil: 'rascunho', pasta: '.' }] });
    assert.equal(r.codigo, 2);
    assert.match(r.out, /proposta do forge init:/);
    assert.deepEqual(semMapa(arvore(raiz)), antes);
  });
});

// Oráculo fechado do «nunca substitui»: os caminhos que o init escreve num rascunho limpo; num 2.º rascunho, cada um já existe com conteúdo do
// projeto. Depois do --aplicar, cada ficheiro do projeto fica byte a byte, salvo os que o Forge junta (o original sobrevive inteiro).
test('critério 3: --aplicar instala passo a passo, o mapa sai antes do 1.º passo, a 2.ª corrida pula tudo, e nenhum ficheiro do projeto é substituído', async () => {
  let escritos;
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    const antes = arvore(raiz);
    const passos = [];
    let out = '';
    const o = { ...opcoes, detetor: () => [{ perfil: 'rascunho', pasta: '.' }], aplicar: true, sim: true, escrever: (t) => (out += t), aoFazer: (n) => { if (!passos.length) assert.ok(existsSync(join(raiz, MAPA)), 'o mapa antes do 1.º passo'); passos.push(n); } };
    assert.equal(await aterrar(raiz, o), 0);
    assert.ok(passos.includes('núcleo em forge/') && passos.includes('hooks do git'), passos.join(', '));
    escritos = Object.keys(arvore(raiz)).filter((k) => !(k in antes) && !k.startsWith('.git/'));
    const depois = arvore(raiz);
    out = '';
    assert.equal(await aterrar(raiz, { ...o, aoFazer: (n) => assert.fail(`2.ª corrida fez ${n}`) }), 0);
    assert.doesNotMatch(out, /^ok /m);
    // o mapa refaz-se (agora com o Forge instalado); o resto fica igual
    assert.deepEqual(mudou(semMapa(arvore(raiz)), semMapa(depois)), []);
  });
  const JUNTA = new Set(['.gitignore', '.gitattributes', '.claude/settings.json', '.agents/hooks.json']);
  const BLOCO = new Set(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']);
  const RECUSA = (f) => f === MAPA || f === 'forge.config.json' || /^(?:forge|\.forge|\.githooks|\.claude\/skills)\//.test(f);
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    const semeados = {};
    for (const f of escritos.filter((x) => !RECUSA(x))) {
      const t = f === '.claude/settings.json'
        ? JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo do-projeto' }] }] }, outro: 1 })
        : f === '.agents/hooks.json'
          ? JSON.stringify({ 'meu-hook': { PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'echo do-projeto-agy' }] }] } })
          : f.endsWith('.json') ? '{"do":"projeto"}\n' : 'do projeto\n';
      escreve(raiz, f, t);
      semeados[f] = t;
    }
    for (const f of ['.gitignore', '.gitattributes']) if (!semeados[f]) escreve(raiz, f, (semeados[f] = 'do projeto\n'));
    git(raiz, 'add', '-A');
    git(raiz, 'commit', '-q', '-m', 'o projeto já tinha estes');
    assert.ok(Object.keys(semeados).length > 15, Object.keys(semeados).join(', '));
    const r = await correrMain([raiz, '--aplicar', '--sim'], { ...opcoes, detetor: () => [{ perfil: 'rascunho', pasta: '.' }] });
    assert.equal(r.codigo, 0, r.err);
    for (const [f, t] of Object.entries(semeados)) {
      const agora = readFileSync(join(raiz, f), 'utf8');
      // v2.0.1 (pedido 1): o AGENTS.md, o CLAUDE.md e o GEMINI.md do projeto recebem o fluxo do Forge num bloco no fim; fora do bloco, byte a byte, e um só bloco
      if (BLOCO.has(f)) {
        const b = acharBloco(agora, MARCAS_MD);
        assert.ok(b, `${f}: sem o bloco do Forge`);
        assert.equal(agora.slice(0, b.inicio) + agora.slice(b.fim), t, `${f}: fora do bloco`);
        assert.equal(agora.split(MARCAS_MD.ini).length - 1, 1, f);
      } else if (!JUNTA.has(f)) assert.equal(agora, t, f);
      else if (f === '.claude/settings.json') {
        const s = JSON.parse(agora);
        assert.equal(s.outro, 1);
        assert.ok(JSON.stringify(s.hooks.Stop).includes('echo do-projeto'), 'o hook do projeto ficou');
      } else if (f === '.agents/hooks.json') {
        const h = JSON.parse(agora);
        assert.ok(JSON.stringify(h['meu-hook']).includes('echo do-projeto-agy'), 'o hook do projeto no Antigravity ficou');
        assert.ok(JSON.stringify(h.forge).includes('portao-agy.mjs'), 'o hook do Forge no Antigravity entrou');
      } else assert.ok(agora.startsWith(t), f);
    }
  });
});

test('modelos D: num projeto que já tem AGENTS.md e CLAUDE.md, o --aplicar instala o processo do orquestrador e o desenvolvedor com a Ronda 0 e o registo E2E; o bloco do Forge no AGENTS.md aponta para o processo', async () => {
  await comRepo('sem-testes', async ({ raiz, opcoes }) => {
    escreve(raiz, 'AGENTS.md', '# AGENTS do projeto\n');
    escreve(raiz, 'CLAUDE.md', '@AGENTS.md\n');
    git(raiz, 'add', '-A');
    git(raiz, 'commit', '-q', '-m', 'o projeto já tinha AGENTS e CLAUDE');
    const r = await correrMain([raiz, '--aplicar', '--sim'], { ...opcoes, detetor: () => [{ perfil: 'rascunho', pasta: '.' }] });
    assert.equal(r.codigo, 0, r.err);
    // v2.0.1: o texto do projeto fica à frente, byte a byte; o fluxo do Forge vai no bloco do fim (o resto do bloco prova-o o aterrar-respeita.test)
    const ag = readFileSync(join(raiz, 'AGENTS.md'), 'utf8');
    assert.ok(ag.startsWith('# AGENTS do projeto\n'), 'o texto do projeto fica');
    assert.match(ag, /<!-- forge:inicio -->[\s\S]*`docs\/agents\/processo-orquestrador\.md`[\s\S]*<!-- forge:fim -->/);
    assert.ok(readFileSync(join(raiz, 'CLAUDE.md'), 'utf8').startsWith('@AGENTS.md\n'));
    const proc = readFileSync(join(raiz, 'docs', 'agents', 'processo-orquestrador.md'), 'utf8');
    assert.match(proc, /^# Processo do orquestrador/);
    assert.match(proc, /node forge\/motor\/merge-verificado\.mjs <origem> <destino> --aplicar/);
    assert.doesNotMatch(proc, /\{\{|\}\}/);
    for (const f of ['.claude/agents/desenvolvedor.md', '.codex/agents/desenvolvedor.toml']) {
      const t = readFileSync(join(raiz, f), 'utf8');
      assert.match(t, /Ronda 0 mecânica: `node forge\/motor\/check-ticket\.mjs --ambito <globs do ticket>`/, f);
      assert.match(t, /`entrega_e2e\.ligado`/, f);
      assert.doesNotMatch(t, /\{\{|\}\}/, f);
    }
  });
});
