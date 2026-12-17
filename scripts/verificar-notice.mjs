#!/usr/bin/env node
// Verificador do NOTICE.md (pacote P01): todo o material de terceiros incluído no repositório tem uma entrada no NOTICE.md.
// «Material de terceiros» = uma pasta (fora da raiz) com o seu ficheiro de licença (LICENSE, LICENCE, COPYING, com ou sem
// extensão). Quem inclui uma skill ou um modelo de terceiros copia também a licença dele, e esta checagem obriga a declarar.
//
//   node scripts/verificar-notice.mjs [--raiz <dir>]
//
// Saída: 0 tudo declarado; 1 falta o NOTICE.md ou uma entrada (a pasta tem de aparecer como `caminho/` entre crases);
// 2 uso errado ou fora de um repositório git.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const LICENCA = /(^|\/)(LICEN[CS]E|COPYING)(\.[A-Za-z0-9]+)?$/;

export function pastasDeTerceiros(ficheiros) {
  return [...new Set(ficheiros.filter((f) => LICENCA.test(f) && f.includes('/')).map((f) => dirname(f) + '/'))].sort();
}

export function emFalta(pastas, notice) {
  return pastas.filter((p) => !notice.includes('`' + p + '`'));
}

export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else {
      erro(`uso: verificar-notice.mjs [--raiz <dir>]\nargumento desconhecido ou sem valor: ${argv[i]}\n`);
      return 2;
    }
  }
  let ficheiros;
  try {
    raiz = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
    ficheiros = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: raiz, encoding: 'utf8', windowsHide: true }).split('\0').filter(Boolean);
  } catch (e) {
    erro(`verificar-notice: não consegui ler o repositório (${String(e.message).split('\n')[0]})\n`);
    return 2;
  }
  const f = join(raiz, 'NOTICE.md');
  if (!existsSync(f)) {
    erro('verificar-notice: falta o NOTICE.md na raiz do repositório\n');
    return 1;
  }
  const faltam = emFalta(pastasDeTerceiros(ficheiros), readFileSync(f, 'utf8'));
  if (faltam.length === 0) {
    escrever('verificar-notice: limpo\n');
    return 0;
  }
  for (const p of faltam) escrever(`${p}: tem licença própria e não está no NOTICE.md\n`);
  erro('verificar-notice: acrescente ao NOTICE.md uma entrada por pasta (o caminho entre crases, a origem, a versão e a licença).\n');
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
