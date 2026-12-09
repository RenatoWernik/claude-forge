// P24 (ADR-0010): o observatório opcional. Oráculos fechados:
//   - «desligado por omissão»: o padrão do esquema, e um forge init sem nada a mais não instala o agente nem a pasta;
//   - «nunca escreve fora de observatorio/»: o corpus ESCRITA (caminhos dentro e fora, `..`, absolutos, prefixos parecidos,
//     uma junção que sai da pasta, cada ferramenta de escrita) e o corpus BASH (comandos de leitura e de escrita), cada caso com o
//     veredito esperado; e o frontmatter do agente: cada ferramenta que escreve está no matcher do hook da guarda;
//   - «issues só com autorização»: o gh falso conta 0 criações sem `observatorio.issues` e 1 com, sobre o mesmo corpus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctor as doctorForge, init } from '../../bin/forge.mjs';
import { validarConfig } from '../config.mjs';
import { decidir, main as guarda } from '../observatorio/guarda.mjs';
import { RAIZ, problemasDeCitacao, termosProibidos } from './apoio/oraculos-de-texto.mjs';
import { ambienteComGh, ghFalso, lerJsonl } from './apoio/gh-falso.mjs';

// P21: o init com --perfil do perfil de fixture do catálogo, e o doctor com o perfil neutro do responsável (nunca o de quem corre o teste)
const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const NEUTRO = { env: {}, home: join(tmpdir(), 'fv2-obs-sem-perfil') };
const doctor = (p) => doctorForge(p, { responsavel: NEUTRO, which: () => null, claudeDir: NEUTRO.home }); // P21b: sem ferramentas reais
const configCom = (extra = {}) => validarConfig({ versao: 1, projeto: { nome: 'obs' }, perfil_stack: 'web-python-ts', ...extra });

function comPasta(fn) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-obs-'));
  try {
    return fn(join(base, 'projeto'), base);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}
const instalar = (pasta, base) => {
  let out = '';
  init(pasta, { nome: 'obs', escrever: (t) => (out += t), responsavel: { env: {}, home: base }, perfis: [{ perfil: 'rascunho', pasta: '.' }], catalogos: [FIX], which: () => null, claudeDir: base });
  return out;
};
const ligar = (pasta, extra = {}) => {
  const f = join(pasta, 'forge.config.json');
  const c = JSON.parse(readFileSync(f, 'utf8'));
  writeFileSync(f, JSON.stringify({ ...c, observatorio: { ligado: true, ...extra } }, null, 2) + '\n');
};
function hashes(dir, base = dir) {
  return Object.fromEntries(readdirSync(dir).filter((n) => n !== '.git').flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? Object.entries(hashes(p, base)) : [[relative(base, p), createHash('sha256').update(readFileSync(p)).digest('hex')]];
  }));
}

test('desligado por omissão: o padrão do esquema, e o forge init não instala o agente nem a pasta', () => {
  assert.deepEqual(configCom().observatorio, { ligado: false, issues: false });
  comPasta((pasta, base) => {
    assert.match(instalar(pasta, base), /^pulado observatório \(opcional\) \(desligado: observatorio\.ligado no forge\.config\.json\)$/m);
    assert.equal(existsSync(join(pasta, '.claude', 'agents', 'observador.md')), false);
    assert.equal(existsSync(join(pasta, 'observatorio')), false);
    assert.ok(existsSync(join(pasta, 'forge', 'observatorio', 'guarda.mjs')), 'a guarda vai com o núcleo');
    const d = doctor(pasta);
    assert.ok(d.every((x) => x.ok), JSON.stringify(d.filter((x) => !x.ok)));
    assert.ok(d.some((x) => x.item === 'observatório (desligado)'));
  });
});

