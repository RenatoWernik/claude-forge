// forge init completo (P21, critérios 1, 2, 3 e 7): a proposta (detetor falso: o seam até o P19c), os passos com «Pular se», a retoma depois de uma
// interrupção em cada passo, o ai-memory e os rótulos com falsos injetados, e nada escrito fora da pasta do projeto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroUso, init as initForge, main } from '../../bin/forge.mjs';
import { PREFIXO } from '../hooks-claude.mjs';

const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const nunca = () => assert.fail('chamado sem dever');

function comBase(fn) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-init21-'));
  const home = join(base, 'home');
  mkdirSync(home);
  try {
    return fn({ base, home, pasta: join(base, 'proj'), init: (pasta, o = {}) => initForge(pasta, { nome: 'proj', responsavel: { env: {}, home }, catalogos: [FIX], detetor: null, terminal: false, env: {}, gh: nunca, memoria: nunca, which: () => null, claudeDir: home, ...o }) });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

const hashes = (dir) => {
  const out = {};
  const andar = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) andar(p);
      else out[relative(dir, p).split('\\').join('/')] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  andar(dir);
  return out;
};
const config = (pasta) => JSON.parse(readFileSync(join(pasta, 'forge.config.json'), 'utf8'));

test('critério 7: sem terminal e sem --sim, sai 2 (ErroUso) com a proposta do detetor e não escreve nada', () => {
  comBase(({ pasta, init }) => {
    let out = '';
    const detetor = () => [{ perfil: 'rascunho', variante: 'v1', pasta: '.', evidencias: ['a.lock'], avisos: ['dois lockfiles: a primeira'] }];
    mkdirSync(pasta);
    assert.throws(() => init(pasta, { detetor, escrever: (t) => (out += t) }), (e) => e instanceof ErroUso && /--sim/.test(e.message));
    assert.match(out, /^proposta do forge init:\n {2}perfil de stack: rascunho \(variante v1\) em \. — a\.lock\n {4}aviso: dois lockfiles: a primeira\n {2}modelos por papel \(ADR-0017; disponíveis: opus, sonnet, haiku\): orquestrador=opus, implementador=sonnet, merge=sonnet, revisores=sonnet\n$/);
    assert.deepEqual(readdirSync(pasta), []);
  });
});

test('critério 7: --sim aceita a proposta; o perfil vem do catálogo para forge/perfis/<nome>/ (sem os testes dele) e os modelos para a configuração', () => {
  comBase(({ pasta, init }) => {
    mkdirSync(pasta); // o detetor só lê uma pasta que existe
    init(pasta, { sim: true, detetor: () => [{ perfil: 'rascunho', pasta: '.' }] });
    const c = config(pasta);
    assert.equal(c.perfil_stack, 'rascunho');
    assert.deepEqual(c.modelos, { orquestrador: 'opus', implementador: 'sonnet', merge: 'sonnet', revisores: 'sonnet' });
    assert.equal(readFileSync(join(pasta, 'forge', 'perfis', 'rascunho', 'perfil.json'), 'utf8'), readFileSync(join(FIX, 'rascunho', 'perfil.json'), 'utf8'));
    assert.ok(!existsSync(join(pasta, 'forge', 'perfis', 'rascunho', 'testes')));
    // ADR-0017: o modelo confirmado chega ao frontmatter dos agentes
    assert.match(readFileSync(join(pasta, '.claude', 'agents', 'desenvolvedor.md'), 'utf8'), /^model: sonnet$/m);
  });
});

test('P25b: as saidas/ de um perfil do catálogo (as provas da matriz) ficam no catálogo, nunca no projeto', () => {
  const catalogo = fileURLToPath(new URL('../../perfis/stack/', import.meta.url));
  assert.ok(existsSync(join(catalogo, 'go', 'saidas', 'contagens.json')), 'a premissa: o go tem as saídas da matriz versionadas');
  comBase(({ pasta, init }) => {
    mkdirSync(pasta);
    init(pasta, { sim: true, catalogos: [catalogo], detetor: () => [{ perfil: 'go', pasta: '.' }] });
    assert.ok(existsSync(join(pasta, 'forge', 'perfis', 'go', 'perfil.json')));
    assert.ok(!existsSync(join(pasta, 'forge', 'perfis', 'go', 'saidas')));
  });
});

