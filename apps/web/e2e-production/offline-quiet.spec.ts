import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 180_000 });

/**
 * The offline shell serves route chunks from the service worker's asset cache. Wait for the
 * worker to control the page (reloading once when needed) and warm each route online so the
 * offline navigation proves the real local surface rather than an uncached chunk.
 */
async function ensureOfflineShell(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (await page.evaluate(() => navigator.serviceWorker.controller !== null)) return;
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 15_000,
    })
    .toBe(true);
}

async function warmRoute(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('[data-page-container]').first()).toBeVisible({ timeout: 30_000 });
}

/**
 * Offline & connection (Option C, Quiet Indicator + In-context). Offline is never a page: the
 * local surfaces keep working and keep their layout, a quiet chip beside the title is the only
 * global cue, and a network action explains itself in place. The connection must hold for ~3s
 * before anything shows (flapping shows nothing).
 */
test('Given the connection drops, Then local pages stay put, a quiet chip appears after the debounce and one polite status explains', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await ensureOfflineShell(page);
  await warmRoute(page, '/settings');
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const before = await page.getByRole('heading', { name: 'Library', level: 1 }).boundingBox();

  await page.context().setOffline(true);
  // Inside the debounce window nothing changes.
  await page.waitForTimeout(1_000);
  await expect(page.locator('[data-slot="connectivity-chip"]')).toHaveCount(0);

  const chip = page.locator('[data-slot="connectivity-chip"]');
  await expect(chip).toHaveText('Offline', { timeout: 10_000 });
  await expect(page.getByTestId('connectivity-status')).toHaveText(
    'You are offline. Your library and downloads still work.',
  );
  // No page, no takeover, no redirect, no alert; the title did not move.
  await expect(page).toHaveURL(/\/library/);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const after = await page.getByRole('heading', { name: 'Library', level: 1 }).boundingBox();
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(1);
  expect(Math.abs((after?.x ?? 0) - (before?.x ?? 0))).toBeLessThanOrEqual(1);
  // Local routes keep working while offline.
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(page.locator('[data-slot="connectivity-chip"]').first()).toHaveText('Offline');

  await page.context().setOffline(false);
  // A quiet, once-only return confirmation; the chip disappears after any queued sync count.
  await expect(page.getByTestId('connectivity-status')).toHaveText(/^Back online\./, {
    timeout: 15_000,
  });
  await expect(page.locator('[data-slot="connectivity-chip"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('connectivity-status')).toHaveText('', { timeout: 15_000 });
});

test('Given a flapping connection under 3s, Then no cue ever shows', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await page.context().setOffline(true);
  await page.waitForTimeout(1_200);
  await page.context().setOffline(false);
  await page.waitForTimeout(4_500);
  await expect(page.locator('[data-slot="connectivity-chip"]')).toHaveCount(0);
  await expect(page.getByTestId('connectivity-status')).toHaveText('');
});

test('Given Discover is opened offline, Then the failure is one in-place note with the Library, never an error page', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await ensureOfflineShell(page);
  await warmRoute(page, '/discover');
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await page.context().setOffline(true);
  await expect(page.locator('[data-slot="connectivity-chip"]').first()).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole('link', { name: 'Discover' }).first().click();
  await expect(page.getByRole('heading', { name: 'Discover', level: 1 })).toBeVisible();
  const note = page.getByTestId('discover-offline-note');
  await expect(note).toBeVisible({ timeout: 30_000 });
  await expect(note).toContainText('Discover needs a connection');
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  await expect(page.getByTestId('discover-all-sections-error')).toHaveCount(0);
  await note.getByRole('button', { name: 'Open library' }).click();
  await expect(page).toHaveURL(/\/library/);
  await page.context().setOffline(false);
});

test('Given reduced motion, Then the chip appears with no animation', async ({
  page,
  quickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await ensureOfflineShell(page);
  await warmRoute(page, '/settings');
  await warmRoute(page, '/backup');
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await page.context().setOffline(true);
  const chip = page.locator('[data-slot="connectivity-chip"]').first();
  await expect(chip).toBeVisible({ timeout: 10_000 });
  const duration = await chip.evaluate((node) => getComputedStyle(node).animationDuration);
  expect(Number.parseFloat(duration)).toBe(0);
  await page.context().setOffline(false);
});

test('Given offline, When Settings and Backup are opened, Then those local surfaces stay usable with only the quiet chip', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await ensureOfflineShell(page);
  await warmRoute(page, '/settings');
  await warmRoute(page, '/backup');
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await page.context().setOffline(true);
  const chip = page.locator('[data-slot="connectivity-chip"]').first();
  await expect(chip).toBeVisible({ timeout: 10_000 });
  await expect(chip).toHaveText('Offline');

  await page.getByRole('link', { name: 'Settings' }).first().click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(page.locator('[data-slot="connectivity-chip"]').first()).toHaveText('Offline');
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('button', { name: /^Backup & restore/ }).click();
  await expect(page).toHaveURL(/\/backup/);
  await expect(page.getByRole('heading', { name: 'Backup & Restore', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('[data-slot="connectivity-chip"]').first()).toHaveText('Offline');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create backup' })).toBeVisible();

  await page.context().setOffline(false);
});
