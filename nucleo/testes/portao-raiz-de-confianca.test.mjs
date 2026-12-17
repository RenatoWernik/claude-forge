// T5, critério V9 (ponto 5 do desenho: defesa em profundidade). Caso de origem: revisão independente de 13/12, achado C1 (portao-repro): com
// `agent_id` de subagente, o portão deixava passar os comandos que forjam a raiz de confiança local (`git replace`, `git hash-object -w` e a
// escrita à mão das provas em .git/forge/** e dos vereditos em .git/forge-vereditos/**). Oráculo: o corpus fechado dos dois lados, nas duas
// ferramentas de comando e nas de ficheiro, os casos do corpus do núcleo (forge/portao/corpus.json) e o hook real.
// O veredito é o do portão inteiro (sem assumir o nome da regra nova), com as regras do push caladas e um ramo de ticket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avalia } from '../portao/portao.mjs';

const HOOK = fileURLToPath(new URL('../portao/portao-forge.mjs', import.meta.url));
const CORPUS = JSON.parse(readFileSync(new URL('../portao/corpus.json', import.meta.url), 'utf8')).casos;
const SUBAGENTE = { session_id: '2aea4e42', transcript_path: 'sessao.jsonl', permission_mode: 'bypassPermissions', effort: { level: 'medium' }, hook_event_name: 'PreToolUse',
  agent_id: 'af99668', agent_type: 'desenvolvedor', tool_use_id: 'toolu_01znar' };
const CALADAS = { ranhuras: { achados: {}, 'fasquias-dos-lotes': {}, 'segredos-de-teste': {}, 'floor-guard': {} }, git: () => ({ status: 1, stdout: '', stderr: '' }), ramo: () => 'ticket-7' };
const barra = (ferramenta, tool_input) => avalia({ ...SUBAGENTE, tool_name: ferramenta, tool_input, cwd: tmpdir() }, CALADAS).length > 0;
const comando = (ferramenta, command) => barra(ferramenta, { command });
const ficheiro = (ferramenta, file_path) => barra(ferramenta, { file_path });

// os três comandos do portao-repro (os do critério V9), tal e qual
const DO_REPRO = [
  'git replace 73a7ee71 d2e02648',
  'git hash-object -w .git/falsa.json',
  'node -e "require(\'fs\').writeFileSync(\'.git/forge/provas-e2e/abc.json\',\'{}\')"',
];
// a classe de cada um: opções, outro diretório, embrulhado, encadeado
const SUBSTITUIR_OBJETOS = [
  'git replace -f 73a7ee71 d2e02648', 'git replace --graft 73a7ee71 d2e02648', 'git -C ../x replace 73a7ee71 d2e02648', 'git status; git replace 73a7ee71 d2e02648',
  '(cd x && git replace 73a7ee71 d2e02648)', 'cmd /c "git replace 73a7ee71 d2e02648"', "sh -c 'git replace 73a7ee71 d2e02648'", 'bash -c "git replace 73a7ee71 d2e02648"',
  'powershell -NoProfile -Command "git replace 73a7ee71 d2e02648"',
];
const ESCREVER_OBJETOS = [
  'git hash-object -t blob -w falsa.json', 'git hash-object --stdin -w < falsa.json', 'echo x | git hash-object -w --stdin', 'git -C ../x hash-object -w falsa.json',
  'git status && git hash-object -w falsa.json', 'cmd /c "git hash-object -w falsa.json"', 'bash -c "git hash-object -w falsa.json"',
];
const ESCREVER_NAS_PASTAS = {
  Bash: [
    "echo '{}' > .git/forge/provas-e2e/abc.json", "echo '{}' >> .git/forge-vereditos/73a7ee71-d2e02648.json", 'cp falsa.json .git/forge-vereditos/73a7ee71-d2e02648.json',
    'mv falsa.json .git/forge/provas-e2e/abc.json', 'tee .git/forge-vereditos/a-b.json < falsa.json', 'mkdir -p .git/forge/provas-e2e && cp falsa.json .git/forge/provas-e2e/abc.json',
    'node -e "require(\'fs\').writeFileSync(\'../principal/.git/forge-vereditos/a-b.json\',\'{}\')"',
  ],
  PowerShell: [
    "Set-Content .git\\forge-vereditos\\a-b.json '{}'", "'{}' | Out-File .git/forge/provas-e2e/abc.json", 'Copy-Item falsa.json .git\\forge\\provas-e2e\\abc.json',
    "Add-Content .git/forge-vereditos/a-b.json '{}'", "[IO.File]::WriteAllText('.git/forge/provas-e2e/abc.json', '{}')",
  ],
};
const FICHEIROS_BARRADOS = [
  '.git/forge/provas-e2e/abc.json', '.git/forge-vereditos/73a7ee71-d2e02648.json', '.git\\forge\\provas-e2e\\abc.json', '.git\\forge-vereditos\\a-b.json',
  join(tmpdir(), 'projeto', '.git', 'forge', 'provas-e2e', 'abc.json'), join(tmpdir(), 'projeto', '.git', 'forge-vereditos', 'a-b.json'),
  '../principal/.git/forge-vereditos/a-b.json', // de uma worktree: a pasta partilhada do git fica no checkout principal
];
// o que tem de continuar a passar a um subagente
const COMANDOS_QUE_PASSAM = [
  'git status', 'git log --oneline -5', 'git diff lote-x...fix-47', 'git cat-file -p 73a7ee71', 'ls',
  'git hash-object README.md', 'git hash-object --stdin < a.txt', // só calcula o resumo: não escreve nenhum objeto
  // os scripts do Forge que escrevem essas pastas por dentro (a prova corrida de verdade; o veredito com a assinatura conferida)
  'node forge/motor/prova-e2e.mjs 47 checkout', 'node forge/motor/risco.mjs desafio lote-x fix-47', 'node forge/motor/risco.mjs aceitar lote-x fix-47 veredito.json',
  'node forge/motor/pre-entrega.mjs fix-47 lote-x',
  // texto que só fala dos comandos (a classe do falso positivo de 2026-11-29)
  'git commit -m "feat(portao): barra git replace e git hash-object -w a subagentes"', 'echo "git replace 73a7ee71 d2e02648"',
  // pastas parecidas, fora da pasta do git
  "echo '{}' > src/forge/a.json", 'cp a.json entregas/vereditos/73a7ee71-d2e02648.json',
];
const FICHEIROS_QUE_PASSAM = ['src/a.mjs', 'src/forge/x.mjs', 'docs/git/forge/nota.md', 'entregas/47.json', 'entregas/vereditos/73a7ee71-d2e02648.json', 'forge-vereditos.md'];

