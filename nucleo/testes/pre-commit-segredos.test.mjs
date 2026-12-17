// Oráculo do pre-commit que barra a senha e a MASTER_KEY sintéticas do contentor de testes (#449). Casos de origem: 4 vezes em 29–30/11 o valor chegou a
// evidências ou ao histórico (no checkpoint do orquestrador, num commit e em 2 evidências do projeto anterior #436). Ponta a ponta, em repositórios
// temporários que levam uma cópia do hook, do verificador e do instalador, como uma worktree nova de um projeto instalado.
// P09: porte do testes/pre-commit-segredos.test.mjs dos scripts do projeto anterior (versão anterior). Mudam só os caminhos: num projeto instalado o hook vem de
// modelos/.githooks/, o verificador e o instalador de forge/hooks-git/ e a regra 6 de forge/portao/ (o forge init copia o nucleo/ para forge/).
// Os 2 últimos testes do projeto anterior liam o script do projeto anterior que grava o .forge/ambiente-teste.json; aqui o detetor fica com os casos sintéticos e o pre-commit
// é o modelo (ver as notas nesses testes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
// valores falsos com o formato dos verdadeiros (senha alfanumérica de 24, MASTER_KEY Fernet de 44), montados por partes para não aparecerem inteiros no código
const SENHA = ['Zq', '7', 'FalsaSenhaDeTeste', '01'].join('');
const CHAVE = ['k', 'F4ls4-M4st3r_K3y', 'x'.repeat(26)].join('');

// destino no projeto instalado ← fonte no Forge
const COPIAS = [['.githooks/pre-commit', 'modelos/.githooks/pre-commit'], ['forge/hooks-git/segredos-no-commit.mjs', 'nucleo/hooks-git/segredos-no-commit.mjs'],
  ['forge/hooks-git/instalar-hooks.mjs', 'nucleo/hooks-git/instalar-hooks.mjs'], ['forge/portao/regras/segredos-de-teste.mjs', 'nucleo/portao/regras/segredos-de-teste.mjs'],
  ['forge/portao/git.mjs', 'nucleo/portao/git.mjs'], ['forge/portao/comandos.mjs', 'nucleo/portao/comandos.mjs']];

// um repositório com o que uma worktree de um projeto instalado traz: o hook, o verificador, o portão (que lê o .forge) e o instalador
function repo() {
  const d = mkdtempSync(join(tmpdir(), 'pre-commit-segredos-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  for (const [f, fonte] of COPIAS) {
    mkdirSync(dirname(join(d, f)), { recursive: true });
    copyFileSync(join(RAIZ, fonte), join(d, f));
  }
  mkdirSync(join(d, '.forge'));
  // com BOM, como o PowerShell o grava
  writeFileSync(join(d, '.forge', 'ambiente-teste.json'), '﻿' + JSON.stringify({ porta: 1, master_key: CHAVE, senha: SENHA, contentor: 'x' }));
  writeFileSync(join(d, '.gitignore'), '.forge/\n');
  const inst = spawnSync('node', [join(d, 'forge/hooks-git/instalar-hooks.mjs')], { cwd: d, encoding: 'utf8', windowsHide: true });
  assert.equal(inst.status, 0, inst.stderr);
  g('add', '.gitignore', '.githooks', 'forge');
  const base = g('commit', '-q', '-m', 'feat: base');
  assert.equal(base.status, 0, base.stderr);
  return { d, g, fim: () => rmSync(d, { recursive: true, force: true }) };
}
const commita = (g, ficheiros, msg = 'docs: evidência') => { g('add', ...ficheiros); return g('commit', '-q', '-m', msg); };
// P09 (critério 3): o oráculo «nunca imprime o valor» procura cada segredo sintético no stdout E no stderr (0 ocorrências)
const semValor = (r) => { const t = `${r.stdout ?? ''}${r.stderr ?? ''}`; for (const s of [SENHA, CHAVE]) assert.equal(t.split(s).length - 1, 0, 'a saída imprimiu o valor'); };
const barrado = (r) => { assert.notEqual(r.status, 0, 'o commit devia ser barrado'); assert.match(r.stderr, /pre-commit: segredo do ambiente de testes/); semValor(r); };

test('ponta a ponta: a senha num ficheiro em stage barra o commit, com ficheiro:linha e sem o valor; redigida passa', () => {
  const { d, g, fim } = repo();
  try {
    writeFileSync(join(d, 'evidencia.md'), `ok\nDATABASE_URL=postgresql://ads:${SENHA}@127.0.0.1:1/ads\n`);
    const r = commita(g, ['evidencia.md']);
    barrado(r);
    assert.match(r.stderr, /evidencia\.md:2\b/);
    writeFileSync(join(d, 'evidencia.md'), 'ok\nDATABASE_URL=postgresql://ads:<senha-de-teste>@127.0.0.1:1/ads\n');
    const ok = commita(g, ['evidencia.md']);
    assert.equal(ok.status, 0, ok.stderr);
  } finally { fim(); }
});

test('a MASTER_KEY também barra', () => {
  const { d, g, fim } = repo();
  try {
    writeFileSync(join(d, 'env.log'), `MASTER_KEY=${CHAVE}\n`);
    barrado(commita(g, ['env.log']));
  } finally { fim(); }
});

// o furo que o contrato nomeia: um ficheiro com BOM não pode passar. PowerShell grava UTF-8 com BOM (Set-Content -Encoding utf8) e UTF-16 com BOM (> e Out-File).
test('ficheiros com BOM: UTF-8, UTF-16 LE e UTF-16 BE com a senha são barrados', () => {
  const { d, g, fim } = repo();
  try {
    const texto = `linha 1\r\nDATABASE_URL=postgresql://ads:${SENHA}@127.0.0.1:1/ads\r\n`;
    const be = Buffer.from('﻿' + texto, 'utf16le').swap16();
    for (const [nome, bytes] of [['u8.log', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(texto)])],
      ['u16le.log', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(texto, 'utf16le')])], ['u16be.log', be]]) {
      writeFileSync(join(d, nome), bytes);
      const r = commita(g, [nome]);
      barrado(r);
      assert.match(r.stderr, new RegExp(`${nome.replace('.', '\\.')}:2\\b`));
      g('reset', '-q');
      rmSync(join(d, nome));
    }
  } finally { fim(); }
});

