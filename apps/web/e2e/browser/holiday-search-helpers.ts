import { expect, type Page } from '@playwright/test';

export async function openSearchEditor(page: Page) {
  const edit = page.getByRole('button', { name: /Edit search/ });
  await page.getByRole('tablist', { name: 'Travel search' }).or(edit).first().waitFor();
  if (await edit.isVisible()) await edit.click();
}

export async function clearPackageAirports(page: Page) {
  const airport = page.getByRole('combobox', { name: 'Departure airport', exact: true });
  await airport.click();
  await page.getByRole('option', { name: 'Any departure airport', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
}

export async function expectHolidayResults(page: Page) {
  await expect(page).toHaveURL(
    (url) => url.pathname === '/holidays' && url.searchParams.has('departureAirports'),
  );
  const query = new URL(page.url()).searchParams;
  expect(query.has('plan')).toBe(false);
  expect(query.has('search')).toBe(false);
  return query;
}
