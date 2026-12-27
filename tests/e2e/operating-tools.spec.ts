import type { Page } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import { test, expect } from '../fixtures/test.ts';
import { startDummyRigctld, type DummyRigctld } from '../fixtures/rigctld-dummy.ts';
import { connectToDummy, disconnectFromDummy } from './connect-helper.ts';
import { openSettings } from './header-menu.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone'] });

// Status bar, band buttons, licence warnings, power control and TX macros under the VFO.
async function setLicence(page: Page, licence: string) {
  await openSettings(page);
  // The modal reopens on whichever tab was used last.
  await page.getByRole('button', { name: 'rigctld', exact: true }).click();
  await page.getByTestId('licence-class').selectOption(licence);
  await page.locator('button:has(svg.lucide-x)').click();
}

test.describe('Operating tools', () => {
  test.setTimeout(90_000);

  let dummy: DummyRigctld;
  test.beforeAll(async () => { dummy = await startDummyRigctld(REPO_ROOT); });
  test.afterAll(async () => { await dummy.stop(); });

  test('bands, licence warnings, power, presets and macros', async ({ page }) => {
    await page.goto('/');
    await connectToDummy(page, dummy);
    const tools = page.getByTestId('operating-tools');
    const frequency = tools.locator('xpath=..').locator('input[type="number"]').first();
    const modeSelect = page.getByTestId('modebw-mode-select-compact');
    const warning = page.getByTestId('privilege-warning');
    let keyerChanged = false;

    try {
      await expect(page.getByTestId('status-bar')).toContainText('Radio connected');
      await expect(page.getByTestId('status-utc')).toContainText('UTC');
      await expect(page.getByTestId('status-tx')).toHaveText('RX');

      await page.getByTestId('band-picker-open').click();
      const picker = page.getByRole('dialog', { name: 'Band picker' });
      await expect(picker).toBeVisible();
      await picker.getByRole('button', { name: 'Close' }).click();
      await expect(picker).toHaveCount(0);

      // Licence and radio power live in General Settings; the power slider reads in watts up to the class limit.
      await setLicence(page, 'foundation');
      const slider = page.getByTestId('rflevels-rfpower-slider');
      await expect(slider).toHaveAttribute('max', '10');
      await slider.fill('7');
      await expect(page.getByTestId('rflevels-rfpower-value')).toHaveText('7 W');
      // The slider sends after a pause; the power warning clears once the radio has the new setting.
      await expect(warning.filter({ hasText: 'Power is about' })).toHaveCount(0);

      // Foundation has no 20 m, so it gets no button; a preset can still take you there to listen.
      await expect(page.getByTestId('band-20m')).toHaveCount(0);
      const presetsToggle = tools.getByRole('button', { name: /Presets/ });
      await presetsToggle.click();
      await tools.getByRole('button', { name: 'FT8 20', exact: true }).click();
      await expect(frequency).toHaveValue('14.074000');
      await expect(warning).toContainText('Outside Foundation privileges');
      await presetsToggle.click();

      await page.getByTestId('band-40m').click();
      await expect(frequency).toHaveValue('7.090000');
      await expect(modeSelect).toHaveValue('LSB');
      await expect(warning).toHaveCount(0);

      await tools.getByRole('button', { name: /Presets/ }).click();
      await tools.getByRole('button', { name: 'FT8 40', exact: true }).click();
      await expect(frequency).toHaveValue('7.074000');

      // A saved frequency and its note are kept by the server, so they are there after a reload.
      await tools.getByRole('button', { name: '+ Save current' }).click();
      await tools.getByLabel('Preset name').fill('Test net');
      await tools.getByLabel('Note').fill('Sundays at eight');
      await tools.getByRole('button', { name: 'Save', exact: true }).click();
      await tools.getByRole('button', { name: '+ Save current' }).click();
      await tools.getByLabel('Preset name').fill('Pileup');
      await tools.getByLabel(/Temporary/).check();
      await tools.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(tools.getByTestId('preset-temp')).toHaveCount(1);
      await page.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith('freq-presets')).forEach(k => localStorage.removeItem(k)));
      await page.reload();
      // The server is still connected to the rig.
      await expect(page.getByTestId('status-bar')).toContainText('Radio connected');
      await tools.getByRole('button', { name: /Presets/ }).click();
      await expect(tools.getByTestId('preset-note')).toHaveText('Sundays at eight');
      await tools.getByRole('button', { name: 'Edit...' }).click();
      // A reload is not a restart: the temporary one is still there.
      await tools.screenshot({ path: '/tmp/presets.png' });
      await expect(tools.getByTestId('preset-temp')).toHaveCount(1);
      await tools.getByRole('button', { name: 'Delete Test net' }).click();
      await tools.getByRole('button', { name: 'Delete Pileup' }).click();
      await tools.getByRole('button', { name: 'Done' }).click();
      await tools.getByRole('button', { name: /Presets/ }).click();

      // Arrow keys: right by the selected step, up by the next one.
      await tools.locator('xpath=..').getByRole('button', { name: '1k', exact: true }).last().click();
      await page.keyboard.press('ArrowRight');
      await expect(frequency).toHaveValue('7.075000');
      await page.keyboard.press('ArrowUp');
      await expect(frequency).toHaveValue('7.078000');

      // Clicking the middle of the 40 m bar (7.000-7.300) tunes there; the wheel steps from it.
      const bar = page.getByTestId('band-bar-tune');
      const box = (await bar.boundingBox())!;
      await bar.click({ position: { x: box.width / 2, y: box.height - 4 } });
      await expect(frequency).toHaveValue('7.150000');
      await tools.locator('xpath=..').getByRole('button', { name: '1k', exact: true }).last().click();
      await frequency.hover();
      await page.mouse.wheel(0, -100);
      await expect(frequency).toHaveValue('7.151000');
      await page.mouse.wheel(0, 100);
      await expect(frequency).toHaveValue('7.150000');

      // Record a voice clip with the browser's fake microphone, then delete it.
      await page.getByTestId('band-40m').click();
      await modeSelect.selectOption('LSB');
      // Only recorded clips have a button; a new one is recorded from the row itself.
      await expect(page.getByTestId('macro-1')).toHaveCount(0);
      await page.getByTestId('macro-add').click();
      await page.waitForTimeout(700);
      await page.getByTestId('macro-record-stop').click();
      await expect(page.getByTestId('macro-1')).toBeEnabled();
      // No backend audio is running here, so the server refuses to key.
      await page.getByTestId('macro-1').click();
      await expect(page.getByText('Start backend audio', { exact: false })).toBeVisible();
      await page.getByTestId('macro-remove').click();
      page.once('dialog', d => void d.accept());
      await page.getByTestId('tx-macros').getByRole('button', { name: /^Remove / }).first().click();
      await expect(page.getByTestId('macro-1')).toHaveCount(0);

      // CW macro through CAT PTT keying.
      await openSettings(page);
      await page.getByRole('button', { name: 'cw', exact: true }).click();
      const keyerToggle = page.getByText('Enable CW Keyer', { exact: true }).locator('xpath=../..').locator('button');
      if (!/bg-emerald-500/.test((await keyerToggle.getAttribute('class')) ?? '')) await keyerToggle.click();
      keyerChanged = true;
      await page.getByRole('button', { name: 'CAT PTT', exact: true }).click();
      await page.locator('button:has(svg.lucide-x)').click();
      await modeSelect.selectOption('CW');
      // Retried: the server refuses until it has heard back that the radio is in CW.
      await expect(async () => {
        if (await page.getByTestId('macro-stop').isDisabled()) await page.getByTestId('macro-1').click();
        await expect(tools).toContainText('Sending: CQ POTA DE ADMIN ADMIN K', { timeout: 1000 });
      }).toPass();
      await page.keyboard.press('Escape');
      await expect(tools).not.toContainText('Sending:');
      await expect(page.getByTestId('macro-stop')).toBeDisabled();
    } finally {
      if (await page.getByRole('dialog').count()) await page.getByRole('button', { name: 'Close' }).click();
      await setLicence(page, 'none');
      if (keyerChanged) {
        await openSettings(page);
        await page.getByRole('button', { name: 'cw', exact: true }).click();
        await page.getByText('Enable CW Keyer', { exact: true }).locator('xpath=../..').locator('button').click();
        await page.locator('button:has(svg.lucide-x)').click();
      }
      await disconnectFromDummy(page);
    }
  });
});

test.describe('Band scan', () => {
  let dummy: DummyRigctld;
  test.beforeAll(async () => { dummy = await startDummyRigctld(REPO_ROOT); });
  test.afterAll(async () => { await dummy.stop(); });

  test('steps through the section and stops when told', async ({ page }) => {
    await page.goto('/');
    await connectToDummy(page, dummy);
    try {
      const tools = page.getByTestId('operating-tools');
      const frequency = page.getByTitle('Click to edit frequency');
      await frequency.fill('14.030000');
      await frequency.press('Enter');
      await expect(tools.getByTestId('scan-status')).toHaveText('CW 14000-14070 kHz', { timeout: 10_000 });
      // Above anything the Dummy rig's S meter reports, so the scan keeps going.
      await tools.getByTestId('scan-level').selectOption({ label: 'S9' });
      await tools.getByTestId('scan-up').click();
      await expect(tools.getByTestId('scan-status')).toContainText('Scanning up');
      await expect(frequency).not.toHaveValue('14.030000', { timeout: 10_000 });
      await tools.getByTestId('scan-stop').click();
      await expect(tools.getByTestId('scan-up')).toBeVisible();
    } finally {
      await disconnectFromDummy(page);
    }
  });
});
