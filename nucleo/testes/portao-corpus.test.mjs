// Oráculo do portão (porte de projeto-anterior, D-0108 do projeto anterior): corpus de comandos barrados e permitidos, a regra «cada bug vira uma checagem» contra commits
// reais do histórico e um push barrado ponta a ponta num repositório temporário.
import './ambiente-executor.mjs'; // #615: disco livre e vagas próprios, sempre
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avalia, decide } from '../portao/portao.mjs';
import { eGitPush } from '../portao/comandos.mjs';
import { eEscreveCheckpoint, eMergeEmLote, fixSemChecagem } from '../portao/regras/nucleo.mjs';
import { DADOS_DE_TESTE, instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

// P19b (ADR-0020): os comandos destrutivos da stack vêm do `portao_dados` do perfil; o corpus corre com o perfil de teste e dá o mesmo veredito.
const nomes = (c) => avalia({ tool_name: 'PowerShell', tool_input: { command: c }, cwd: tmpdir() }, { dados: DADOS_DE_TESTE }).map((x) => x.nome);
const eApagaVolume = (c) => nomes(c).includes('apagar-dados');
const eApagaRedes = (c) => nomes(c).includes('prune-redes');

const HOOK = fileURLToPath(new URL('../portao/portao-forge.mjs', import.meta.url));

test('apagar volumes é barrado (o down -v que apagou loja-pgdata em 2026-11-29); limpar o banco-teste sem volumes passa', () => {
  for (const c of [
    'docker compose -p loja-teste-cmp-main-p14 -f cmp-main-p14/docker-compose.yml --profile teste down -v',
    'docker compose down --volumes',
    'cd platform; docker compose -p x down -v --remove-orphans',
    'docker volume rm loja-pgdata',
    'docker.exe volume prune -f',
    'docker system prune -a --volumes',
    // os 4 furos validados pelo responsável (29/11): o binário antigo e o mesmo comando dentro de um interpretador
    'docker-compose -p x down -v',
    'cmd /c "docker compose -p x --profile teste down -v"',
    'powershell -NoProfile -Command "docker compose -p x down -v"',
    "bash -c 'docker compose -p x down --volumes'",
    // e a mesma classe nas outras regras e nas variações do embrulho
    'pwsh -c "docker volume rm loja-pgdata"',
    'cmd.exe /C docker compose down -v',
    "sh -c 'cd platform && docker compose -p x down -v'",
    'powershell -Command "bash -c \\"docker compose down -v\\""',
  ]) {
    assert.ok(eApagaVolume(c), c);
    assert.match(decide({ tool_name: 'PowerShell', tool_input: { command: c } }) ?? '', /não apague bancos nem volumes/, c);
  }
  for (const c of [
    'docker compose -p loja-teste-x -f docker-compose.yml --profile teste rm -s -f banco-teste',
    'docker compose -p loja-teste-x --profile teste down',
    'docker compose up -d --wait banco',
    'docker rm -f loja-teste-p13-2-08',
    'docker volume ls', 'docker volume inspect loja-pgdata',
    'Add-Content x.md "- nunca docker compose down -v"',
    'docker compose -p x logs -v',
    'cmd /c "docker compose -p x --profile teste rm -s -f banco-teste"',
    'powershell -NoProfile -Command "docker volume ls"',
    'echo "bash -c docker compose down -v"',
    'powershell -NoProfile -File forge/motor/suite-completa.ps1 -Continuar',
  ]) assert.ok(!eApagaVolume(c), c);
  // a mesma classe de embrulho nas outras regras
  assert.ok(eGitPush('powershell -NoProfile -Command "git push origin main"'));
});

// #prune (caso de origem, 30/11): o impl-457 correu `docker network prune -f`, que apaga as redes sem contentores de TODOS os projetos (também as de outros agentes). O certo é o limpar-testes.mjs.
test('docker network prune e docker system prune são barrados (também embrulhados), com a mensagem a apontar para o limpar-testes.mjs; ls, rm de uma rede loja-teste-* e texto passam', () => {
  for (const c of [
    'docker network prune', 'docker network prune -f', 'docker network prune --force', 'docker network prune -f --filter "until=24h"', 'docker network  prune -f',
    'docker system prune', 'docker system prune -f', 'docker system prune -af', 'docker system prune --all --force', 'docker system prune --filter until=24h',
    'docker.exe network prune -f', 'docker --context x network prune -f', 'docker -H tcp://127.0.0.1:2375 system prune -f',
    'cd platform; docker network prune -f', 'docker ps; docker network prune -f', '& docker network prune -f', 'docker compose -p x down && docker network prune -f',
    'cmd /c "docker network prune -f"', 'cmd.exe /C docker system prune -f', 'powershell -NoProfile -Command "docker network prune -f"', "pwsh -c 'docker system prune -af'",
    "bash -c 'docker network prune -f'", "sh -c 'cd platform && docker system prune --all'", 'powershell -Command "bash -c \\"docker network prune -f\\""',
  ]) {
    assert.ok(eApagaRedes(c), c);
    const m = decide({ tool_name: 'PowerShell', tool_input: { command: c } }) ?? '';
    assert.match(m, /não use `docker network prune` nem `docker system prune`/, c);
    assert.match(m, /limpar-testes\.mjs --slug <slug>.*--fechar <dir>/, c);
  }
  // o `system prune --volumes` continua a ser a regra dos volumes, que já o barrava
  assert.match(decide({ tool_name: 'Bash', tool_input: { command: 'docker system prune -a --volumes' } }) ?? '', /não apague bancos nem volumes.*limpar-testes.mjs --slug <slug>.*--fechar <dir>/);
  for (const c of [
    'docker network ls', 'docker network ls --filter name=loja-teste', 'docker network rm loja-teste-x_default', 'docker network inspect loja-teste-x_default',
    'docker network create x', 'docker system df', 'docker system info', 'docker image ls', 'docker ps -a', 'docker compose -p loja-teste-x down',
    'node forge/motor/limpar-testes.mjs --slug cmp-main', 'node forge/motor/limpar-testes.mjs --fechar ../projeto-wt/x',
    'echo "docker network prune -f"', 'Add-Content x.md "- docker system prune -f foi barrado"', 'git commit -m "fix: o docker network prune e o system prune barrados"',
    "Set-Content x.md @'\ndocker network prune -f\n'@", "cat > nota.md <<'EOF'\ndocker system prune -af\nEOF",
    'cmd /c "docker network ls"', 'powershell -NoProfile -Command "docker network rm loja-teste-x_default"', 'echo "bash -c docker network prune"',
  ]) {
    assert.ok(!eApagaRedes(c), c);
    assert.equal(decide({ tool_name: 'Bash', tool_input: { command: c } }), null, c);
  }
});

test('texto que só fala de docker run ou git push não é barrado (falso positivo de 2026-11-29)', () => {
  for (const c of [
    'Add-Content .checkpoints/x.md "- teste: docker run --rm postgres:17 --version foi barrado"',
    "Add-Content x.md '- docker run -d pgvector/pgvector:pg17 (barrado)'",
    'echo "docker run postgres"',
    "Set-Content x.md @'\ndocker run -d postgres\n'@",
    "cat > nota.md <<'EOF'\ndocker run -d postgres\ngit push\nEOF",
    'git commit -m "fix: o docker run de postgres e o git push barrados"',
  ]) {
    assert.equal(decide({ tool_name: 'Bash', tool_input: { command: c }, cwd: tmpdir() }), null, c); // o docker run de Postgres é do perfil (P19)
    assert.ok(!eGitPush(c), c);
  }
  // mas um comando a sério continua barrado, mesmo depois de texto entre aspas
  assert.ok(eGitPush('git commit -m "x" && git push'));
});

test('matar pelo nome e saltar os hooks do git são barrados (regras universais, 30/11); pelo PID passa; reset --hard e checkout -- . já não passam (emenda 6 do P07)', () => {
  for (const c of ['taskkill //F //IM git.exe', 'taskkill /IM node.exe /F', 'Stop-Process -Name python', 'Get-Process node | Stop-Process',
    'pkill node', 'cmd /c "taskkill /IM node.exe"', 'git commit --no-verify -m x', 'git commit -nm x', 'git config --unset core.hooksPath',
    'git -c core.hooksPath=/dev/null commit -m x']) {
    assert.match(decide({ tool_name: 'Bash', tool_input: { command: c } }) ?? '', /portão: não (?:mate|salte)/, c);
  }
  for (const c of ['taskkill /PID 4242 /T /F', 'Stop-Process -Id 4242', 'pkill -f "scripts/meu.mjs"', 
    'git config core.hooksPath .githooks', 'git config --get core.hooksPath', 'git config core.hooksPath', 'git config core.hooksPath; ls .githooks', 'git commit -m "o -n aqui"',
    'Add-Content x.md "- taskkill /IM node.exe foi barrado"']) {
    assert.equal(decide({ tool_name: 'Bash', tool_input: { command: c } }), null, c);
  }
});

// #448: `git merge` direto num ramo lote-* é barrado; o merge passa por forge/motor/merge-verificado.mjs
function repoNoRamo(ramo) {
  const d = mkdtempSync(join(tmpdir(), 'portao-merge-'));
  spawnSync('git', ['-C', d, 'init', '-q', '-b', ramo], { windowsHide: true });
  spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x'], { windowsHide: true });
  return d;
}
test('git merge direto num ramo lote-* é barrado (também embrulhado, com -C, cd e checkout); merge-verificado, outros ramos e texto passam', () => {
  const lote = repoNoRamo('lote-p13-x'), outro = repoNoRamo('proc-448'), solto = mkdtempSync(join(tmpdir(), 'portao-sem-git-'));
  try {
    const barra = (c, cwd) => decide({ tool_name: 'PowerShell', tool_input: { command: c }, cwd });
    for (const [c, cwd] of [
      ['git merge proc-448', lote], ['git merge --no-ff --no-edit origin/main', lote], ['git.exe merge x', lote], ['git merge', lote],
      [`git -C ${lote} merge x`, outro], [`git -c core.editor=true -C ${lote} merge x`, outro], [`cd ${lote}; git merge x`, outro], [`Set-Location ${lote}; git merge x`, outro],
      [`git -C ${outro} switch -c lote-8 e6c4950; git -C ${outro} merge --no-ff 104626e`, lote], // o fluxo do lote-sc (replay de 30/11): o checkout é noutro diretório
      [`git -C ${outro} switch lote-9 && git -C ${outro} merge x`, lote],
      ['git -C ' + outro + ' checkout main; git merge x', lote],
      ['git checkout lote-y && git merge z', outro], ['git switch lote-y; git merge z', outro], ['git checkout -b lote-novo; git merge z', outro],
      ['git fetch -q origin; git switch -q -C lote-p13-2 origin/lote-p13-2; git merge --ff-only origin/p13-2-10', outro], // o fluxo real do orquestrador até 30/11
      ['git pull', lote], ['git pull origin lote-p13-2', lote], ['git -C ' + lote + ' pull origin main', outro], ['cmd /c "git pull"', lote], ['git -C /nada -C ' + lote + ' merge x', outro],
      ['cmd /c "git merge x"', lote], ['powershell -NoProfile -Command "git merge x"', lote], ["bash -c 'git merge x'", lote], ['git add a; git commit -m x && git merge x', lote],
    ]) assert.match(barra(c, cwd) ?? '', /não use `git merge` direto num ramo `lote-\*`.*merge-verificado\.mjs.*origin\/main.*merge-verificado\.mjs origin\/main <lote> --aplicar/, c); // #460: a mensagem ensina a juntar primeiro a main
    for (const [c, cwd] of [
      ['node forge/motor/merge-verificado.mjs origin/main lote-p13-x --aplicar', lote], ['cmd /c "node forge/motor/merge-verificado.mjs origin/main lote-p13-x --aplicar"', outro], // #460: juntar a main passa pelo merge verificado
      ['node forge/motor/merge-verificado.mjs proc-448 lote-p13-x --aplicar', lote], ['node forge/motor/merge-verificado.mjs proc-448 lote-p13-x', outro],
      ['git merge --abort', lote], ['git merge --quit', lote], ['git merge-base a b', lote], ['git merge-tree a b', lote], ['git log --merges', lote], ['git status', lote],
      ['git commit -m "git merge x"', lote], ['echo "git merge x"', lote], ["Add-Content nota.md 'git merge x barrado'", lote],
      ['git pull --ff-only', lote], ['git pull --rebase origin main', lote], ['git pull', outro], ['git fetch', lote],
      // o checkout deste mesmo comando decide o ramo (o HEAD do cwd só muda depois do hook) e `checkout <ref> -- <ficheiro>` não o muda (achados do code-review)
      ['git checkout main; git merge x', lote], ['git switch proc-448 && git merge x', lote], ['git checkout lote-x -- f.txt; git merge y', outro], ['git checkout HEAD -- f.txt; git merge y', outro],
      ['git merge main', outro], ['git merge --no-ff lote-p13-x', outro], [`git -C ${outro} merge x`, lote], [`cd ${outro}; git merge x`, lote],
      ['git checkout lote-y; git checkout proc-448; git merge x', outro], ['git merge x', solto],
      // ramos que só nascem de um lote ou o apontam sem serem `lote-*` (replay de 30/11): a fix-lote-p13-1 e um HEAD solto em origin/lote-p13-1
      ['git checkout -b fix-lote-p13-1 origin/lote-p13-1; git merge --no-ff origin/p13-c4-01', outro], ['git checkout -q --detach origin/lote-p13-1; git merge --no-ff x', outro],
    ]) assert.equal(barra(c, cwd), null, c);
    // o ramo vem de um stub quando o teste não precisa do git
    assert.ok(eMergeEmLote('git merge x', '../x', () => 'lote-p14'));
    assert.ok(!eMergeEmLote('git merge x', '../x', () => 'main'));
  } finally { for (const d of [lote, outro, solto]) rmSync(d, { recursive: true, force: true }); }
});

test('git push é reconhecido em Bash e PowerShell; outros git não', () => {
  for (const c of ['git push', 'git push -u origin p14-d', 'git -C ../projeto-wt/p14-d push origin HEAD', 'git add a; git commit -m x; git push',
    // furo de 29/11 (achado ao replicar o portão noutro projeto): o caminho entre aspas sumia e o -C engolia o «push»
    'git -C "../projeto-wt/p 14" push', "git -C '../x' push origin HEAD"]) assert.ok(eGitPush(c), c);
  for (const c of ['git status', 'git pull', 'git log --oneline', 'git commit -m "push the button"']) assert.ok(!eGitPush(c), c);
});

const existe = (c) => c === 'backend/tests/critico/test_critico_fb03a_r0.py';
test('cada bug vira uma checagem: casos do histórico real', () => {
  // fb8ebb3: fix sem teste, mas a guarda que o apanhou já existia → passa só com a linha Checagem
  const fb8 = { assunto: 'fix(perfil): regras da Meta num modulo neutro (app/adapters/meta/regras.py)', ficheiros: ['backend/app/negocios/perfil.py', 'backend/app/adapters/meta/regras.py'], existe };
  assert.match(fixSemChecagem({ ...fb8, corpo: '' }), /não toca/);
  assert.equal(fixSemChecagem({ ...fb8, corpo: 'Checagem: backend/tests/critico/test_critico_fb03a_r0.py\n' }), null);
  assert.match(fixSemChecagem({ ...fb8, corpo: 'Checagem: tests/nao_existe.py\n' }), /não existe/);
  // um fix que traz o teste passa
  assert.equal(fixSemChecagem({ assunto: 'fix(ds05): teto 170', ficheiros: ['frontend/e2e/ds05.spec.ts'], corpo: '', existe }), null);
  // um fix de ambiente que acrescenta a checagem no preflight passa
  assert.equal(fixSemChecagem({ assunto: 'fix: E2E_DB', ficheiros: ['forge/motor/preflight-testes.mjs'], corpo: '', existe }), null);
  // um fix só de texto (.md) não é bug de código
  assert.equal(fixSemChecagem({ assunto: 'fix(docs): gralha', ficheiros: ['AGENTS.md', 'docs/agents/decisoes.md'], corpo: '', existe }), null);
  // o que não é fix nunca é barrado
  for (const assunto of ['feat(c6): perfis', 'merge: correção #367', 'docs(decisoes): D-0108', 'test: guarda']) assert.equal(fixSemChecagem({ assunto, ficheiros: ['a.py'], corpo: '', existe }), null);
});

test('outras ferramentas e comandos vazios passam', () => {
  assert.equal(decide({ tool_name: 'Read', tool_input: { file_path: 'x' } }), null);
  assert.equal(decide({ tool_name: 'Bash', tool_input: { command: 'ls' } }), null);
});

// #450: a hora do checkpoint do orquestrador vem de forge/continuidade/checkpoint.mjs; escrever à mão nele (4 horas erradas em 29–30/11) é barrado
const CKPT = '../projeto\\.checkpoints\\orquestrador-retoma.md';
test('escrever à mão no checkpoint do orquestrador é barrado (também embrulhado, com redirecionamento e Edit/Write); o script, leituras e outros ficheiros passam', () => {
  const barra = (c, ferramenta = 'PowerShell') => decide({ tool_name: ferramenta, tool_input: { command: c } });
  for (const c of [
    'Add-Content .checkpoints/orquestrador-retoma.md "- 08:20 x"',
    `Add-Content -Path ${CKPT} -Value "- 08:20 x"`,
    `Add-Content "${CKPT}" "- 08:20 x"`,
    `Add-Content -LiteralPath '${CKPT}' -Value 'x'`,
    'Set-Content .checkpoints/orquestrador-design-doop.md $novo',
    'ac .checkpoints/orquestrador-retoma.md "x"',
    'echo "- 08:20 x" >> .checkpoints/orquestrador-retoma.md',
    `echo x >> "${CKPT}"`,
    'echo x>>.checkpoints/orquestrador-retoma.md',
    '"- 08:20 x" | Add-Content .checkpoints/orquestrador-retoma.md',
    'Get-Content a.md | Out-File -Append .checkpoints/orquestrador-retoma.md',
    "cat >> .checkpoints/orquestrador-retoma.md <<'EOF'\n- 08:20 x\nEOF",
    "printf '- x\\n' | tee -a .checkpoints/orquestrador-retoma.md",
    "sed -i 's/08:20/08:17/' .checkpoints/orquestrador-retoma.md",
    'Clear-Content .checkpoints/orquestrador-retoma.md',
    `[System.IO.File]::AppendAllText('${CKPT}', "x")`,
    `[IO.File]::WriteAllText("${CKPT}", $t)`,
    'cd .checkpoints; Add-Content orquestrador-retoma.md "x"',
    'Add-Content "$dir\\orquestrador-retoma.md" "x"',
    'powershell -NoProfile -Command "Add-Content .checkpoints/orquestrador-retoma.md \'x\'"',
    'cmd /c "echo x >> .checkpoints\\orquestrador-retoma.md"',
    'bash -c "echo x >> .checkpoints/orquestrador-retoma.md"',
    'git status; Add-Content .checkpoints/orquestrador-retoma.md "x"',
    // o caminho numa variável do mesmo comando e o parâmetro com «:» (achados do code-review)
    '$f = ".checkpoints/orquestrador-retoma.md"; Add-Content $f "- x"',
    `$f='${CKPT}'\nAdd-Content -Path "$f" -Value x`,
    '$p = ".checkpoints/orquestrador-retoma.md"; "- x" >> $p',
    `$p = "${CKPT}"; [IO.File]::AppendAllText($p, "x")`,
    'Add-Content -Path:.checkpoints/orquestrador-retoma.md -Value x',
    'Set-Content .checkpoints/orquestrador-retoma.md (Get-Content a.md)',
  ]) {
    assert.ok(eEscreveCheckpoint(c), c);
    assert.match(barra(c) ?? '', /não escreva à mão no checkpoint do orquestrador.*forge\/continuidade\/checkpoint\.mjs/s, c);
  }
  for (const c of [
    'node forge/continuidade/checkpoint.mjs "batimento: impl-400 a fechar"',
    'node forge/continuidade/checkpoint.mjs "Add-Content .checkpoints/orquestrador-retoma.md foi barrado" --arquivo x.md',
    'node ../projeto/forge/continuidade/checkpoint.mjs "- x"; Get-Content .checkpoints/orquestrador-retoma.md -Tail 3',
    'Add-Content .checkpoints/desenvolvedor-450.md "x"', 'Set-Content .checkpoints/critico-ds-04.md $x', 'echo x >> .checkpoints/desenvolvedor-450.md',
    'Add-Content notas/propostas/2026-10-19--orquestrador--plano.md "x"', 'Add-Content docs/agents/orquestrador-notas.md "x"',
    'Add-Content notas.md "- o Add-Content .checkpoints/orquestrador-retoma.md foi barrado"', "echo 'x >> .checkpoints/orquestrador-retoma.md' > nota.txt",
    'Get-Content .checkpoints/orquestrador-retoma.md -Tail 20', 'Get-Content .checkpoints/orquestrador-retoma.md > $env:TEMP\\x.txt',
    'Select-String -Path .checkpoints/orquestrador-retoma.md -Pattern batimento', 'cat .checkpoints/orquestrador-retoma.md | grep batimento',
    'Copy-Item .checkpoints/orquestrador-retoma.md ../backup/o.md', 'sed -n 1,5p .checkpoints/orquestrador-retoma.md',
    'git add .checkpoints/orquestrador-retoma.md', 'Get-Item .checkpoints/orquestrador-retoma.md | Select-Object Length',
    "Set-Content x.md @'\nAdd-Content .checkpoints/orquestrador-retoma.md\n'@",
    // o checkpoint só é lido e o destino é outro ficheiro (achados do code-review)
    'Set-Content out.txt (Get-Content .checkpoints/orquestrador-retoma.md -Tail 5)', 'ac out.txt (gc .checkpoints/orquestrador-retoma.md)',
    '$f = ".checkpoints/orquestrador-retoma.md"; Get-Content $f -Tail 3; Add-Content outro.md "x"', '$f = "x.md"; Add-Content $f "- x"',
  ]) {
    assert.ok(!eEscreveCheckpoint(c), c);
    assert.equal(barra(c), null, c);
  }
  // as ferramentas Edit, Write e MultiEdit (o portão só as vê se o matcher do hook as incluir)
  for (const f of ['Edit', 'Write', 'MultiEdit']) {
    assert.match(decide({ tool_name: f, tool_input: { file_path: CKPT } }) ?? '', /forge\/continuidade\/checkpoint\.mjs/, f);
    assert.match(decide({ tool_name: f, tool_input: { file_path: '../projeto/.checkpoints/orquestrador-design-doop.md' } }) ?? '', /checkpoint\.mjs/, f);
    for (const ok of ['../projeto\\.checkpoints\\desenvolvedor-450.md', '../projeto/forge/continuidade/checkpoint.mjs', '../projeto/notas/propostas/2026-10-19--orquestrador--x.md']) {
      assert.equal(decide({ tool_name: f, tool_input: { file_path: ok } }), null, `${f} ${ok}`);
    }
  }
  assert.equal(decide({ tool_name: 'Read', tool_input: { file_path: CKPT } }), null);
});

test('ponta a ponta: o hook sai com 2 ao escrever à mão no checkpoint do orquestrador e com 0 no script', () => {
  const corre = (command) => spawnSync('node', [HOOK], { input: JSON.stringify({ tool_name: 'PowerShell', tool_input: { command }, cwd: tmpdir() }), encoding: 'utf8', windowsHide: true });
  let r = corre('Add-Content .checkpoints/orquestrador-retoma.md "- 08:20 x"');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /checkpoint\.mjs/);
  r = corre('node forge/continuidade/checkpoint.mjs "x"');
  assert.equal(r.status, 0, r.stderr);
});