test('critério 7: --perfil substitui a proposta (o detetor nem corre) e vale como confirmação; --modelo muda um papel; as versões fixadas da máquina aparecem', () => {
  comBase(({ pasta, init }) => {
    let out = '';
    init(pasta, { perfis: [{ perfil: 'rascunho', pasta: '.' }], detetor: nunca, modelos: { merge: 'haiku' }, env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: 'haiku-fixado' }, escrever: (t) => (out += t) });
    assert.match(out, /disponíveis: opus, sonnet, haiku; nesta máquina haiku=haiku-fixado\): .*merge=haiku/);
    assert.equal(config(pasta).modelos.merge, 'haiku');
  });
});

test('critério 7: no terminal pergunta; «não» sai 2 sem escrever, «s» escreve', () => {
  comBase(({ pasta, init }) => {
    mkdirSync(pasta);
    assert.throws(() => init(pasta, { terminal: true, confirmar: () => false, detetor: () => [{ perfil: 'rascunho', pasta: '.' }] }), ErroUso);
    assert.deepEqual(readdirSync(pasta), []);
    init(pasta, { terminal: true, confirmar: () => true, detetor: () => [{ perfil: 'rascunho', pasta: '.' }] });
    assert.equal(config(pasta).perfil_stack, 'rascunho');
  });
});

test('critério 7: stack desconhecida (o detetor não propõe nada, ou não há detetor) → o generico do catálogo; um perfil fora do catálogo ou vários perfis saem 2', () => {
  comBase(({ base, init }) => {
    for (const [n, detetor] of [['a', () => []], ['b', null]]) {
      const p = join(base, n);
      let out = '';
      init(p, { sim: true, detetor, escrever: (t) => (out += t) });
      assert.equal(config(p).perfil_stack, 'generico');
      assert.match(out, /perfil de stack: generico em \.\n {4}aviso: /);
    }
    assert.throws(() => init(join(base, 'c'), { perfis: [{ perfil: 'nao-existe', pasta: '.' }] }), (e) => e instanceof ErroUso && /rascunho/.test(e.message));
    assert.ok(!existsSync(join(base, 'c')), 'c');
    // P19c-2 (E1): vários perfis ou um perfil numa subpasta já não saem 2 (era «o perfil_stack em lista chega com o P19c»): a configuração fica em lista
    init(join(base, 'd'), { perfis: [{ perfil: 'rascunho', pasta: '.' }, { perfil: 'generico', pasta: 'web' }] });
    assert.deepEqual(config(join(base, 'd')).perfil_stack, [{ perfil: 'rascunho', pasta: '.' }, { perfil: 'generico', pasta: 'web' }]);
    for (const n of ['rascunho', 'generico']) assert.ok(existsSync(join(base, 'd', 'forge', 'perfis', n, 'perfil.json')), n);
    // os perfis de fixture não têm modelos com suítes: nada a gerar (o manifesto gerado pelo catálogo real: detetor.test e perfil-so-dados.test)
    assert.ok(!existsSync(join(base, 'd', 'forge', 'suites.json')));
    init(join(base, 'e'), { perfis: [{ perfil: 'rascunho', pasta: 'api' }] });
    assert.deepEqual(config(join(base, 'e')).perfil_stack, [{ perfil: 'rascunho', pasta: 'api' }]);
  });
});

