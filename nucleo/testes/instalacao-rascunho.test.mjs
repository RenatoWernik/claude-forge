// Teste de instalação no projeto de rascunho (P03b; integração cedo). Corre os processos reais: `forge init` numa pasta temporária,
// `forge doctor`, e depois a checagem de cada pacote já entregue, corrida DENTRO do rascunho a partir do forge/ instalado.
// Cada pacote novo acrescenta aqui a sua linha em CHECAGENS (critério «instalado por forge init no projeto de rascunho, a sua
// checagem passa lá»). Corre na CI no job `instalacao-linux` (e `instalacao-windows`, quando ligado).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { FICHEIRO_PERFIL_DE_TESTE } from './apoio/perfil-de-teste.mjs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FALSO, PROIBIDAS_DO_EXEMPLO, instantaneo } from './apoio/memoria-caixa.mjs';
import { dockerNoPath } from './apoio/docker-falso.mjs';

const INSTALADOR_FALSO = fileURLToPath(new URL('./apoio/instalador-falso.mjs', import.meta.url));

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// P21: o rascunho instala o perfil de fixture do catálogo com --perfil (o web-python-ts por omissão saiu do init; o seu perfil.json chega no P19)
const CATALOGO_FIXTURE = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
const FORGE = join(RAIZ, 'bin', 'forge.mjs');