test('ligado: o init instala o agente e o LEIAME renderizados, só com a guarda no hook; a 2.ª corrida não muda nada', () => {
  comPasta((pasta, base) => {
    instalar(pasta, base);
    ligar(pasta);
    assert.match(instalar(pasta, base), /^ok observatório \(opcional\)$/m);
    const agente = readFileSync(join(pasta, '.claude', 'agents', 'observador.md'), 'utf8');
    const leia = readFileSync(join(pasta, 'observatorio', 'LEIAME.md'), 'utf8');
    for (const t of [agente, leia]) assert.doesNotMatch(t, /\{\{|\}\}/);
    assert.match(agente, /^name: observador$/m);
    assert.match(agente, /^model: inherit$/m);
    assert.match(leia, /rótulo `virar-checagem`/);
    // cada ferramenta do agente que escreve ou corre comandos passa pela guarda (o matcher do hook cobre-as)
    const tools = agente.match(/^tools: (.+)$/m)[1].split(',').map((s) => s.trim());
    const matcher = agente.match(/^\s+- matcher: "([^"]+)"$/m)[1].split('|');
    assert.deepEqual(tools.filter((t) => t !== 'Glob' && !matcher.includes(t)), [], 'ferramenta sem guarda');
    for (const t of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'Read']) assert.ok(matcher.includes(t), `o matcher não cobre ${t}`);
    assert.match(agente, /command: node "\$\{CLAUDE_PROJECT_DIR\}\/forge\/observatorio\/guarda\.mjs"$/m);
    assert.equal(existsSync(join(pasta, '.codex', 'agents', 'observador.toml')), false, 'sem espelho no Codex (o hook não existe lá)');
    const antes = hashes(pasta);
    assert.match(instalar(pasta, base), /^pulado observatório \(opcional\) \(já instalado\)$/m);
    assert.deepEqual(hashes(pasta), antes);
    assert.ok(doctor(pasta).every((x) => x.ok));
    // desligar sem apagar o agente: o doctor avisa
    const f = join(pasta, 'forge.config.json');
    writeFileSync(f, readFileSync(f, 'utf8').replace('"ligado": true', '"ligado": false'));
    const falhas = doctor(pasta).filter((x) => !x.ok);
    assert.equal(falhas.length, 1);
    assert.match(falhas[0].problema, /desligado, mas o agente está instalado/);
  });
});

// [ferramenta, entrada, passa?] (caminhos relativos à raiz do projeto; ABS: absoluto dentro da raiz)
const ESCRITA = [
  ['Write', 'observatorio/casos/2026-01-01-a.md', true],
  ['Write', 'observatorio/propostas/x.md', true],
  ['Edit', 'observatorio/LEIAME.md', true],
  ['Write', 'ABS:observatorio/casos/b.md', true],
  ['Write', 'observatorio/./casos/c.md', true],
  ['Write', 'src/app.py', false],
  ['Write', 'forge.config.json', false],
  ['Edit', '.claude/agents/observador.md', false],
  ['MultiEdit', 'src/app.py', false],
  ['NotebookEdit', 'notas/a.ipynb', false],
  ['Write', '../fora.md', false],
  ['Write', 'observatorio/../src/app.py', false],
  ['Write', 'observatorio', false],
  ['Write', 'observatorio-mal/x.md', false],
  ['Write', 'ABS:src/app.py', false],
  ['Write', 'observatorio/fuga/app.py', false], // fuga é uma junção para src/
  ['Write', '', false],
  ['Read', '.env', false],
  ['Read', 'sub/.env.local', false],
  ['Grep', '.env', false],
  ['Grep', 'GLOB:.env*', false],
  ['Grep', 'GLOB:*.md', true],
  ['Read', '.env.example', true],
  ['Read', 'src/app.py', true],
  ['Glob', 'src/**', true],
];

test('a guarda deixa escrever só dentro de observatorio/ e nunca ler um .env: corpus ESCRITA', () => {
  comPasta((raiz) => {
    mkdirSync(join(raiz, 'observatorio'), { recursive: true });
    mkdirSync(join(raiz, 'src'), { recursive: true });
    symlinkSync(join(raiz, 'src'), join(raiz, 'observatorio', 'fuga'), 'junction');
    const config = configCom();
    for (const [ferramenta, caminho, esperado] of ESCRITA) {
      const p = caminho.startsWith('ABS:') ? join(raiz, caminho.slice(4)) : caminho;
      const tool_input = ferramenta === 'NotebookEdit' ? { notebook_path: p } : ferramenta === 'Grep' ? (p.startsWith('GLOB:') ? { pattern: 'x', glob: p.slice(5) } : { pattern: 'x', path: p }) : ferramenta === 'Glob' ? { pattern: p } : { file_path: p };
      const d = decidir({ tool_name: ferramenta, tool_input }, { raiz, config });
      assert.equal(d.ok, esperado, `${ferramenta} ${caminho} → ${JSON.stringify(d)}`);
      if (!d.ok) assert.ok(d.motivo && d.correcao);
    }
  });
});

