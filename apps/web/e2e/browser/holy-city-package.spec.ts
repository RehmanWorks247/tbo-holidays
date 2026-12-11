import { expect, test } from '@playwright/test';

import { expectHolidayResults } from './holiday-search-helpers';

for (const [city, gateway, base, transfer, full] of [
  ['Makkah', 'Jeddah (JED)', '£960', '£68', '£1,028'],
  ['Madinah', 'Madinah (MED)', '£970', '£32', '£1,002'],
] as const) {
  test(
    city + ' sample holiday keeps the inbound gateway, transfer and price across booking steps',
    async ({ page }) => {
      await page.goto('/');
      const form = page.getByRole('form', { name: 'Search flights and hotels' });
      await form.getByRole('combobox', { name: 'Destination or hotel name' }).fill(city);
      await form.getByRole('combobox', { name: 'Destination or hotel name' }).press('Escape');
      await form.getByLabel('Number of nights').selectOption('3');
      await form.getByRole('button', { name: /Departure date/ }).click();
      await page.getByLabel('Preferred departure date').fill('2030-01-08');
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await form.getByRole('button', { name: 'Search', exact: true }).click();
      await expectHolidayResults(page);
      await expect(page.locator('article')).toHaveCount(2);
      await page.getByRole('button', { name: 'Total price', exact: true }).click();
      const card = page.locator('article').first();
      await expect(card).toContainText(base);
      await card.getByText('Flights included', { exact: true }).click();
      await expect(card).toContainText(gateway.slice(-4, -1));
      await card.getByRole('link', { name: 'View deal' }).click();
      const itinerary = page.getByRole('region', { name: 'Your sample return flights' });
      const code = gateway.slice(-4, -1);
      await expect(itinerary.getByText(code, { exact: true })).toHaveCount(2);
      await expect(page.getByRole('article').first()).toContainText(base);
      await page
        .getByRole('link', { name: /Continue with/ })
        .first()
        .click();
      const summary = page.getByRole('complementary', { name: 'Your booking summary' });
      await expect(summary).toContainText(base);
      await expect(page.getByLabel('Select pick-up point').locator('option:checked')).toHaveText(
        gateway + ' airport',
      );
      await page.getByRole('radio', { name: 'Shuttle, ' + transfer + ' return' }).check();
      await expect(summary).toContainText(gateway + ' airport ↔ ' + city + ' hotel');
      await expect(summary).toContainText(full);
      await expect(summary.getByText(code, { exact: true })).toHaveCount(2);
      await page
        .getByRole('link', { name: 'Use these preferences for a real package enquiry' })
        .click();
      await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
      await expect(page.getByText(/Airport transfers requested/)).toBeVisible();
      const plan = JSON.parse(new URL(page.url()).searchParams.get('plan')!);
      expect(plan).toMatchObject({
        departure: '2030-01-08',
        transfers: true,
        board: 'Breakfast',
        stops: [{ city, nights: 3 }],
        rooms: [{ adults: 2, childrenAges: [] }],
      });
    },
  );
}
