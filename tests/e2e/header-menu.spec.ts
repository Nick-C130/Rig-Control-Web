import { test, expect } from '../fixtures/test.ts';

// The top bar holds every app action directly: no hamburger menu and no UI scale control.
test.describe('Top bar controls', () => {
  for (const [label, width] of [['compact', 1600], ['phone', 360]] as const) {
    test(`${label}: actions are buttons in the header`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');

      const header = page.locator('header').first();
      for (const name of ['Settings', 'Edit Layout', 'Notes and changelog']) {
        await expect(header.getByRole('button', { name, exact: true })).toBeVisible();
      }
      await expect(header.getByRole('button', { name: /^(Dis)?[Cc]onnect$/ })).toBeVisible();
      await expect(header.getByRole('button', { name: /Theme$/ })).toBeVisible();
      await expect(header.getByRole('button', { name: /^Sign out/ })).toBeVisible();
      await expect(header.getByTitle('Menu')).toHaveCount(0);
      await expect(page.getByTestId('ui-scale-value')).toHaveCount(0);
      await expect(header.getByTestId('status-bar')).toBeVisible();
      if (label === 'compact') expect((await header.boundingBox())!.height).toBeLessThan(48);

      await header.getByRole('button', { name: 'Edit Layout' }).click();
      await header.getByRole('button', { name: 'Exit Layout Editor' }).click();
    });
  }
});
