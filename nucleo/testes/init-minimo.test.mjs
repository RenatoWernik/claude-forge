// forge init mínimo (P03b): passos com «Pular se», idempotente, retoma a meio, nunca sobrescreve outra versão do núcleo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctor, init as initForge, main, manifestoDoNucleo } from '../../bin/forge.mjs';

// o perfil do responsável é sempre o neutro (uma pasta de utilizador sem .forge/): o teste nunca lê o perfil de quem o corre
// P21: o init sem forge.config.json mostra a proposta e só escreve com --perfil/--sim; aqui --perfil com o perfil de fixture do catálogo
// (o web-python-ts por omissão saiu do bin/forge.mjs, ADR-0020)
const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
// P21b: sem ferramentas reais do utilizador (o which falso): o init nunca corre o specify init nem lê o PATH de quem corre o teste
const semPath = () => null;
const init = (pasta, o = {}) => initForge(pasta, { responsavel: { env: {}, home: dirname(pasta) }, perfis: [{ perfil: 'rascunho', pasta: '.' }], catalogos: [FIX], which: semPath, claudeDir: dirname(pasta), ...o });

const RAIZ_TESTE = fileURLToPath(new URL('../../', import.meta.url));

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

function comPasta(fn) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-init-'));
  try {
    return fn(join(base, 'Meu Projeto'));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

test('numa pasta que não existe: cria o repositório git, o núcleo, a configuração e os ficheiros do Forge', () => {
  comPasta((pasta) => {
    let out = '';
    init(pasta, { escrever: (t) => (out += t) });
    // P21: a proposta antes dos passos (--perfil: o perfil de fixture do catálogo) e os passos novos (perfil de stack, hooks do Claude Code, ai-memory, rótulos; P19c-2: o manifesto das suítes, pulado sem modelos nos perfis de fixture; P20: o workflow da entrega, pulado sem o modelo no perfil)
    assert.match(out, /^proposta do forge init:\n {2}perfil de stack: rascunho em \.\n {2}modelos por papel [^\n]*\nok repositório git\nok núcleo em forge\/\nok forge\.config\.json\nok perfil de stack\npulado manifesto das suítes e mapa \([^\n]*\)\nok lista das falhas conhecidas\nok \.gitignore\nok \.gitattributes\nok \.checkpoints\/README\.md\nok hooks do git\nok hooks do Claude Code\nok checkpoint do orquestrador\nok modelos de texto\nok material de terceiros com as licenças\nok skills e plugins\nok workflow da suíte \(CI\)\npulado workflow da entrega \(o perfil de stack não declara entrega com o modelo entrega\/entrega\.yml\)\npulado observatório \(opcional\) \(desligado: observatorio\.ligado no forge\.config\.json\)\npulado ai-memory \([^\n]*\)\npulado rótulos do GitHub \(sem origin no GitHub\)\n$/);
    const h = hashes(pasta);
    const m = manifestoDoNucleo();
    for (const f of Object.keys(m.ficheiros)) assert.equal(h[`forge/${f}`], m.ficheiros[f], f);
    assert.ok(!Object.keys(h).some((f) => f.startsWith('forge/testes/')), 'os testes do Forge não vão para o projeto');
    assert.equal(readFileSync(join(pasta, 'forge', 'VERSAO'), 'utf8').trim(), m.versao);
    const config = JSON.parse(readFileSync(join(pasta, 'forge.config.json'), 'utf8'));
    assert.deepEqual(config, { versao: 1, projeto: { nome: 'meu-projeto' }, perfil_stack: 'rascunho', modo: 'lotes', modelos: { orquestrador: 'opus', implementador: 'sonnet', merge: 'sonnet', revisores: 'sonnet' } });
    assert.ok(h['.checkpoints/orquestrador.md'] && h['.checkpoints/README.md']);
    // P18: os modelos de texto com os marcadores trocados pela configuração do projeto
    assert.match(readFileSync(join(pasta, 'AGENTS.md'), 'utf8'), /^# AGENTS\.md — meu-projeto\n/);
    for (const m of ['CLAUDE.md', 'docs/agents/principios-do-metodo.md', 'docs/agents/processo-orquestrador.md', '.claude/agents/desenvolvedor.md', '.codex/agents/desenvolvedor.toml', '.claude/agents/merge.md', '.codex/agents/merge.toml']) assert.ok(h[m], m);
    // P13: o workflow da suíte, com os ramos da configuração e as expressões do Actions intactas
    const wf = readFileSync(join(pasta, '.github', 'workflows', 'suite.yml'), 'utf8');
    assert.match(wf, /^ {4}branches: \['lote-\*'\]$/m);
    assert.match(wf, /^ {4}branches: \['main'\]$/m);
    assert.match(wf, /group: suite-\$\{\{ github\.ref \}\}/);
    // P09: o pre-commit do modelo (LF) e core.hooksPath só na configuração do repositório do projeto
    assert.equal(readFileSync(join(pasta, '.githooks', 'pre-commit'), 'utf8'), readFileSync(join(RAIZ_TESTE, 'modelos', '.githooks', 'pre-commit'), 'utf8').replace(/\r\n/g, '\n'));
    assert.equal(spawnSync('git', ['-C', pasta, 'config', '--local', '--get', 'core.hooksPath'], { encoding: 'utf8', windowsHide: true }).stdout.trim(), '.githooks');
    // #3: cada licença de terceiros vai com o material, byte a byte: a de modelos/ no mesmo caminho, a do Forge v1 dentro do núcleo
    const deModelos = (f) => createHash('sha256').update(readFileSync(join(RAIZ_TESTE, 'modelos', f))).digest('hex');
    assert.equal(h['docs/agents/LICENSE'], deModelos('docs/agents/LICENSE'));
    // P21b: as skills de terceiros vêm de terceiros/skills/ (a cópia do passo «skills e plugins»), com a licença
    const deTerceiros = (f) => createHash('sha256').update(readFileSync(join(RAIZ_TESTE, 'terceiros', 'skills', f))).digest('hex');
    for (const f of ['humanizer/LICENSE', 'humanizer/SKILL.md']) assert.equal(h[`.claude/skills/${f}`], deTerceiros(f), f);
    assert.ok(h['forge/terceiros/forge-v1/LICENSE'], 'a licença do Forge v1 vai com o núcleo');
  });
});

// #3, oráculo da classe: toda a pasta com licença própria em modelos/, no núcleo ou em terceiros/skills/ (a mesma regra do verificar-notice) chega ao projeto com a licença
test('o init instala cada licença de terceiros do Forge (modelos/ e nucleo/) no caminho do material que ela cobre', async () => {
  const { pastasDeTerceiros } = await import('../../scripts/verificar-notice.mjs');
  const rel = (base) => {
    const fora = [];
    const andar = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) (e.isDirectory() ? (e.name !== 'testes' && andar(join(d, e.name))) : fora.push(relative(base, join(d, e.name)).split('\\').join('/'))); };
    andar(base);
    return fora;
  };
  const licencas = (base) => rel(base).filter((f) => pastasDeTerceiros([f]).length); // um ficheiro de licença numa subpasta
  const esperadas = [...licencas(join(RAIZ_TESTE, 'modelos')), ...licencas(join(RAIZ_TESTE, 'nucleo')).map((f) => `forge/${f}`), ...licencas(join(RAIZ_TESTE, 'terceiros', 'skills')).map((f) => `.claude/skills/${f}`)];
  assert.ok(esperadas.length >= 3, `só ${esperadas.length} licenças encontradas: ${esperadas.join(', ')}`);
  comPasta((pasta) => {
    init(pasta);
    const h = hashes(pasta);
    assert.deepEqual(esperadas.filter((f) => !h[f]), [], 'licenças que o init não instalou');
  });
});

