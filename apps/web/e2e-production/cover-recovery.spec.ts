import { expect, type Page } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, TINY_JPEG, test } from './helpers.js';
import { seedShelves } from './library-seed.js';
import { observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';
import { routeMangaDexImages } from './mangadex-route.js';
import { alerts, openPhone, shoot } from './quiet-phone.js';

/**
 * Covers that fail while titles are fine (#766): each becomes a coloured card with the title's
 * initial in the cover's own box, and comes back by itself once the images work.
 */
test.describe.configure({ timeout: 150_000 });

const rail = (page: Page) => page.locator('[data-discover-section-rail]').first();
const initials = (page: Page) => rail(page).locator('[data-cover-initial]');
const covers = (page: Page) => rail(page).locator('img[data-cover-url]');

const cardBoxes = (page: Page) =>
  rail(page)
    .locator('[data-manga-cover]')
    .filter({ visible: true })
    .evaluateAll((covers) =>
      covers.map((cover) => {
        const { width, height } = cover.getBoundingClientRect();
        return { width, height };
      }),
    );

for (const engine of ['chromium', 'webkit'] as const) {
  test(`Given images that are down, Then covers show initials and return by themselves without a shift (${engine})`, async ({
    browser,
    baseURL,
  }) => {
    const { page, gateway, close } = await openPhone(engine, browser, baseURL);
    try {
      gateway.image = () => 'down';
      await page.goto('/discover');
      await expect(page.locator('[data-discover-section-rail]')).toHaveCount(6, {
        timeout: 60_000,
      });
      // Covers load near the screen, and the first section starts at the end of it.
      await rail(page).scrollIntoViewIfNeeded();
      await expect.poll(() => initials(page).count(), { timeout: 30_000 }).toBeGreaterThan(2);
      // The chart's covers are framed art of their own size; the letter keeps to their box.
      const chart = page.getByTestId('discover-section-popular');
      await chart.scrollIntoViewIfNeeded();
      const letter = chart.locator('[data-cover-initial]').first();
      await expect(letter).toBeVisible({ timeout: 30_000 });
      const [art, card] = await Promise.all([
        chart.locator('[data-manga-cover]').first().boundingBox(),
        letter.boundingBox(),
      ]);
      expect(card).toEqual(art);
      await expect(initials(page).first()).toHaveText('Q');
      await expect(page.locator('[data-poster-hero] [data-cover-initial]').first()).toBeVisible();
      const before = await cardBoxes(page);
      for (const { width, height } of before) expect(height / width).toBeCloseTo(1.5, 1);
      await page.waitForTimeout(1_000);
      await shoot(page, `${engine}-covers-failed`);

      // The host is checked with a few covers, not with every one that failed.
      const asked = [...gateway.imageUrls];
      await page.waitForTimeout(12_000);
      const again = gateway.imageUrls.slice(asked.length).filter((url) => asked.includes(url));
      expect(again.length, again.join('\n')).toBeLessThanOrEqual(6);

      gateway.image = () => 'ok';
      await expect.poll(() => covers(page).count(), { timeout: 40_000 }).toBeGreaterThan(2);
      await expect(rail(page).locator('[data-cover-initial]:not(:has(img))')).toHaveCount(0);
      expect(await cardBoxes(page)).toEqual(before);
      const shifts = await readShifts(page);
      expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
      expect(await alerts(page)).toEqual([]);
      expect(gateway.refused).toBe(0);
      await page.waitForTimeout(1_000);
      await shoot(page, `${engine}-covers-back`);
    } finally {
      await close();
    }
  });
}

for (const [name, viewport] of [
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1440, height: 900 }],
] as const) {
  test(`Given a title page whose cover is down, Then the art shows the initial and returns by itself (${name})`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize(viewport);
    await observeLayoutShift(page);
    let down = true;
    await routeMangaDexImages(page, 'covers', (route) =>
      down
        ? route.fulfill({ status: 503, body: '' })
        : route.fulfill({ status: 200, contentType: 'image/jpeg', body: TINY_JPEG }),
    );
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    const art = page.locator('[data-detail-cover]');
    const initial = art.locator('[data-cover-initial]');
    await expect(initial).toBeVisible({ timeout: 30_000 });
    await expect(initial).toHaveText(/^\S$/);
    await page.waitForTimeout(1_500);
    const before = await art.boundingBox();
    const moved = sumShifts(await readShifts(page));
    await shoot(page, `title-${name}-failed`);

    down = false;
    await expect(art.locator('img[data-cover-url]').first()).toBeVisible({ timeout: 40_000 });
    expect(await art.boundingBox()).toEqual(before);
    expect(await art.locator('img').first().boundingBox()).toEqual(await initial.boundingBox());
    expect(sumShifts(await readShifts(page))).toBe(moved);
  });
}

// #840: failed covers in the library show title initials across shelves and wall, then recover on their own.
test('Given library covers that fail to load, Then they show initials and recover automatically without a shift', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await seedShelves(page, {
    titles: 5,
    reading: 1,
    names: ['Amber Blade', 'Cobalt Echo', 'Dusk Garden', 'Ember Road', 'Frost Signal'],
  });

  let down = true;
  await page.unroute('**/covers/**');
  await routeMangaDexImages(page, 'covers', (route) =>
    down
      ? route.fulfill({ status: 503, body: '' })
      : route.fulfill({ status: 200, contentType: 'image/jpeg', body: TINY_JPEG }),
  );
  await observeLayoutShift(page);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });

  const libraryInitials = page.locator('main [data-cover-initial]');
  await expect.poll(() => libraryInitials.count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(5);
  await expect(
    page.getByRole('region', { name: 'Continue reading' }).locator('[data-cover-initial]'),
  ).toHaveText('A');
  await page.waitForTimeout(1_000);
  const movedBefore = sumShifts(await readShifts(page));

  down = false;
  await expect
    .poll(() => page.locator('main img[data-cover-url]').count(), { timeout: 40_000 })
    .toBeGreaterThanOrEqual(5);
  await expect(page.locator('main [data-cover-initial]:not(:has(img))')).toHaveCount(0);
  expect(sumShifts(await readShifts(page))).toBe(movedBefore);
});