// [comando, passa?] com observatorio.issues = false
const BASH = [
  ['git log --oneline -20', true],
  ['git -C sub diff HEAD~1 -- src', true],
  ['git show HEAD:docs/agents/velocidade.md', true],
  ['git status --short && git branch --show-current', true],
  ['gh run list --limit 5', true],
  ['gh run view 123 --log-failed', true],
  ['gh pr view 3 --json title', true],
  ['gh issue list --label "virar-checagem"', true],
  ['ls observatorio; cat .checkpoints/orquestrador.md', true],
  ['cat .forge/resultados/a.json | head -5', true],
  ['cat .env.example', true],
  ['git -C "pasta com espaço" log -1', true],
  // o que um bash lê de outra maneira (escapes, heredoc, aspas à volta de uma opção, globs) barra: na dúvida, não passa
  ['git diff "--output=src/app.py"', false],
  ["git log '--output=a'", false],
  ["ls \\' ; rm -rf src ; ls \\'", false],
  ['cat <<X ; rm -rf src\n\nX', false],
  ['git log\nrm -rf src', false],
  ['cat .env*', false],
  ['cat "src/.env"', false],
  ['git show HEAD:.env', false],
  ['ls ~', false],
  ['cat $HOME/x', false],
  ['(rm -rf src)', false],
  ['git log "a', false],
  ['grep -r x .', false],
  ['grep -n falhou .forge/resultados/a.json', false],
  ['rm -rf src', false],
  ['git commit -am "x"', false],
  ['git push', false],
  ['git checkout -- .', false],
  ['git branch -D velho', false],
  ['git diff --output=observatorio/x.diff', false],
  ['git log > observatorio/log.txt', false],
  ['echo x >> src/app.py', false],
  ['cat .env', false],
  ['ls $(rm -rf src)', false],
  ['ls `touch x`', false],
  ['gh api repos/o/r/issues -f title=x', false],
  ['gh pr merge 3', false],
  ['gh issue close 4', false],
  ['gh issue create --label virar-checagem --title t --body-file observatorio/propostas/a.md', false],
  ['node forge/continuidade/checkpoint.mjs "x"', false],
  ['sed -i s/a/b/ src/app.py', false],
  ['bash -c "rm -rf src"', false],
  ['FOO=1 git log', false],
  ['', false],
];

test('a guarda deixa correr só comandos de leitura: corpus BASH', () => {
  comPasta((raiz) => {
    const config = configCom();
    for (const [command, esperado] of BASH) {
      const d = decidir({ tool_name: 'Bash', tool_input: { command } }, { raiz, config });
      assert.equal(d.ok, esperado, `${command} → ${JSON.stringify(d)}`);
    }
  });
});

// o mesmo corpus das issues com e sem autorização: [comando, passa sem autorização?, passa com autorização?]
const ISSUES = [
  ['gh issue create --label virar-checagem --title "Medir a espera" --body-file observatorio/propostas/a.md', false, true],
  ['gh issue create --label=bug,virar-checagem --title t --body-file observatorio/propostas/a.md', false, true],
  ['gh issue create -l virar-checagem --title t --body-file observatorio/propostas/a.md', false, true],
  ['gh issue create --title t --body-file observatorio/propostas/a.md', false, false],
  ['gh issue create --label bug --title t --body-file observatorio/propostas/a.md', false, false],
  ['gh issue create --label virar-checagem --title t --body-file observatorio/propostas/a.md && gh issue create --label virar-checagem --title u --body x', false, false],
  ['git log && gh issue create --label virar-checagem --title t --body-file observatorio/propostas/a.md', false, false],
];

test('issues só com observatorio.issues = true, com o rótulo dos achados e num comando sozinho', () => {
  comPasta((raiz) => {
    for (const [issues, coluna] of [[false, 1], [true, 2]]) {
      const config = configCom({ observatorio: { ligado: true, issues } });
      for (const caso of ISSUES) {
        const d = decidir({ tool_name: 'Bash', tool_input: { command: caso[0] } }, { raiz, config });
        assert.equal(d.ok, caso[coluna], `issues=${issues}: ${caso[0]} → ${JSON.stringify(d)}`);
      }
    }
    // o rótulo vem de achados.rotulo
    const outro = configCom({ observatorio: { issues: true }, achados: { rotulo: 'melhoria' } });
    assert.equal(decidir({ tool_name: 'Bash', tool_input: { command: ISSUES[0][0] } }, { raiz, config: outro }).ok, false);
    assert.equal(decidir({ tool_name: 'Bash', tool_input: { command: 'gh issue create --label melhoria --title t --body-file observatorio/propostas/a.md' } }, { raiz, config: outro }).ok, true);
  });
});