test('idempotente: a 2.ª corrida pula todos os passos e não muda nenhum ficheiro (oráculo: hash de todos os ficheiros)', () => {
  comPasta((pasta) => {
    init(pasta);
    const antes = hashes(pasta);
    let out = '';
    init(pasta, { escrever: (t) => (out += t) });
    assert.equal(out.split('\n').filter(Boolean).filter((l) => !l.startsWith('pulado ')).length, 0, out);
    assert.deepEqual(hashes(pasta), antes);
  });
});

test('retoma a meio: o que falta é refeito, o resto é pulado; linhas próprias do projeto mantêm-se', () => {
  comPasta((pasta) => {
    init(pasta);
    rmSync(join(pasta, 'forge'), { recursive: true });
    rmSync(join(pasta, '.checkpoints', 'README.md'));
    writeFileSync(join(pasta, '.gitignore'), 'dist/\n');
    let out = '';
    init(pasta, { escrever: (t) => (out += t) });
    assert.match(out, /ok núcleo em forge\//);
    assert.match(out, /ok \.gitignore/);
    assert.match(out, /pulado forge\.config\.json/);
    assert.ok(readFileSync(join(pasta, '.gitignore'), 'utf8').startsWith('dist/\n# Forge\n.forge/\n'));
  });
});

test('um núcleo de outra versão nunca é sobrescrito; uma configuração inválida para o init com a correção', () => {
  comPasta((pasta) => {
    init(pasta);
    writeFileSync(join(pasta, 'forge', 'VERSAO'), '1.0.0\n');
    let err = '';
    assert.equal(main(['init', pasta], { escrever: () => {}, erro: (t) => (err += t) }), 1);
    assert.match(err, /outra versão /);
    assert.equal(readFileSync(join(pasta, 'forge', 'VERSAO'), 'utf8'), '1.0.0\n');
    // F5: update existe. Com marca divergente, bloqueia até a restauração do valor do manifesto.
    assert.match(err, /Correção: .*forge update/);
    assert.doesNotMatch(err, /apague forge/);
    const op = { escrever: () => {}, erro: () => {} };
    assert.equal(main(['update', pasta, '--aplicar'], op), 1);
    assert.equal(readFileSync(join(pasta,'forge','VERSAO'),'utf8'),'1.0.0\n');
    writeFileSync(join(pasta,'forge','VERSAO'),manifestoDoNucleo().versao+'\n');
    assert.equal(main(['update', pasta], op), 0);
    assert.equal(main(['update', pasta, '--aplicar'], op), 0);
    assert.equal(readFileSync(join(pasta, 'forge', 'VERSAO'), 'utf8').trim(), manifestoDoNucleo().versao);
    const nucleo = doctor(pasta, { responsavel: { env: {}, home: dirname(pasta) }, which: semPath, claudeDir: dirname(pasta) }).find((x) => x.item.startsWith('núcleo em forge/'));
    assert.equal(nucleo.ok, true, JSON.stringify(nucleo));
  });
  comPasta((pasta) => {
    init(pasta);
    writeFileSync(join(pasta, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'X Y' }, perfil_stack: 'a' }));
    let err = '';
    assert.equal(main(['init', pasta], { escrever: () => {}, erro: (t) => (err += t) }), 1);
    assert.match(err, /projeto\.nome: .*Correção:/);
  });
});

test('uso errado sai 2; nome inválido sai 1', () => {
  const nada = { escrever: () => {}, erro: () => {} };
  assert.equal(main([], nada), 2);
  assert.equal(main(['init'], nada), 2);
  assert.equal(main(['instalar', 'x'], nada), 2);
  assert.equal(main(['init', 'x', '--cor', 'azul'], nada), 2);
  comPasta((pasta) => assert.equal(main(['init', pasta, '--nome', 'Nome Mau'], nada), 1));
});