// achado da revisão: um byte NUL perdido num log não pode fazer o verificador ler o ficheiro só como UTF-16 e perder o valor
test('um ficheiro com bytes NUL e o valor em UTF-8 (ou em UTF-16 sem BOM) é barrado', () => {
  const { d, g, fim } = repo();
  try {
    writeFileSync(join(d, 'ruido.db'), Buffer.concat([Buffer.from([0, 0, 0]), Buffer.from(` pass=${SENHA}
`)]));
    barrado(commita(g, ['ruido.db']));
    g('reset', '-q'); rmSync(join(d, 'ruido.db'));
    writeFileSync(join(d, 'sem-bom.log'), Buffer.from(`x
${SENHA}
`, 'utf16le'));
    barrado(commita(g, ['sem-bom.log']));
  } finally { fim(); }
});

test('só conta o que está em stage: a senha só no disco não barra; a versão em stage é que vale', () => {
  const { d, g, fim } = repo();
  try {
    writeFileSync(join(d, 'a.md'), 'limpo\n');
    g('add', 'a.md');
    writeFileSync(join(d, 'a.md'), `sujo ${SENHA}\n`); // alteração por fazer stage
    const ok = g('commit', '-q', '-m', 'docs: a');
    assert.equal(ok.status, 0, ok.stderr);
  } finally { fim(); }
});

test('caminhos com espaços e acentos; apagar um ficheiro e valores curtos não barram', () => {
  const { d, g, fim } = repo();
  try {
    writeFileSync(join(d, 'ev idência.md'), `x ${SENHA}\n`);
    const r = commita(g, ['ev idência.md']);
    barrado(r);
    assert.match(r.stderr, /ev idência\.md:1\b/);
    g('reset', '-q'); rmSync(join(d, 'ev idência.md'));
    writeFileSync(join(d, '.forge', 'ambiente-teste.json'), JSON.stringify({ senha: 'curta', master_key: CHAVE }));
    writeFileSync(join(d, 'b.md'), 'a palavra curta aparece aqui\n');
    const ok = commita(g, ['b.md']);
    assert.equal(ok.status, 0, ok.stderr);
    rmSync(join(d, 'b.md'));
    g('add', '-A', 'b.md');
    const apaga = g('commit', '-q', '-m', 'chore: apaga b');
    assert.equal(apaga.status, 0, apaga.stderr);
  } finally { fim(); }
});

