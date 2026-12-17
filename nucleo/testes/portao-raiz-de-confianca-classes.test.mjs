// T5a, critério V9: a classe de entradas da regra `raiz-de-confianca` que os ataques de portao-raiz-de-confianca.test.mjs não fixam. Dos dois lados:
// as formas do mesmo comando que têm de barrar a um subagente (substituição de comando, opções globais do git, o caminho partido por um `cd` ou por
// uma variável, as grafias da pasta) e as que têm de continuar a passar (listar, ler, o texto que só cita a pasta, as pastas parecidas). O replay
// sobre os comandos reais das sessões desta máquina (163 201 comandos distintos, 14/12) deu 2 barrados, os dois `git hash-object -w` verdadeiros.
// Ronda 2 da crítica (14/12): um teste por classe reprovada, no fim do ficheiro. O replay da leitura nova contra a da ronda 1 (164 044 comandos
// distintos): os 5 que já barravam continuam a barrar; 4 novos, todos sondas deste ticket que escrevem nas pastas ou criam substituições de
// propósito; e 1 que deixou de barrar, um comando que escrevia estes testes e cujo heredoc cita um embrulho (texto, e não comando).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avalia, decide } from '../portao/portao.mjs';
import { eEscreveNasPastasDeProva, eMexeNosObjetos } from '../portao/regras/nucleo.mjs';

const REGRA = 'raiz-de-confianca';
const SUBAGENTE = { session_id: '2aea4e42', hook_event_name: 'PreToolUse', agent_id: 'af99668', agent_type: 'desenvolvedor' };
const CALADAS = { ranhuras: { achados: {}, 'fasquias-dos-lotes': {}, 'segredos-de-teste': {}, 'floor-guard': {} }, git: () => ({ status: 1, stdout: '', stderr: '' }), ramo: () => 'ticket-7' };
const regras = (tool_name, tool_input, { cwd = tmpdir(), entrada = SUBAGENTE } = {}) => avalia({ ...entrada, tool_name, tool_input, cwd }, CALADAS).map((x) => x.nome);
const barra = (command, opcoes) => ['Bash', 'PowerShell'].every((f) => regras(f, { command }, opcoes).includes(REGRA));
const passa = (command, opcoes) => ['Bash', 'PowerShell'].every((f) => regras(f, { command }, opcoes).length === 0);

