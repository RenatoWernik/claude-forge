// Lê o playwright.config.ts da pasta atual (o frontend de um projeto) e imprime o que os casos de configuração verificam (porta do
// critico-infra-01-r0-config.mjs do projeto anterior). Não é um teste. O node 22 lê o .ts por type-stripping; precisa do @playwright/test instalado.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const c = (await import(pathToFileURL(join(process.cwd(), 'playwright.config.ts')).href)).default;
const lista = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
console.log(JSON.stringify({
  e2eDb: process.env.E2E_DB ?? null,
  retries: c.retries ?? 0,
  reporters: lista(c.reporter).map((r) => (Array.isArray(r) ? r[0] : r)),
  destinos: Object.fromEntries(lista(c.reporter).filter((r) => Array.isArray(r) && r[1]?.outputFile).map((r) => [r[0], r[1].outputFile])),
  servidores: lista(c.webServer).map((w) => ({ url: w.url ?? null, comando: w.command, reutiliza: w.reuseExistingServer === true })),
}));
