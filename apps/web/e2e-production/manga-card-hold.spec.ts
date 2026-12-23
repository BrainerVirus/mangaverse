import { expect, type Locator } from '@playwright/test';

import { seedLibrary, test } from './helpers.js';

/**
 * The cover hold in the engine phones use (#770, `@webkit`). iOS sends no `contextmenu` for a
 * hold, so the timer alone must open the peek. WebKit has no raw touch input in Playwright, so
 * the pointer events are dispatched; `manga-card-touch.spec.ts` drives a real finger on Chromium.
 */
test.use({ viewport: { width: 390, height: 844 } });

async function press(target: Locator, type: 'pointerdown' | 'pointerup' | 'click') {
  await target.dispatchEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerType: 'touch',
    isPrimary: true,
    detail: type === 'click' ? 1 : 0,
  });
}

test(
  'Given saved covers, When one is held, Then it peeks; a scroll cancels it and a held heart removes nothing',
  { tag: '@webkit' },
  async ({ page, quickOnboarding, mockMangaDex }) => {
    test.setTimeout(180_000);
    await seedLibrary(page, 30);
    await page.goto('/library');
    const cards = page.locator('[data-library-card]');
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    const face = cards.first().locator('[data-roving-index]');
    const heart = cards.first().locator('[data-library-heart]');
    const sheet = page.getByRole('dialog', { name: /^Actions for/ });
    await expect(heart).toHaveAttribute('aria-pressed', 'true');

    // The page moves under a resting finger: that is a scroll, not a hold.
    await press(face, 'pointerdown');
    const moved = await page.evaluate(async () => {
      const main = document.querySelector('main');
      const top = () => window.scrollY + (main?.scrollTop ?? 0);
      const from = top();
      window.scrollBy(0, 60);
      main?.scrollBy(0, 60);
      await new Promise((resolve) => setTimeout(resolve, 100));
      return top() - from;
    });
    expect(moved).toBeGreaterThan(0);
    await page.waitForTimeout(700);
    await press(face, 'pointerup');
    await expect(sheet).toHaveCount(0);

    for (const held of [face, heart]) {
      await press(held, 'pointerdown');
      await page.waitForTimeout(700);
      await press(held, 'pointerup');
      await press(held, 'click');
      await expect(sheet).toBeVisible();
      await page.waitForTimeout(500);
      await expect(sheet).toBeVisible();
      await expect(page).toHaveURL(/\/library/);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(heart).toHaveAttribute('aria-pressed', 'true');
    }
  },
);
