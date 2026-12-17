// Um `docker` falso no PATH de um processo filho (P14b): a pasta `bin` com uma cópia do node chamada docker (docker.exe no Windows) e o
// docker-falso.cjs pré-carregado por NODE_OPTIONS. Windows, macOS e Linux. O docker verdadeiro nunca é alcançado: o falso vem primeiro no PATH.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRE = fileURLToPath(new URL('./docker-falso.cjs', import.meta.url));

// → { env (para o filho), chamadas() (cada chamada ao docker, uma linha com os argumentos) }
export function dockerNoPath(base, { redes = [], env = process.env } = {}) {
  const bin = join(base, 'bin-docker');
  mkdirSync(bin, { recursive: true });
  copyFileSync(process.execPath, join(bin, process.platform === 'win32' ? 'docker.exe' : 'docker'));
  const log = join(base, 'docker.log');
  writeFileSync(log, '');
  const e = { ...env };
  delete e.NODE_TEST_CONTEXT;
  const chave = Object.keys(e).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  e[chave] = [bin, e[chave]].filter(Boolean).join(delimiter);
  Object.assign(e, { NODE_OPTIONS: `--require "${PRE.replaceAll('\\', '/')}"`, FAKE_DOCKER_LOG: log, FAKE_DOCKER_REDES: redes.join('\n') });
  return { env: e, chamadas: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}
