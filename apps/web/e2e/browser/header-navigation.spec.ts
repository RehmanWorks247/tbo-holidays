import { expect, type Page, test } from '@playwright/test';

async function openNavigation(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const toggle = page.getByRole('button', { name: 'Open navigation' });
  if (await toggle.isVisible()) await toggle.click();
  await expect(nav).toBeVisible();
  return nav;
}

test('navigate the destination list by keyboard and return focus with Escape', async ({ page }) => {
  await page.goto('/');
  const nav = await openNavigation(page);
  const trigger = nav.getByRole('button', { name: 'Destinations menu' });
  await trigger.press('ArrowDown');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Spain' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(nav.getByRole('link', { name: 'Greece' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  if (await page.getByRole('button', { name: 'Close navigation' }).isVisible()) {
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused();
  }
});

test('switch menus, open a holiday guide and select Paris in France for a package', async ({
  page,
}) => {
  await page.goto('/');
  const nav = await openNavigation(page);
  await nav.getByRole('button', { name: 'Destinations menu' }).click();
  await expect(nav.getByRole('link', { name: 'Explore Antalya' })).toBeVisible();
  await nav.getByRole('button', { name: 'Holiday types menu' }).click();
  await expect(nav.getByRole('link', { name: 'Explore Antalya' })).toBeHidden();
  await nav.getByRole('link', { name: 'All-inclusive holidays' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('All-inclusive holidays');
  await openNavigation(page);
  await nav.getByRole('button', { name: 'Destinations menu' }).click();
  await nav.getByRole('link', { name: 'Paris', exact: true }).click();
  await expect(page).toHaveURL(/\/holidays\?.*destination=131408/);
  const params = new URL(page.url()).searchParams;
  expect(params.get('destinationCountryCode')).toBe('FR');
  expect(params.get('destinationLabel')).toBe('Paris');
  await expect(page.getByRole('link', { name: 'Explore Antalya' })).toBeHidden();
});

test('open by hover or keyboard and dismiss when clicking outside navigation', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  if (await nav.isVisible()) {
    await nav.getByRole('link', { name: 'Destinations', exact: true }).hover();
  } else {
    await page.getByRole('button', { name: 'Open navigation' }).press('Enter');
    await expect(nav.getByRole('link', { name: 'Flights + Hotel' })).toBeFocused();
    await nav.getByRole('button', { name: 'Destinations menu' }).click();
  }
  const featured = nav.getByRole('link', { name: 'Explore Antalya' });
  await expect(featured).toBeVisible();
  const box = await featured.boundingBox();
  if (box && box.y < (page.viewportSize()?.height ?? 0))
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await expect(featured).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(featured).toBeHidden();
});