// [pacote, descrição, (rascunho, ambiente) → { argumentos do node, cwd?, input? (stdin), status? (0 por omissão), confere?(rascunho, resultado) }]
const CHECAGENS = [
  ['P02', 'a configuração do rascunho valida pelo forge/config.mjs instalado', (r) => ({ args: [join(r, 'forge', 'config.mjs'), '--raiz', r] })],
  ['P02', 'o perfil do responsável carrega (neutro, sem ficheiro do utilizador)', (r) => ({ args: [join(r, 'forge', 'perfil.mjs')], confere: (_r, x) => assert.match(x.stdout, /^origem: neutro/) })],
  ['P20', 'a entrega instalada (forge/entrega/) sem a variável de ativação: saída 0, «desligada», nenhum comando nem registo', (r) => ({
    args: [join(r, 'forge', 'entrega', 'entrega.mjs'), '--raiz', r],
    env: { FORGE_ENTREGA_ATIVA: '' },
    confere: (rr, x) => {
      assert.match(x.stdout, /entrega desligada: FORGE_ENTREGA_ATIVA não é «1»/);
      assert.ok(!existsSync(join(rr, '.forge', 'entregas')), 'nenhum registo');
      assert.ok(existsSync(join(rr, 'forge', 'entrega', 'adaptadores', 'cloud-run', 'adaptador.json')), 'os adaptadores vão com o núcleo');
    },
  })],
  [
    'P03',
    'o checkpoint.mjs instalado escreve no checkpoint do orquestrador do rascunho, com a hora do relógio',
    (r) => ({
      args: [join(r, 'forge', 'continuidade', 'checkpoint.mjs'), 'rascunho', 'instalado'],
      cwd: r,
      confere: (rr) => assert.match(readFileSync(join(rr, '.checkpoints', 'orquestrador.md'), 'utf8'), /\n- \d{4}-\d\d-\d\d \d\d:\d\d rascunho instalado\n$/),
    }),
  ],
  [
    'P05',
    'as afetadas instaladas leem o manifesto e o mapa do rascunho (só o núcleo, sem seletor de perfil)',
    (r) => {
      writeFileSync(join(r, 'forge', 'suites.json'), JSON.stringify({ versao: 1, suites: [{ nome: 'api', grupo: 'backend', comando: 'x' }, { nome: 'web', grupo: 'frontend', comando: 'y' }, { nome: 'scripts', comando: 'z' }] }));
      writeFileSync(join(r, 'forge', 'mapa-suites.json'), JSON.stringify({ versao: 2, grupos: { backend: { raiz: 'backend' }, frontend: { raiz: 'frontend' } }, neutros: ['forge'] }));
      return {
        args: [join(r, 'forge', 'motor', 'afetadas.mjs'), '--raiz', r, '--ficheiros', 'backend/app/x.py,forge/a.mjs'],
        confere: (_r, x) => {
          assert.match(x.stdout, /^api {2}grupo backend {2}backend\/app\/x\.py$/m);
          assert.doesNotMatch(x.stdout, /^web /m);
          assert.match(x.stdout, /afetadas: 2 suítes, 2 ficheiros/);
        },
      };
    },
  ],
  [
    'P04',
    'o executor instalado corre uma suíte node-test do rascunho e grava o resultado em .forge/resultados',
    (r) => {
      mkdirSync(join(r, 'testes'), { recursive: true });
      writeFileSync(join(r, 'testes', 'um.test.mjs'), "import { test } from 'node:test';\ntest('um', () => {});\n");
      writeFileSync(join(r, 'forge', 'suites.json'), JSON.stringify({ versao: 1, paralelo: 1, vagas_globais: 1, carga_sensivel: 1, orcamento_s: 120, suites: [{ nome: 'unidade', tipo: 'node-test', ficheiros: ['testes/*.test.mjs'], limite_s: 60 }] }));
      // o executor liga os resultados ao sha e à árvore: o rascunho precisa de um commit
      const g = ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false'];
      spawnSync('git', [...g, 'add', '-A'], { cwd: r, windowsHide: true });
      spawnSync('git', [...g, 'commit', '-q', '-m', 'rascunho'], { cwd: r, windowsHide: true });
      return {
        args: [join(r, 'forge', 'motor', 'executor.mjs'), '--suites', 'unidade', '--raiz', r],
        env: { FORGE_VAGAS_DIR: join(r, '..', 'vagas'), FORGE_TESTE_DISCO_LIVRE_GB: '500' },
        confere: (rr, x) => {
          assert.match(x.stdout, /executor: 1\/1 unidades, 1 pass/);
          assert.ok(readdirSync(join(rr, '.forge', 'resultados')).some((f) => f.endsWith('.json')));
        },
      };
    },
  ],
  [
    'P06',
    'a lista das falhas conhecidas que o forge init escreveu está bem formada e não cresceu (depois do commit do P04)',
    (r) => ({ args: [join(r, 'forge', 'motor', 'falhas-conhecidas.mjs'), '--raiz', r, '--base', 'HEAD'], confere: (_r, x) => assert.match(x.stdout, /ok falhas-conhecidas: 0 entrada/) }),
  ],
  [
    'P06',
    'o flaky do E2E (gancho `flaky` do web-python-ts desde o P19a, no layout instalado forge/perfis/<perfil>/) lê um relatório verde do Playwright e sai 0 sem chamar o gh',
    (r) => {
      const f = join(r, '..', 'relatorio-verde.json'), gancho = join(r, 'forge', 'perfis', 'web-python-ts', 'flaky.mjs');
      mkdirSync(dirname(gancho), { recursive: true });
      cpSync(join(RAIZ, 'perfis', 'stack', 'web-python-ts', 'flaky.mjs'), gancho);
      writeFileSync(f, JSON.stringify({ suites: [{ title: 'a.spec.ts', file: 'a.spec.ts', specs: [{ title: 'abre', file: 'a.spec.ts', tests: [{ status: 'expected', results: [{ status: 'passed' }] }] }] }], errors: [] }));
      return { args: [gancho, '--relatorio', f] };
    },
  ],
  [
    'P07',
    'o portão instalado (forge/portao/portao-forge.mjs, com a cópia em uso do forge sync-hooks) barra um comando proibido com 2 e a correção',
    (r) => ({
      args: [join(r, 'forge', 'portao', 'portao-forge.mjs')],
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit --no-verify -m x' }, cwd: r }),
      status: 2,
      confere: (_r, x) => assert.match(x.stderr, /portão: não salte os hooks do git/),
    }),
  ],
  [
    'P07',
    'o portão instalado deixa passar um comando permitido e lê o forge.config.json do rascunho (o checkpoint do orquestrador por lá nomeado barra o Edit)',
    (r) => ({
      args: ['-e', "const s=require('child_process').spawnSync;const p=process.argv[1];const c=(i)=>s(process.execPath,[p],{input:JSON.stringify(i),encoding:'utf8',windowsHide:true});"
        + "const a=c({tool_name:'Bash',tool_input:{command:'git status'}}),b=c({tool_name:'Edit',tool_input:{file_path:'.checkpoints/orquestrador.md'}});"
        + "process.exitCode=a.status===0&&b.status===2&&b.stderr.includes('checkpoint.mjs')?0:1;", join(r, 'forge', 'portao', 'portao-forge.mjs')],
    }),
  ],
  [
    'P08',
    'o floor-guard do portão instalado barra o push de um commit que salta um teste sem Limiar-revisto, e com o trailer deixa passar',
    (r) => {
      const g = (...a) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: r, encoding: 'utf8', windowsHide: true }).status, 0, a.join(' '));
      // P19b (ADR-0020): os marcadores de stack vêm do campo `fasquias` do perfil instalado; durante esta linha, o perfil do rascunho (que o init
      // instalou, P21) ganha as `fasquias` do perfil de teste, e no fim volta ao que era (num commit), para as linhas seguintes verem o rascunho como estava
      const fPerfil = join(r, 'forge', 'perfis', JSON.parse(readFileSync(join(r, 'forge.config.json'), 'utf8')).perfil_stack, 'perfil.json');
      const original = readFileSync(fPerfil, 'utf8');
      writeFileSync(fPerfil, JSON.stringify({ ...JSON.parse(original), fasquias: JSON.parse(readFileSync(FICHEIRO_PERFIL_DE_TESTE, 'utf8')).fasquias }, null, 2));
      mkdirSync(join(r, 'tests'), { recursive: true });
      writeFileSync(join(r, 'tests', 'test_a.py'), 'def test_a():\n    assert 1\n');
      g('add', '-A'); g('commit', '-q', '-m', 'test(a): base');
      writeFileSync(join(r, 'tests', 'test_a.py'), 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n');
      g('commit', '-q', '-am', 'test(a): salta o teste');
      const push = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: r });
      return {
        args: ['-e', "const s=require('child_process').spawnSync;const [p,i,r]=process.argv.slice(1);const c=()=>s(process.execPath,[p],{input:i,encoding:'utf8',windowsHide:true});"
          + "const a=c();const m=s('git',['-c','user.name=t','-c','user.email=t@exemplo.invalid','commit','-q','--amend','-m','test(a): salta o teste','-m','Limiar-revisto: #1 salto revisto no teste de instalação do rascunho'],{cwd:r,windowsHide:true});"
          + "const b=c();process.stdout.write(a.stderr);process.exitCode=a.status===2&&/Limiar-revisto/.test(a.stderr)&&m.status===0&&b.status===0?0:1;", join(r, 'forge', 'portao', 'portao-forge.mjs'), push, r],
        confere: (_r, x) => {
          writeFileSync(fPerfil, original);
          g('commit', '-q', '-am', 'test: o perfil do rascunho volta ao que era');
          assert.match(x.stdout, /floor-guard \(#553\)[\s\S]*pytest\.mark\.skip/);
        },
      };
    },
  ],
  [
    'P09',
    'o pre-commit instalado pelo forge init barra um segredo sintético em stage; o push com a senha do .forge/ambiente-teste.json é barrado pelo forge/portao/, sem o valor',
    (r) => {
      // valores sintéticos montados por partes; o oráculo procura cada um no stdout e no stderr (0 ocorrências)
      const senha = ['Rasc', 'unho', 'SenhaDeTeste', '09'].join(''), chave = ['k', 'Rascunho-M4st3r', 'z'.repeat(28)].join('');
      const semValor = (x, o) => { for (const s of [senha, chave]) assert.equal(`${x.stdout}${x.stderr}`.split(s).length - 1, 0, `${o} imprimiu o valor`); };
      const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: r, encoding: 'utf8', windowsHide: true });
      mkdirSync(join(r, '.forge'), { recursive: true });
      writeFileSync(join(r, '.forge', 'ambiente-teste.json'), '﻿' + JSON.stringify({ porta: 1, senha, master_key: chave }));
      writeFileSync(join(r, 'evidencia.md'), `DATABASE_URL=postgresql://u:${senha}@127.0.0.1:1/db\n`);
      assert.equal(g('add', 'evidencia.md').status, 0);
      const pc = g('commit', '-q', '-m', 'docs: evidência');
      assert.notEqual(pc.status, 0, 'o pre-commit do rascunho deixou passar o segredo');
      assert.match(pc.stderr, /pre-commit: segredo do ambiente de testes[\s\S]*evidencia\.md:1/);
      semValor(pc, 'o pre-commit');
      // o segredo chega a um commit sem o hook (como um commit de antes da instalação): o portão apanha-o no push
      assert.equal(g('-c', 'core.hooksPath=.sem-hooks', 'commit', '-q', '-m', 'docs: evidência').status, 0);
      return {
        args: [join(r, 'forge', 'portao', 'portao-forge.mjs')],
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: r }),
        status: 2,
        confere: (_r, x) => { assert.match(x.stderr, /segredo do ambiente de testes nos commits por enviar[\s\S]*docs: evidência/); semValor(x, 'o portão'); },
      };
    },
  ],
  [
    'P10a',
    'o merge verificado instalado: um ticket verde contra a principal sai 0 (ensaio) e um que traz um teste vermelho sai 1 com NOVA FALHA; a principal não muda',
    (r) => {
      const g = (...a) => { const x = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: r, encoding: 'utf8', windowsHide: true }); assert.equal(x.status, 0, `git ${a.join(' ')}: ${x.stderr}`); return x.stdout.trim(); };
      const principal = g('rev-parse', 'main');
      const ticket = (nome, corpo) => { g('checkout', '-q', '-b', nome, 'main'); writeFileSync(join(r, 'testes', `${nome}.test.mjs`), `import { test } from 'node:test';\ntest('${nome}', () => { ${corpo} });\n`); g('add', '-A'); g('commit', '-q', '-m', `test: ${nome}`); };
      ticket('verde', '');
      ticket('vermelho', "throw new Error('parte');");
      g('checkout', '-q', 'main');
      return {
        args: ['-e', "const s=require('child_process').spawnSync;const [mv,r]=process.argv.slice(1);const c=(o)=>s(process.execPath,[mv,o,'main','--raiz',r,'--sem-deps','--local'],{encoding:'utf8',windowsHide:true});"
          + 'const a=c(\'verde\'),b=c(\'vermelho\');process.stdout.write(a.stdout+a.stderr+b.stdout+b.stderr);process.exitCode=a.status===0&&b.status===1?0:1;', join(r, 'forge', 'motor', 'merge-verificado.mjs'), r],
        env: { FORGE_VAGAS_DIR: join(r, '..', 'vagas'), FORGE_TESTE_DISCO_LIVRE_GB: '500' },
        confere: (_r, x) => {
          assert.match(x.stdout, /VERDE/);
          assert.match(x.stdout, /NOVA FALHA \S*vermelho/);
          assert.equal(g('rev-parse', 'main'), principal, 'a principal não mudou');
        },
      };
    },
  ],
  [
    'P10b',
    'os lotes prontos instalados: dois lotes prontos, a suíte de um deles sozinha é recusada (1) e aceite com --sozinho (0), com o motivo escrito',
    (r) => {
      const g = (...a) => { const x = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: r, encoding: 'utf8', windowsHide: true }); assert.equal(x.status, 0, `git ${a.join(' ')}: ${x.stderr}`); return x.stdout.trim(); };
      for (const l of ['lote-p10b-a', 'lote-p10b-b']) { g('checkout', '-q', '-b', l, 'main'); writeFileSync(join(r, `${l}.txt`), l); g('add', '-A'); g('commit', '-q', '-m', `test: ${l}`); }
      g('checkout', '-q', 'lote-p10b-a');
      return {
        args: ['-e', "const s=require('child_process').spawnSync;const [lp,r]=process.argv.slice(1);const c=(...a)=>s(process.execPath,[lp,...a,'--raiz',r],{encoding:'utf8',windowsHide:true});"
          + "const x=[c('pronto','lote-p10b-a'),c('pronto','lote-p10b-b'),c('verificar'),c('verificar','--sozinho','rascunho do P10b')];process.stdout.write(x.map((y)=>y.status+' '+y.stdout+y.stderr).join('\\n'));"
          + 'process.exitCode=x[0].status===0&&x[1].status===0&&x[2].status===1&&x[3].status===0?0:1;', join(r, 'forge', 'motor', 'lotes-prontos.mjs'), r],
        confere: (rr, x) => {
          assert.match(x.stdout, /RECUSADO: lote-p10b-b/);
          assert.match(x.stdout, /ACEITE com --sozinho \(rascunho do P10b\)/);
          assert.equal(JSON.parse(readFileSync(join(rr, '.forge', 'lotes-prontos.json'), 'utf8')).sozinho[0].motivo, 'rascunho do P10b');
          g('checkout', '-q', 'main');
        },
      };
    },
  ],
  [
    'P11',
    'o medir-heuristica instalado mede o fail-fast sobre um corpus de validação sintético fora do rascunho, e o mv-replay instalado simula a mesma prova',
    (r) => {
      const d = mkdtempSync(join(tmpdir(), 'validacao-p11-')), p = join(d, 'fail-fast', 'provas'), esc = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(o)); };
      esc(join(p, 'm1.json'), { suites: ['a', 'c'], falhas: [{ id: 'c::t', suite: 'c', classe: 'nova' }], conflitos: [], codigo: 1, quando: '2026-12-01T00:00:00Z' });
      esc(join(p, 'm1', 'juncao', '.forge', 'resultados', 'x.json'), { unidades: [{ suite: 'a', estado: 'pass', duracao_s: 600 }, { suite: 'c', estado: 'fail', duracao_s: 1200 }] });
      esc(join(p, 'm1', 'destino', '.forge', 'resultados', 'x.json'), { unidades: [{ suite: 'c', estado: 'pass', duracao_s: 1200 }] });
      esc(join(d, 'fail-fast', 'casos.json'), { versao: 1, casos: [{ id: 'm1', estado: 'validacao', prova: 'm1' }] });
      return {
        args: ['-e', "const s=require('child_process').spawnSync;const [m,rp,r,d,p]=process.argv.slice(1);const o={encoding:'utf8',windowsHide:true};"
          + "const x=[s(process.execPath,[m,'fail-fast','--dir',d,'--raiz',r],o),s(process.execPath,[rp,'--pasta',p],o)];process.stdout.write(x.map((y)=>y.status+' '+y.stdout+y.stderr).join('\\n'));"
          + 'process.exitCode=x.every((y)=>y.status===0)?0:1;', join(r, 'forge', 'motor', 'medir-heuristica.mjs'), join(r, 'forge', 'motor', 'mv-replay.mjs'), r, d, p],
        confere: (_rr, x) => {
          rmSync(d, { recursive: true, force: true });
          assert.match(x.stdout, /fail-fast: afinar 0\/0; validação 1\/1/);
          assert.match(x.stdout, /\| m1 \| REPROVADO → REPROVADO \|/);
        },
      };
    },
  ],
  [
    'P12',
    'o piloto de grupos instalado está desligado: com as 2 provas do P10a, --grupo corre um ticket por corrida (o vermelho sai 1); o replay instalado acha o culpado nas provas reais',
    (r) => {
      const principal = spawnSync('git', ['rev-parse', 'main'], { cwd: r, encoding: 'utf8', windowsHide: true }).stdout.trim();
      return {
        args: ['-e', "const s=require('child_process').spawnSync;const [mv,rp,r,p]=process.argv.slice(1);const o={encoding:'utf8',windowsHide:true};"
          + "const g=s(process.execPath,[mv,'--grupo','verde,vermelho','main','--raiz',r,'--sem-deps','--local'],o),x=s(process.execPath,[rp,'--pasta',p,'--k','2'],o);"
          + 'process.stdout.write(g.stdout+g.stderr+x.stdout+x.stderr);process.exitCode=g.status===1&&x.status===0?0:1;',
        join(r, 'forge', 'motor', 'merge-verificado.mjs'), join(r, 'forge', 'motor', 'mv-grupo-replay.mjs'), r, join(r, '.forge', 'merge-verificado')],
        env: { FORGE_VAGAS_DIR: join(r, '..', 'vagas'), FORGE_TESTE_DISCO_LIVRE_GB: '500' },
        confere: (rr, x) => {
          assert.match(x.stdout, /GRUPO DESLIGADO \(#550\): só 2 prova\(s\) na janela/);
          assert.match(x.stdout, /\| main \| 2 \| verde, vermelho \| vermelho: [^|]*vermelho[^|]* \| 3 \(2\) \| sim \|/);
          assert.equal(spawnSync('git', ['rev-parse', 'main'], { cwd: rr, encoding: 'utf8', windowsHide: true }).stdout.trim(), principal, 'a principal não mudou');
        },
      };
    },
  ],
  [
    'P13',
    'o workflow da suíte está no rascunho com os ramos da configuração, e a ci-matriz instalada tira dele as unidades do manifesto do rascunho',
    (r) => ({
      args: [join(r, 'forge', 'motor', 'ci-matriz.mjs'), '--raiz', r],
      env: { GITHUB_OUTPUT: '' }, // na CI do Forge a variável existe: sem isto a matriz ia para o GITHUB_OUTPUT do próprio job
      confere: (rr, x) => {
        const wf = readFileSync(join(rr, '.github', 'workflows', 'suite.yml'), 'utf8');
        assert.match(wf, /^ {4}branches: \['lote-\*'\]$/m);
        assert.match(wf, /node forge\/motor\/ci-matriz\.mjs/);
        const m = JSON.parse(x.stdout);
        assert.deepEqual(m.incluir.map((u) => [u.nome, u.formato]), [['unidade', 'tap']]);
        assert.match(m.incluir[0].cmd, /^node --test --test-reporter=tap testes\/\S+\.test\.mjs/);
      },
    }),
  ],
  [
    'P13',
    'o suite-ci instalado recusa (saída 2) sem um origin do GitHub, sem lançar nada',
    (r) => ({
      args: [join(r, 'forge', 'motor', 'suite-ci.mjs'), '--raiz', r],
      status: 2,
      confere: (rr, x) => {
        assert.match(x.stderr, /a CI não pode correr aqui \(o origin \(nenhum\) não é o GitHub\)/);
        assert.ok(!existsSync(join(rr, '.forge', 'ci-suite')) || readdirSync(join(rr, '.forge', 'ci-suite')).every((f) => !f.endsWith('.log')), 'nenhum motor lançado');
      },
    }),
  ],
  [
    'P13b',
    'a ci-matriz instalada dá, para um ficheiro de teste do rascunho pedido em --alvos, o job alvos-<dona> que só o corre (o que o testes-ci despacha)',
    (r) => {
      const alvo = `testes/${readdirSync(join(r, 'testes')).find((f) => f.endsWith('.test.mjs'))}`;
      return {
        args: [join(r, 'forge', 'motor', 'ci-matriz.mjs'), '--raiz', r, '--alvos', JSON.stringify({ ficheiros: [alvo] })],
        env: { GITHUB_OUTPUT: '' },
        confere: (rr, x) => {
          const m = JSON.parse(x.stdout);
          assert.deepEqual(m.incluir.map((u) => [u.nome, u.cmd, u.alvos]), [['alvos-unidade', `node --test --test-reporter=tap ${alvo}`, alvo]]);
        },
      };
    },
  ],
  [
    'P16',
    'o espera-corrida instalado barra o fim da vez de um subagente com uma corrida em segundo plano viva (transcrito sintético)',
    (r) => {
      const f = join(r, '..', 'agent-rascunho.jsonl'), log = join(r, '..', 'corrida.output');
      writeFileSync(f, [
        { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu_r1', name: 'Bash', input: { command: 'node --test', run_in_background: true } }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu_r1', content: [{ type: 'text', text: `Command running in background with ID: r1. Output is being written to: ${log}. You will be notified when it completes` }] }] }, toolUseResult: { backgroundTaskId: 'r1' } },
      ].map((l) => JSON.stringify(l)).join('\n') + '\n');
      return {
        args: [join(r, 'forge', 'continuidade', 'espera-corrida.mjs')],
        input: JSON.stringify({ hook_event_name: 'SubagentStop', agent_id: 'x', agent_type: 'implementador', agent_transcript_path: f, last_assistant_message: 'Aguardo a corrida.', background_tasks: [{ id: 'r1', type: 'shell', status: 'running', command: 'node --test' }] }),
        confere: (_r, x) => assert.match(x.stdout, /"decision":"block"/),
      };
    },
  ],
  ['P16', 'o vigia-parados instalado corre sobre o rascunho (sem agentes: saída 0, só o cabeçalho)', (r) => ({ args: [join(r, 'forge', 'continuidade', 'vigia-parados.mjs'), '--raiz', r], confere: (_r, x) => assert.match(x.stdout, /^ID {2}TIPO {2}ESTADO/) })],
  [
    'P16',
    'o hook de contexto instalado avisa aos 92 % com o checkpoint do orquestrador do rascunho; o mesmo payload com agent_id (subagente sem transcrito próprio) fica calado',
    (r) => {
      const estado = join(r, '..', 'estado-contexto'); mkdirSync(estado, { recursive: true });
      const f = join(r, '..', 'sessao-rascunho.jsonl');
      writeFileSync(f, JSON.stringify({ type: 'assistant', message: { model: 'm', usage: { input_tokens: 92000 } } }) + '\n');
      const entrada = { hook_event_name: 'PostToolUse', session_id: 'rascunho-p16', transcript_path: f, cwd: r };
      return {
        args: ['-e', "const s=require('child_process').spawnSync;const [h,a,b]=process.argv.slice(1);const c=(i)=>s(process.execPath,[h],{input:i,encoding:'utf8',windowsHide:true}).stdout;"
          + "const o=c(a),sub=c(b);process.stdout.write(o);process.exitCode=sub===''?0:1;", join(r, 'forge', 'continuidade', 'contexto.mjs'), JSON.stringify(entrada), JSON.stringify({ ...entrada, session_id: 'rascunho-p16-sub', agent_id: 'a1' })],
        env: { FORGE_CONTEXT_WINDOW: '100000', TMPDIR: estado, TEMP: estado, TMP: estado },
        confere: (_r, x) => assert.match(x.stdout, /92 % do contexto desta sessão usado \(crítico, 90 %\)\. Grava já o checkpoint \S*\.checkpoints[\\/]+orquestrador\.md[\s\S]*memory_handoff_begin/),
      };
    },
  ],
  [
    'P16',
    'a retoma instalada (SessionStart) manda retomar sem perguntar e lê o checkpoint do orquestrador do rascunho',
    (r) => ({
      args: [join(r, 'forge', 'continuidade', 'retoma.mjs')],
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', cwd: r }),
      confere: (_r, x) => {
        assert.match(x.stdout, /^forge: sessão retomada \(compact\)\. Retoma sem perguntar/);
        assert.match(x.stdout, /checkpoint do orquestrador: .*orquestrador\.md gravado há \d+ min/);
        assert.match(x.stdout, /vigia: nenhum agente parado/);
      },
    }),
  ],
  [
    'P16',
    'o batimento instalado corre o vigia e acrescenta a linha ao checkpoint do orquestrador do rascunho',
    (r) => ({
      args: [join(r, 'forge', 'continuidade', 'batimento.mjs'), '--raiz', r],
      confere: (rr) => assert.match(readFileSync(join(rr, '.checkpoints', 'orquestrador.md'), 'utf8'), /\n- \d{4}-\d\d-\d\d \d\d:\d\d batimento: 0 ok, 0 PARADO, 0 MORTO\n$/),
    }),
  ],
  [
    'P17',
    'o forge memoria --plano instalado (ai-memory falso) mostra uma porta fora das proibidas e a pasta de dados do rascunho, sem escrever nada',
    (r) => {
      const dados = join(r, '..', 'dados-ai-memory'), perfil = join(r, '..', 'perfil-p17.json');
      writeFileSync(perfil, JSON.stringify({ versao: 1, portas_proibidas: PROIBIDAS_DO_EXEMPLO, pastas: { ai_memory_binario: FALSO, ai_memory_dados: dados } }));
      const antes = instantaneo([r]);
      return {
        args: [join(r, 'forge', 'memoria', 'memoria.mjs'), '--plano', '--raiz', r],
        env: { FORGE_RESPONSAVEL: perfil },
        confere: (rr, x) => {
          const j = JSON.parse(x.stdout);
          assert.ok(Number.isInteger(j.porta) && !PROIBIDAS_DO_EXEMPLO.includes(j.porta), `porta ${j.porta}`);
          assert.equal(j.pasta_dados, `${dados.replace(/\\/g, '/')}/rascunho`);
          assert.deepEqual(instantaneo([rr]), antes, 'o --plano mudou ficheiros do rascunho');
          assert.equal(existsSync(dados), false, 'o --plano criou a pasta de dados');
        },
      };
    },
  ],
  [
    'P18',
    'os modelos de texto estão no rascunho com os marcadores trocados pela configuração e pelo perfil neutro, nenhum por resolver, e sem a lista dos marcadores',
    (r) => ({
      args: ['-e', ''],
      confere: (rr) => {
        const ficheiros = ['AGENTS.md', 'CLAUDE.md', 'docs/agents/principios-do-metodo.md', 'docs/agents/issue-tracker.md', 'docs/agents/triage-labels.md', 'docs/agents/domain.md', 'docs/agents/decisoes.md', 'docs/agents/processo-orquestrador.md', '.claude/agents/desenvolvedor.md', '.claude/agents/merge.md', '.codex/agents/desenvolvedor.toml', '.codex/agents/merge.toml'];
        for (const f of ficheiros) assert.doesNotMatch(readFileSync(join(rr, f), 'utf8'), /\{\{|\}\}/, `${f}: marcador por resolver`);
        const ag = readFileSync(join(rr, 'AGENTS.md'), 'utf8');
        assert.match(ag, /^# AGENTS\.md — rascunho\n/);
        assert.match(ag, /commit em `main` antes de lançar/);
        assert.match(ag, /Teto de prova por ticket .*: `0` USD/);
        assert.match(readFileSync(join(rr, 'docs', 'agents', 'processo-orquestrador.md'), 'utf8'), /^- Um ramo de integração por lote \(`lote-<nome>`, a partir de `main`\)/m); // o processo do orquestrador com os ramos da configuração
        assert.match(readFileSync(join(rr, '.claude', 'agents', 'desenvolvedor.md'), 'utf8'), /^model: sonnet$/m); // P21: o modelo confirmado no init (ADR-0017), já não o sem_valor
        assert.match(readFileSync(join(rr, '.codex', 'agents', 'merge.toml'), 'utf8'), /^name = "merge"\n[\s\S]*vem do `forge\.config\.json` \(`sonnet`\)/);
        assert.equal(existsSync(join(rr, 'marcadores.json')), false);
        assert.equal(existsSync(join(rr, 'docs', 'agents', 'marcadores.json')), false);
      },
    }),
  ],
  [
    '#3',
    'o material de terceiros chega ao rascunho com as licenças, byte a byte: docs/agents/LICENSE, o humanizer com a dele e a do Forge v1 no núcleo',
    (r) => ({
      args: ['-e', ''],
      confere: (rr) => {
        assert.equal(readFileSync(join(rr, 'docs/agents/LICENSE'), 'utf8'), readFileSync(join(RAIZ, 'modelos', 'docs/agents/LICENSE'), 'utf8'));
        for (const f of ['SKILL.md', 'LICENSE']) assert.equal(readFileSync(join(rr, '.claude/skills/humanizer', f), 'utf8'), readFileSync(join(RAIZ, 'terceiros/skills/humanizer', f), 'utf8'), f); // P21b: de terceiros/skills/
        assert.equal(readFileSync(join(rr, 'forge', 'terceiros', 'forge-v1', 'LICENSE'), 'utf8'), readFileSync(join(RAIZ, 'nucleo', 'terceiros', 'forge-v1', 'LICENSE'), 'utf8'));
      },
    }),
  ],
  [
    '#6',
    'a checagem das janelas instalada (forge/portao/janelas-escondidas.mjs) varre o núcleo do rascunho e não acha nenhum lançamento sem windowsHide',
    (r) => ({ args: [join(r, 'forge', 'portao', 'janelas-escondidas.mjs'), '--raiz', r, 'forge'], confere: (_r, x) => assert.match(x.stdout, /^janelas-escondidas: [1-9]\d+ ficheiros varridos, 0 achados$/m) }),
  ],
  [
    'P23',
    'a página local instalada (forge/formularios/) escreve o endereço em 127.0.0.1, grava um envio no ficheiro de respostas e sai 0 com --uma-vez',
    (r) => {
      const p = join(r, '..', 'perguntas-p23.json'), resp = join(r, '..', 'respostas-p23.json');
      writeFileSync(p, JSON.stringify({ titulo: 'Rascunho', perguntas: [{ id: 'q1', titulo: 'Qual?', opcoes: [{ id: 'a', texto: 'A' }] }] }));
      // um só processo que termina sozinho: lança a página, envia pelo endereço que ela escreveu e espera a saída (teto de 20 s)
      const script = String.raw`const {spawn}=require('child_process'),http=require('http');const [s,p,r]=process.argv.slice(1);
const f=spawn(process.execPath,[s,'--perguntas',p,'--respostas',r,'--uma-vez'],{windowsHide:true});let o='',enviado=false;
const t=setTimeout(()=>{f.kill();process.exitCode=1;},20000);
f.stdout.on('data',(c)=>{o+=c;const m=o.match(/(http:\/\/127\.0\.0\.1:\d+)\//);if(m&&!enviado){enviado=true;
http.request(m[1]+'/respostas',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'}},(x)=>x.resume()).end('r.q1=a&n.q1=ok');}});
f.on('exit',(c)=>{clearTimeout(t);process.stdout.write(o);if(process.exitCode!==1)process.exitCode=c;});`;
      return {
        args: ['-e', script, join(r, 'forge', 'formularios', 'pagina-local.mjs'), p, resp],
        confere: (_r, x) => {
          assert.match(x.stdout, /^pagina-local: http:\/\/127\.0\.0\.1:\d+\//);
          assert.deepEqual(JSON.parse(readFileSync(resp, 'utf8')).respostas, { q1: { opcao: 'a', nota: 'ok' } });
        },
      };
    },
  ],
  [
    'P24',
    'o observatório fica desligado no rascunho (sem agente nem pasta) e a guarda instalada barra a escrita fora de observatorio/ com 2',
    (r) => ({
      args: [join(r, 'forge', 'observatorio', 'guarda.mjs')],
      input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 'AGENTS.md' }, cwd: r }),
      env: { CLAUDE_PROJECT_DIR: r },
      status: 2,
      confere: (rr, x) => {
        assert.match(x.stderr, /^observador: o observador só escreve dentro de observatorio\//);
        assert.equal(existsSync(join(rr, '.claude', 'agents', 'observador.md')), false);
        assert.equal(existsSync(join(rr, 'observatorio')), false);
      },
    }),
  ],
  [
    'P17',
    'o hook ai-memory-garantir instalado, sem .mcp.json no rascunho, sai 0 e diz que o ai-memory não está instalado',
    (r) => ({ args: [join(r, 'forge', 'memoria', 'ai-memory-garantir.mjs'), '--raiz', r], confere: (_r, x) => assert.match(x.stdout, /ai-memory: não instalado neste projeto/) }),
  ],
  [
    'P14b',
    'o limpar-testes --hook instalado lê o prefixo do forge.config.json do rascunho e avisa das redes rascunho-teste-* órfãs; com o docker falso, só `network ls`',
    (r) => {
      const dk = dockerNoPath(join(r, '..', 'docker-p14b'), { redes: Array.from({ length: 6 }, (_, i) => `rascunho-teste-orfa${i}_default`).concat(['outro-teste-x_default', 'bridge']) });
      return {
        args: [join(r, 'forge', 'motor', 'limpar-testes.mjs'), '--hook'],
        cwd: r,
        env: Object.fromEntries(Object.entries(dk.env).filter(([k]) => /^(path|node_options|fake_docker_\w+)$/i.test(k))),
        confere: (_r, x) => {
          assert.match(JSON.parse(x.stdout).hookSpecificOutput.additionalContext, /Aviso: 6 redes rascunho-teste-\* sem worktree ativa[\s\S]*node forge\/motor\/limpar-testes\.mjs --slug orfa0/);
          assert.ok(dk.chamadas().length > 0 && dk.chamadas().every((c) => c.startsWith('network ls ')), dk.chamadas().join(' | '));
        },
      };
    },
  ],
  [
    'P14b',
    'o cache-deps instalado instala uma vez a dependência que o perfil de stack do rascunho declara (instalador falso) e liga-a; a 2.ª corrida reusa a cache',
    (r) => {
      const fora = join(r, '..', 'cache-p14b');
      // P21: o perfil instalado é o do forge.config.json (era o web-python-ts por omissão do init)
      const { perfil_stack: ps } = JSON.parse(readFileSync(join(r, 'forge.config.json'), 'utf8'));
      mkdirSync(join(r, 'forge', 'perfis', ps), { recursive: true });
      writeFileSync(join(r, 'forge', 'perfis', ps, 'perfil.json'), JSON.stringify({ versao: 1, nome: ps, suites: 'suites.json', mapa: 'mapa-suites.json', dependencias: [{ tipo: 'x', lock: 'deps/x.lock', ligacao: 'deps/instalado' }] }));
      mkdirSync(join(r, 'deps'), { recursive: true });
      writeFileSync(join(r, 'deps', 'x.lock'), 'lock do rascunho\n');
      const log = join(r, '..', 'instalador-p14b.jsonl');
      return {
        args: ['-e', "const s=require('child_process').spawnSync;const [c,r]=process.argv.slice(1);const a=s(process.execPath,[c,'--raiz',r],{encoding:'utf8',windowsHide:true}),b=s(process.execPath,[c,'--raiz',r],{encoding:'utf8',windowsHide:true});"
          + "process.stdout.write(a.stdout+b.stdout+a.stderr+b.stderr);process.exitCode=a.status||b.status;", join(r, 'forge', 'motor', 'cache-deps.mjs'), r],
        env: { FORGE_CACHE_DIR: fora, FORGE_CACHE_INSTALAR: INSTALADOR_FALSO, FAKE_INST_LOG: log },
        confere: (rr, x) => {
          assert.ok(lstatSync(join(rr, 'deps', 'instalado')).isSymbolicLink(), x.stdout);
          assert.ok(existsSync(join(rr, 'deps', 'instalado', 'marca.json')));
          assert.equal(readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('"inicio"')).length, 1, 'a 2.ª corrida instalou outra vez');
        },
      };
    },
  ],
  [
    'P14b',
    'a guarda de recursos instalada, com medidas injetadas e o perfil neutro (os limites do .ps1), mostra o estado e sai 0',
    (r) => ({
      args: [join(r, 'forge', 'motor', 'guarda-recursos.mjs'), '--so-ver'],
      env: { FORGE_TESTE_RECURSOS: JSON.stringify({ livre_gb: 12, commit_pct: 70, cpu_pct: 40 }) },
      confere: (_r, x) => assert.match(x.stdout, /^guarda-recursos: RAM livre 12 GB \(mín 10 GB\), commit 70 % \(máx 80 %\), CPU 40 % \(máx 85 %\)$/m),
    }),
  ],
  [
    'P14a',
    'a suite.mjs instalada prepara o ambiente do rascunho (preflight do núcleo, um valor sintético do perfil) e corre o comando nele com --so-ambiente -- <comando>, sem imprimir o valor',
    (r) => {
      const { perfil_stack: ps } = JSON.parse(readFileSync(join(r, 'forge.config.json'), 'utf8'));
      mkdirSync(join(r, 'forge', 'perfis', ps), { recursive: true });
      writeFileSync(join(r, 'forge', 'perfis', ps, 'perfil.json'), JSON.stringify({ versao: 1, nome: ps, suites: 'suites.json', mapa: 'mapa-suites.json', ambiente: { variaveis_sinteticas: ['RASCUNHO_SEGREDO'] } }));
      rmSync(join(r, '.forge', 'ambiente-teste.json'), { force: true }); // o do P09 tem a forma do projeto anterior (senha/master_key)
      return {
        args: [join(r, 'forge', 'motor', 'suite.mjs'), '--raiz', r, '--so-ambiente', '--', process.execPath, '-e', 'process.exit((process.env.RASCUNHO_SEGREDO || "").length === 44 ? 0 : 9)'],
        env: { FORGE_TESTE_DISCO_LIVRE_GB: '500', FORGE_VAGAS_DIR: join(r, '..', 'vagas-p14a') },
        confere: (rr, x) => {
          const v = JSON.parse(readFileSync(join(rr, '.forge', 'ambiente-teste.json'), 'utf8')).sinteticas.RASCUNHO_SEGREDO;
          assert.equal(v.length, 44);
          assert.ok(!(x.stdout + x.stderr).includes(v), 'o valor sintético foi impresso');
        },
      };
    },
  ],
  [
    'P15',
    'a DORA instalada lê os ramos e os caminhos do forge.config.json do rascunho; sem fontes, tudo «sem dados» e nenhuma linha de base',
    (r) => ({
      args: [join(r, 'forge', 'motor', 'dora.mjs'), 'lote-x', '--raiz', r, '--sem-escrever'],
      confere: (_r, x) => {
        assert.match(x.stdout, /^## DORA: lote-x \(gerado por forge\/motor\/dora\.mjs; 0 tickets\)$/m);
        assert.doesNotMatch(x.stdout, /^> /m);
        assert.ok(x.stdout.match(/sem dados/g).length >= 10, x.stdout);
      },
    }),
  ],
  [
    'P15',
    'o fecho-achados instalado acha o fecho do lote em achados.pasta do rascunho e dá a linha do contador',
    (r) => {
      const f = join(r, '.forge', 'fechos', 'fecho-lote-x');
      mkdirSync(f, { recursive: true });
      writeFileSync(join(f, 'achados.md'), '| Achado | Uma checagem existente o apanharia? | Issue virar-checagem |\n|---|---|---|\n| R1 x | sim: `node --test a.test.mjs` | — |\n| R2 y | não | #1 |\n');
      return { args: [join(r, 'forge', 'motor', 'fecho-achados.mjs'), 'contador', 'lote-x'], cwd: r, confere: (_r, x) => assert.equal(x.stdout.trim(), 'fecho lote-x: achados 2, só a revisão 1') };
    },
  ],
  [
    'P15',
    'a entrega E2E instalada vem desligada no rascunho (entrega_e2e.ligado = false): o seam do merge verificado não pede registo nenhum',
    (r) => ({
      args: ['--input-type=module', '-e', `import { exige } from ${JSON.stringify(pathToFileURL(join(r, 'forge', 'motor', 'entrega-e2e.mjs')).href)}; import { lerConfig } from ${JSON.stringify(pathToFileURL(join(r, 'forge', 'config.mjs')).href)};`
        + `const r = ${JSON.stringify(r)}; console.log(JSON.stringify([lerConfig(r).entrega_e2e.ligado, exige(r, { origem: 'HEAD', destino: 'HEAD' })]));`],
      confere: (_r, x) => assert.equal(x.stdout.trim(), '[false,[]]'),
    }),
  ],
  [
    'P15',
    'o check-ticket instalado imprime as 8 linhas pela ordem num ticket do rascunho (perfil sem o gancho: «não se aplica»; executor falso), saída 1 pelo passo 8',
    (r) => {
      const g = (...a) => { const x = spawnSync('git', ['-C', r, '-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(x.status, 0, `git ${a.join(' ')}: ${x.stderr}`); };
      g('add', '-A'); g('commit', '-q', '-m', 'rascunho'); g('checkout', '-q', '-b', 'ticket-p15');
      writeFileSync(join(r, 'docs', 'nota-p15.md'), 'nota\n'); g('add', '-A'); g('commit', '-q', '-m', 'ticket');
      return {
        args: ['--input-type=module', '-e', `import { main } from ${JSON.stringify(pathToFileURL(join(r, 'forge', 'motor', 'check-ticket.mjs')).href)};`
          + `process.exitCode = await main(['--ambito', '**', '--base', 'main', '--raiz', ${JSON.stringify(r)}], { executar: async () => 1 });`],
        status: 1,
        confere: (_r, x) => {
          const passos = x.stdout.split(/\r?\n/).filter((l) => /^(ok|FAIL|pendente) /.test(l));
          assert.deepEqual(passos.map((l) => l.replace(/^(ok|FAIL|pendente) /, '').replace(/ \(.*$/, '')), ['árvore limpa', 'ambiente', 'âmbito', 'ficheiros', 'migrações', 'ataques', 'locks', 'afetadas no ramo'], x.stdout);
          for (const p of ['migrações', 'ataques', 'locks']) assert.ok(passos.some((l) => l.startsWith(`ok ${p} (não se aplica: `)), `${p}: ${x.stdout}`);
          assert.match(passos.at(-1), /^FAIL afetadas no ramo/);
        },
      };
    },
  ],
  [
    'P21',
    'cada hook do .claude/settings.json instalado corre como o Claude Code o chama (${CLAUDE_PROJECT_DIR} = o rascunho): o portão barra um comando proibido com 2, os outros saem 0',
    (r) => ({
      args: ['-e', "const {spawnSync:s}=require('child_process');const r=process.argv[1];const st=JSON.parse(require('fs').readFileSync(r+'/.claude/settings.json','utf8'));const m=[];"
        + "for(const [ev,gs] of Object.entries(st.hooks))for(const g of gs)for(const h of g.hooks){const a=h.args.map(x=>x.replace('${CLAUDE_PROJECT_DIR}',r));"
        + "const bash=(g.matcher||'').includes('Bash');const i={hook_event_name:ev,session_id:'rascunho',cwd:r,source:'startup',tool_name:bash?'Bash':'Agent',tool_input:{command:bash?'git commit --no-verify -m x':'x'}};"
        + "const x=s(h.command,a,{input:JSON.stringify(i),encoding:'utf8',cwd:r,env:{...process.env,CLAUDE_PROJECT_DIR:r},timeout:h.timeout*1000,windowsHide:true});const quer=bash?2:0;"
        + "m.push(ev+' '+a[0].slice(r.length)+': '+x.status+(x.status===quer?'':' (esperado '+quer+') '+x.stderr));}"
        + "process.stdout.write(m.join('\\n')+'\\n');process.exitCode=m.length===8&&m.every(l=>!l.includes('esperado'))?0:1;", r],
      confere: (_r, x) => assert.match(x.stdout, /^PreToolUse \/forge\/portao\/portao-forge\.mjs: 2$/m),
    }),
  ],
  [
    'P21',
    'forge sync-hooks no rascunho: a 2.ª corrida não muda nada (settings.json igual, 0 ficheiros do portão em uso)',
    (r) => ({ args: [FORGE, 'sync-hooks', r], confere: (_r, x) => assert.match(x.stdout, /^forge sync-hooks: \.claude\/settings\.json igual; portão em uso \(\.forge\/hooks\/portao\/\): 0 ficheiro\(s\) mudado\(s\)$/m) }),
  ],
  [
    'P21b',
    'as camadas de skills do rascunho: os plugins do núcleo no .claude/settings.json e o humanizer copiado com a licença; o doctor instalado avisa do spec-kit sem o specify no PATH',
    (r) => ({
      args: [FORGE, 'doctor', r],
      confere: (rr, x) => {
        const s = JSON.parse(readFileSync(join(rr, '.claude', 'settings.json'), 'utf8'));
        assert.equal(s.enabledPlugins['mattpocock-skills@mattpocock'], true);
        assert.equal(s.enabledPlugins['ponytail@ponytail'], true);
        assert.deepEqual(s.extraKnownMarketplaces.ponytail, { source: { source: 'github', repo: 'DietrichGebert/ponytail' } });
        for (const f of ['SKILL.md', 'LICENSE']) assert.equal(readFileSync(join(rr, '.claude', 'skills', 'humanizer', f), 'utf8'), readFileSync(join(RAIZ, 'terceiros', 'skills', 'humanizer', f), 'utf8'), f);
        assert.match(x.stdout, /^ok skills e plugins \(nucleo\): humanizer$/m);
        assert.match(x.stdout, /^AVISO skills e plugins \(nucleo\): spec-kit: \.specify\/ em falta e specify não está no PATH\. Correção: /m);
      },
    }),
  ],
  [
    'P21b',
    'o corpus do portão instalado (forge/portao/corpus.json + docs/agents/portao-corpus.json do projeto) dá os vereditos esperados no rascunho; um caso do projeto errado sai 1 com a lista; o docs/agents/portao.md está lá',
    (r) => ({
      args: [join(r, 'forge', 'portao', 'corpus.mjs'), '--raiz', r],
      confere: (rr, x) => {
        assert.match(x.stdout, /^corpus do portão: \d+ casos, 0 diferente\(s\)$/m);
        assert.match(readFileSync(join(rr, 'docs', 'agents', 'portao.md'), 'utf8'), /node forge\/portao\/corpus\.mjs/);
        const proj = join(rr, 'docs', 'agents', 'portao-corpus.json');
        writeFileSync(proj, JSON.stringify({ versao: 1, casos: [{ regra: 'do-projeto', ferramenta: 'Bash', comando: 'ls', barra: true }] }));
        const y = spawnSync(process.execPath, [join(rr, 'forge', 'portao', 'corpus.mjs'), '--raiz', rr], { encoding: 'utf8', windowsHide: true });
        rmSync(proj);
        assert.equal(y.status, 1, y.stdout + y.stderr);
        assert.match(y.stdout, /devia barrar: Bash ls \(do-projeto\)/);
      },
    }),
  ],
  [
    'P19a',
    'o executor instalado lê o formato `resumo` de uma suíte pelo perfil instalado em forge/perfis/<perfil_stack>/ (o núcleo não nomeia a ferramenta)',
    (r) => {
      const perfil = JSON.parse(readFileSync(join(r, 'forge.config.json'), 'utf8')).perfil_stack, pasta = join(r, 'forge', 'perfis', perfil);
      mkdirSync(pasta, { recursive: true });
      const fp = join(pasta, 'perfil.json'), atual = existsSync(fp) ? JSON.parse(readFileSync(fp, 'utf8')) : { versao: 1, nome: perfil, suites: 'suites.json', mapa: 'mapa-suites.json' };
      writeFileSync(fp, JSON.stringify({ ...atual, formatos: { ...atual.formatos, conta: { tipo: 'resumo', modo: 'ultima', expressoes: ['(?<passados>\\d+) bons', '(?<falhados>\\d+) maus'] } } })); // junta-se ao perfil instalado (P21), sem o substituir
      writeFileSync(join(r, 'forge', 'suites.json'), JSON.stringify({ versao: 1, paralelo: 1, vagas_globais: 1, carga_sensivel: 1, orcamento_s: 120, suites: [{ nome: 'conta', tipo: 'comando', formato: 'conta', limite_s: 60, comando: ['node', '-e', "console.log('3 bons, 0 maus')"] }] }));
      const g = ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false'];
      spawnSync('git', [...g, 'add', '-A'], { cwd: r, windowsHide: true });
      spawnSync('git', [...g, 'commit', '-q', '-m', 'perfil com formato resumo'], { cwd: r, windowsHide: true });
      return {
        args: [join(r, 'forge', 'motor', 'executor.mjs'), '--suites', 'conta', '--raiz', r],
        env: { FORGE_VAGAS_DIR: join(r, '..', 'vagas'), FORGE_TESTE_DISCO_LIVRE_GB: '500' },
        confere: (_r, x) => assert.match(x.stdout, /executor: 1\/1 unidades, 1 pass/),
      };
    },
  ],
  [
    'P19',
    'o perfil web-python-ts no layout instalado (forge/perfis/web-python-ts/, sem testes/): o repetidor do pytest acha o flaky-issues do núcleo em forge/motor/ e um bloco verde sai 0 sem repetir',
    (r) => {
      const destino = join(r, 'forge', 'perfis', 'web-python-ts'), origem = join(RAIZ, 'perfis', 'stack', 'web-python-ts');
      cpSync(origem, destino, { recursive: true, filter: (x) => !x.slice(origem.length).split(/[\\/]/).includes('testes') });
      const bloco = ['node', '-e', 'console.log("3 passed in 0.10s")'];
      return { args: [join(destino, 'pytest-repetir.mjs'), JSON.stringify(bloco)], cwd: r, confere: (_r, x) => { assert.match(x.stdout, /3 passed in 0\.10s/); assert.doesNotMatch(x.stdout, /forge-repetir: repetição/); } };
    },
  ],
  [
    'P19c',
    'sem stack: o forge init --sim com o detetor e o catálogo reais propõe o generico; o forge doctor desse projeto sai 0 com os avisos EXATOS do generico',
    (r) => {
      const p = join(dirname(r), 'sem-stack');
      mkdirSync(p, { recursive: true });
      spawnSync('git', ['init', '-q', p], { windowsHide: true });
      return {
        args: ['-e', "const {spawnSync:s}=require('child_process');const [f,p]=process.argv.slice(1);const o={encoding:'utf8',windowsHide:true};"
          + "const i=s(process.execPath,[f,'init',p,'--nome','sem-stack','--sim'],o);process.stdout.write(i.stdout);if(i.status!==0){process.stderr.write(i.stderr);process.exit(10+i.status);}"
          + "const d=s(process.execPath,[f,'doctor',p],o);process.stdout.write(d.stdout);process.exitCode=d.status;", FORGE, p],
        confere: (_r, x) => {
          assert.match(x.stdout, /^ {2}perfil de stack: generico \(variante generico\) em \.\n {4}aviso: o detetor não reconheceu nenhuma stack: perfil generico \(comandos por preencher\)$/m);
          const f = 'forge/perfis/generico';
          assert.deepEqual(x.stdout.split(/\r?\n/).filter((l) => l.startsWith('AVISO perfil de stack generico')), [
            `AVISO perfil de stack generico: ${f}/perfil.json: comandos.generico.instalar por preencher (null). Correção: escreva o comando em comandos.generico.instalar (o executor sai 2 enquanto o de testar for null)`,
            `AVISO perfil de stack generico: ${f}/perfil.json: comandos.generico.testar por preencher (null). Correção: escreva o comando em comandos.generico.testar (o executor sai 2 enquanto o de testar for null)`,
            `AVISO perfil de stack generico: ${f}/perfil.json: sem entrega (o perfil não declara como se entrega em produção). Correção: acrescente o campo entrega ao perfil quando houver produção (ADR-0009)`,
          ]);
          // P19c-2: o init gera forge/suites.json com os comandos da variante; o do generico fica por preencher (AVISO, nunca FAIL)
          assert.deepEqual(x.stdout.split(/\r?\n/).filter((l) => l.startsWith('AVISO manifesto das suítes')), [
            'AVISO manifesto das suítes: forge/suites.json: a suíte «testes» está por preencher (comando null): o executor sai 2 enquanto o tiver. Correção: escreva o comando da suíte em forge/suites.json (o de testar da stack; no perfil instalado é comandos.<variante>.testar)',
          ]);
          assert.match(x.stdout, /^AVISO floor-guard: floor-guard sem os marcadores da stack/m);
          assert.equal(JSON.parse(readFileSync(join(dirname(_r), 'sem-stack', 'forge.config.json'), 'utf8')).perfil_stack, 'generico');
        },
      };
    },
  ],
  [
    'P22',
    'o forge aterrar no rascunho já instalado só escreve o mapa de verificação: o núcleo existe, nenhum conflito, nada instalado',
    (r) => ({
      args: [FORGE, 'aterrar', r],
      confere: (rr, x) => {
        assert.match(x.stdout, /Nada foi instalado/);
        const m = readFileSync(join(rr, 'docs', 'agents', 'mapa-de-verificacao.md'), 'utf8');
        assert.match(m, /núcleo em `forge\/`/);
        assert.match(m, /## Conflitos \(o --aplicar recusa enquanto existirem\)\n\n- nenhum\n/);
      },
    }),
  ],
];

const node = (args, { cwd, env, input }) => spawnSync(process.execPath, args, { cwd, env, input, encoding: 'utf8', windowsHide: true });

test('forge init + doctor num projeto de rascunho, e a checagem de cada pacote entregue passa lá', () => {
  const base = mkdtempSync(join(tmpdir(), 'fv2-rascunho-'));
  try {
    const rascunho = join(base, 'rascunho');
    const home = join(base, 'home');
    mkdirSync(home);
    // um utilizador sem perfil: o rascunho nunca lê o perfil real de quem corre o teste
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    delete env.FORGE_RESPONSAVEL;
    // P21b: o PATH sem a pasta do specify (se a máquina o tiver): o rascunho nunca corre o specify init real (rede); o spec-kit fica pulado e avisado
    const chave = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
    env[chave] = env[chave].split(delimiter).filter((d) => !['specify', 'specify.exe'].some((x) => existsSync(join(d, x)))).join(delimiter);
    const i = node([FORGE, 'init', rascunho, '--nome', 'rascunho', '--perfil', 'rascunho', '--catalogo', CATALOGO_FIXTURE], { env });
    assert.equal(i.status, 0, i.stderr + i.stdout);
    const d = node([FORGE, 'doctor', rascunho], { env });
    assert.equal(d.status, 0, d.stdout);
    for (const [pacote, descricao, preparar] of CHECAGENS) {
      const p = preparar(rascunho);
      const x = node(p.args, { cwd: p.cwd ?? base, env: { ...env, ...p.env }, input: p.input });
      assert.equal(x.status, p.status ?? 0, `${pacote} ${descricao}\n${x.stderr}${x.stdout}`);
      p.confere?.(rascunho, x);
    }
    const d2 = node([FORGE, 'doctor', rascunho], { env });
    assert.equal(d2.status, 0, `as checagens dos pacotes estragaram a instalação:\n${d2.stdout}`);
    // P21: nada escrito na pasta do utilizador (o HOME do rascunho) pelo init, pelo doctor nem pelos hooks corridos
    assert.deepEqual(readdirSync(home), []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
