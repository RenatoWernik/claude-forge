// INFRA-01 Ronda −1 (crítico): o `next build` / `next start` falso do C2 (os scripts `build` e `start` do package.json do repositório falso). Não é um teste.
//   node critico-infra-01-r0-next-falso.mjs build            → regista {ev:'build'} em $FAKE_E2E_LOG e escreve <NEXT_DIST_DIR|.next>/BUILD_ID
//   node critico-infra-01-r0-next-falso.mjs start -p <porta> → serve /login com o BUILD_ID (sem build: sai 1, como o next)
// FAKE_BUILD_FALHA=1: o build deixa uma pasta meio feita e sai 1.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const [modo, ...resto] = process.argv.slice(2);
const dist = process.env.NEXT_DIST_DIR || '.next';
const log = (o) => appendFileSync(process.env.FAKE_E2E_LOG, `${JSON.stringify({ ...o, cwd: process.cwd(), pid: process.pid, t: Date.now() })}\n`);
if (modo === 'build') {
  const id = randomBytes(6).toString('hex');
  log({ ev: 'build', id });
  mkdirSync(dist, { recursive: true });
  if (process.env.FAKE_BUILD_FALHA === '1') { writeFileSync(join(dist, 'parcial'), 'a meio'); process.stderr.write('Build failed (falso)\n'); process.exit(1); }
  writeFileSync(join(dist, 'BUILD_ID'), id);
  console.log(`build falso ${id}`);
} else if (modo === 'start') {
  const i = resto.findIndex((a) => a === '-p' || a === '--port');
  const porta = +(i >= 0 ? resto[i + 1] : process.env.PORT || 3000);
  if (!existsSync(join(dist, 'BUILD_ID'))) { process.stderr.write(`Could not find a production build in the '${dist}' directory (falso)\n`); process.exit(1); }
  const id = readFileSync(join(dist, 'BUILD_ID'), 'utf8');
  log({ ev: 'start', id, porta });
  createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(id); }).listen(porta, '127.0.0.1');
} else { process.exit(2); }