test('instalador: uma worktree nova já tem o hook ativo e barra', () => {
  const { d, g, fim } = repo();
  const w = join(d, '..', `${d.split(/[\\/]/).pop()}-wt`);
  try {
    assert.equal(g('config', '--get', 'core.hooksPath').stdout.trim(), '.githooks');
    const add = g('worktree', 'add', '-q', '-b', 'nova', w);
    assert.equal(add.status, 0, add.stderr);
    const gw = (...a) => spawnSync('git', ['-C', w, ...a], { encoding: 'utf8', windowsHide: true });
    assert.equal(gw('config', '--get', 'core.hooksPath').stdout.trim(), '.githooks');
    mkdirSync(join(w, '.forge'));
    writeFileSync(join(w, '.forge', 'ambiente-teste.json'), JSON.stringify({ senha: SENHA, master_key: CHAVE }));
    writeFileSync(join(w, 'e.md'), `${SENHA}\n`);
    barrado(commita(gw, ['e.md']));
  } finally { g('worktree', 'remove', '--force', w); fim(); rmSync(w, { recursive: true, force: true }); }
});

test('--rastreados: procura os valores nos ficheiros versionados de um prefixo (o grep do critério 3 sobre specs/**/evidencia/)', () => {
  const { d, g, fim } = repo();
  try {
    mkdirSync(join(d, 'specs', '001', 'evidencia'), { recursive: true });
    writeFileSync(join(d, 'specs', '001', 'evidencia', 'a.log'), 'limpo\n');
    assert.equal(commita(g, ['specs']).status, 0);
    const corre = () => spawnSync('node', [join(d, 'forge/hooks-git/segredos-no-commit.mjs'), '--rastreados', 'specs'], { cwd: d, encoding: 'utf8', windowsHide: true });
    assert.equal(corre().status, 0);
    // chega ao índice sem passar pelo hook (como um ficheiro de antes do hook): o --rastreados apanha-o
    writeFileSync(join(d, 'specs', '001', 'evidencia', 'b.log'), `${SENHA}\n`);
    g('add', 'specs');
    const r = corre();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /specs\/001\/evidencia\/b\.log:1\b/);
    semValor(r);
  } finally { fim(); }
});

// P09 (critério 3): sem node no PATH o hook não deixa passar em silêncio: sai com 1 e diz porquê (o commit fica barrado, mesmo com o segredo em stage).
// O PATH perde só as pastas que têm o node; o git chama-se pelo caminho absoluto (sem ele o spawn falhava com ENOENT e o «barrado» passava sem provar nada).
test('sem node no PATH, o pre-commit barra o commit com a mensagem e sem o valor', () => {
  const { d, g, fim } = repo();
  try {
    const pastas = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
    const temNode = (p) => ['node', 'node.exe'].some((n) => existsSync(join(p, n)));
    const gitExe = pastas.map((p) => ['git.exe', 'git'].map((n) => join(p, n)).find((f) => existsSync(f))).find(Boolean);
    assert.ok(gitExe, 'git não está no PATH');
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^path$/i.test(k)));
    env.PATH = pastas.filter((p) => !temNode(p)).join(delimiter);
    assert.ok(pastas.some(temNode), 'o teste precisa de saber onde está o node');
    writeFileSync(join(d, 'evidencia.md'), `x ${SENHA}\n`);
    g('add', 'evidencia.md');
    const r = spawnSync(gitExe, ['-C', d, 'commit', '-q', '-m', 'docs: sem node'], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.error, undefined, String(r.error));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /pre-commit: node .*PATH.*barrado/);
    semValor(r);
    assert.notEqual(g('rev-parse', '-q', '--verify', 'HEAD~1').status, 0, 'o commit entrou');
  } finally { fim(); }
});