test('ponta a ponta: o push de um fix sem checagem é barrado com exit 2; com a linha Checagem passa', () => {
  const d = mkdtempSync(join(tmpdir(), 'portao-'));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true });
  try {
    g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
    mkdirSync(join(d, 'backend', 'app'), { recursive: true });
    mkdirSync(join(d, 'backend', 'tests'), { recursive: true });
    writeFileSync(join(d, 'backend', 'tests', 'test_a.py'), '');
    writeFileSync(join(d, 'backend', 'app', 'a.py'), 'x = 1\n');
    g('add', '.'); g('commit', '-q', '-m', 'feat: base');
    writeFileSync(join(d, 'backend', 'app', 'a.py'), 'x = 2\n');
    g('commit', '-q', '-am', 'fix(a): x certo');
    const corre = () => spawnSync('node', [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: d }), encoding: 'utf8', windowsHide: true });
    let r = corre();
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /cada bug vira uma checagem/);
    g('commit', '-q', '--amend', '-m', 'fix(a): x certo', '-m', 'Checagem: backend/tests/test_a.py');
    r = corre();
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(d, { recursive: true, force: true }); }
});


// O corpus do kit (portao-global.test.mjs): as quatro regras universais, com os nomes da tabela do kit.
const barraKit = (regra, cmds) => { for (const c of cmds) assert.ok(nomes(c).includes(regra), `${c} → ${nomes(c)}`); };
const passaKit = (cmds) => { for (const c of cmds) assert.deepEqual(nomes(c), [], c); };
test('kit: apagar bancos e volumes', () => {
  barraKit('apagar-dados', ['docker compose down -v', 'docker-compose down --volumes', 'docker volume rm x', 'docker volume prune -f',
    'docker system prune -a --volumes', 'npx prisma migrate reset --force', 'prisma db push --accept-data-loss', 'pnpm db:reset',
    'cmd /c "docker volume rm x"', 'bash -c "docker compose -p t down -v"']);
  passaKit(['docker compose down', 'docker volume ls', 'docker rm -f x', 'npx prisma migrate deploy', 'pnpm db:push',
    'Add-Content x.md "- nunca docker compose down -v"']);
});
test('kit: matar pelo nome', () => {
  barraKit('matar-pelo-nome', ['taskkill /IM node.exe /F', 'taskkill //F //IM electron.exe', 'Stop-Process -Name node', 'Get-Process node | Stop-Process',
    'pkill node', 'killall python', 'powershell -Command "Stop-Process -Name ComfyUI"', '% { taskkill /IM x.exe }']);
  passaKit(['taskkill /PID 12 /T /F', 'Stop-Process -Id 12', 'Get-Process -Id 12 | Stop-Process', 'pkill -f "scripts/meu.mjs"', 'kill -9 12',
    'Get-Process node | Select-Object Id', 'tasklist']);
});
test('kit: saltar os hooks do git', () => {
  barraKit('git-sem-hooks', ['git commit --no-verify -m x', 'git commit -nm x', 'git -c core.hooksPath=/dev/null commit -m x', 'git config --unset core.hooksPath',
    'git config core.hooksPath ""', 'git config core.hooksPath /dev/null', 'git config --local --unset core.hooksPath']);
  passaKit(['git commit -m "x"', 'git config --get core.hooksPath', 'git config core.hooksPath', 'git config core.hooksPath; ls .githooks', 'git commit --amend --no-edit',
    'git config core.hooksPath .githooks', 'git -C "../Projeto X" config core.hooksPath .githooks']);
});
// P08 (critério 8): falhou 1 vez numa suíte completa no Windows carregado (orfas-flaky, 08/12) e não se reproduziu (0 em 10 corridas com a suíte em paralelo,
// d93de60); a mensagem leva agora o status, o sinal, o erro do spawn e o stderr, para a próxima falha dizer a causa.
const diag = (r) => JSON.stringify({ status: r.status, signal: r.signal, erro: r.error?.code ?? r.error?.message, stderr: r.stderr?.slice(0, 400) });
test('ponta a ponta (kit): 2 com mensagem, 0 permitido, 0 com JSON partido', () => {
  const corre = (input) => spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', windowsHide: true });
  let r = corre(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'Stop-Process -Name node' }, cwd: tmpdir() }));
  assert.equal(r.status, 2, diag(r)); assert.match(r.stderr, /portão: não mate/);
  r = corre(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: tmpdir() }));
  assert.equal(r.status, 0, diag(r));
  r = corre('{ partido');
  assert.equal(r.status, 0, diag(r));
});

