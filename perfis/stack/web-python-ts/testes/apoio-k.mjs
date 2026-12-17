// O `k` dos testes portados do projeto anterior (o critico-infra-01-r0-comum.mjs de lá), servido pelo apoio do núcleo (nucleo/testes/apoio/): os corpos dos testes
// ficam iguais aos do projeto anterior, com os caminhos do layout do Forge (forge/suites.json, forge/mapa-suites.json, backend/, frontend/). O repositório sintético
// leva o perfil.json do web-python-ts em forge/perfis/t/ (os formatos que o executor lê) e o manifesto declara o `repetidor` deste perfil.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as f from '../../../../nucleo/testes/apoio/flaky-k.mjs';
import { git, lerJsonl, manifesto as manifestoNucleo, repo as repoNucleo } from '../../../../nucleo/testes/apoio/executor-real.mjs';

export * from '../../../../nucleo/testes/apoio/flaky-k.mjs';
export { git, lerJsonl, readFileSync };
const PERFIL = fileURLToPath(new URL('..', import.meta.url));
const AQUI = fileURLToPath(new URL('.', import.meta.url));
export const REPETIDOR = join(PERFIL, 'pytest-repetir.mjs');
export const TITULO = f.TITULO_ISSUE;
export const FALSO = (nome) => join(AQUI, `critico-infra-01-r0-${nome}`);
export const MAPA = `${JSON.stringify({ versao: 2, sempre: {}, grupos: { backend: { raiz: 'backend' }, frontend: { raiz: 'frontend' } }, neutros: [] })}\n`;
export const manifesto = (suites, extra = {}) => manifestoNucleo(suites, { repetidor: REPETIDOR, ...extra });
export function repo(nome, ficheiros) {
  return repoNucleo(nome, { 'forge/perfis/t/perfil.json': readFileSync(join(PERFIL, 'perfil.json'), 'utf8'), ...ficheiros });
}
export function escreve(raiz, ficheiros) {
  for (const [rel, txt] of Object.entries(ficheiros)) { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), txt); }
}
export function commita(raiz, msg) { git(raiz, 'add', '-A'); git(raiz, 'commit', '-q', '-m', msg); }
export { existsSync };

// --- o servidor do E2E (C2, #577): portas, sondas HTTP e o python dos servidores falsos ---
import { spawnSync as spawnSyncK } from 'node:child_process';
import { createServer } from 'node:net';
export { cpSync, mkdirSync as mkdirSyncK, readdirSync, writeFileSync } from 'node:fs';
export { spawn } from 'node:child_process';
export { vivo, mataArvore, dorme, lerJson } from '../../../../nucleo/testes/apoio/executor-real.mjs';
export const TESTES = AQUI;
export const SCRIPT = { ...f.SCRIPT, e2eServidor: 'perfis/stack/web-python-ts/e2e-servidor.mjs' }; // relativo à RAIZ do Forge e ao repositório sintético (copiado para o mesmo sítio)
export const python = () => process.env.FORGE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
export const portaLivre = () => new Promise((ok, falha) => { const s = createServer(); s.on('error', falha); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
export async function respondeHttp(url, ms = 1500) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); return { ok: r.ok, texto: await r.text() }; } catch { return { ok: false, texto: '' }; }
}
// os PIDs à escuta numa porta TCP: netstat no Windows, ss nos outros (sem a ferramenta: nenhum, e a limpeza fica para os PIDs do registo)
export function pidsNaPorta(porta) {
  const pids = new Set();
  if (process.platform === 'win32') {
    const r = spawnSyncK('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
    for (const l of String(r.stdout ?? '').split(/\r?\n/)) { const m = /^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)/.exec(l); if (m && +m[2] === porta && +m[3] > 0) pids.add(+m[3]); }
  } else {
    const r = spawnSyncK('ss', ['-ltnpH'], { encoding: 'utf8', windowsHide: true });
    for (const l of String(r.stdout ?? '').split('\n')) if (new RegExp(`:${porta}\\s`).test(l)) for (const m of l.matchAll(/pid=(\d+)/g)) pids.add(+m[1]);
  }
  return [...pids];
}
