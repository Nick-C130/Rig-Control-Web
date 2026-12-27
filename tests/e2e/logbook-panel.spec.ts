import fs from 'fs';
import { test, expect } from '../fixtures/test.ts';

// The log, park-to-park entry, activation count and POTA export, with no radio and no Wavelog.
test('logs a QSO and exports it for POTA', async ({ page, context }) => {
  // The POTA button opens pota.app; keep the test off the real site.
  await context.route('https://pota.app/**', (route) => route.fulfill({ body: 'pota', contentType: 'text/html' }));
  await context.route('https://api.pota.app/park/**', (route) => route.fulfill({ json: { grid6: 'PF95OW' } }));
  await page.goto('/');

  await page.getByRole('button', { name: 'Logbook setup' }).click();
  await page.getByTestId('log-setup-stationCallsign').fill('VK2ABC');
  await page.getByTestId('log-setup-save').click();
  await expect(page.getByRole('status').filter({ hasText: 'Station saved' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByTestId('log-my-park').fill('au-0001');
  await page.getByTestId('log-my-park').press('Enter');
  await expect(page.getByTestId('log-count')).toHaveText('0/10');

  // Save where we are, move away, and pick it again.
  await page.getByTestId('log-location-new').click();
  await page.getByTestId('log-location-name').fill('Royal NP');
  await page.getByTestId('log-location-save').click();
  await expect(page.getByTestId('log-location')).toContainText('Royal NP');
  await page.getByTestId('log-my-park').fill('');
  await page.getByTestId('log-my-park').press('Enter');
  await expect(page.getByTestId('log-count')).toHaveCount(0);
  await page.getByTestId('log-location').selectOption({ label: 'Royal NP · VK2ABC · AU-0001' });
  await expect(page.getByTestId('log-my-park')).toHaveValue('AU-0001');

  await page.getByTestId('log-my-grid').fill('QF56');
  await page.getByTestId('log-my-grid').press('Enter');

  // The spot list measures from the same grid (the mocked POTA spot gives only a callsign).
  await expect(page.getByRole('cell', { name: /^~\d+ km$/ }).first()).toBeVisible();

  await page.getByTestId('log-freq').fill('14.285');
  await page.getByTestId('log-call').fill('vk3xyz');
  await page.getByTestId('log-their-park').fill('AU-0100');
  // Their park places them, and the map zooms to that one path while they are being entered.
  await expect(page.getByTestId('log-their-grid')).toHaveValue('PF95OW');
  await expect(page.getByTestId('map-caption')).toContainText(/VK3XYZ: \d+ km/);
  // Reports style the map as they are typed: sent on the path, received on the ring.
  await page.getByTestId('log-rst-sent').fill('31');
  await page.getByTestId('log-rst-rcvd').fill('59+40');
  await expect(page.getByTestId('map-path')).toHaveAttribute('stroke', 'hsl(0, 85%, 55%)');
  await expect(page.getByTestId('map-path')).toHaveAttribute('stroke-dasharray', '9 4');
  await expect(page.getByTestId('map-ring')).toHaveAttribute('stroke', 'hsl(240, 85%, 55%)');
  await page.getByTestId('contact-map').screenshot({ path: '/tmp/map.png' });

  // Spot DX shows what would be posted; with no cluster connected it cannot be.
  await page.getByTestId('log-spot-dx').click();
  await expect(page.getByTestId('spot-dx-call')).toHaveValue('VK3XYZ');
  await expect(page.getByTestId('spot-dx-freq')).toHaveValue('14.285');
  await expect(page.getByTestId('spot-dx-post')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByTestId('log-call').press('Enter');

  await expect(page.getByTestId('log-row')).toHaveCount(1);
  await expect(page.getByTestId('log-count')).toHaveText('1/10');
  await expect(page.getByTestId('log-call')).toHaveValue('');
  await expect(page.getByTestId('log-sync')).toHaveText('Local only');
  await expect(page.getByTestId('map-contact')).toHaveCount(1);
  await expect(page.getByTestId('map-caption')).toContainText('1 contact mapped');
  await page.screenshot({ path: '/tmp/logbook.png' });

  await page.getByTestId('log-freq').fill('14.285');
  await page.getByTestId('log-their-park').fill('AU-0100');
  await page.getByTestId('log-call').fill('VK3XYZ');
  await expect(page.getByTestId('log-dupe')).toBeVisible();

  await page.getByTestId('log-pota').click();
  const download = page.waitForEvent('download');
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Export and open pota.app' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^VK2ABC@AU-0001-\d{8}\.adi$/);
  const adif = fs.readFileSync(await file.path(), 'utf-8');
  expect(adif).toContain('<CALL:6>VK3XYZ');
  expect(adif).toContain('<SIG_INFO:7>AU-0100');
  await expect(await popup).toHaveURL('https://pota.app/#/user/logs');
});
