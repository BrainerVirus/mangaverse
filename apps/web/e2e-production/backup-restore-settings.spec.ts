import { readFile } from 'node:fs/promises';

import { expect, type Locator, type Page } from '@playwright/test';

import { currentPing, reloadDurable, test, waitForNewPing, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

/** The chips a token field shows, in order. */
function chipsOf(field: Locator): Locator {
  return field.locator('[data-slot="token-input-token"]');
}

/** Empties a chip field, chips included, and types a fresh list. */
async function retypeTokens(page: Page, field: Locator, text: string): Promise<void> {
  await field.click();
  await field.selectText();
  await page.keyboard.press('Backspace');
  await expect(chipsOf(field)).toHaveCount(0);
  await page.keyboard.type(text);
}

/** Client-side navigation: a full document load would reset the query cache under test. */
async function openAppSettingsFromBackup(page: Page): Promise<void> {
  // The desktop rail and the bottom bar both render a "Settings" link; only one is visible.
  await page.locator('a[aria-label="Settings"]:visible').click();
  await expect(page).toHaveURL(/\/settings$/, { timeout: 20_000 });
  await page.getByRole('button', { name: /^App\b/ }).click();
  await expect(page).toHaveURL(/\/settings\/app$/, { timeout: 20_000 });
}

test('Given a backup exported before a settings edit, When restored, Then app settings show the restored row without a reload', async ({
  page,
  quickOnboarding,
}) => {
  // Exported state: explicit content on.
  await page.goto('/settings/app');
  const explicit = page.getByRole('switch', { name: 'Explicit content' });
  await expect(explicit).not.toBeChecked();
  const beforeExport = await currentPing(page);
  await explicit.click();
  await expect(explicit).toBeChecked();
  await waitForNewPing(page, beforeExport);

  await page.goto('/backup');
  const downloadDone = page.waitForEvent('download');
  // The collapsible section header is also a button named after its title.
  await page.getByRole('button', { name: 'Create backup' }).last().click();
  const backupJson = await readFile(await (await downloadDone).path(), 'utf8');

  // Edit after the export, so the restore has something to roll back.
  await page.goto('/settings/app');
  const beforeEdit = await currentPing(page);
  await page.getByRole('switch', { name: 'Explicit content' }).click();
  await expect(page.getByRole('switch', { name: 'Explicit content' })).not.toBeChecked();
  await waitForNewPing(page, beforeEdit);

  await page.goto('/backup');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(backupJson),
  });
  await expect(page.getByText('Valid backup')).toBeVisible();
  await page.getByRole('button', { name: /^Restore \d+ titles?$/ }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Restore \d+ titles?$/ })
    .click();
  await expect(page.getByText('Restore complete')).toBeVisible({ timeout: 20_000 });

  // No document reload: only the restore's settings invalidation makes the
  // open settings query drop its pre-restore cache entry.
  await openAppSettingsFromBackup(page);
  await expect(page.getByRole('switch', { name: 'Explicit content' })).toBeChecked();

  // The next edit must save the restored row, not the stale one, so a reload
  // cannot flip explicit content back off.
  await page.getByRole('switch', { name: 'Motion' }).click();
  await waitForPingQuiet(page);
  await reloadDurable(page);
  await expect(page.getByRole('switch', { name: 'Explicit content' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Motion' })).toBeChecked();
});

test('Given a typed language list, When it is committed, Then invalid fragments are dropped and the list persists', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/app');

  // The fresh default is `all` (no narrowing), so the token field only renders once
  // the scope is switched to Selected languages — which seeds the list with `en`.
  await page.getByRole('combobox', { name: 'Content language scope' }).click();
  await page.getByRole('option', { name: 'Selected languages' }).click();

  const languages = page.getByRole('textbox', { name: 'Content languages', exact: true });
  await expect(chipsOf(languages)).toHaveText(['en']);

  // `english` is not a code the language codec accepts: a primary subtag is 2–3 ASCII
  // letters, so a 7-letter word is rejected (unlike `zzz`, which is a valid ISO 639-3 tag).
  await retypeTokens(page, languages, 'en, english');
  await languages.press('Tab');
  await expect(chipsOf(languages)).toHaveText(['en']);
  // The rejected fragment is announced on the field instead of dropped silently.
  await expect(languages).toHaveAttribute('aria-invalid', 'true');
  const describedBy = await languages.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(
    'Not language codes, not added: english. Use codes like en or pt-BR.',
  );

  const beforeCommit = await currentPing(page);
  await retypeTokens(page, languages, 'en, ja');
  await languages.press('Enter');
  await expect(chipsOf(languages)).toHaveText(['en', 'ja']);
  await waitForNewPing(page, beforeCommit);

  await reloadDurable(page);
  await expect(
    chipsOf(page.getByRole('textbox', { name: 'Content languages', exact: true })),
  ).toHaveText(['en', 'ja']);
});
