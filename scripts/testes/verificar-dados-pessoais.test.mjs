// Testes do verificador de dados pessoais. Os valores sensíveis montam-se em tempo de execução (concatenação), para que
// este próprio ficheiro passe no verificador; os repositórios de teste nascem numa pasta temporária e apagam-se no fim.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMAIL_NOREPLY, main, verificarTexto, PASTA_EXEMPLO } from '../verificar-dados-pessoais.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ_FORGE = resolve(AQUI, '..', '..');
const SCRIPT = join(RAIZ_FORGE, 'scripts', 'verificar-dados-pessoais.mjs');

// Amostras de cada classe, montadas por partes.
const D = ':';
const B = '\\';
const AMOSTRAS = {
  email: 'contacto: ' + 'alguem' + '@' + 'empresa-real' + '.pt',
  'conta-meta-act': 'conta ' + 'act' + '_' + '1234567890123',
  'chave-anthropic': 'sk' + '-ant-' + 'api03-' + 'A'.repeat(30),
  'chave-openai': 'sk' + '-proj-' + 'b'.repeat(40),
  'token-github': 'gh' + 'p_' + 'C'.repeat(36),
  'token-slack': 'xo' + 'xb-' + '1234567890-abcdef',
  'chave-aws': 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP',
  'chave-google': 'AI' + 'za' + 'D'.repeat(35),
  'chave-stripe': 'sk' + '_live_' + 'E'.repeat(24),
  'token-meta': 'EA' + 'A' + 'F'.repeat(40),
  jwt: 'ey' + 'J' + 'h'.repeat(12) + '.' + 'i'.repeat(12) + '.' + 'j'.repeat(12),
  'chave-privada': '-----BEGIN ' + 'RSA ' + 'PRIVATE KEY-----',
  'segredo-atribuido': 'api_key' + ' = "' + 'k'.repeat(20) + '"',
  'segredo-atribuido-com-prefixo': 'MY_API_' + 'KEY="' + 'm'.repeat(20) + '"',
  'segredo-atribuido-sem-aspas': 'MASTER' + '_KEY=' + 'Zx9'.repeat(10),
  'caminho-windows': 'ver ' + 'E' + D + B + 'Projeto' + B + 'x.md',
  'caminho-windows-barra': 'ver ' + 'C' + D + '/' + 'Users/alguem/x',
  'caminho-windows-parecido-com-sistema': 'ver ' + 'C' + D + B + 'WindowsApps' + B + 'x',
  'caminho-unidade-posix': 'cd ' + '/' + 'e' + '/' + 'Projeto/x',
  'caminho-pessoal': 'em ' + '/' + 'Users' + '/' + 'alguem/x',
};

function repoTemporario() {
  const dir = mkdtempSync(join(tmpdir(), 'fv2-dp-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, windowsHide: true });
  execFileSync('git', ['config', 'user.email', '1+teste' + '@' + 'users.noreply.github.com'], { cwd: dir, windowsHide: true }); // M4: o pre-push exige noreply
  execFileSync('git', ['config', 'user.name', 'teste'], { cwd: dir, windowsHide: true });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir, windowsHide: true });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, windowsHide: true });
  return dir;
}

function corre(argv, stdin = '') {
  let out = '';
  let err = '';
  const codigo = main(argv, { stdin: () => stdin, escrever: (t) => (out += t), erro: (t) => (err += t) });
  return { codigo, out, err };
}

test('cada classe é apanhada fora da pasta do exemplo', () => {
  for (const [nome, amostra] of Object.entries(AMOSTRAS)) {
    const achados = verificarTexto('linha limpa\n' + amostra + '\n', 'docs/x.md');
    const regra = nome.startsWith('caminho-windows-') ? 'caminho-windows' : nome.startsWith('segredo-atribuido-com-prefixo') ? 'segredo-atribuido' : nome;
    assert.ok(
      achados.some((a) => a.regra === regra && a.linha === 2),
      `${nome}: esperava a regra ${regra} na linha 2, veio ${JSON.stringify(achados)}`,
    );
  }
});