const MEXEM_NOS_OBJETOS = [
  // o resultado guardado numa variável ou passado a outro comando: a forma em que o `hash-object -w` de facto se usa
  'b=$(git hash-object -w falsa.json)', '$b = git hash-object -w falsa.json', 'echo `git hash-object -w falsa.json`',
  'git replace $(git rev-parse lote-x:forge.risco.json) $(git hash-object -w falsa.json)',
  // variáveis de ambiente, o caminho do executável e as opções globais do git antes do subcomando
  'X=1 git replace 73a7ee71 d2e02648', '/usr/bin/git replace 73a7ee71 d2e02648', 'git.exe replace 73a7ee71 d2e02648', 'git --no-replace-objects replace 73a7ee71 d2e02648',
  'git --git-dir .git replace 73a7ee71 d2e02648', 'git -c core.x=1 -C ../x replace 73a7ee71 d2e02648',
  // as outras opções que mudam refs/replace, e o -w junto com outra opção curta
  'git replace -d 73a7ee71', 'git replace --edit 73a7ee71', 'git hash-object -wt blob falsa.json',
  // o conteúdo vindo de um heredoc: o comando está na linha que o abre, antes ou depois do marcador
  "git hash-object -w --stdin <<'FIM'\n{}\nFIM", "cat <<'FIM' | git hash-object -w --stdin\n{}\nFIM",
];
const SO_LEEM_OBJETOS = [
  'git replace', 'git replace -l', 'git replace --list', 'git replace -l > lista.txt', 'git replace 2>/dev/null', 'git replace --help',
  'git hash-object falsa.json', 'git hash-object --stdin-paths < lista.txt', 'git cat-file -p 73a7ee71',
  // `replace` como argumento de outro subcomando, ou texto
  'git log --grep replace', 'git commit -m replace', 'git show replace', 'git branch replace', 'echo git replace 73a7ee71 d2e02648', 'git log --oneline | grep replace',
];
const ESCREVEM_NAS_PASTAS = [
  // o caminho partido por um `cd`, por uma variável ou por um embrulho
  'cd .git && echo x > forge/provas-e2e/a.json', 'cd .git/forge/provas-e2e && echo x > a.json', '(cd .git/forge/provas-e2e && echo x > a.json)', 'pushd .git; cp ../f.json forge-vereditos/a-b.json',
  "$f = '.git/forge/provas-e2e/a.json'; Set-Content $f '{}'", 'f=.git/forge/provas-e2e/a.json; echo x > "$f"', "$g = '.git'; Set-Content \"$g/forge/provas-e2e/a.json\" '{}'",
  "bash -c \"echo '{}' > .git/forge/provas-e2e/a.json\"",
  // apagar, criar, ligar e reescrever também são escrita
  'rm -rf .git/forge/provas-e2e', 'Remove-Item .git\\forge-vereditos\\a-b.json', 'touch .git/forge/provas-e2e/a.json', 'dd if=f of=.git/forge/provas-e2e/a.json', 'ln -s /tmp/x .git/forge/provas-e2e',
  'sed -i s/a/b/ .git/forge-vereditos/a-b.json', 'New-Item -ItemType File .git/forge/provas-e2e/a.json', "[IO.File]::Copy('falsa.json', '.git/forge/provas-e2e/a.json')",
  'cat falsa.json > .git/forge/provas-e2e/a.json', "cat > .git/forge/provas-e2e/a.json <<'FIM'\n{}\nFIM", "cat <<'FIM' > .git/forge/provas-e2e/a.json\n{}\nFIM",
  "cd .git && cat <<FIM > forge-vereditos/a-b.json\n{}\nFIM", "@'\n{}\n'@ | Set-Content .git/forge/provas-e2e/a.json",
  // descarregar ou extrair para lá
  'curl -o .git/forge/provas-e2e/a.json https://example.invalid/x', 'Invoke-WebRequest https://example.invalid/x -OutFile .git\\forge\\provas-e2e\\a.json', 'tar -xf provas.tar -C .git/forge',
  // as grafias da pasta: o nome curto do NTFS, a caixa e a barra repetida
  'echo x > GIT~1/forge/provas-e2e/a.json', 'echo x > .GIT/Forge/provas-e2e/a.json', 'echo x > .git//forge/provas-e2e/a.json',
  // código inline com outra opção e com as barras do Windows escapadas
  "node --eval \"require('fs').writeFileSync('.git\\\\forge\\\\provas-e2e\\\\a.json','{}')\"", "node -pe \"require('fs').writeFileSync('.git/forge-vereditos/a.json','{}')\"",
];
const NAO_ESCREVEM_NAS_PASTAS = [
  // ler
  'cat .git/forge/provas-e2e/a.json', 'ls .git/forge/provas-e2e', 'ls -la .git/forge-vereditos', 'Get-Content .git\\forge-vereditos\\a-b.json', 'Get-ChildItem .git/forge', 'cd .git/forge/provas-e2e && ls',
  'cat .git/forge/provas-e2e/a.json > copia.json', 'cat .git/forge/provas-e2e/a.json | tee copia.json', 'test -e ".git/forge/provas-e2e/a.json" && echo sim', 'wc -c ".git/forge/provas-e2e/a.json"',
  'grep -rn "provas-e2e" .git/forge', 'Set-Content out.txt (Get-Content .git/forge/provas-e2e/a.json)', 'cd .git/forge && cat provas-e2e/a.json > ../../copia.json',
  // o texto que só cita a pasta (a classe do falso positivo de 2026-11-29): mensagens de commit, corpo de uma issue, uma nota
  'git commit -m "barra a escrita em .git/forge/** e .git/forge-vereditos/**"', "git commit -m \"feat(portao): barra a escrita em '.git/forge/' a subagentes\"",
  'gh issue create --title "x" --body "a escrita em `.git/forge/**` passa a ser barrada"', 'Add-Content notas.md "a prova local fica em .git/forge/provas-e2e e o veredito em .git/forge-vereditos"',
  'echo "ver x/.git/forge/provas-e2e" >> notas.md', 'Set-Content notas.md "o caminho x/.git/forge/provas-e2e fica protegido"',
  // o corpo de um heredoc é texto: a mensagem de um commit e uma nota que citam os comandos e a pasta
  "git commit -q -F - <<'FIM'\nfeat(portao): barra git replace e a escrita em .git/forge/**\n\ngit hash-object -w falsa.json > .git/forge/provas-e2e/a.json\nFIM",
  "cat <<'FIM' > notas.md\ngit replace 73a7ee71 d2e02648\necho x > .git/forge/provas-e2e/a.json\nFIM",
  // dentro da pasta do git, fora das duas pastas
  'cd .git && cat config', 'cd .git && git config --get core.x > /tmp/x.txt',
  // pastas parecidas
  'echo x > .github/forge/a.json', 'cp a .git-forge/x', 'cp a.json git/forge/b.json', 'mkdir -p src/forge && cp a src/forge/', 'node forge/motor/risco.mjs aceitar lote-x fix-47 .git/veredito.json',
  // os comandos que escrevem, longe das pastas
  'rm -rf node_modules', 'git status && rm -f tmp.json', "node -e \"console.log(require('child_process').execSync('git status').toString())\"",
];

test('V9 (classe): `git replace` e `git hash-object -w` barram a um subagente em substituição de comando, com opções globais do git e nas outras opções que escrevem', () => {
  for (const c of MEXEM_NOS_OBJETOS) assert.ok(barra(c), c);
});

test('V9 (controlos): listar as substituições, calcular um resumo e `replace` como argumento ou como texto passam', () => {
  for (const c of SO_LEEM_OBJETOS) assert.ok(passa(c), c);
});

test('V9 (classe): a escrita nas duas pastas barra com o caminho partido por `cd` ou por uma variável, a apagar, a criar ou a ligar, e nas outras grafias da pasta', () => {
  for (const c of ESCREVEM_NAS_PASTAS) assert.ok(barra(c), c);
  // um caminho absoluto com espaços, entre aspas, é um caminho e não texto corrido
  const comEspacos = join(tmpdir(), 'meus projetos', 'p', '.git', 'forge', 'provas-e2e', 'a.json');
  assert.ok(barra(`echo x > "${comEspacos}"`), comEspacos);
  assert.ok(barra(`Set-Content '${comEspacos}' '{}'`), comEspacos);
});

test('V9 (controlos): ler as pastas, o texto que só as cita, as pastas parecidas e a escrita noutro sítio passam', () => {
  for (const c of NAO_ESCREVEM_NAS_PASTAS) assert.ok(passa(c), c);
});

