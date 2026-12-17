// Os relatórios JUnit das suítes do manifesto modelo vão para a .forge/relatorios da RAIZ do repositório (a pasta que a CI recolhe). Caso de origem
// (P19-CI, CI 48247990269): o Playwright resolve um destino relativo a partir da pasta da config (frontend/), e o JUnit do E2E ia parar a
// frontend/.forge/relatorios, fora do upload. Teste estático: o manifesto e a config do projeto de exemplo; o comportamento real prova-o o
// config-playwright-real.mjs no job perfil-web-python-ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const suites = JSON.parse(readFileSync(join(AQUI, '..', 'suites.json'), 'utf8')).suites;
const config = readFileSync(join(AQUI, '../../../../exemplos/projeto-minimo-web/frontend/playwright.config.ts'), 'utf8');

test('o manifesto modelo põe cada JUnit em .forge/relatorios/<suíte>.xml, relativo à raiz', () => {
  for (const s of suites.filter((x) => x.formato === 'pytest')) assert.ok(s.comando.includes(`--junitxml=.forge/relatorios/${s.nome}.xml`), s.nome);
  for (const s of suites.filter((x) => x.formato === 'playwright')) assert.equal(s.env.PLAYWRIGHT_JUNIT_OUTPUT_NAME, `.forge/relatorios/${s.nome}.xml`, s.nome);
});

test('a config do Playwright do exemplo resolve o destino do JUnit a partir da raiz do repositório (nunca o junit sem outputFile)', () => {
  assert.match(config, /reporter\.push\(\['junit', \{ outputFile: path\.resolve\(raizDoRepositorio\(\), JUNIT\) \}\]\)/);
  assert.match(config, /git', \['rev-parse', '--show-toplevel'\]/);
  assert.doesNotMatch(config, /\['junit'\]/);
});
