import { test, expect } from '../fixtures/test.ts';

test('auto-record is off until switched on, and remembers its S level', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const auto = page.getByTestId('auto-record');
  const level = page.getByRole('combobox', { name: 'Auto-record S level' });
  await expect(auto).toHaveAttribute('aria-pressed', 'false');
  await expect(level).toHaveCount(0);

  await auto.click();
  await level.selectOption({ label: 'S7' });
  await page.reload();
  await expect(auto).toHaveAttribute('aria-pressed', 'true');
  await expect(level).toHaveValue('-12');
});