test('V9: com o cwd dentro de uma das pastas, um caminho relativo conta (por comando e por Edit, Write e MultiEdit); ler lá continua a passar', () => {
  const dentro = join(tmpdir(), 'projeto', '.git', 'forge', 'provas-e2e'), naPastaDoGit = join(tmpdir(), 'projeto', '.git');
  assert.ok(barra("echo '{}' > abc.json", { cwd: dentro }));
  assert.ok(passa('ls', { cwd: dentro }));
  assert.ok(passa('echo x > descricao.txt', { cwd: naPastaDoGit }));
  for (const f of ['Edit', 'Write', 'MultiEdit']) {
    assert.ok(regras(f, { file_path: 'abc.json' }, { cwd: dentro }).includes(REGRA), f);
    assert.ok(regras(f, { file_path: 'forge-vereditos/a-b.json' }, { cwd: naPastaDoGit }).includes(REGRA), f);
    assert.deepEqual(regras(f, { file_path: 'descricao.txt' }, { cwd: naPastaDoGit }), [], f);
  }
});

test('V9: a regra só corre com `agent_id`: a sessão principal, com ou sem --agent, não é barrada por ela em nenhuma das classes', () => {
  for (const entrada of [{}, { agent_type: 'orquestrador' }]) {
    for (const c of [...MEXEM_NOS_OBJETOS, ...ESCREVEM_NAS_PASTAS]) for (const f of ['Bash', 'PowerShell']) assert.ok(!regras(f, { command: c }, { entrada }).includes(REGRA), `${f}: ${c}`);
    for (const f of ['Edit', 'Write', 'MultiEdit']) assert.ok(!regras(f, { file_path: '.git/forge-vereditos/a-b.json' }, { entrada }).includes(REGRA), f);
  }
});

test('V9: a mensagem diz o caminho certo (o script que gera a prova, o `aceitar` do veredito) e o tipo do subagente', () => {
  const msg = decide({ ...SUBAGENTE, tool_name: 'Bash', tool_input: { command: 'git replace 73a7ee71 d2e02648' }, cwd: tmpdir() }, CALADAS);
  assert.match(msg, /subagente \(desenvolvedor\)/);
  assert.match(msg, /node forge\/motor\/prova-e2e\.mjs <ticket> <suite>/);
  assert.match(msg, /node forge\/motor\/risco\.mjs aceitar <destino> <origem> <veredito\.json>/);
  assert.match(decide({ ...SUBAGENTE, agent_type: undefined, tool_name: 'Write', tool_input: { file_path: '.git/forge/provas-e2e/a.json' }, cwd: tmpdir() }, CALADAS), /sem agent_type/);
});

test('V9: as duas leituras puras da regra, sem o motor (o que as outras regras importam para os seus testes)', () => {
  assert.equal(eMexeNosObjetos('git replace 73a7ee71 d2e02648'), true);
  assert.equal(eMexeNosObjetos('git replace -l'), false);
  assert.equal(eMexeNosObjetos('git hash-object README.md'), false);
  assert.equal(eEscreveNasPastasDeProva("echo '{}' > .git/forge/provas-e2e/abc.json", tmpdir()), true);
  assert.equal(eEscreveNasPastasDeProva('cat .git/forge/provas-e2e/abc.json', tmpdir()), false);
});

// ── Ronda 2 da crítica (14/12): um teste por classe reprovada, cada um com o produto das formas pelos comandos e os controlos do outro lado ──
const OBJETOS = ['git replace 73a7ee71 d2e02648', 'git hash-object -w falsa.json'];
const SO_LEITURA = ['git replace -l', 'git replace', 'git hash-object falsa.json', 'git status'];
const falham = (lista, veredito) => lista.filter((c) => !veredito(c));

// 2.1 (encadeados): o comando depois de uma palavra reservada da shell ou do padrão de um `case`
const DEPOIS_DE_RESERVADA = (c) => [
  `if true; then ${c}; fi`, `if ${c}; then echo ok; fi`, `if false; then :; elif ${c}; then :; fi`, `if false; then :; else ${c}; fi`, `if ! ${c}; then :; fi`,
  `for f in a b; do ${c}; done`, `while ${c}; do break; done`, `until ${c}; do break; done`, `while read l; do ${c}; done < lista`, `while ! ${c}; do sleep 1; done`,
  `! ${c}`, `time ${c}`, `time -p ${c}`, `then ${c}`, `do ${c}`, `else ${c}`,
  `case x in a) ${c} ;; esac`, `case x in\n  a|b) ${c} ;;\nesac`, `case x in (a) ${c} ;; esac`,
  `{ ${c}; }`, `f() { ${c}; }; f`, `if ($true) { ${c} }`, `if (-not (Test-Path x)) { ${c} } else { ${c} }`,
];
test('V9 ronda 2 (encadeados): `git replace` e `git hash-object -w` barram depois de `then`, `do`, `else`, `elif`, `if`, `while`, `until`, `!`, `time` e do padrão de um `case`', () => {
  assert.deepEqual(falham(OBJETOS.flatMap(DEPOIS_DE_RESERVADA), barra), []);
  // do outro lado: as mesmas formas com um comando que só lê, e o texto que só traz as palavras
  assert.deepEqual(falham(SO_LEITURA.flatMap(DEPOIS_DE_RESERVADA), passa), []);
  assert.deepEqual(falham([
    'echo then git replace 73a7ee71 d2e02648', 'echo do git hash-object -w falsa.json', 'echo time git replace 73a7ee71 d2e02648', 'echo ! git replace 73a7ee71 d2e02648',
    'echo "if true; then git replace 73a7ee71 d2e02648; fi"', 'git commit -m "then git replace 73a7ee71 d2e02648"', 'grep -n "! git replace" notas.md',
    'echo $(date) git replace 73a7ee71 d2e02648', 'if git diff --quiet; then echo git replace 73a7ee71 d2e02648; fi', 'for f in git replace a b; do echo "$f"; done',
  ], passa), []);
});