// Emenda 6 do P07: o projeto anterior deixava passar `git reset --hard` e `git checkout -- .` (rotina nas worktrees de merge; teste «pelo PID e reset --hard passam»);
// o kit barra-os sem exceção (num projeto anterior apagavam trabalho de outros). O Forge barra-os, salvo numa worktree descartável do merge verificado.
test('deitar fora alterações é barrado (kit, também com -C e embrulhado); tirar do índice, restaurar um ficheiro e o stash passam', () => {
  const longe = () => false;
  const n = (c) => avalia({ tool_name: 'Bash', tool_input: { command: c }, cwd: tmpdir() }, { descartavel: longe, ramo: () => 'main' }).map((x) => x.nome);
  for (const c of ['git reset --hard', 'git reset --hard HEAD~1', 'git clean -fdx', 'git checkout -- .', 'git restore .', 'git -C "../x y" reset --hard',
    'git reset -q --hard origin/lote-p13-1', 'git -C x checkout -q -- .', 'cmd /c "git reset --hard"', "bash -c 'git clean -f'", 'git status; git restore --worktree --staged .',
  ]) assert.ok(n(c).includes('deitar-fora-trabalho'), c);
  for (const c of ['git reset -q', 'git reset HEAD~1', 'git restore --staged .', 'git restore a.txt', 'git checkout main', 'git clean -n', 'git stash push -m x',
    'git switch -C lote-x origin/lote-x', 'echo "git reset --hard"', 'git commit -m "git reset --hard proibido"']) assert.deepEqual(n(c), [], c);
});

