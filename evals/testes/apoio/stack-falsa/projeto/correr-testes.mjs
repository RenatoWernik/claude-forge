// o «executor de testes» da stack falsa: cada função exportada de testes/*.mjs é um teste; no fim, a linha de resumo do formato falsa-resumo
import { readdirSync } from 'node:fs';

const ficheiros = readdirSync(new URL('./testes/', import.meta.url)).filter((f) => f.endsWith('.mjs')).sort();
let passaram = 0, falharam = 0;
for (const f of ficheiros) {
  const m = await import(`./testes/${f}`);
  for (const [nome, t] of Object.entries(m)) {
    try { await t(); passaram++; console.log(`ok ${f}:${nome}`); } catch { falharam++; console.log(`FALHOU ${f}:${nome}`); }
  }
}
console.log(`resumo: ${passaram} passaram, ${falharam} falharam`);
process.exitCode = falharam ? 1 : 0;