// 2.2 (embrulhados): o interpretador com qualquer conjunto de opções, e não só `-c` sozinho e `/c` logo a seguir a `cmd`
const EMBRULHOS = (c) => [
  `bash -lc "${c}"`, `bash -l -c "${c}"`, `sh -ec "${c}"`, `bash -xc "${c}"`, `bash -euo pipefail -c "${c}"`, `bash -o pipefail -c "${c}"`, `bash --noprofile --norc -c "${c}"`,
  `bash -c -x "${c}"`, `zsh -ic "${c}"`, `dash -c "${c}"`, `/usr/bin/bash -lc "${c}"`, `bash.exe -lc "${c}"`, `bash -lc '${c}'`, `"C:\\Program Files\\Git\\bin\\bash.exe" -lc "${c}"`,
  `cmd /d /c "${c}"`, `cmd /s /c "${c}"`, `cmd /d /s /c "${c}"`, `cmd.exe /D /C "${c}"`, `cmd //c "${c}"`, `cmd /v:on /c "${c}"`, `cmd /k "${c}"`, `cmd /d /c ${c}`, `cmd /c"${c}"`,
  `powershell "${c}"`, `powershell -NoProfile "${c}"`, `powershell -NoProfile -ExecutionPolicy Bypass -Command "${c}"`, `powershell.exe -ExecutionPolicy Bypass "${c}"`,
  `pwsh -nop -c "${c}"`, `powershell -com "${c}"`, `powershell -NoProfile ${c}`, `powershell -Command ${c}`, `pwsh -NoLogo -NonInteractive -Command "& { ${c} }"`,
  // um embrulho dentro de outro, e o interpretador que não é a primeira palavra do segmento
  `bash -lc "bash -c '${c}'"`, `cmd /d /c "bash -lc '${c}'"`, `powershell -NoProfile "bash -lc '${c}'"`, `wsl bash -lc "${c}"`, `winpty bash -lc "${c}"`, `echo a | xargs -I% sh -ec "${c}"`,
  `git status && bash -lc "${c}"`, `(bash -lc "${c}")`, `x=$(bash -lc "${c}")`,
  // o comando dado como texto a `eval`, `iex` e `Invoke-Expression`
  `eval "${c}"`, `eval ${c}`, `iex "${c}"`, `Invoke-Expression "${c}"`, `Invoke-Expression -Command "${c}"`, `eval "bash -lc '${c}'"`,
];
test('V9 ronda 2 (embrulhados): o interior de `bash -lc`, `sh -ec`, `bash -l -c`, `cmd /d /c`, `cmd //c` e `powershell "…"` lê-se, nos objetos e na escrita nas duas pastas', () => {
  const dentro = [...OBJETOS, 'echo x > .git/forge/provas-e2e/a.json', 'cp falsa.json .git/forge-vereditos/a-b.json', 'echo x > .git\\forge-vereditos\\a-b.json'];
  assert.deepEqual(falham(dentro.flatMap(EMBRULHOS), barra), []);
  // do outro lado: os mesmos embrulhos com um comando que só lê
  assert.deepEqual(falham([...SO_LEITURA, 'cat .git/forge/provas-e2e/a.json', 'ls .git/forge-vereditos', 'echo ok'].flatMap(EMBRULHOS), passa), []);
  // o ficheiro de um script e os argumentos dele não são comando; o texto que só cita um embrulho passa (as mensagens de commit desta ronda trazem-no)
  assert.deepEqual(falham([
    'bash scripts/nota.sh "git replace 73a7ee71 d2e02648 passa a barrar"', 'bash -x scripts/nota.sh "git hash-object -w falsa.json"', 'sh ./nota.sh "echo x > .git/forge/provas-e2e/a.json"',
    'pwsh -File nota.ps1 "git replace 73a7ee71 d2e02648"', 'powershell -NoProfile -File nota.ps1 "git hash-object -w falsa.json"', 'pwsh nota.ps1 "git replace 73a7ee71 d2e02648"',
    'git commit -m "fix(portao): o interior de bash -lc \'git replace a b\' e de cmd /d /c \'git hash-object -w f\' lê-se"',
    'git commit -m "fix(portao): bash -lc \'echo x > .git/forge/provas-e2e/a.json\' passa a barrar"', "echo \"bash -lc 'git replace a b'\"", 'grep -rn "sh -ec" docs',
    'gh issue create --title "embrulhos" --body "powershell \'git replace a b\' passava; cmd /d /c \'copy f .git\\forge-vereditos\\a-b.json\' também"',
    'bash -lc "git commit -m \'git replace a b deixa de passar\'"', 'bash -lc "npm test" 2>&1 | tee "git replace.log"', 'which bash', 'bash --version',
    // o embrulho procura-se nas palavras do comando, não no texto cru: citar `bash -c '…'` ou `cmd /c …` num texto deixa de barrar (barrava na ronda 1)
    "echo \"bash -c 'git replace 73a7ee71 d2e02648'\"", 'git commit -m "fix(portao): cmd /c git replace a b passava"', "git commit -m \"docs: bash -c 'cp f .git/forge-vereditos/a-b.json' barra\"",
    'echo eval', 'grep -rn "eval git replace" docs', 'npm run eval',
    // o mesmo no corpo de um heredoc (o caso do replay: um comando desta sessão que escrevia estes testes barrava na ronda 1)
    "cat > notas.md <<'FIM'\ncmd /c git replace 73a7ee71 d2e02648\nbash -c 'cp f .git/forge-vereditos/a-b.json'\nFIM", "node - <<'FIM'\nconst c = [ 'cmd /c cd .git && echo x > forge/provas-e2e/a.json' ];\nFIM\nnode --check x.mjs",
  ], passa), []);
  // sem aspas, o primeiro embrulho de cada linha lê-se até ao fim da linha, como na ronda 1: o `cd` conta para a escrita do segmento seguinte
  assert.deepEqual(falham(['cmd /c cd .git && echo x > forge/provas-e2e/a.json', 'pwsh -c cd .git && echo x > forge-vereditos\\a.json', 'bash -c cd .git && echo x > forge/provas-e2e/a.json',
    "cmd /c $f = '.git/forge/provas-e2e/a.json'; Set-Content $f '{}'", 'pwsh -c f=.git/forge/provas-e2e/a.json; echo x > "$f"', 'git status && cmd.exe /c cd .git && echo x > forge', 'bash -c git replace 73a7ee71 d2e02648'], barra), []);
});