// #1: a crase dentro de aspas duplas. No ASPAS (as duas shells misturadas) a crase escapa a aspa que fecha e o texto engole o comando do meio; as regras
// leem o comando também como o bash e como o PowerShell e barram se barrarem numa leitura. Argumentos com aspas literais leem-se sem elas; o que não
// se resolve (expansão, crase, aspa por fechar) barra. Corpus por regra, nas duas ferramentas; os inofensivos com crase continuam a passar.
test('#1: crase dentro de aspas duplas não esconde o deitar fora, o merge em lote nem o push; argumentos com aspas literais leem-se sem elas', () => {
  const lote = repoNoRamo('lote-p13-x'), outro = repoNoRamo('proc-448');
  try {
    const regras = (tool, c, cwd, extra = {}) => avalia({ tool_name: tool, tool_input: { command: c }, cwd }, extra).map((x) => x.nome);
    const CASOS = [
      // [comando, cwd, regra que barra (null: passa)]
      ['echo "`date`" && git reset --hard && echo "x"', outro, 'deitar-fora-trabalho'],
      ['cd "`pwd`" && git reset --hard "x"', outro, 'deitar-fora-trabalho'],
      ['git log --format="`x`" && git clean -fd && echo "y"', outro, 'deitar-fora-trabalho'],
      ['git checkout -- "."', outro, 'deitar-fora-trabalho'],
      ['git reset "--hard"', outro, 'deitar-fora-trabalho'],
      ["git restore '.'", outro, 'deitar-fora-trabalho'],
      ['echo "`date`" && git merge main && echo "x"', lote, 'merge-em-lote'],
      ['git checkout "lote-y" && git merge z', outro, 'merge-em-lote'],
      ['git checkout "`git branch --show-current`" && git merge z', outro, 'merge-em-lote'],
      ['git switch "$B" && git merge z', outro, 'merge-em-lote'],
      ['cd "$X" && git merge z', outro, 'merge-em-lote'],
      ['cd "`pwd`" && git merge z', outro, 'merge-em-lote'],
      // o caminho literal entre aspas lê-se sem elas: o ramo é o do diretório para onde o `cd` vai (antes lia-se o do cwd); no deitar fora, não (ver A3 abaixo)
      [`cd "${lote}" && git merge z`, outro, 'merge-em-lote'],
      [`cd "${outro}" && git merge z`, lote, null],
      ['git commit -m "fix `x`" && git status', outro, null],
      ['echo "`date`" && git log --oneline', lote, null],
      ['git checkout "proc-448" && git merge z', outro, null],
      ['git commit -m "a `"git reset --hard`" b"', outro, null],
      ['git checkout -- "a.txt"', outro, null],
    ];
    for (const tool of ['Bash', 'PowerShell']) for (const [c, cwd, regra] of CASOS) {
      const fora = regras(tool, c, cwd, { descartavel: () => false });
      if (regra) assert.ok(fora.includes(regra), `${tool}: ${c} → ${JSON.stringify(fora)}`);
      else assert.deepEqual(fora.filter((n) => ['deitar-fora-trabalho', 'merge-em-lote'].includes(n)), [], `${tool}: ${c}`);
    }
    assert.match(decide({ tool_name: 'Bash', tool_input: { command: 'cd "`pwd`" && git merge z' }, cwd: outro }) ?? '', /entre aspas com expansão, crase ou aspa por fechar não se resolve .*escreva-o literal/);
    for (const c of ['echo "`date`" && git push origin main && echo "x"', 'git log --format="`x`" && git push']) assert.ok(eGitPush(c), c);
    // a mesma classe na regra do checkpoint: a escrita do meio não se esconde
    for (const c of ['echo "`date`" && Add-Content .checkpoints/orquestrador.md "x"', 'echo "`date`" > .checkpoints/orquestrador.md && echo "y"']) assert.ok(eEscreveCheckpoint(c), c);
    assert.ok(!eEscreveCheckpoint('echo "`date`" && Get-Content .checkpoints/orquestrador.md'));
  } finally { for (const d of [lote, outro]) rmSync(d, { recursive: true, force: true }); }
});

