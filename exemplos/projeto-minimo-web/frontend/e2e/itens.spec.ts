import { expect, test, type Page } from '@playwright/test';

// Segura a resposta da lista até o teste a libertar (#577: um estado transitório só se afirma visível com a resposta retida).
async function segurarItens(page: Page) {
  let libertar = () => {};
  const espera = new Promise<void>((r) => { libertar = r; });
  await page.route('**/itens', async (route) => { await espera; await route.continue(); });
  return () => libertar();
}

// o banco do E2E é um só por corrida: cada teste usa um nome que nenhum outro usou
const unico = (base: string) => `${base}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

test('acrescentar um item mostra-o na lista', async ({ page }) => {
  const nome = unico('pão');
  await page.goto('/');
  await page.getByLabel('Nome do item').fill(nome);
  await page.getByRole('button', { name: 'Acrescentar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: nome })).toBeVisible();
});

test('um item repetido mostra o aviso e não entra duas vezes', async ({ page }) => {
  const nome = unico('leite');
  await page.goto('/');
  await page.getByLabel('Nome do item').fill(nome);
  await page.getByRole('button', { name: 'Acrescentar' }).click();
  // o 1.º pedido acaba (o item aparece e o campo esvazia) antes do 2.º: sem esta espera o fim do 1.º apagava o nome do 2.º
  await expect(page.getByRole('listitem').filter({ hasText: nome })).toBeVisible();
  await page.getByLabel('Nome do item').fill(nome);
  await page.getByRole('button', { name: 'Acrescentar' }).click();
  // o Next tem o seu próprio role=alert (o anunciador de rotas): filtra-se pelo texto
  await expect(page.getByRole('alert').filter({ hasText: 'Esse item já existe.' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: nome })).toHaveCount(1);
});

test('mostra «A carregar…» enquanto a lista não chega', async ({ page }) => {
  const estadoCarregar = page.getByRole('status').filter({ hasText: 'A carregar…' });
  const libertar = await segurarItens(page);
  await page.goto('/');
  await expect(estadoCarregar).toBeVisible();
  libertar();
  await expect(estadoCarregar).toBeHidden();
});