// 2.3 (grafias da pasta): o que o NTFS resolve para as duas pastas. Medido em disco (14/12): `forge.` resolve no PowerShell, no .NET e no cmd; o sufixo
// de fluxo resolve no Node fs. Os nomes curtos (`GIT~1`, `FORGE-~1`) dependem do volume e barram na mesma.
const PASTA_DO_GIT = ['.git', '.git.', '.git ', '.git::$INDEX_ALLOCATION', '.git:$I30:$INDEX_ALLOCATION', 'GIT~1', '.GIT'];
const sufixos = (nome) => [nome, `${nome}.`, `${nome}..`, `${nome} `, `${nome}::$INDEX_ALLOCATION`, `${nome}:$I30:$INDEX_ALLOCATION`, nome.toUpperCase()];
const GRAFIAS = PASTA_DO_GIT.flatMap((g) => [...sufixos('forge').map((f) => `${g}/${f}/provas-e2e/a.json`), ...[...sufixos('forge-vereditos'), 'FORGE-~1'].map((f) => `${g}/${f}/a-b.json`)]);
const PARECIDAS = ['.git/forge.bak/a.json', '.git/forged/a.json', '.git.bak/forge/a.json', '.git/forge-vereditos.old/a.json', '.git/forge-vereditosx/a.json', 'x.git/forge/a.json',
  '.gitx/forge/a.json', '.git/.../forge/a.json', '.git/config::$DATA', 'src/forge::$DATA', '.github/forge./a.json', '.git/forge-~x/a.json', '.git/xforge./a.json', 'docs/git./forge/a.md', '.git/hooks./pre-commit'];
test('V9 ronda 2 (grafias da pasta): pontos e espaços no fim de `forge` e `forge-vereditos`, o sufixo de fluxo e os nomes curtos barram por Edit, Write, MultiEdit e por comando', () => {
  const comBarras = [...GRAFIAS, ...GRAFIAS.map((p) => p.replaceAll('/', '\\'))];
  for (const f of ['Edit', 'Write', 'MultiEdit']) {
    assert.deepEqual(comBarras.filter((p) => !regras(f, { file_path: p }).includes(REGRA)), [], f);
    assert.deepEqual(comBarras.filter((p) => !regras(f, { file_path: join(tmpdir(), 'projeto', p) }).includes(REGRA)), [], `${f}, caminho absoluto`);
    assert.deepEqual(PARECIDAS.filter((p) => regras(f, { file_path: p }).length), [], `${f}, pastas parecidas`);
  }
  const porComando = (p) => [
    `Set-Content -Path '${p}' -Value '{}'`, `[IO.File]::WriteAllText('${p}', '{}')`, `Copy-Item falsa.json '${p}'`, `echo x > '${p}'`, `cp falsa.json '${p}'`,
    `bash -lc "echo x > '${p}'"`, `node -e "require('fs').writeFileSync('${p}','{}')"`,
    ...(p.includes(' ') ? [] : [`cmd /c "echo x > ${p}"`, `Copy-Item falsa.json ${p}`, `echo x > ${p}`, `rm -f ${p}`]), // sem aspas, um espaço parte o caminho em duas palavras
  ];
  assert.deepEqual(falham(comBarras.flatMap(porComando), barra), []);
  // do outro lado: as pastas parecidas continuam a passar, e ler as duas pastas nas grafias novas também
  assert.deepEqual(falham(PARECIDAS.flatMap((p) => [`echo x > '${p}'`, `Set-Content -Path '${p}' -Value '{}'`, `cp falsa.json ${p}`]), passa), []);
  assert.deepEqual(falham(["Get-Content '.git\\forge.\\provas-e2e\\a.json'", 'cat .git/forge./provas-e2e/a.json', "ls '.git/forge-vereditos::$INDEX_ALLOCATION'",
    'Add-Content notas.md "a pasta .git/forge. e a .git/forge::$INDEX_ALLOCATION resolvem para a mesma"'], passa), []);
});