// O oráculo da exceção: uma worktree real em <tmpdir>/mv-XXXXXX (a forma do merge verificado do projeto anterior) contra o checkout principal, um clone em mv-*
// (não é worktree), uma pasta mv-* com nome comprido, uma subpasta da descartável e o cwd, o cd e o -C a apontar para cada uma.
test('deitar fora passa só dentro da worktree descartável do merge verificado (cwd, cd e -C); o checkout principal e os parecidos continuam barrados', () => {
  const principal = repoNoRamo('main');
  const mv = mkdtempSync(join(tmpdir(), 'mv-'));
  rmSync(mv, { recursive: true, force: true });
  spawnSync('git', ['-C', principal, 'worktree', 'add', '--detach', '-q', mv, 'HEAD'], { windowsHide: true });
  const clone = mkdtempSync(join(tmpdir(), 'mv-'));
  spawnSync('git', ['clone', '-q', principal, clone], { windowsHide: true });
  const comprido = mkdtempSync(join(tmpdir(), 'mv-a-')), sub = join(mv, 'sub');
  mkdirSync(sub);
  try {
    const barra = (c, cwd) => avalia({ tool_name: 'Bash', tool_input: { command: c }, cwd }).some((x) => x.nome === 'deitar-fora-trabalho');
    for (const [c, cwd] of [['git reset --hard', mv], ['git clean -fd', sub], [`cd ${mv}; git reset --hard`, principal], [`git -C ${mv} checkout -- .`, principal],
      [`git -C ${mv} reset -q --hard HEAD`, tmpdir()]]) assert.equal(barra(c, cwd), false, `${c} @ ${cwd}`);
    for (const [c, cwd] of [['git reset --hard', principal], ['git reset --hard', clone], ['git reset --hard', comprido], ['git reset --hard', tmpdir()],
      [`cd ${principal}; git reset --hard`, mv], [`git -C ${principal} reset --hard`, mv], [`git -C "${mv}" reset --hard`, principal], [`git -C "${principal}" reset --hard`, mv], [`cd "${principal}"; git reset --hard`, mv]]) assert.equal(barra(c, cwd), true, `${c} @ ${cwd}`);
  } finally {
    spawnSync('git', ['-C', principal, 'worktree', 'remove', mv], { windowsHide: true });
    for (const d of [principal, mv, clone, comprido]) rmSync(d, { recursive: true, force: true });
  }
});

