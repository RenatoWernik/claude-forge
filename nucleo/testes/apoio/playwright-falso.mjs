// Um «playwright» falso para os testes do executor em modo lote (P06; o do projeto anterior em versão anterior). Não é um teste.
//   node playwright-falso.mjs <relatório-pronto.json|->
// Escreve o relatório pronto em E2E_RELATORIO (o que o playwright.config.ts faz no modo lote) e imprime o resumo do reporter `list`.
// Com `-` não escreve nenhum relatório (um Playwright que morreu antes de o escrever). Sem E2E_RELATORIO escreve o relatório por omissão da config.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [pronto] = process.argv.slice(2);
if (pronto !== '-') {
  const destino = process.env.E2E_RELATORIO || 'test-results/relatorio.json';
  mkdirSync(dirname(destino), { recursive: true });
  copyFileSync(pronto, destino);
}
const s = pronto === '-' ? { expected: 1, unexpected: 0, flaky: 0, skipped: 0 } : JSON.parse(readFileSync(pronto, 'utf8')).stats;
console.log(`  ${s.expected} passed (1s)`);
if (s.flaky) console.log(`  ${s.flaky} flaky`);
if (s.unexpected) console.log(`  ${s.unexpected} failed`);
process.exit(s.unexpected ? 1 : 0);
