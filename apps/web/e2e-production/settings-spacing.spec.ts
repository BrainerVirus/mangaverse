import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

/**
 * Settings → App, signed-in Sync card: the status panel's action row and the
 * `Signed-in devices` heading are separate panels, so they keep the DESIGN.md §4
 * 16px stack gap instead of sitting flush. Measured on the production build at the
 * phone and desktop viewports in light and dark. Screenshots land in SETTINGS_SHOT_DIR
 * when set (scratch in worker runs); nothing is committed.
 */
test.describe.configure({ timeout: 120_000 });

const SHOT_DIR = process.env.SETTINGS_SHOT_DIR;
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/theme');
  await expect(page.getByRole('heading', { level: 1, name: 'Theme' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('heading', { level: 2, name: 'Appearance' })).toBeVisible({
    timeout: 30_000,
  });
  const mode = page.getByRole('radiogroup', { name: 'Color mode' });
  const dark = mode.getByRole('radio', { name: 'Dark', exact: true });
  const isDark = (await dark.getAttribute('aria-checked')) === 'true';
  if (isDark !== (theme === 'dark')) {
    await mode
      .getByRole('radio', { name: theme === 'dark' ? 'Dark' : 'Light', exact: true })
      .click();
  }
  await expect(page.locator('html')).toHaveClass(
    theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b).*$/,
  );
}

/** Rounded vertical gap between the status action row and the devices heading, in CSS px. */
async function syncPanelsGap(page: Page): Promise<number> {
  return page.evaluate(() => {
    const heading = [...document.querySelectorAll('h3')].find(
      (node) => node.textContent?.trim() === 'Signed-in devices',
    );
    const deleteButton = [...document.querySelectorAll('button')].find(
      (node) => node.textContent?.trim() === 'Delete my sync data…',
    );
    if (heading === undefined || deleteButton === undefined) {
      throw new Error('Signed-in Sync panels are not mounted');
    }
    const row = deleteButton.parentElement!;
    return Math.round(heading.getBoundingClientRect().top - row.getBoundingClientRect().bottom);
  });
}

const VIEWPORTS = [
  { name: 'phone-393', width: 393, height: 852 },
  { name: 'desktop-1440', width: 1440, height: 900 },
] as const;

test('Given Settings → App signed-in, Then the Sync status row and signed-in devices heading keep a 16px gap', async ({
  page,
  quickOnboarding,
}) => {
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const theme of ['light', 'dark'] as const) {
      await test.step(`${viewport.name} ${theme}`, async () => {
        await setTheme(page, theme);
        await page.goto('/settings/app');
        await expect(page.getByRole('heading', { level: 1, name: 'App settings' })).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.getByRole('button', { name: 'Sync now' })).toBeVisible({
          timeout: 30_000,
        });
        await expect(
          page.getByRole('heading', { name: 'Signed-in devices', exact: true }),
        ).toBeVisible();
        // DESIGN.md §4 stack rhythm is gap-4 (16px); allow sub-pixel box rounding only.
        const gap = await syncPanelsGap(page);
        expect(gap, `${viewport.name} ${theme} sync panel gap`).toBeGreaterThanOrEqual(15);
        expect(gap, `${viewport.name} ${theme} sync panel gap`).toBeLessThanOrEqual(17);
        if (SHOT_DIR) {
          await page.waitForTimeout(350);
          await page.screenshot({
            path: join(SHOT_DIR, `sync-signed-in-${viewport.name}-${theme}.png`),
            fullPage: true,
          });
          const syncCard = page
            .locator('div.rounded-box.bg-card')
            .filter({ has: page.getByRole('heading', { name: 'Sync', exact: true }) })
            .first();
          await syncCard.screenshot({
            path: join(SHOT_DIR, `sync-signed-in-${viewport.name}-${theme}-card.png`),
          });
        }
      });
    }
  }
});