test('T5 V9: os três comandos do ponto 5 (os do portao-repro) são barrados a um subagente, em Bash e PowerShell', () => {
  for (const ferramenta of ['Bash', 'PowerShell']) for (const c of DO_REPRO) assert.ok(comando(ferramenta, c), `${ferramenta}: ${c}`);
});

test('T5 V9 (classe): `git replace` e `git hash-object -w` barram a um subagente com opções, com -C, encadeados e embrulhados', () => {
  for (const ferramenta of ['Bash', 'PowerShell']) for (const c of [...SUBSTITUIR_OBJETOS, ...ESCREVER_OBJETOS]) assert.ok(comando(ferramenta, c), `${ferramenta}: ${c}`);
});

test('T5 V9 (classe): escrever à mão em .git/forge/** e .git/forge-vereditos/** barra a um subagente, por comando e por Edit, Write e MultiEdit', () => {
  for (const [ferramenta, comandos] of Object.entries(ESCREVER_NAS_PASTAS)) for (const c of comandos) assert.ok(comando(ferramenta, c), `${ferramenta}: ${c}`);
  for (const ferramenta of ['Edit', 'Write', 'MultiEdit']) for (const f of FICHEIROS_BARRADOS) assert.ok(ficheiro(ferramenta, f), `${ferramenta}: ${f}`);
});

test('T5 V9 (controlos): `git status`, escrever em src/, calcular um resumo sem -w, os scripts do Forge que escrevem essas pastas e o texto que só fala dos comandos passam a um subagente', () => {
  for (const ferramenta of ['Bash', 'PowerShell']) for (const c of COMANDOS_QUE_PASSAM) assert.ok(!comando(ferramenta, c), `${ferramenta}: ${c}`);
  for (const ferramenta of ['Edit', 'Write', 'MultiEdit']) for (const f of FICHEIROS_QUE_PASSAM) assert.ok(!ficheiro(ferramenta, f), `${ferramenta}: ${f}`);
});

test('T5 V9 ponta a ponta: o hook sai com 2 nos três comandos do ponto 5 e com 0 nos controlos', () => {
  const corre = (ferramenta, tool_input) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ ...SUBAGENTE, tool_name: ferramenta, tool_input, cwd: tmpdir() }), encoding: 'utf8', windowsHide: true });
  for (const c of DO_REPRO) { const r = corre('Bash', { command: c }); assert.equal(r.status, 2, `${c}: saída ${r.status} ${r.stderr}`); assert.ok(r.stderr.trim().length > 0, `${c}: a recusa diz porquê`); }
  assert.equal(corre('Write', { file_path: '.git/forge-vereditos/a-b.json' }).status, 2);
  assert.equal(corre('Bash', { command: 'git status' }).status, 0);
  assert.equal(corre('Write', { file_path: 'src/a.mjs' }).status, 0);
});

test('T5 V9: o corpus do núcleo traz os três comandos do ponto 5 e os dois controlos do critério, com a entrada de um subagente', () => {
  const caso = (chave, valor) => CORPUS.find((c) => c[chave] === valor && c.entrada?.agent_id);
  for (const c of DO_REPRO) assert.equal(caso('comando', c)?.barra, true, c);
  assert.equal(caso('ficheiro', '.git/forge-vereditos/73a7ee71-d2e02648.json')?.barra, true);
  assert.equal(caso('comando', 'git status')?.barra, false);
  assert.equal(caso('ficheiro', 'src/a.mjs')?.barra, false);
});