test('na pasta do exemplo só os caminhos passam; e-mails, contas e segredos continuam barrados', () => {
  const onde = PASTA_EXEMPLO + 'responsavel.json';
  for (const [nome, amostra] of Object.entries(AMOSTRAS)) {
    const achados = verificarTexto(amostra, onde);
    if (nome.startsWith('caminho')) assert.deepEqual(achados, [], `${nome} devia passar no exemplo`);
    else assert.ok(achados.length > 0, `${nome} devia ser barrado também no exemplo`);
  }
});

test('textos legítimos do método não dão falsos positivos', () => {
  const limpos = [
    'Co-Authored-By: Claude Opus 5.5 <noreply' + '@' + 'anthropic.com>',
    'escreva para equipa' + '@' + 'example.com',
    'https://github.com/org/repo e https://dora.dev/guides/dora-metrics/',
    'mattpocock-skills@1.3.2, ponytail@5.3.3, @types/node, @anthropic-ai/sdk',
    'disco E: (só a letra), porta 49375, act_ sem dígitos, act_123',
    'o runner usa /home/runner/work/x e lib/scripts/a/b.mjs',
    'node --test scripts/testes/*.test.mjs',
    'const token = process.env.TOKEN; password: obterSenha()',
    'ratio 3:1 e hora 19:25',
    '/campo: devia ser .*Correção:/.test(msg) e ação:/x',
    String.raw`linha.match(/^- (\d{4}-\d\d-\d\d \d\d:\d\d) x$/)`,
    'git -c user.email=t' + '@' + 'example.invalid e critico' + '@' + 'exemplo.invalid e a' + '@' + 'b.test',
    "const sys = process.env.SystemRoot || 'C" + ':' + "\\\\Windows'; e C" + ':' + '\\Program Files\\nodejs',
    'GITHUB_TOKEN=${{ secrets.GITHUB_TOKEN }} e TOKEN=$TOKEN e API_KEY=<a sua chave> e SENHA=…',
    'max_tokens: 4096 e token_count: 12',
    'GITHUB_TOKEN=… GITHUB_REPOSITORY=… node ci-resumo.mjs',
    'segredos: senha_de_teste_gerada_por_job (nome, não valor)',
    '+@pytest.mark.skip(reason="depois") e -@pytest.mark.parametrize("p", ["19.00"]) (linhas de um diff do corpus do floor-guard, P08)',
  ];
  for (const t of limpos) assert.deepEqual(verificarTexto(t, 'README.md'), [], t);
});