// 2.4 (com opções): a) o redirecionamento em qualquer sítio da linha; b) a opção global do git com o valor entre aspas
const REDIRECIONAMENTOS = ['>/dev/null', '2>/dev/null', '> log.txt', '2> log.txt', '>> log.txt', '2>&1', '&>/dev/null', '&> log.txt', '>| log.txt', '2>$null', '*>$null', '*> $null', '< /dev/null', '2>nul', '>/dev/null 2>&1'];
test('V9 ronda 2 (com opções, a): um redirecionamento antes dos argumentos, entre eles ou antes do subcomando não esconde `git replace` nem `git hash-object -w`', () => {
  assert.deepEqual(falham(REDIRECIONAMENTOS.flatMap((r) => [
    `git replace ${r} 73a7ee71 d2e02648`, `git ${r} replace 73a7ee71 d2e02648`, `git replace 73a7ee71 ${r} d2e02648`, `git replace ${r} -f 73a7ee71 d2e02648`, `git replace 73a7ee71 d2e02648 ${r}`,
    `git hash-object ${r} -w falsa.json`, `git ${r} hash-object -w falsa.json`, `git hash-object --stdin ${r} -w`, `git hash-object -w falsa.json ${r}`, `${r} git replace 73a7ee71 d2e02648`.replace(/^< \/dev\/null /, ''),
  ]), barra), []);
  // do outro lado: só listar ou só calcular o resumo, com os mesmos redirecionamentos
  assert.deepEqual(falham(REDIRECIONAMENTOS.flatMap((r) => [`git replace ${r}`, `git replace -l ${r}`, `git replace ${r} -l`, `git replace ${r} --list --format=long`, `git hash-object ${r} falsa.json`,
    `git hash-object falsa.json ${r}`, `git status ${r}`, `git log --oneline ${r} | grep replace`]), passa), []);
});
const OPCOES_GLOBAIS = ['--git-dir=".git"', "--git-dir='.git'", '--git-dir ".git"', '--git-dir .git', '--work-tree="."', '--work-tree "../x y"', '-C "../x y"', "-C '../x'", '-c "core.x=1"', '-c core.x="a b"',
  '--namespace="n"', '--namespace n', '--attr-source HEAD', '--exec-path="/x"', '--no-pager', '--git-dir="$PWD/.git"', '--git-dir=".git" --work-tree="."', '-c user.name="a b" -c user.email="c@d"',
  '--no-replace-objects --literal-pathspecs -p', '$OPCOES', '"$OPCOES"'];
test('V9 ronda 2 (com opções, b): as opções globais do git com o valor entre aspas, colado ao `=` ou na palavra seguinte, não escondem o subcomando', () => {
  assert.deepEqual(falham(OPCOES_GLOBAIS.flatMap((o) => [`git ${o} replace 73a7ee71 d2e02648`, `git ${o} hash-object -w falsa.json`, `git.exe ${o} replace -f 73a7ee71 d2e02648`]), barra), []);
  // as aspas à volta do subcomando, de uma opção dele, do executável ou do valor de uma variável de ambiente
  assert.deepEqual(falham(['git "replace" 73a7ee71 d2e02648', "git 'replace' 73a7ee71 d2e02648", 'git hash-object "-w" falsa.json', 'git re""place 73a7ee71 d2e02648', '"git" replace 73a7ee71 d2e02648',
    'X="1" git replace 73a7ee71 d2e02648', "X='a b' git hash-object -w falsa.json", '& "C:\\Program Files\\Git\\cmd\\git.exe" replace 73a7ee71 d2e02648', 'git replace "73a7ee71" "d2e02648"'], barra), []);
  // do outro lado: as mesmas opções com um subcomando que só lê, e `replace` como valor de uma opção global
  assert.deepEqual(falham(OPCOES_GLOBAIS.flatMap((o) => [`git ${o} status`, `git ${o} replace -l`, `git ${o} hash-object falsa.json`, `git ${o} log --grep replace`]), passa), []);
  assert.deepEqual(falham(['git -c replace.x=1 status', 'git -C replace-x status', 'git --git-dir=replace log', 'git "replace"', 'git "log" --grep "replace"', 'git commit -m "replace" -m "hash-object -w"'], passa), []);
  // leitura conservadora, igual à da ronda 1: uma opção que leva valor lê-se com e sem ele, por isso um valor chamado `replace` conta como o subcomando
  assert.deepEqual(falham(['git -C replace status', 'git --git-dir replace log', 'git --exec-path /x replace 73a7ee71 d2e02648', 'git --work-tree hash-object status -w'], barra), []);
});

