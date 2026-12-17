// forge doctor mínimo (P03b). Oráculo: numa instalação boa, apagar (ou estragar) um item de cada vez dá exatamente um FAIL, com a correção.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctor as doctorForge, init, main as mainForge } from '../../bin/forge.mjs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

// P21: o init precisa de um perfil de stack do catálogo (o de fixture) e o doctor lê o perfil do responsável: o neutro, nunca o de quem corre o teste
const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));
let NEUTRO;
// P21b: sem ferramentas reais do utilizador (o which falso): o init nunca corre o specify init nem lê o PATH de quem corre o teste
const semPath = () => null;
const doctor = (p, o = {}) => doctorForge(p, { responsavel: NEUTRO, which: semPath, claudeDir: NEUTRO.home, ...o });
const main = (a, o = {}) => mainForge(a, { responsavel: NEUTRO, which: semPath, ...o });
// P21: com o perfil neutro (sem o binário do ai-memory) o doctor avisa da memória em falta; esse aviso pode vir em qualquer instalação de teste
// P21b: e, sem o specify no PATH (o which falso), os do spec-kit e do specify-cli
const AVISO_MEMORIA = (l) => l.startsWith('AVISO ai-memory: ') || /^AVISO skills e plugins \(nucleo\): (spec-kit|specify-cli): /.test(l);