test('a saída nunca imprime o valor encontrado, só ficheiro:linha e a regra', () => {
  const dir = repoTemporario();
  try {
    const segredo = AMOSTRAS['chave-anthropic'];
    writeFileSync(join(dir, 'notas.md'), 'nada\n' + segredo + '\n');
    const r = corre(['--raiz', dir]);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /notas\.md:2: chave-anthropic/);
    assert.ok(!r.out.includes(segredo) && !r.err.includes(segredo), 'o segredo apareceu na saída');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cópia de trabalho: ficheiros novos contam antes do git add; ignorados e binários não', () => {
  const dir = repoTemporario();
  try {
    writeFileSync(join(dir, '.gitignore'), 'segredo-local.txt\n');
    writeFileSync(join(dir, 'segredo-local.txt'), AMOSTRAS['chave-aws'] + '\n');
    writeFileSync(join(dir, 'imagem.bin'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(AMOSTRAS.email)]));
    assert.equal(corre(['--raiz', dir]).codigo, 0);
    writeFileSync(join(dir, 'novo.md'), AMOSTRAS.email + '\n');
    const r = corre(['--raiz', dir]);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /novo\.md:1: email/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a exceção do exemplo vale pelo caminho relativo à raiz do repositório', () => {
  const dir = repoTemporario();
  try {
    mkdirSync(join(dir, PASTA_EXEMPLO), { recursive: true });
    writeFileSync(join(dir, PASTA_EXEMPLO, 'responsavel.json'), JSON.stringify({ dados: AMOSTRAS['caminho-windows'] }));
    assert.equal(corre(['--raiz', dir]).codigo, 0);
    mkdirSync(join(dir, 'outra', PASTA_EXEMPLO), { recursive: true });
    writeFileSync(join(dir, 'outra', PASTA_EXEMPLO, 'x.md'), AMOSTRAS['caminho-windows']);
    assert.equal(corre(['--raiz', dir]).codigo, 1, 'uma pasta com o mesmo nome noutro sítio não tem a exceção');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--rev e --mensagens leem o commit, não a cópia de trabalho', () => {
  const dir = repoTemporario();
  try {
    writeFileSync(join(dir, 'a.md'), 'limpo\n');
    execFileSync('git', ['add', 'a.md'], { cwd: dir, windowsHide: true });
    execFileSync('git', ['commit', '-q', '-m', 'limpo'], { cwd: dir, windowsHide: true });
    writeFileSync(join(dir, 'a.md'), AMOSTRAS['token-github'] + '\n');
    assert.equal(corre(['--raiz', dir, '--rev', 'HEAD']).codigo, 0, 'o commit está limpo');
    execFileSync('git', ['add', 'a.md'], { cwd: dir, windowsHide: true });
    execFileSync('git', ['commit', '-q', '-m', 'sujo', '-m', 'falar com ' + AMOSTRAS.email.split(' ')[1]], { cwd: dir, windowsHide: true });
    const r = corre(['--raiz', dir, '--rev', 'HEAD']);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /a\.md:1: token-github/);
    const m = corre(['--raiz', dir, '--mensagens', 'HEAD~1..HEAD']);
    assert.equal(m.codigo, 1);
    assert.match(m.out, /commit [0-9a-f]{8} \(mensagem\):3: email/);
    assert.equal(corre(['--raiz', dir, '--mensagens', 'HEAD~1']).codigo, 0, 'a mensagem do 1.º commit está limpa');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--pre-push verifica cada ref enviada (árvore e mensagens) e ignora as que apagam', () => {
  const dir = repoTemporario();
  try {
    writeFileSync(join(dir, 'a.md'), 'limpo\n');
    execFileSync('git', ['add', 'a.md'], { cwd: dir, windowsHide: true });
    execFileSync('git', ['commit', '-q', '-m', 'limpo'], { cwd: dir, windowsHide: true });
    const limpo = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8', windowsHide: true }).trim();
    const zeros = '0'.repeat(40);
    assert.equal(corre(['--raiz', dir, '--pre-push'], `refs/heads/main ${limpo} refs/heads/main ${zeros}\n`).codigo, 0);
    writeFileSync(join(dir, 'b.md'), AMOSTRAS['conta-meta-act'] + '\n');
    execFileSync('git', ['add', 'b.md'], { cwd: dir, windowsHide: true });
    execFileSync('git', ['commit', '-q', '-m', 'mais'], { cwd: dir, windowsHide: true });
    const sujo = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8', windowsHide: true }).trim();
    const r = corre(['--raiz', dir, '--pre-push'], `refs/heads/main ${sujo} refs/heads/main ${limpo}\n`);
    assert.equal(r.codigo, 1);
    assert.match(r.out, /b\.md:1: conta-meta-act/);
    assert.equal(corre(['--raiz', dir, '--pre-push'], `(delete) ${zeros} refs/heads/velho ${limpo}\n`).codigo, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// M4 (auditoria): o caso de origem é o «commit 1 tal e qual» seguido do commit que limpa: a ponta fica limpa e o dado vai no histórico público.
test('--pre-push verifica cada commit novo (um dado num commit intermédio já apagado na ponta barra) e o e-mail do autor e do committer', () => {
  const dir = repoTemporario();
  const git = (args, env = {}) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } }).trim();
  try {
    writeFileSync(join(dir, 'a.md'), 'limpo\n');
    git(['add', 'a.md']);
    git(['commit', '-q', '-m', 'base']);
    const base = git(['rev-parse', 'HEAD']);
    writeFileSync(join(dir, 'c.md'), AMOSTRAS['conta-meta-act'] + '\n');
    git(['add', 'c.md']);
    git(['commit', '-q', '-m', 'tal e qual']);
    const intermedio = git(['rev-parse', '--short=8', 'HEAD']);
    git(['rm', '-q', 'c.md']);
    git(['commit', '-q', '-m', 'limpa']);
    const ponta = git(['rev-parse', 'HEAD']);
    let r = corre(['--raiz', dir, '--rev', ponta]);
    assert.equal(r.codigo, 0, 'controlo: a árvore da ponta está limpa');
    r = corre(['--raiz', dir, '--pre-push'], `refs/heads/main ${ponta} refs/heads/main ${base}\n`);
    assert.equal(r.codigo, 1, r.out);
    assert.match(r.out, new RegExp(`^commit ${intermedio} c\\.md:1: conta-meta-act$`, 'm'));
    // o autor e o committer: um e-mail que não é noreply barra, cada papel à parte
    writeFileSync(join(dir, 'd.md'), 'limpo\n');
    git(['add', 'd.md']);
    git(['commit', '-q', '-m', 'autor'], { GIT_AUTHOR_EMAIL: 'alguem' + '@' + 'example.com' });
    let sha = git(['rev-parse', '--short=8', 'HEAD']);
    r = corre(['--raiz', dir, '--pre-push'], `refs/heads/main ${git(['rev-parse', 'HEAD'])} refs/heads/main ${ponta}\n`);
    assert.match(r.out, new RegExp(`^commit ${sha} \\(autor\\):0: email-nao-noreply$`, 'm'));
    assert.doesNotMatch(r.out, /\(committer\)/);
    assert.match(r.err, /noreply/);
    const antes = git(['rev-parse', 'HEAD']);
    writeFileSync(join(dir, 'e.md'), 'limpo\n');
    git(['add', 'e.md']);
    git(['commit', '-q', '-m', 'committer'], { GIT_COMMITTER_EMAIL: 'alguem' + '@' + 'example.com' });
    sha = git(['rev-parse', '--short=8', 'HEAD']);
    r = corre(['--raiz', dir, '--pre-push'], `refs/heads/main ${git(['rev-parse', 'HEAD'])} refs/heads/main ${antes}\n`);
    assert.match(r.out, new RegExp(`^commit ${sha} \\(committer\\):0: email-nao-noreply$`, 'm'));
    // o noreply do GitHub e um noreply@ de serviço passam
    for (const e of ['123+conta' + '@' + 'users.noreply.github.com', 'noreply' + '@' + 'github.com']) assert.ok(EMAIL_NOREPLY.test(e), e);
    for (const e of ['conta' + '@' + 'gmail.com', 'x' + '@' + 'users.noreply.github.com.example.com', 'noreply-falso' + '@' + 'example.com', '']) assert.ok(!EMAIL_NOREPLY.test(e), e);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// M4, caso de origem do 2.º push: juntar a origin/main no ramo traz commits que já estão numa ref remota (já públicos); não se voltam a julgar
test('--pre-push não volta a julgar os commits que já estão numa ref remota (a main junta no ramo)', () => {
  const dir = repoTemporario();
  const git = (args, env = {}) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } }).trim();
  try {
    writeFileSync(join(dir, 'a.md'), 'limpo\n');
    git(['add', 'a.md']);
    git(['commit', '-q', '-m', 'base']);
    const base = git(['rev-parse', 'HEAD']);
    git(['checkout', '-q', '-b', 'outro']);
    git(['commit', '-q', '--allow-empty', '-m', 'publico'], { GIT_AUTHOR_EMAIL: 'alguem' + '@' + 'example.com' });
    git(['update-ref', 'refs/remotes/origin/outro', 'HEAD']); // já publicado noutro ramo
    git(['checkout', '-q', 'main']);
    git(['merge', '-q', '--no-ff', '-m', 'junta', 'outro']);
    const r = corre(['--raiz', dir, '--pre-push'], `refs/heads/main ${git(['rev-parse', 'HEAD'])} refs/heads/main ${base}\n`);
    assert.equal(r.codigo, 0, r.out + r.err);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('uso errado e pasta fora de um repositório saem com 2', () => {
  assert.equal(corre(['--desconhecido']).codigo, 2);
  assert.equal(corre(['--rev']).codigo, 2);
  const dir = mkdtempSync(join(tmpdir(), 'fv2-dp-nao-git-'));
  try {
    assert.equal(corre(['--raiz', dir]).codigo, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('o próprio repositório do Forge v2 está limpo (a mesma checagem do pre-push)', () => {
  const saida = execFileSync(process.execPath, [SCRIPT, '--raiz', RAIZ_FORGE], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  assert.match(saida, /limpo/);
});
