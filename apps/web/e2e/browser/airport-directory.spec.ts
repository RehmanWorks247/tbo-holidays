import { expect, test } from '@playwright/test';

test('find London City by code and edit a Scottish departure region in a saved enquiry', async ({
  page,
}) => {
  await page.goto('/holidays?planner=1');
  const airport = page.getByRole('combobox', { name: 'Departure airport' });
  await airport.click();
  await expect(airport).toHaveAttribute('aria-expanded', 'true');
  await airport.fill('LCY');
  await expect(airport).toHaveValue('LCY');
  await expect(page.getByRole('option', { name: 'London City LCY' })).toBeVisible();
  await airport.press('ArrowDown');
  await expect(airport).toHaveAttribute('aria-activedescendant', /-LCY$/);
  await airport.press('Enter');
  await airport.fill('Scotland');
  const region = page.getByRole('option', { name: /^Scotland.*ABZ.*EDI.*GLA.*INV.*PIK/ });
  await expect(region).toBeVisible();
  await expect(page.getByRole('option', { name: 'Aberdeen ABZ' })).toBeVisible();
  await region.click();
  await airport.fill('ABZ');
  const aberdeen = page.getByRole('option', { name: 'Aberdeen ABZ' });
  await expect(aberdeen).toHaveAttribute('aria-selected', 'true');
  await aberdeen.click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Review itinerary' }).click();
  await page.waitForURL((url) => url.searchParams.has('plan'));
  const plan = JSON.parse(new URL(page.url()).searchParams.get('plan')!);
  expect(plan.airport).toBe('LCY');
  expect(plan.additionalAirports).toEqual(['EDI', 'GLA', 'INV', 'PIK']);
  await page.reload();
  await expect(
    page.getByText(/London City.*Edinburgh.*Glasgow.*Inverness.*Glasgow Prestwick/),
  ).toBeVisible();
});
