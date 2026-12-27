import { test, expect } from '../fixtures/test.ts';

// Download the park list and borders (from the local fixture), then find a park and see its
// border with the online park lookup blocked.
test('downloads parks, then names them and draws borders without internet', async ({ page, context }) => {
  await context.route('https://api.pota.app/park/**', (route) => route.abort());
  await page.goto('/');

  await page.getByTestId('log-parks').click();
  await page.getByTestId('parks-get-list').click();
  await expect(page.getByTestId('parks-list-status')).toContainText('2 Australian parks');
  await page.getByTestId('parks-centre').fill('AU-9001');
  await page.getByTestId('parks-get-borders').click();
  await expect(page.getByTestId('parks-border-status')).toContainText('Borders for 1 parks');
  await page.keyboard.press('Escape');

  // By name, then by the reference picked.
  await page.getByTestId('log-my-park').fill('fixture rid');
  await page.getByTestId('park-matches').getByRole('button', { name: /AU-9001/ }).click();
  await expect(page.getByTestId('log-my-park')).toHaveValue('AU-9001');
  await expect(page.getByTestId('park-name')).toHaveText('Fixture Ridge National Park');

  await page.getByTestId('log-map-parks').click();
  await expect(page.getByTestId('park-border')).toHaveCount(1);
  await expect(page.getByTestId('park-pin')).toHaveCount(1);
  await page.getByTestId('park-map').screenshot({ path: '/tmp/park-map.png' });

  await page.getByTestId('log-their-park').fill('AU-9002');
  await expect(page.getByTestId('log-their-grid')).toHaveValue(/^QF56/);

  // The log panel is shared by every spec; leave it as found.
  await page.getByTestId('log-their-park').fill('');
  await page.getByTestId('log-my-park').fill('');
  await page.getByTestId('log-my-park').press('Enter');
});
