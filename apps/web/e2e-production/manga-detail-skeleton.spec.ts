import { expect } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test } from './helpers.js';
import { holdLocalDatabase } from './loading-shift.js';

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Given a title that is still loading, When it arrives, Then Back and the cover do not move', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const gate = await holdLocalDatabase(page);
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const back = page.getByRole('button', { name: 'Back' });
  await expect(back).toBeVisible({ timeout: 40_000 });
  // The route eases in for a few hundred ms (a transform, not layout): measure once it rests.
  await page.waitForTimeout(800);
  const before = {
    back: await back.boundingBox(),
    cover: await page.locator('[data-detail-cover]').boundingBox(),
    actions: await page.locator('[data-detail-actions]').boundingBox(),
  };

  gate.release();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 40_000 });
  const after = {
    back: await back.boundingBox(),
    cover: await page.locator('[data-detail-cover]').boundingBox(),
    actions: await page.locator('[data-detail-actions]').boundingBox(),
  };

  // The placeholder is the loaded layout's own boxes: a few pixels of text metrics at most.
  // (The actions row moved below the header in the W3.2 hero, so its width follows the real
  // button labels the skeleton cannot know; Back and the cover keep exact parity.)
  expect(Math.abs(after.back!.y - before.back!.y)).toBeLessThan(1);
  expect(Math.abs(after.back!.x - before.back!.x)).toBeLessThan(1);
  expect(Math.abs(after.cover!.x - before.cover!.x)).toBeLessThan(2);
  expect(Math.abs(after.cover!.y - before.cover!.y)).toBeLessThan(2);
  expect(Math.abs(after.cover!.width - before.cover!.width)).toBeLessThan(2);
  expect(Math.abs(after.cover!.height - before.cover!.height)).toBeLessThan(2);
  expect(after.actions).not.toBeNull();
  expect(Math.abs(after.actions!.y - before.actions!.y)).toBeLessThan(2);
});
