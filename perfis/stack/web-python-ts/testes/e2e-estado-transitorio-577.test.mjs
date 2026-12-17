// #577 (caso de origem, projeto anterior): um teste E2E afirmava o estado «A carregar…» com a API real já sem retenção (unrouteAll antes do clique): o spinner
// dura milissegundos e a asserção apanhava-o ou não conforme a velocidade da máquina. Regra: um estado transitório só se afirma visível enquanto uma
// resposta está retida, isto é, com um route( registado depois do último unrouteAll, no mesmo teste. Aplicada aos specs do projeto de exemplo
// do perfil (exemplos/projeto-minimo-web/frontend/e2e). Porta do e2e-estado-transitorio-577 do projeto anterior (P19-CI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../exemplos/projeto-minimo-web/frontend/e2e');

// Afirmações de visibilidade sobre «A carregar…» sem uma resposta retida: [ficheiro:linha]. A lista só encolhe.
const CONHECIDOS = new Set([]);
export function semRetencao(codigo) {
  const linhas = codigo.split(/\r?\n/);
  const ajudantes = new Set();
  let atual = null;
  for (const l of linhas) {
    const f = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)/.exec(l);
    if (f) atual = f[1];
    else if (atual && /^\S/.test(l) && !/^[}\s]/.test(l)) atual = null;
    if (atual && /\.route\(/.test(l)) ajudantes.add(atual);
  }
  const chamaAjudante = (l) => [...ajudantes].some((a) => new RegExp(`(?<![A-Za-z0-9_.])${a}[(]`).test(l) && !/function\s/.test(l));
  const maus = [], globais = new Set();
  let variaveis = globais, temRoute = false; // as variáveis são do teste onde nascem (`texto` noutro teste do mesmo ficheiro não conta)
  linhas.forEach((l, i) => {
    if (/^\s*(test|it)(\.\w+)?\(/.test(l) && !/^\s*test\.describe/.test(l)) { temRoute = false; variaveis = new Set(globais); }
    const v = /^\s*(?:const|let|var)\s+(\w+)\s*=.*A carregar/.exec(l);
    if (v) variaveis.add(v[1]);
    if (/\.unrouteAll\(/.test(l)) temRoute = false;
    if (/\.route\(/.test(l) || chamaAjudante(l)) temRoute = true;
    const afirma = /toBeVisible\(\)/.test(l) && (/A carregar/.test(l) || [...variaveis].some((x) => new RegExp(`expect[(][ ]*${x}[ ]*[,)]`).test(l)));
    if (afirma && !temRoute) maus.push(i + 1);
  });
  return maus;
}

test('#577 corpus: o padrão do caso de origem é apanhado e o corrigido passa', () => {
  const origem = [
    'test("estados", async ({ page }) => {',
    '  await page.route("**/api/x", async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });',
    '  await expect(page.getByRole("status").filter({ hasText: "A carregar o plano…" })).toBeVisible();',
    '  await page.unrouteAll({ behavior: "wait" });',
    '  await alerta.getByRole("button", { name: "Tentar de novo" }).click();',
    '  await expect(page.getByRole("status").filter({ hasText: "A carregar o plano…" })).toBeVisible();',
    '});',
  ].join('\n');
  assert.deepEqual(semRetencao(origem), [6]);
  const corrigido = origem.replace('  await alerta', '  libertar = await segurarPlano(page);\n  await page.route("**/api/x", async (route) => { await espera; await route.continue(); });\n  await alerta');
  assert.deepEqual(semRetencao(corrigido), []);
  // um segundo teste do mesmo ficheiro não herda a retenção do primeiro
  const dois = ['test("a", async () => {', '  await page.route("**/x", r => r.continue());', '});', 'test("b", async () => {', '  await expect(page.getByText("A carregar…")).toBeVisible();', '});'].join('\n');
  assert.deepEqual(semRetencao(dois), [5]);
});

// #617: o spec corrigido afirma o estado por uma variável; a checagem tem de poder falhar nele (mutação do revisor de Spec do fecho: apagar o 2.º `segurarPlano` = o bug de origem)
test('#617 corpus: a afirmação por variável é seguida (o localizador diz «A carregar»); um ajudante que regista o route conta; sem route depois do unrouteAll é apanhada', () => {
  const base = [
    'async function segurarPlano(page) {',
    '  await page.route("**/api/x", async (route) => { await espera; await route.continue(); });',
    '}',
    'test("estados", async ({ page }) => {',
    '  const estadoCarregar = page.getByRole("status").filter({ hasText: "A carregar o plano…" });',
    '  let libertar = await segurarPlano(page);',
    '  await expect(estadoCarregar).toBeVisible();',
    '  await page.unrouteAll({ behavior: "wait" });',
    '  libertar = await segurarPlano(page);',
    '  await expect(estadoCarregar).toBeVisible();',
    '});',
  ];
  assert.deepEqual(semRetencao(base.join('\n')), [], 'com o ajudante a registar o route depois do unrouteAll');
  assert.deepEqual(semRetencao(base.filter((_, i) => i !== 8).join('\n')), [9], 'sem o 2.º segurarPlano: o bug de origem');
  assert.deepEqual(semRetencao(base.filter((_, i) => i !== 8).join('\n').replace('await segurarPlano(page);', 'await page.route("**/x", (r) => r.continue());')), [9], 'um route antes do unrouteAll não vale depois dele');
  assert.deepEqual(semRetencao(base.map((l) => l.replace('estadoCarregar', 'outro')).filter((_, i) => i !== 8).join('\n')), [9], 'outra variável com o mesmo localizador também');
  assert.deepEqual(semRetencao(['test("a", async () => {', '  const ok = page.getByText("Pronto");', '  await expect(ok).toBeVisible();', '});'].join('\n')), [], 'uma variável que não é «A carregar» não conta');
});

test('#577: nenhum spec do projeto de exemplo afirma «A carregar…» visível sem uma resposta retida', () => {
  const specs = readdirSync(E2E).filter((n) => n.endsWith('.spec.ts'));
  assert.ok(specs.length > 0, 'o projeto de exemplo não tem specs');
  const achados = [];
  for (const f of specs) for (const n of semRetencao(readFileSync(path.join(E2E, f), 'utf8'))) if (!CONHECIDOS.has(`:${n}`)) achados.push(`:${n}`);
  assert.deepEqual(achados, [], 'segura a resposta com um portão (route + Promise) e liberta-a depois da asserção; ver #577');
});

test('#617 mutação fixa: apagar o segurarItens do itens.spec.ts do exemplo (o bug do #577) faz a checagem falhar', () => {
  const texto = readFileSync(path.join(E2E, 'itens.spec.ts'), 'utf8');
  assert.deepEqual(semRetencao(texto), [], 'o spec passa');
  const chamada = 'const libertar = await segurarItens(page);';
  assert.ok(texto.includes(chamada), 'o spec tem a retenção');
  assert.ok(semRetencao(texto.replace(chamada, '')).length > 0, 'sem a retenção a checagem tem de acusar a asserção seguinte');
});