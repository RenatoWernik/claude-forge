// O instalador falso do cache-deps (porta do instalador do crítico do projeto anterior INFRA-01 C6, P14b; FORGE_CACHE_INSTALAR). Não é um teste.
//   node instalador-falso.mjs <tipo> <pasta-a-encher> <lockfile> [manifesto]
// Escreve primeiro `parcial.txt` (uma instalação a meio) e só no fim `marca.json`. FAKE_INST_FALHA=<tipo> falha a meio; FAKE_INST_DORME_MS espera a
// meio. O tipo `python` deixa também `Scripts/python.exe` (o que o `exige` do perfil de teste pede). Regista início e fim em FAKE_INST_LOG.
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const [tipo, destino, lock] = process.argv.slice(2);
const log = (ev) => appendFileSync(process.env.FAKE_INST_LOG, `${JSON.stringify({ tipo, destino, lock, ev, pid: process.pid, t: Date.now() })}\n`);
log('inicio');
mkdirSync(destino, { recursive: true });
writeFileSync(join(destino, 'parcial.txt'), 'instalação a meio');
if (process.env.FAKE_INST_FALHA === tipo) { process.stderr.write(`instalação ${tipo} falhou (instalador falso)\n`); process.exit(1); }
const ms = +(process.env.FAKE_INST_DORME_MS ?? 0);
if (ms) await new Promise((r) => setTimeout(r, ms));
if (tipo === 'python') { mkdirSync(join(destino, 'Scripts'), { recursive: true }); writeFileSync(join(destino, 'Scripts', 'python.exe'), 'python falso'); } // projeto anterior #482: a cache só vale com o python
writeFileSync(join(destino, 'marca.json'), JSON.stringify({ tipo, lock: createHash('sha256').update(readFileSync(lock)).digest('hex') }));
rmSync(join(destino, 'parcial.txt'));
log('fim');
