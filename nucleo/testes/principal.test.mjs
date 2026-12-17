// Caso de origem (14/12/2026): ao instalar o Forge como plugin no Windows sob uma pasta que atravessa
// uma junção (ou symlink), `import.meta.url` traz o realpath canónico enquanto `process.argv[1]` mantém
// o caminho com a junção. Comparar os dois diretamente devolvia falso e o `bin/forge.mjs` saía com 0
// sem executar `main()`. Este ficheiro fixa `ehPrincipal()` e um oráculo fechado para todo `bin/` e `nucleo/`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ehPrincipal } from '../principal.mjs';

const RAIZ = join(import.meta.dirname, '..', '..');

function listarMjs(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'testes' ? [] : listarMjs(p);
    return e.name.endsWith('.mjs') ? [p] : [];
  });
}

test('ehPrincipal distingue argumentos vazios, caminhos inexistentes, outros módulos, o mesmo ficheiro e junções/symlinks', (t) => {
  const cli = join(RAIZ, 'bin', 'forge.mjs');
  const cliUrl = pathToFileURL(cli).href;
  const outro = join(RAIZ, 'nucleo', 'config.mjs');

  assert.equal(ehPrincipal(cliUrl, undefined), false);
  assert.equal(ehPrincipal(cliUrl, ''), false);
  assert.equal(ehPrincipal(cliUrl, join(RAIZ, 'bin', 'inexistente-xyz.mjs')), false);
  assert.equal(ehPrincipal(cliUrl, outro), false);
  assert.equal(ehPrincipal(cliUrl, cli), true);

  const tmp = mkdtempSync(join(tmpdir(), 'forge-eh-principal-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const juncao = join(tmp, 'forge-link');
  symlinkSync(RAIZ, juncao, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(ehPrincipal(cliUrl, join(juncao, 'bin', 'forge.mjs')), true);
});

test('invocar bin/forge.mjs através de uma junção/symlink executa `uso` (saída 2) e `init --sim` (saída 0)', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'forge-subproc-link-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const juncao = join(tmp, 'plugin-link');
  symlinkSync(RAIZ, juncao, process.platform === 'win32' ? 'junction' : 'dir');
  const cliViaLink = join(juncao, 'bin', 'forge.mjs');

  const semArgs = spawnSync(process.execPath, [cliViaLink], { encoding: 'utf8', windowsHide: true });
  assert.equal(semArgs.status, 2);
  assert.match(semArgs.stderr, /uso: forge\.mjs/);

  const proj = join(tmp, 'proj');
  mkdirSync(proj, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: proj, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'Teste'], { cwd: proj, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'teste@example.invalid'], { cwd: proj, windowsHide: true });
  writeFileSync(join(proj, 'package.json'), '{"name":"t","version":"1.0.0","scripts":{"test":"node --test"}}\n');
  writeFileSync(join(proj, 'package-lock.json'), '{"name":"t","lockfileVersion":3,"packages":{}}\n');
  execFileSync('git', ['add', 'package.json', 'package-lock.json'], { cwd: proj, windowsHide: true });
  execFileSync('git', ['commit', '-q', '-m', 'chore: base'], { cwd: proj, windowsHide: true });

  const initRes = spawnSync(process.execPath, [cliViaLink, 'init', proj, '--sim'], { encoding: 'utf8', windowsHide: true });
  assert.equal(initRes.status, 0, `${initRes.stdout}\n${initRes.stderr}`);
  assert.equal(existsSync(join(proj, 'GEMINI.md')), true);
  assert.equal(existsSync(join(proj, '.agents', 'hooks.json')), true);
  assert.equal(existsSync(join(proj, 'forge', 'VERSAO')), true);
});

test('oráculo fechado: nenhum módulo em bin/ ou nucleo/ compara import.meta.url diretamente com process.argv[1]', () => {
  const principalPath = join(RAIZ, 'nucleo', 'principal.mjs');
  const RAW_GUARD_RE = /import\.meta\.url\s*===\s*pathToFileURL\s*\(|fileURLToPath\s*\(\s*import\.meta\.url\s*\)\s*===\s*(?:resolve\s*\(\s*)?process\.argv\[1\]|resolve\s*\(\s*process\.argv\[1\]\s*\)\s*===\s*fileURLToPath\s*\(\s*import\.meta\.url\s*\)/;
  const ficheiros = [...listarMjs(join(RAIZ, 'bin')), ...listarMjs(join(RAIZ, 'nucleo'))].filter((p) => p !== principalPath);
  const violacoes = [];
  for (const p of ficheiros) {
    const linhas = readFileSync(p, 'utf8').split(/\r?\n/);
    for (let i = 0; i < linhas.length; i++) {
      if (RAW_GUARD_RE.test(linhas[i])) {
        violacoes.push(`${p}:${i + 1}: ${linhas[i].trim()}`);
      }
    }
  }
  assert.deepEqual(violacoes, []);
});
