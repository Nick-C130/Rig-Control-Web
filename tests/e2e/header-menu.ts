import { expect, type Page } from '@playwright/test';

// Connect, Settings, Edit Layout, Theme and Sign out are icon buttons in the top bar.
const header = (page: Page) => page.locator('header').first();

export async function clickMenuItem(page: Page, name: string | RegExp): Promise<void> {
  await header(page).getByRole('button', { name, exact: typeof name === 'string' }).click();
}

export async function openSettings(page: Page): Promise<void> {
  await clickMenuItem(page, 'Settings');
}

export async function clickConnect(page: Page): Promise<void> {
  await clickMenuItem(page, 'Connect');
}

export async function clickDisconnect(page: Page): Promise<void> {
  await clickMenuItem(page, 'Disconnect');
}

export async function expectConnected(page: Page, timeout = 10_000): Promise<void> {
  await expect(header(page).getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible({ timeout });
}

export async function expectDisconnected(page: Page, timeout = 5_000): Promise<void> {
  await expect(header(page).getByRole('button', { name: 'Connect', exact: true })).toBeVisible({ timeout });
}
