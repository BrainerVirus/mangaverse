import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

const PUBLIC_KEY = 'A'.repeat(43);
// Golden fingerprint for {algorithm: Ed25519, keyId: e2e-key, publicKey: PUBLIC_KEY,
// publisherId: e2e-publisher} under mangaverse.publisher-key.v1.
const DISPLAY_FINGERPRINT = '-Fbs SOE3 KFkr s4qb zsJJ tA';

async function fillKey(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Trust a publisher key' });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel('Publisher ID').fill('e2e-publisher');
  await dialog.getByLabel('Key ID').fill('e2e-key');
  await dialog.getByLabel(/Public key/).fill(PUBLIC_KEY);
  return dialog;
}

test('Given manual publisher key entry, Then fingerprint previews before trust and re-entry shows Trusted without a loop', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/extensions');
  await expect(page.getByRole('region', { name: 'Extensions' })).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByRole('menuitem', { name: 'Trust a publisher key' }).click();
  const dialog = await fillKey(page);
  await expect(dialog.getByRole('button', { name: 'Trust this key' })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Show fingerprint' }).click();
  await expect(dialog.getByTestId('key-trust-fingerprint')).toHaveText(DISPLAY_FINGERPRINT);
  await expect(dialog.getByTestId('key-trust-status')).toHaveText('Not yet trusted');
  await expect(dialog.getByLabel('Publisher ID')).toBeDisabled();

  await dialog.getByRole('button', { name: 'Trust this key' }).click();
  await expect(dialog.getByTestId('key-trust-status')).toHaveText('Trusted', { timeout: 20_000 });
  await expect(dialog.getByRole('button', { name: 'Trust this key' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByRole('menuitem', { name: 'Trust a publisher key' }).click();
  const again = await fillKey(page);
  await again.getByRole('button', { name: 'Show fingerprint' }).click();
  await expect(again.getByTestId('key-trust-status')).toHaveText('Trusted', { timeout: 20_000 });
  await expect(again.getByRole('button', { name: 'Trust this key' })).toHaveCount(0);
});