test('gh falso: 0 criações de issue sem autorização e uma por comando autorizado com, sobre o corpus ISSUES', () => {
  comPasta((raiz) => {
    mkdirSync(join(raiz, 'observatorio', 'propostas'), { recursive: true });
    writeFileSync(join(raiz, 'observatorio', 'propostas', 'a.md'), 'proposta\n');
    for (const [issues, coluna] of [[false, 1], [true, 2]]) {
      writeFileSync(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'obs' }, perfil_stack: 'web-python-ts', observatorio: { ligado: true, issues } }));
      const gh = ghFalso();
      const env = ambienteComGh(gh);
      let corridos = 0;
      for (const [command] of ISSUES) {
        // o que o Claude Code faz: corre a guarda; só se ela deixar passar, corre o comando
        const codigo = guarda([], { stdin: () => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: raiz }), env: {}, erro: () => {} });
        if (codigo !== 0) continue;
        corridos++;
        spawnSync(command, { shell: true, cwd: raiz, env, encoding: 'utf8', windowsHide: true });
      }
      const criacoes = gh.chamadas().filter((c) => JSON.stringify(c).includes('create'));
      assert.equal(criacoes.length, ISSUES.filter((c) => c[coluna]).length, `issues=${issues}: ${JSON.stringify(gh.chamadas())}`);
      assert.equal(corridos, criacoes.length);
      assert.ok(lerJsonl(join(gh.estado, 'chamadas.jsonl')).length === criacoes.length);
    }
  });
});

test('com --so-observador, a guarda só se aplica ao agent_type observador; uma entrada ilegível barra', () => {
  comPasta((raiz) => {
    mkdirSync(raiz);
    writeFileSync(join(raiz, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'obs' }, perfil_stack: 'web-python-ts' }));
    const correr = (argv, entrada) => {
      let e = '';
      const c = guarda(argv, { stdin: () => (typeof entrada === 'string' ? entrada : JSON.stringify(entrada)), env: { CLAUDE_PROJECT_DIR: raiz }, erro: (t) => (e += t) });
      return { c, e };
    };
    const escrever = { tool_name: 'Write', tool_input: { file_path: 'src/app.py' } };
    assert.equal(correr([], escrever).c, 2);
    assert.match(correr([], escrever).e, /^observador: o observador só escreve dentro de observatorio\/ .*Correção: /);
    assert.equal(correr(['--so-observador'], { ...escrever, agent_type: 'desenvolvedor' }).c, 0);
    assert.equal(correr(['--so-observador'], escrever).c, 0);
    assert.equal(correr(['--so-observador'], { ...escrever, agent_type: 'observador' }).c, 2);
    assert.equal(correr([], { tool_name: 'Write', tool_input: { file_path: 'observatorio/casos/a.md' } }).c, 0);
    assert.equal(correr([], 'não é json').c, 2);
    assert.equal(correr(['--outro'], escrever).c, 2);
    rmSync(join(raiz, 'forge.config.json'));
    assert.equal(correr([], { tool_name: 'Write', tool_input: { file_path: 'observatorio/casos/a.md' } }).c, 2, 'sem configuração, na dúvida barra');
  });
});

test('os textos do observatório citam só o que existe e não trazem nada do projeto de origem, da pessoa ou da máquina', () => {
  const dir = join(RAIZ, 'observatorio');
  const ficheiros = readdirSync(dir).sort();
  assert.deepEqual(ficheiros, ['LEIAME.md', 'observador.md']);
  for (const f of ficheiros) {
    const t = readFileSync(join(dir, f), 'utf8');
    assert.deepEqual(problemasDeCitacao(t), [], f);
    assert.deepEqual(termosProibidos(t), [], f);
  }
  assert.ok(readFileSync(join(dir, 'observador.md'), 'utf8').includes('forge/observatorio/guarda.mjs'));
});