// P08-ajustes, A3: nas regras do push (floor-guard, achados, fasquias-dos-lotes, fix-sem-checagem) um `-C`/`cd` com um caminho LITERAL entre aspas
// resolve-se. Antes o caminho entre aspas ficava `_` e o push lia o cwd: `git -C "<repo com um commit mau>" push` corrido de fora de um repositório
// passava. Um caminho entre aspas com expansão não se resolve: barra e pede o caminho literal. Desde o #1 o merge em lote também resolve o caminho literal
// entre aspas (lê o ramo do diretório certo); o deitar fora não (d58a457, mantido pelo orquestrador a 09/12): é destrutivo e a única exceção que tem é a
// worktree descartável, por isso um diretório com aspas continua a barrar. A assimetria é deliberada: a regra destrutiva fica a mais estrita.
const SALTO = 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n';
// um repositório na pasta `nome` (a base na origin/main); `mau`: um fix sem teste, um teste saltado e um ramo lote-x sem achados.md
function repoDoPush(t, mau, nome) {
  const pai = mkdtempSync(join(tmpdir(), 'portao-aspas-')), d = join(pai, nome);
  t.after(() => rmSync(pai, { recursive: true, force: true }));
  mkdirSync(join(d, 'tests'), { recursive: true }); mkdirSync(join(d, 'app'));
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
  g('init', '-q', '-b', 'main');
  instalaPerfilDeTeste(d); // P19b: os marcadores de stack vêm do perfil de teste
  writeFileSync(join(d, 'tests', 'test_a.py'), 'def test_a():\n    assert 1\n'); writeFileSync(join(d, 'app', 'a.py'), 'x = 1\n');
  g('add', '.'); g('commit', '-q', '-m', 'feat: base'); g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(join(d, 'app', 'a.py'), 'x = 2\n'); g('commit', '-q', '-am', mau ? 'fix(a): x certo' : 'feat(a): x = 2');
  if (mau) { writeFileSync(join(d, 'tests', 'test_a.py'), SALTO); g('commit', '-q', '-am', 'test(a): salta o teste'); g('branch', 'lote-x'); }
  return d;
}
const regrasDoPush = (command, cwd) => avalia({ tool_name: 'Bash', tool_input: { command }, cwd }, { raiz: tmpdir(), issues: () => new Set() }).map((x) => x.nome).sort();

