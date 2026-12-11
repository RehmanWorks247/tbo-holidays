import { expect, test } from '@playwright/test';

test('all six package search controls fit in reading order', async ({ page }, info) => {
  await page.goto('/');
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  const controls = form.locator(':scope > [data-field]');
  await expect(controls).toHaveCount(6);

  for (const width of info.project.name === 'mobile'
    ? [320, 515, 516]
    : [720, 721, 1159, 1160, 1440]) {
    await page.setViewportSize({ width, height: 860 });
    const boxes = await controls.evaluateAll((elements) =>
      elements.map((element) => {
        const { left, right, top, bottom, height } = element.getBoundingClientRect();
        return { left, right, top, bottom, height };
      }),
    );
    for (const [index, box] of boxes.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
      const previous = boxes[index - 1];
      if (previous) {
        expect(
          box.top >= previous.bottom ||
            (Math.abs(box.bottom - previous.bottom) < 1 && box.left >= previous.right),
        ).toBe(true);
      }
    }
    if (width >= 1160) expect(new Set(boxes.map((box) => Math.round(box.bottom))).size).toBe(1);
  }
});