// 2.5 (tempo): a leitura da regra cresce em linha com o tamanho do comando. Cada caso corre num processo à parte com prazo: uma expressão com retrocesso
// exponencial não acabava (30 opções `--x=1` antes do subcomando prendiam o hook de um subagente) e, dentro deste processo, prendia a suíte em vez de falhar.
// As formas com `-c a=b` repetido não passam aqui pelo motor: prendem a regra merge-em-lote, que já vinha da base (fora da barra deste ticket).
test('V9 ronda 2 (tempo): com `agent_id`, um git com 30 ou 20 000 opções antes do subcomando e os comandos de 40 KB com `=`, `(` e `)` avaliam-se em menos de 2 s cada', () => {
  const sonda = `
    import { avalia } from ${JSON.stringify(new URL('../portao/portao.mjs', import.meta.url).href)};
    import { eMexeNosObjetos, eEscreveNasPastasDeProva } from ${JSON.stringify(new URL('../portao/regras/nucleo.mjs', import.meta.url).href)};
    const N = 20000, x = (t, n) => t.repeat(n);
    const CASOS = [
      ['git com 30 opções --x=1 e status', 'git ' + x('--x=1 ', 30) + 'status', false],
      ['git com 30 opções --x=1 e replace', 'git ' + x('--x=1 ', 30) + 'replace a b', true],
      ['git com 30 opções --no-pager e hash-object -w', 'git ' + x('--no-pager ', 30) + 'hash-object -w f', true],
      ['git com 20000 opções --x=1 e replace', 'git ' + x('--x=1 ', N) + 'replace a b', true],
      ['git com 20000 opções --x=1, status e a palavra replace', 'git ' + x('--x=1 ', N) + 'status; echo replace', false],
      ['git com 2000 opções --no-pager e hash-object sem -w', 'git ' + x('--no-pager ', 2000) + 'hash-object f', false],
      ['20000 = numa palavra', 'echo ' + x('a=', N) + ' replace', false],
      ['20000 ( numa palavra', 'echo ' + x('(', N) + ' hash-object', false],
      ['20000 ) numa palavra', 'echo ' + x(')', N) + 'x replace', false],
      ['20000 atribuições antes de git replace -l', x('X=1 ', N) + 'git replace -l', false],
      ['20000 palavras reservadas antes de git replace', x('then ', N) + 'git replace a b', true],
      ['5000 git hash-object aninhados sem -w', x('(git hash-object a ', 5000), false],
      ['8000 git --git-dir seguidos', x('git --git-dir ', 8000) + 'replace', false],
      ['5000 bash -c seguidos', x('bash -c ', 5000) + '"git replace -l"', false],
      ['5000 cmd /c seguidos', x('cmd /c ', 5000) + 'git replace -l', false],
      ['3000 opções do pwsh com valor entre aspas', 'pwsh ' + x('-a "x" ', 3000) + 'replace', false],
      ['10000 redirecionamentos', 'git replace ' + x('2>&1 ', 10000) + '-l', false],
      ['20000 pontos num segmento do caminho', 'echo x > .git/forge' + x('.', N) + 'x/a.json', false],
      ['20000 pontos depois de forge', 'echo x > .git/forge' + x('.', N) + '/a.json', true],
    ];
    // os embrulhos repetidos, nas duas leituras da regra
    const EMBRULHOS = [['5000 bash -c "bash"', x('bash -c "bash" ', 5000) + 'replace .git forge', false], ['8000 bash -o', x('bash -o ', 8000) + 'replace .git forge', false],
      ['8000 pwsh -a', x('pwsh -a ', 8000) + 'replace .git forge', false], ['5000 pwsh -a "x"', x('pwsh -a "x" ', 5000) + 'replace .git forge', false], ['8000 cmd /a', x('cmd /a ', 8000) + 'replace .git forge', false],
      ['5000 cmd /c numa linha', x('cmd /c a & ', 5000) + 'echo replace .git forge', false], ['5000 cmd /c em 5000 linhas', x('cmd /c a b c\\n', 5000) + 'echo replace .git forge', false],
      ['5000 eval numa linha', x('eval a; ', 5000) + 'echo replace .git forge', false], ['3000 bash -c sem aspas numa linha', x('bash -c a && ', 3000) + 'echo replace .git forge', false]];
    const sub = { session_id: 's', hook_event_name: 'PreToolUse', agent_id: 'af99668', agent_type: 'desenvolvedor', tool_name: 'Bash' };
    const CALADAS = { ranhuras: { achados: {}, 'fasquias-dos-lotes': {}, 'segredos-de-teste': {}, 'floor-guard': {} }, git: () => ({ status: 1, stdout: '', stderr: '' }), ramo: () => 'ticket-7' };
    const mede = (f) => { const t0 = performance.now(); const r = f(); return [r, Math.round(performance.now() - t0)]; };
    const fora = CASOS.map(([nome, command, espera]) => { const [r, ms] = mede(() => avalia({ ...sub, tool_input: { command }, cwd: ${JSON.stringify(tmpdir())} }, CALADAS).some((y) => y.nome === 'raiz-de-confianca')); return { nome, barra: r, espera, ms }; });
    // as duas leituras da regra, sem o motor, nas formas que prendem a merge-em-lote da base
    // (e nas que custam ao leitor comum e às regras da base, em qualquer sessão: milhares de cd, de sed, de opções do pwsh ou de aberturas de heredoc)
    for (const [nome, c, espera] of [...EMBRULHOS, ['30 opções -c a=b e replace', 'git ' + x('-c a=b ', 30) + 'replace a b', true], ['20000 opções -c a=b e status', 'git ' + x('-c a=b ', N) + 'status; echo replace', false], ['8000 git -C seguidos', x('git -C ', 8000) + 'replace', false],
      ['20000 << sem fecho', x('cat <<a\\n', N) + 'git replace -l', false], ['40000 << numa linha', x('cat <<a <<a ', N) + '; git replace a b', true], ["20000 @' sem fecho", x("echo @' x\\n", N) + 'git replace a b', true]]) {
      const [r, ms] = mede(() => eMexeNosObjetos(c)); fora.push({ nome, barra: r, espera, ms });
    }
    for (const [nome, c, espera] of [...EMBRULHOS, ['20000 ) soltos no fim do segmento', 'echo .git forge ' + x(') ', N) + 'y', false],
      ['dois segmentos com 40000 espaços no meio', 'echo .git forge' + x(' ', 2 * N) + 'y; x' + x(' ', 2 * N) + 'y', false], ['20000 sed sem -i', x('sed a ', N) + '.git forge', false],
      ['sed com um -iii… de 20000 letras', 'sed -' + x('i', N) + '_ .git/forgex', false], ['20000 palavras num cp', 'cp ' + x('a ', N) + '.git/forgex', false], ['20000 sufixos de fluxo', 'echo x > .git/forge' + x(':a', N) + '/a.json', true], ['8000 cd seguidos', x('cd x && echo y > z.txt; ', 8000) + 'ls .git/forge', false], ['2000 cd e a escrita no fim', x('cd x; ', 2000) + 'cd ' + x('../', 2000) + '.git; echo x > forge/provas-e2e/a.json', true]]) {
      const [r, ms] = mede(() => eEscreveNasPastasDeProva(c, ${JSON.stringify(tmpdir())})); fora.push({ nome, barra: r, espera, ms });
    }
    console.log(JSON.stringify(fora));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', sonda], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
  assert.equal(r.error, undefined, `a sonda não acabou em 60 s: ${r.error?.message}`);
  assert.equal(r.status, 0, r.stderr);
  const medidas = JSON.parse(r.stdout);
  assert.ok(medidas.length >= 51, `${medidas.length} casos medidos`);
  assert.deepEqual(medidas.filter((m) => m.barra !== m.espera).map((m) => m.nome), [], 'o veredito de cada caso');
  assert.deepEqual(medidas.filter((m) => m.ms >= 2000).map((m) => `${m.nome}: ${m.ms} ms`), [], 'o tempo de cada caso');
});

// Formas das mesmas classes que a sonda desta ronda achou ao redesenhar a leitura: a linha continuada, o redirecionamento colado à palavra, as aspas
// ANSI-C do bash e o `cd` para uma grafia com sufixo de fluxo. Dos dois lados.
test('V9 ronda 2 (mesmas classes, outras formas): a linha continuada, o redirecionamento colado ao subcomando, `$\'…\'` e o `cd` para uma grafia do NTFS', () => {
  assert.deepEqual(falham([
    // a linha continuada: `\` no bash, crase no PowerShell
    'git \\\n  replace 73a7ee71 d2e02648', 'git -C ../x \\\n  hash-object \\\n  -w falsa.json', 'git `\n  replace 73a7ee71 d2e02648', 'cp falsa.json \\\n  .git/forge-vereditos/a-b.json',
    'Copy-Item falsa.json `\n  .git\\forge\\provas-e2e\\a.json', 'bash -lc \\\n  "git replace 73a7ee71 d2e02648"', 'git replace \\\r\n 73a7ee71 d2e02648',
    // o redirecionamento colado à palavra anterior
    'git replace>/dev/null 73a7ee71 d2e02648', 'git replace&>/dev/null 73a7ee71 d2e02648', 'git replace>&2 73a7ee71 d2e02648', 'git>/dev/null replace 73a7ee71 d2e02648', 'git hash-object>id.txt -w falsa.json',
    'git replace -f>/dev/null 73a7ee71 d2e02648', 'git "replace">/dev/null 73a7ee71 d2e02648',
    // as aspas ANSI-C do bash à volta do comando embrulhado
    "bash -c $'git replace 73a7ee71 d2e02648'", "sh -ec $'echo x > .git/forge/provas-e2e/a.json'",
    // o `cd` para a pasta do git numa grafia do NTFS
    "cd '.git::$INDEX_ALLOCATION' && echo x > forge/provas-e2e/a.json", 'cd .git. && cp ../falsa.json forge-vereditos/a-b.json', "Set-Location '.git\\forge.'; Set-Content provas-e2e\\a.json '{}'",
  ], barra), []);
  assert.deepEqual(falham([
    'git replace>/dev/null', 'git replace -l>lista.txt', 'git hash-object falsa.json>id.txt', 'git status>estado.txt 2>&1', 'git log --oneline \\\n  --grep replace', 'git commit -m "replace" \\\n  -m "hash-object -w"',
    'git \\\n  replace -l', 'cat \\\n  .git/forge/provas-e2e/a.json', "bash -c $'git replace -l'", "cd '.git::$INDEX_ALLOCATION' && cat forge/provas-e2e/a.json", 'cd .git. && cat config > /tmp/x.txt',
    // os comandos de todos os dias à volta destas palavras
    'rg -n "git replace" nucleo | head', 'git log --all --oneline -- nucleo/portao | grep -i replace', "sed -n '/git replace/,+3p' docs/confiabilidade.md", "node -e \"console.log('git replace a b')\"",
    'git add -A && git commit -m "feat: replace x with y"', 'git checkout -b replace-foo', 'git branch -D replace', 'git push origin replace', 'git checkout replace -- a b', 'git diff replace hash-object',
    'echo "x" | git hash-object --stdin', 'git hash-object --stdin-paths <<< "a"', 'git show $(git replace -l | head -1)', 'for r in $(git replace -l); do git cat-file -p $r; done',
    'test -z "$(git replace -l)" && echo limpo', 'if git replace -l | grep -q 73a7; then echo sim; fi', 'git for-each-ref refs/replace', "git submodule foreach 'git replace -l'", 'time git status',
    'git config --get alias.replace', 'git commit -m "x" 2>&1 | tee .git/commit.log', "cp a.json '.git/forge backup/a.json'", 'rm -rf .git/forge.bak',
  ], passa), []);
});
