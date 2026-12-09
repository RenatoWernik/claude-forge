// Toda a ação do GitHub nos workflows do Forge e nos que ele instala fica fixada por SHA (40 hex), com a versão num comentário
// (`uses: dono/repo@<sha> # v1.2.3`). Uma tag como `@v4` pode mudar de commit sem aviso; o SHA não. Oráculo: todos os `uses:` dos
// .yml versionados, menos os fixtures de repositórios alheios (evals/prova-aterrar/repo-go: o repositório Go «que já existe»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALHEIOS = ['evals/prova-aterrar/repo-go/'];

test('todos os uses: dos workflows estão fixados por SHA com a versão em comentário', () => {
  const ymls = execFileSync('git', ['ls-files', '*.yml', '*.yaml'], { cwd: RAIZ, encoding: 'utf8', windowsHide: true })
    .split('\n').filter((f) => f && !ALHEIOS.some((a) => f.startsWith(a)));
  let n = 0;
  const maus = [];
  for (const f of ymls) {
    readFileSync(join(RAIZ, f), 'utf8').split(/\r?\n/).forEach((l, i) => {
      const m = l.match(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/);
      if (!m) return;
      n++;
      if (m[1].startsWith('./')) return; // ação local do próprio repositório
      if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(m[1]) || !/^\s+#\s+v?\d[\w.]*\s*$/.test(m[2])) maus.push(`${f}:${i + 1}: ${l.trim()}`);
    });
  }
  assert.ok(n >= 30, `só ${n} uses: encontrados`);
  assert.deepEqual(maus, []);
});