test('A3: -C e cd com um caminho literal entre aspas (simples, duplas, com espaços) dão no push o mesmo veredito que a forma sem aspas', (t) => {
  for (const [mau, esperado] of [[true, ['achados', 'fasquias-dos-lotes', 'fix-sem-checagem', 'floor-guard']], [false, []]]) {
    for (const nome of ['repo com espacos', 'repo-sem-espacos', 'repo~1 com til']) {
      const d = repoDoPush(t, mau, nome), fora = tmpdir();
      const ref = regrasDoPush('git push origin HEAD:main', d);
      assert.deepEqual(ref, esperado, `${nome}: a referência (o push corrido no próprio repositório)`);
      assert.deepEqual(regrasDoPush('git push', d), ref, `${nome}: git push solto no ramo main`);
      const formas = [`git -C "${d}" push origin HEAD:main`, `git -C '${d}' push origin HEAD:main`, `git -C "${d}" push`, `cd "${d}"; git push origin HEAD:main`,
        `cd '${d}' && git push`, `Set-Location -LiteralPath "${d}"; git push origin HEAD:main`, `bash -c 'git -C "${d}" push origin HEAD:main'`,
        `cd "$x"; git -C "${d}" push origin HEAD:main`, `cd "$x"; cd "${d}"; git push origin HEAD:main`]; // um absoluto depois de um incerto volta a saber onde corre
      if (!d.includes(' ')) formas.push(`git -C ${d} push origin HEAD:main`, `cd ${d}; git push`); // o par sem aspas só existe sem espaços
      for (const c of formas) assert.deepEqual(regrasDoPush(c, fora), ref, `${c} @ ${fora}`);
    }
  }
});