test('critério 1: idempotente e retoma depois de uma interrupção injetada em CADA passo (oráculo: os hashes finais iguais aos de uma instalação sem interrupção)', () => {
  comBase(({ base, init }) => {
    const o = { perfis: [{ perfil: 'rascunho', pasta: '.' }] };
    const ref = join(base, 'ref');
    let out = '';
    init(ref, { ...o, escrever: (t) => (out += t) });
    const esperado = hashes(ref);
    let segunda = '';
    init(ref, { ...o, escrever: (t) => (segunda += t) });
    assert.deepEqual(segunda.split('\n').filter((l) => l && !l.startsWith('pulado ') && !l.startsWith(' ') && !l.startsWith('proposta')), [], segunda);
    assert.deepEqual(hashes(ref), esperado, 'a 2.ª corrida mudou ficheiros');
    const feitos = out.split('\n').filter((l) => l.startsWith('ok ')).map((l) => l.slice(3));
    assert.equal(feitos.length, 15, out); // #3: + material de terceiros com as licenças; P21b: + skills e plugins
    for (const [i, passo] of feitos.entries()) {
      const p = join(base, `int-${i}`);
      assert.throws(() => init(p, { ...o, aoFazer: (n) => { if (n === passo) throw new Error(`interrompido em ${n}`); } }), /interrompido/);
      init(p, o);
      assert.deepEqual(hashes(p), esperado, `depois da interrupção em «${passo}»`);
    }
  });
});

