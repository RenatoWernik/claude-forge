// INFRA-01 Ronda −1 (crítico): a «suíte pesada» falsa do C5. Não é um teste.
//   node critico-infra-01-r0-registo.mjs <registo> <id> <alvo> <teto_ms> [segura_ms=4000]
// Regista a entrada, espera até o registo ter <alvo> entradas (ou o teto), fica mais <segura_ms> e regista a saída. Com 3 vagas as 3 primeiras
// encontram-se sempre; com menos vagas (uma trava órfã por recuperar) ninguém chega a 3; sem limite, as outras entram durante o <segura_ms>.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const [log, id, alvo, teto, segura = '4000'] = process.argv.slice(2);
const linha = (ev) => appendFileSync(log, `${JSON.stringify({ id, ev, t: Date.now(), pid: process.pid })}\n`);
const entradas = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('"entra"')).length : 0);
linha('entra');
const t0 = Date.now();
while (Date.now() - t0 < +teto && entradas() < +alvo) await new Promise((r) => setTimeout(r, 100));
await new Promise((r) => setTimeout(r, +segura));
linha('sai');
console.log('ok');