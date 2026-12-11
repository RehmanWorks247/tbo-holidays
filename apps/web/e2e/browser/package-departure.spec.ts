import { expect, test } from '@playwright/test';

test('chooses a departure on the calendar and keeps typed dates in sync', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.clock.setFixedTime(new Date('2030-08-15T12:00:00Z'));
  const trigger = page.getByRole('button', { name: /Departure date/ });
  await trigger.click();
  const picker = page.getByRole('dialog', { name: 'Choose your departure date' });
  const previous = picker.getByRole('button', { name: /previous month/i });
  const next = picker.getByRole('button', { name: /next month/i });
  const input = picker.getByLabel('Preferred departure date');
  await expect(previous).toBeDisabled();
  await expect(picker.getByRole('button', { name: /14 August 2030/ })).toBeDisabled();
  await next.click();
  await expect(picker.getByRole('grid', { name: 'September 2030' })).toBeVisible();
  await previous.click();
  await expect(picker.getByRole('grid', { name: 'August 2030' })).toBeVisible();
  await next.click();
  await picker.getByRole('button', { name: /16 September 2030/ }).click();
  await expect(input).toHaveValue('2030-09-16');
  await expect(picker.getByRole('gridcell', { name: /16 September 2030/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await picker.getByRole('button', { name: 'Done' }).click();
  await expect(trigger).toContainText('16 Sept 2030');
  await trigger.click();
  await expect(picker.getByRole('grid', { name: 'September 2030' })).toBeVisible();
  await input.fill('2031-01-22');
  await expect(picker.getByRole('grid', { name: 'January 2031' })).toBeVisible();
  expect(await picker.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await picker.getByRole('button', { name: 'Any date' }).click();
  await expect(trigger).toContainText('Any date');
});