function instalacao(fn) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-doctor-'));
  try {
    const pasta = join(base, 'p');
    NEUTRO = { env: {}, home: base };
    init(pasta, { responsavel: NEUTRO, perfis: [{ perfil: 'rascunho', pasta: '.' }], catalogos: [FIX], which: semPath, claudeDir: base });
    return fn(pasta);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

// P19b (ADR-0020): o init de hoje não instala nenhum perfil com `fasquias` (o perfil completo chega no P19); o doctor avisa disso, com saída 0.
const AVISO_FG = /^AVISO floor-guard: floor-guard sem os marcadores da stack: .*Correção: /;
test('numa instalação boa, tudo ok e saída 0 (só o aviso do floor-guard sem os marcadores da stack, P19b)', () => {
  instalacao((pasta) => {
    let out = '';
    assert.equal(main(['doctor', pasta], { escrever: (t) => (out += t), erro: () => {} }), 0);
    assert.equal(main(['doctor', pasta, '--pronto-para', 'testar'], { escrever: () => {}, erro: () => {} }), 1);
    // P19b + P21: além das linhas ok, exatamente o AVISO do floor-guard e, com o perfil neutro, o AVISO do ai-memory; nenhum outro aviso nem FAIL
    const linhas = out.split('\n').filter(Boolean);
    assert.deepEqual(linhas.filter((l) => !l.startsWith('ok ') && !AVISO_MEMORIA(l)).map((l) => AVISO_FG.test(l)), [true], out);
  });
});

test('P19b: com um perfil instalado que declara fasquias, sem aviso; com uma expressão partida, FAIL com a correção', () => {
  instalacao((pasta) => {
    instalaPerfilDeTeste(pasta);
    let out = '';
    assert.equal(main(['doctor', pasta], { escrever: (t) => (out += t), erro: () => {} }), 0, out);
    // sem o AVISO do floor-guard e sem FAIL; os outros avisos do perfil (P21: o perfil de teste não declara entrega) não são deste teste
    assert.doesNotMatch(out, /^(?:AVISO floor-guard|FAIL )/m, out);
    assert.match(out, /^ok floor-guard \(marcadores de perfil-de-teste\)$/m);
    writeFileSync(join(pasta, 'forge', 'perfis', 'perfil-de-teste', 'perfil.json'), JSON.stringify({ versao: 1, nome: 'perfil-de-teste', suites: 's.json', mapa: 'm.json', fasquias: { salto: ['(sem fecho'] } }));
    const falhas = doctor(pasta).filter((x) => !x.ok);
    assert.equal(falhas.length, 1, JSON.stringify(falhas));
    assert.equal(falhas[0].item, 'floor-guard');
    assert.match(falhas[0].problema, /fasquias\.salto\[0\] não é uma expressão regular válida/);
  });
});

const ESTRAGOS = [
  ['núcleo em forge/', (p) => rmSync(join(p, 'forge', 'config.mjs'))],
  ['núcleo em forge/', (p) => appendFileSync(join(p, 'forge', 'continuidade', 'checkpoint.mjs'), '// mexido\n')],
  ['núcleo em forge/', (p) => rmSync(join(p, 'forge', 'VERSAO'))],
  ['forge.config.json', (p) => writeFileSync(join(p, 'forge.config.json'), '{"versao":2}')],
  ['lista das falhas conhecidas', (p) => rmSync(join(p, 'forge', 'falhas-conhecidas.json'))],
  ['lista das falhas conhecidas', (p) => writeFileSync(join(p, 'forge', 'falhas-conhecidas.json'), '{"versao":1,"falhas":[{"teste":"x"}]}')],
  ['.gitignore', (p) => writeFileSync(join(p, '.gitignore'), 'dist/\n')],
  ['.gitattributes', (p) => rmSync(join(p, '.gitattributes'))],
  ['.checkpoints/README.md', (p) => rmSync(join(p, '.checkpoints', 'README.md'))],
  ['checkpoint do orquestrador', (p) => rmSync(join(p, '.checkpoints', 'orquestrador.md'))],
  ['material de terceiros com as licenças', (p) => rmSync(join(p, 'docs', 'agents', 'LICENSE'))],
  ['skills e plugins (nucleo): humanizer', (p) => rmSync(join(p, '.claude', 'skills', 'humanizer', 'LICENSE'))], // P21b: a skill de terceiros/skills/ é do passo das camadas
  ['núcleo em forge/', (p) => rmSync(join(p, 'forge', 'terceiros', 'forge-v1', 'LICENSE'))],
  ['repositório git', (p) => rmSync(join(p, '.git'), { recursive: true, force: true })],
];

test('cada item estragado dá um único FAIL com a correção, e saída 1', () => {
  for (const [item, estragar] of ESTRAGOS) {
    instalacao((pasta) => {
      estragar(pasta);
      const falhas = doctor(pasta).filter((x) => !x.ok);
      assert.equal(falhas.length, 1, `${item}: ${JSON.stringify(falhas)}`);
      assert.equal(falhas[0].item, item);
      assert.ok(falhas[0].correcao, item);
      let out = '';
      assert.equal(main(['doctor', pasta], { escrever: (t) => (out += t), erro: () => {} }), 1);
      assert.match(out, new RegExp(`FAIL ${item.replace(/[.*/()]/g, '\\$&')}: .*Correção: `));
    });
  }
});

// P13b: num repositório privado sem a variável FORGE_RUNNER o workflow da suíte gasta os minutos pagos do runner do GitHub. Oráculo: a tabela abaixo (o que o
// gh responde → a linha do doctor); um aviso nunca muda a saída, e um gh que não responde nunca dá o aviso (alarme falso), só «não verificado».
const gh404 = { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
// (repositório de um utilizador: a lista das variáveis de organização responde 422, como o GitHub real)
const gh422 = { status: 1, stdout: '{"message":"Validation Failed","status":"422"}', stderr: 'gh: Validation Failed (HTTP 422)' };
// P21: o doctor também lista os rótulos pelo gh quando o origin é o GitHub; aqui respondem todos, para o caso ser só o do runner
const TODOS_OS_ROTULOS = { status: 0, stdout: 'virar-checagem\nflaky\nneeds-triage\nneeds-info\nready-for-agent\nready-for-human\nwontfix\n' };
const ghFalso = ({ privado = { status: 0, stdout: 'true\n' }, variavel = gh404, organizacao = gh422 }) => (args) =>
  (args[0] === 'label' ? TODOS_OS_ROTULOS : args[1].endsWith('/FORGE_RUNNER') ? variavel : args[1].endsWith('/organization-variables') ? organizacao : privado);
const CASOS = [
  ['privado, sem a variável → AVISO com a correção', {}, /^AVISO runner da CI: repositório privado sem a variável FORGE_RUNNER: o \.github\/workflows\/suite\.yml corre no runner do GitHub .*minutos pagos.*\. Correção: gh variable set FORGE_RUNNER/m],
  ['privado, com a variável → nada', { variavel: { status: 0, stdout: 'ubicloud-standard-2\n' } }, null],
  ['privado, variável vazia → AVISO', { variavel: { status: 0, stdout: '\n' } }, /^AVISO runner da CI/m],
  ['público → nada (os minutos do runner do GitHub são gratuitos)', { privado: { status: 0, stdout: 'false\n' } }, null],
  ['o gh não responde → não verificado, sem aviso', { privado: { status: 1, stdout: '', stderr: 'gh: To get started with GitHub CLI, please run: gh auth login' } }, /^ok runner da CI \(não verificado \(o gh não respondeu: gh: To get started/m],
  ['privado, sem a do repositório mas com a da organização → nada', { organizacao: { status: 0, stdout: 'ubicloud-standard-2\n' } }, null],
  ['privado, organização sem a variável → AVISO', { organizacao: { status: 0, stdout: '' } }, /^AVISO runner da CI/m],
  ['privado, a lista da organização falha (403) → não verificado, sem aviso', { organizacao: { status: 1, stdout: '', stderr: 'gh: Resource not accessible by integration (HTTP 403)' } }, /^ok runner da CI \(não verificado/m],
  ['sem permissão para ler a variável (403) → não verificado, sem aviso', { variavel: { status: 1, stdout: '', stderr: 'gh: Resource not accessible by integration (HTTP 403)' } }, /^ok runner da CI \(não verificado \(o gh não leu a variável FORGE_RUNNER/m],
];
test('runner da CI (P13b): com o origin no GitHub e o workflow instalado, o doctor avisa do repositório privado sem FORGE_RUNNER; a saída continua 0', () => {
  for (const [caso, resposta, linha] of CASOS) {
    instalacao((pasta) => {
      spawnSync('git', ['-C', pasta, 'remote', 'add', 'origin', 'https://github.com/x/y.git'], { windowsHide: true });
      let out = '';
      assert.equal(main(['doctor', pasta], { escrever: (t) => (out += t), erro: () => {}, gh: ghFalso(resposta) }), 0, `${caso}\n${out}`);
      if (linha) assert.match(out, linha, caso);
      else assert.doesNotMatch(out, /runner da CI/, caso);
      assert.ok(out.split('\n').filter(Boolean).every((l) => /^(ok|AVISO) /.test(l)), `${caso}: nenhum FAIL\n${out}`);
    });
  }
});

test('runner da CI (P13b): sem o origin no GitHub, ou sem o workflow instalado, o doctor não pergunta nada ao gh', () => {
  instalacao((pasta) => {
    const nunca = (a) => (a[0] === 'label' ? TODOS_OS_ROTULOS : assert.fail('o gh não devia ser chamado para o runner'));
    assert.ok(!doctor(pasta, { gh: nunca }).some((x) => x.item === 'runner da CI'), 'sem origin');
    spawnSync('git', ['-C', pasta, 'remote', 'add', 'origin', 'https://github.com/x/y.git'], { windowsHide: true });
    rmSync(join(pasta, '.github', 'workflows', 'suite.yml'));
    assert.ok(!doctor(pasta, { gh: nunca }).some((x) => x.item === 'runner da CI'), 'sem o workflow');
  });
});

test('CI das nove stacks: a prontidão respeita os formatos de comando do executor', () => {
  instalacao((pasta) => {
    const executar = (comando) => {
      const suite = { nome: 'testes', tipo: 'comando', comando };
      const manifesto = { versao: 1, paralelo: 1, vagas_globais: 1, carga_sensivel: 1, orcamento_s: 30, suites: [suite] };
      writeFileSync(join(pasta, 'forge', 'suites.json'), JSON.stringify(manifesto));
      let out = '';
      const status = main(['doctor', pasta, '--pronto-para', 'testar'], { escrever: (t) => (out += t), erro: () => {} });
      return { status, out };
    };
    // No ensaio Windows com npm, o manifesto era válido, mas o executor depende do primeiro commit.
    const semBase = executar('node --test');
    assert.equal(semBase.status, 1, semBase.out);
    assert.match(semBase.out, /primeiro commit/);
    const base = spawnSync('git', ['-C', pasta, '-c', 'user.name=Teste', '-c', 'user.email=teste@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'base'], { windowsHide: true });
    assert.equal(base.status, 0, String(base.stderr));
    for (const cmd of ['node --test', ['node', '--test']]) {
      const { status, out } = executar(cmd);
      assert.equal(status, 0, out);
      assert.doesNotMatch(out, /AVISO manifesto das suítes/);
    }
    for (const cmd of [null, undefined, [], '  ', ['node', 1]]) assert.equal(executar(cmd).status, 1);
  });
});
