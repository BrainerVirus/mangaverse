import { expect } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, openOnboarding, signInOnLanding, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });
// Short enough that the detail page overflows the main column, so it has edges to fade.
test.use({ viewport: { width: 1440, height: 520 } });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Given a long description, Then it folds behind a fade and Show more grows it to full height', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 40_000 });
  const box = page.locator('.expandable-box');
  const height = async () => Math.round((await box.boundingBox())!.height);

  await expect(page.getByRole('button', { name: 'Show more' })).toBeVisible();
  // The W3.2 hero synopsis clamps to ~3 lines (proposal §3.5): collapsedRem 4.5 × 16px root = 72px,
  // where the old stacked description used the ExpandableText default of 7.5rem (120px).
  expect(await height()).toBe(72);

  await page.getByRole('button', { name: 'Show more' }).click();
  await expect.poll(height).toBeGreaterThan(300);
  await page.getByRole('button', { name: 'Show less' }).click();
  await expect.poll(height).toBe(72);
});

test('Given the main column overflows, Then each edge fades only while content is hidden past it', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 40_000 });

  // The page column draws its fade as sticky overlays (::before is the top edge, ::after the
  // bottom one) whose opacity follows the scroll position.
  const fadesAt = async (position: 'top' | 'middle' | 'end') => {
    await page.evaluate((at) => {
      const main = document.querySelector('main')!;
      const max = main.scrollHeight - main.clientHeight;
      main.scrollTop = at === 'top' ? 0 : at === 'end' ? max : max / 2;
    }, position);
    await page.waitForTimeout(250);
    return page.evaluate(() => {
      const main = document.querySelector('main')!;
      return {
        top: parseFloat(getComputedStyle(main, '::before').opacity),
        bottom: parseFloat(getComputedStyle(main, '::after').opacity),
      };
    });
  };

  expect(await fadesAt('top')).toEqual({ top: 0, bottom: 1 });
  const middle = await fadesAt('middle');
  expect(middle.top).toBe(1);
  expect(middle.bottom).toBe(1);
  expect(await fadesAt('end')).toEqual({ top: 1, bottom: 0 });
});

test('Given the onboarding page with its floating action bar, Then the bottom fade is off and the top one still works', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 400 });
  await signInOnLanding(page);
  await openOnboarding(page);
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible({
    timeout: 40_000,
  });
  await expect(page.locator('[data-no-bottom-fade]')).toBeVisible();

  // The route outlet is its own stacking context, so the floating bar cannot be raised above
  // the overlay; the page opts out of the bottom fade instead of being painted over.
  const overlays = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    return {
      top: getComputedStyle(main, '::before').display,
      bottom: getComputedStyle(main, '::after').display,
    };
  });
  expect(overlays).toEqual({ top: 'block', bottom: 'none' });
});