// Critério 3 do projeto anterior: na origem, o script que grava o ambiente de testes só escreve o estado em .forge/ e nunca imprime a senha, a MASTER_KEY nem o URL
// com a senha. P09: no Forge esse script ainda não existe (é do perfil de stack: equivalente no P19/P21, ver o checkpoint do P09); o detetor fica, com os
// casos sintéticos do projeto anterior, para o script do perfil o usar. O nome da variável do projeto anterior passa a qualquer `*DATABASE_URL` (o conjunto do projeto anterior cabe nele).
const ESCREVE = /\b(Set-Content|Add-Content|Out-File|Tee-Object|New-Item\s+-ItemType\s+File|\[(?:System\.)?IO\.File\]::Write\w*)\b|\s>>?\s/;
const IMPRIME = /\b(Write-Output|Write-Host|Write-Verbose|Write-Information|Out-Host|echo)\b[^\n]*(\$estado\.(senha|master_key)|\$url\b|\$chave\b|\$senha\b|\$env:(MASTER_KEY|\w*DATABASE_URL|POSTGRES_PASSWORD))/i;
export function ofensas(ps1) {
  const o = [];
  ps1.split(/\r?\n/).forEach((l, i) => {
    const codigo = l.replace(/#.*$/, '');
    if (ESCREVE.test(codigo) && !/\$estadoF\b/.test(codigo)) o.push(`${i + 1}: escreve fora do .forge`);
    if (IMPRIME.test(codigo)) o.push(`${i + 1}: imprime um segredo`);
  });
  return o;
}
test('o detetor do script do ambiente de testes: só escreve o $estadoF (em .forge/), nunca imprime o segredo; apanha as formas conhecidas', () => {
  assert.deepEqual(ofensas('$estado | ConvertTo-Json | Set-Content -Encoding utf8 $estadoF\n'), []);
  assert.equal(ofensas('"$($estado.senha)" | Set-Content specs/x/evidencia/a.log').length, 1);
  assert.equal(ofensas('$url | Out-File evidencia.txt').length, 1);
  assert.equal(ofensas('Write-Output "url $url"').length, 1);
  assert.equal(ofensas('Write-Host $estado.master_key').length, 1);
  assert.equal(ofensas('docker compose up | Out-Host').length, 0);
  assert.equal(ofensas('& node x > evidencia.txt').length, 1);
  assert.equal(ofensas('Write-Host $env:TESTE_DATABASE_URL').length, 1);
});

// P09: «quem chama o instalador» é o forge init (critério 6 do P09, no teste da instalação no rascunho); aqui fica o modelo do pre-commit.
test('o modelo do pre-commit é LF e vem executável no índice', () => {
  assert.ok(!readFileSync(join(RAIZ, 'modelos/.githooks/pre-commit'), 'utf8').includes('\r'), 'CRLF num script sh parte o hook no Linux e no Git Bash');
  assert.match(spawnSync('git', ['-C', RAIZ, 'ls-files', '-s', 'modelos/.githooks/pre-commit'], { encoding: 'utf8', windowsHide: true }).stdout, /^100755 /);
});

// P09 (critério 4): o instalador escreve core.hooksPath só na configuração do repositório, nunca na global. A global é um ficheiro temporário
// (GIT_CONFIG_GLOBAL, passado ao próprio instalador e às leituras): os bytes dele e o `git config --global --get core.hooksPath` ficam iguais.
test('instalar-hooks: core.hooksPath=.githooks no repositório; a configuração global fica inalterada', () => {
  const d = mkdtempSync(join(tmpdir(), 'instalar-hooks-'));
  const glob = join(d, 'global.gitconfig');
  try {
    const repo = join(d, 'r');
    mkdirSync(repo);
    writeFileSync(glob, '[user]\n\tname = t\n');
    const env = { ...process.env, GIT_CONFIG_GLOBAL: glob };
    const git = (...a) => spawnSync('git', a, { encoding: 'utf8', env, windowsHide: true });
    assert.equal(git('-C', repo, 'init', '-q').status, 0);
    const antes = git('config', '--global', '--get', 'core.hooksPath'), bytes = readFileSync(glob);
    assert.equal(antes.status, 1, 'a global temporária não devia ter core.hooksPath');
    for (const args of [[], ['--raiz', repo]]) {
      const r = spawnSync('node', [join(RAIZ, 'nucleo/hooks-git/instalar-hooks.mjs'), ...args], { cwd: repo, encoding: 'utf8', env, windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(git('-C', repo, 'config', '--local', '--get', 'core.hooksPath').stdout.trim(), '.githooks');
      const depois = git('config', '--global', '--get', 'core.hooksPath');
      assert.deepEqual([depois.status, depois.stdout], [antes.status, antes.stdout]);
      assert.ok(readFileSync(glob).equals(bytes), 'o instalador mexeu na configuração global');
      git('-C', repo, 'config', '--local', '--unset', 'core.hooksPath');
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});
