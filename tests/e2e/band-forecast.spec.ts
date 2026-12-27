import { test, expect } from '../fixtures/test.ts';

// The forecast is worked out in the browser from coefficient files the app serves,
// so this checks the built app really does ship them. A typed solar flux keeps it
// independent of any feed.
test('draws the 24-hour band forecast from the built app', async ({ page }) => {
  await page.goto('/');

  const form = page.getByRole('button', { name: 'Save station' });
  const panel = page.getByRole('button', { name: /next 24 hours/i });
  await expect(panel).toBeVisible();
  // The grid is shared server state: put it back for the specs that follow.
  const addedGrid = await form.isVisible();
  if (addedGrid) {
    await page.getByLabel('Grid square').fill('QF56');
    await form.click();
  }

  await panel.click();
  await page.getByLabel('Solar flux').fill('150');
  await page.getByLabel('Forecast to').selectOption('perth');
  await expect(page.getByTestId('forecast-grid').locator('tbody tr')).toHaveCount(8);
  await expect(page.getByTestId('band-forecast')).toContainText(/\d+ km\./);

  await page.getByTestId('band-forecast').screenshot({ path: '/tmp/forecast.png' });

  if (addedGrid) {
    await page.getByTestId('log-my-grid').fill('');
    await page.getByTestId('log-my-grid').press('Enter');
    await expect(form).toBeVisible();
  }
});
