import { expect, test } from '@playwright/test';

test('light and dark preferences survive reload on a responsive homepage', async ({
  page,
}, info) => {
  await page.goto('/');
  for (const theme of ['Dark', 'Light']) {
    await page.getByRole('button', { name: 'Choose appearance' }).click();
    await page.getByRole('menuitemradio', { name: theme, exact: true }).click();
    await page.reload();
    await expect(page.locator('html')).toHaveClass(new RegExp(theme.toLowerCase()));
    await expect(page.locator('html')).toHaveCSS('--holiday-blue', '#2466c8');
    await expect(page.locator('html')).toHaveCSS('--search-button', '#007841');
    const logo = page.getByRole('banner').getByRole('img', { name: 'Best Holidays', exact: true });
    await expect(logo).toHaveAttribute('src', /best-holiday-packages-logo\.png/);
    await expect
      .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: info.outputPath('home-' + theme.toLowerCase() + '.png'),
      caret: 'initial',
      animations: 'disabled',
    });
  }
});
test('find a travel-help answer and recover from an empty search', async ({ page }) => {
  await page.goto('/help');
  const search = page.getByRole('searchbox', { name: 'Search travel help' });
  await search.fill('baggage');
  await page.getByText('How do luggage, flight times and transfers work?', { exact: true }).click();
  await expect(page.getByText(/The travel team can confirm the airline/)).toBeVisible();
  await search.fill('zzzzzzzz');
  await expect(
    page.getByRole('region', { name: 'Frequently asked questions' }).getByRole('status'),
  ).toContainText('0 matching answers');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(page.getByText('How do I find a hotel?', { exact: true })).toBeVisible();
});