test('critério 2: hooks do Claude Code (só ${CLAUDE_PROJECT_DIR}) e cópia em uso do portão; nada escrito fora da pasta do projeto', () => {
  comBase(({ base, pasta, init }) => {
    let out = '';
    init(pasta, { perfis: [{ perfil: 'rascunho', pasta: '.' }], escrever: (t) => (out += t) });
    assert.match(out, /^ok hooks do Claude Code$/m);
    assert.match(out, /^pulado ai-memory \(sem pastas\.ai_memory_binario no perfil do responsável/m);
    assert.match(out, /^pulado rótulos do GitHub \(sem origin no GitHub\)$/m);
    const s = readFileSync(join(pasta, '.claude', 'settings.json'), 'utf8');
    assert.ok(s.includes(PREFIXO) && !s.includes(pasta.split('\\').join('/')) && !s.includes(pasta));
    assert.ok(existsSync(join(pasta, '.forge', 'hooks', 'portao', 'portao.mjs')));
    assert.deepEqual(readdirSync(base).sort(), ['home', 'proj']);
    assert.deepEqual(readdirSync(join(base, 'home')), []);
  });
});

test('critério 2: o ai-memory pelo forge memoria --aplicar (falso) quando o perfil do responsável tem o binário; a 2.ª corrida pula-o; uma falha para o init', () => {
  comBase(({ base, home, pasta, init }) => {
    const resp = join(base, 'resp.json');
    writeFileSync(resp, JSON.stringify({ versao: 1, pastas: { ai_memory_binario: join(base, 'ai-memory-falso') } }));
    const responsavel = { env: { FORGE_RESPONSAVEL: resp }, home };
    const chamadas = [];
    const memoria = (p) => {
      chamadas.push(p);
      writeFileSync(join(p, '.mcp.json'), JSON.stringify({ mcpServers: { 'ai-memory': { type: 'http', url: 'http://127.0.0.1:1/mcp' } } }));
      writeFileSync(join(p, '.claude', 'settings.local.json'), '{}');
      return { status: 0, stdout: '', stderr: '' };
    };
    let out = '';
    init(pasta, { perfis: [{ perfil: 'rascunho', pasta: '.' }], responsavel, memoria, escrever: (t) => (out += t) });
    assert.match(out, /^ok ai-memory$/m);
    assert.deepEqual(chamadas, [pasta]);
    out = '';
    init(pasta, { responsavel, memoria, escrever: (t) => (out += t) });
    assert.match(out, /^pulado ai-memory \(já instalado\)$/m);
    assert.equal(chamadas.length, 1);
    const outra = join(base, 'outra');
    assert.throws(() => init(outra, { perfis: [{ perfil: 'rascunho', pasta: '.' }], responsavel, memoria: () => ({ status: 2, stdout: '', stderr: 'porta ocupada' }) }), /forge memoria --aplicar saiu com 2: porta ocupada/);
  });
});

test('critério 2: os rótulos pelo gh (falso) com o origin no GitHub: cria só os que faltam; a 2.ª corrida pula; o gh calado → pulado «não verificado»', () => {
  comBase(({ pasta, init }) => {
    mkdirSync(pasta);
    spawnSync('git', ['init', '-q', '-b', 'main', pasta], { windowsHide: true });
    spawnSync('git', ['-C', pasta, 'remote', 'add', 'origin', 'https://github.com/exemplo/proj.git'], { windowsHide: true });
    const ha = new Set(['flaky', 'Wontfix']);
    const criados = [];
    const gh = (args) => {
      if (args[0] === 'label' && args[1] === 'list') return { status: 0, stdout: [...ha].join('\n') + '\n', stderr: '' };
      if (args[0] === 'label' && args[1] === 'create') {
        criados.push(args[2]);
        ha.add(args[2]);
        return { status: 0, stdout: '', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'inesperado' };
    };
    let out = '';
    init(pasta, { perfis: [{ perfil: 'rascunho', pasta: '.' }], gh, escrever: (t) => (out += t) });
    assert.match(out, /^ok rótulos do GitHub$/m);
    assert.deepEqual(criados, ['virar-checagem', 'needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human']);
    out = '';
    init(pasta, { gh, escrever: (t) => (out += t) });
    assert.match(out, /^pulado rótulos do GitHub \(já existem\)$/m);
    out = '';
    init(pasta, { gh: () => ({ status: 1, stdout: '', stderr: 'sem rede' }), escrever: (t) => (out += t) });
    assert.match(out, /^pulado rótulos do GitHub \(não verificado \(o gh não respondeu: sem rede\)\)$/m);
  });
});

test('critério 7 pela linha de comando: --perfil/--catalogo/--sim/--modelo; --modelo inválido e a proposta por confirmar saem 2; um settings.json que não é JSON sai 1 com a correção', () => {
  comBase(({ base, home }) => {
    const responsavel = { env: {}, home };
    const nada = { escrever: () => {}, erro: () => {}, responsavel, which: () => null };
    for (const a of [['--modelo', 'chefe=opus'], ['--modelo', 'merge='], ['--perfil', 'Mau'], ['--sim', '--nome']]) assert.equal(main(['init', join(base, 'x'), ...a], nada), 2, a.join(' '));
    // sem terminal (o executor dos testes) e sem --sim/--perfil: a proposta (o generico do catálogo de fixture, sem detetor) sai 2 sem escrever
    assert.equal(main(['init', join(base, 'y'), '--catalogo', FIX], nada), 2);
    assert.ok(!existsSync(join(base, 'y')));
    const p = join(base, 'z');
    assert.equal(main(['init', p, '--perfil', 'rascunho', '--catalogo', FIX, '--modelo', 'merge=haiku'], nada), 0);
    assert.equal(config(p).modelos.merge, 'haiku');
    const q = join(base, 'q');
    mkdirSync(join(q, '.claude'), { recursive: true });
    writeFileSync(join(q, '.claude', 'settings.json'), '{ nao json');
    let e = '';
    assert.equal(main(['init', q, '--perfil', 'rascunho', '--catalogo', FIX], { ...nada, erro: (x) => (e += x) }), 1);
    assert.match(e, /^forge init: \.claude\/settings\.json não é JSON válido .*Correção: /);
    assert.equal(readFileSync(join(q, '.claude', 'settings.json'), 'utf8'), '{ nao json');
  });
});

test('critério 1: uma cópia do perfil de stack interrompida a meio (sem o perfil.json, a marca de «acabou») refaz-se toda', () => {
  comBase(({ pasta, init }) => {
    init(pasta, { perfis: [{ perfil: 'rascunho', pasta: '.' }] });
    const dir = join(pasta, 'forge', 'perfis', 'rascunho');
    rmSync(join(dir, 'perfil.json'));
    writeFileSync(join(dir, 'suites.json'), 'meio escrito');
    let out = '';
    init(pasta, { escrever: (t) => (out += t) });
    assert.match(out, /^ok perfil de stack$/m);
    for (const f of ['perfil.json', 'suites.json']) assert.equal(readFileSync(join(dir, f), 'utf8'), readFileSync(join(FIX, 'rascunho', f), 'utf8'), f);
  });
});
