import { test, expect } from '../fixtures/test.ts';

test('a note survives a reload, can be copied and deleted; What\'s new is listed', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const open = () => page.locator('header').first().getByRole('button', { name: 'Notes and changelog' }).click();
  const dialog = page.getByTestId('notes-dialog');
  const text = `e2e note ${Date.now()}`;

  await open();
  await dialog.getByRole('textbox', { name: 'New note' }).fill(text);
  await dialog.getByRole('button', { name: 'Add' }).click();
  const entry = dialog.getByRole('listitem').filter({ hasText: text });
  await expect(entry).toBeVisible();

  await page.reload();
  await open();
  await expect(entry).toBeVisible();
  await dialog.getByRole('button', { name: 'Copy open' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`- ${text}`);
  await page.screenshot({ path: '/tmp/notes.png' });

  await entry.getByRole('button', { name: 'Delete' }).click();
  await entry.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(entry).toHaveCount(0);

  await dialog.getByRole('tab', { name: "What's new" }).click();
  await expect(dialog.getByTestId('changelog')).toContainText('Notes and What\'s new');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
