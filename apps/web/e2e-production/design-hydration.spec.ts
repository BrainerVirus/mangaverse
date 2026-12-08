import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

/**
 * #437: the /design-system demos mount real overlays, and a server/client split
 * in the Dialog adapter used to insert the closed dialog's portal ahead of the
 * markup the server rendered after the trigger. React reported one #418 and
 * regenerated the page. Collect every error from the navigation on, then drive
 * the Dialog and Sheet demos so the guard also proves the fix did not break
 * them.
 */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

test('Given a completed first run, When /design-system loads, Then hydration raises no error and the overlay demos still open', async ({
  page,
  quickOnboarding,
}) => {
  const errors = collectErrors(page);

  await page.goto('/design-system', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Design system' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('section-components')).toBeVisible();

  // The demos keep their behavior: the dialog opens and closes, and the sheet
  // opens and dismisses with Escape.
  await page.getByTestId('dialog-trigger').click();
  const dialog = page.getByRole('dialog', { name: 'A focused decision' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog).toBeHidden();

  await page.getByTestId('sheet-trigger').click();
  const sheet = page.getByRole('dialog', { name: 'Quick settings' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // React recovers from a mismatch silently in the DOM, so the page error is
  // the only signal. A clean run logs neither #418 nor any other error.
  expect(errors).toEqual([]);
});
