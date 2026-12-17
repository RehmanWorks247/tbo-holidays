import { expect, test } from '@playwright/test';

test('the storefront uses its local display and reading fonts', async ({ page }) => {
  const fontResponses: string[] = [];
  page.on('response', (response) => {
    if (response.request().resourceType() === 'font' && response.ok()) {
      fontResponses.push(response.url());
    }
  });
  await page.goto('/');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(heading).toHaveCSS('font-family', /^"Bricolage Grotesque"/);
  await expect(heading).toHaveCSS('font-style', 'normal');
  await expect(heading.locator('span').last()).toHaveCSS('font-style', 'normal');
  await expect(page.locator('body')).toHaveCSS('font-family', /^"Source Sans 3"/);
  const paths = fontResponses.map((url) => new URL(url));
  expect(paths.every((url) => url.origin === new URL(page.url()).origin)).toBe(true);
  expect(paths.some((url) => url.pathname.startsWith('/fonts/bricolage-grotesque-'))).toBe(true);
  expect(paths.some((url) => url.pathname.startsWith('/fonts/sourcesans3-'))).toBe(true);
});