test('A3: um caminho entre aspas com expansão no push barra e pede o caminho literal; sem push não muda nada', (t) => {
  const d = repoDoPush(t, false, 'limpo');
  for (const c of ['git -C "$HOME/x" push', "git -C '$HOME' push", "git -C '`pwd`' push", 'git -C "x`ty" push', 'git -C "%USERPROFILE%\\x" push', 'git -C "$(git rev-parse --show-toplevel)" push',
    'git -C "~/x" push', "git -C '~' push", 'git -C "pasta\\*" push', 'git -C "x?" push', 'git -C "x[1]" push', 'cd "$env:USERPROFILE"; git push origin HEAD:main',
    'cd "$d" && git status && git push', `cd "${d}"; git -C "$sub" push`,
    'cd $REPO; git push', 'git -C $REPO/x push', 'git -C ~/x push', 'Set-Location $env:USERPROFILE; git push origin HEAD:main', 'cd "$x"; git -C sub push']) { // sem aspas também: o cwd não é onde corre
    const fora = avalia({ tool_name: 'Bash', tool_input: { command: c }, cwd: d }, { raiz: tmpdir(), issues: () => new Set() });
    assert.deepEqual(fora.map((x) => x.nome), ['floor-guard'], `${c}: ${JSON.stringify(fora)}`);
    assert.match(fora[0].msg, /entre aspas com expansão .*escreva-o literal/, c);
  }
  for (const c of ['cd "$HOME"; git status', 'git commit -m "fix $x" && git push', 'git push origin "HEAD:main"', `cd "${d}"; git -C "." push`]) assert.deepEqual(regrasDoPush(c, d), [], c);
});

// P08-ajustes, A3b (impl. #4 em 79779f5): um caminho em parte entre aspas falhava aberto: `cd "$X"/sub; git push` lia o cwd e `git -C "a b"/repo push`
// nem se via como push (o texto entre aspas ficava um argumento à parte). Todo o argumento do push (diretório, remoto, refspec) com aspas literais,
// inteiras ou em parte, lê-se como a forma sem aspas; com expansão na parte entre aspas barra e pede a forma literal.
test('A3b: caminho em parte entre aspas no push (-C e cd) dá o mesmo veredito que a forma sem aspas', (t) => {
  for (const [mau, esperado] of [[true, ['achados', 'fasquias-dos-lotes', 'fix-sem-checagem', 'floor-guard']], [false, []]]) {
    const d = repoDoPush(t, mau, join('a b', 'repo')), pai = join(d, '..'), fora = tmpdir();
    assert.deepEqual(regrasDoPush('git push origin HEAD:main', d), esperado, 'a referência');
    for (const c of [`git -C "${pai}"/repo push origin HEAD:main`, `git -C '${pai}'/"repo" push`, `cd "${pai}"/repo; git push origin HEAD:main`,
      `cd '${pai}'/repo && git push`, `git -C "${pai}"/repo push "origin" "HEAD:main"`]) assert.deepEqual(regrasDoPush(c, fora), esperado, `${c} @ ${fora}`);
  }
});

test('A3b: a parte entre aspas com expansão no diretório, no remoto ou no refspec do push barra e pede a forma literal; sem expansão passa', (t) => {
  const d = repoDoPush(t, false, 'limpo');
  for (const c of ['cd "$X"/sub && git push', 'cd "$X"/sub; git push origin HEAD:main', 'git -C "$X"/repo push', "git -C '~'/repo push", 'git push origin "$B:main"',
    'git push origin "HEAD:$P"', 'git push "$R" main', 'git push origin "$(git branch --show-current)":main',
    // crase dentro de aspas duplas: no ASPAS (partilhado) é o escape do PowerShell e a string não fecha; as aspas que sobram no push contam como expansão
    'git push origin "`git branch --show-current`":main', 'git -C "`pwd`" push', 'cd "`git rev-parse --show-toplevel`" && git push']) {
    const fora = avalia({ tool_name: 'Bash', tool_input: { command: c }, cwd: d }, { raiz: tmpdir(), issues: () => new Set() });
    assert.deepEqual(fora.map((x) => x.nome), ['floor-guard'], `${c}: ${JSON.stringify(fora)}`);
    assert.match(fora[0].msg, /entre aspas com expansão .*escreva-o literal/, c);
  }
  for (const c of ['git push "origin" "HEAD:main"', "git push 'origin' main", 'git push origin "main"', 'git push -o "ci.skip $x" origin main', 'git push origin main 2> "$LOG"',
    'git push origin main > "$env:TEMP\\log.txt"']) assert.deepEqual(regrasDoPush(c, d), [], c);
});
