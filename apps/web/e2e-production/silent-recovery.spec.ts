import { expect, type Page } from '@playwright/test';
import { test } from './helpers.js';
import {
  alerts,
  expectSamePlace,
  expectSettled,
  NOTE_ES,
  openPhone,
  placeholders,
  restingTops,
  shoot,
  slowFrames,
} from './quiet-phone.js';

/**
 * "Nothing happened" (#766): on a Spanish phone, rate limits and short outages leave no trace.
 * The fake gateway refuses a fifth request in flight to one host, as the real one does, so a
 * client that bursts fails here.
 */
test.describe.configure({ timeout: 120_000 });

const visibleCovers = (page: Page) =>
  page.locator('[data-discover-section-rail]').first().locator('img[data-cover-url]');

for (const engine of ['chromium', 'webkit'] as const) {
  test.describe(`Discover on a Spanish phone (${engine})`, () => {
    test('Given a cold load, Then nothing is refused, covers use the gateway and nothing moves', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        await page.goto('/discover');
        await placeholders(page);
        const before = await restingTops(page);
        await expectSettled(page, before);
        await expect(page.getByRole('heading', { name: 'Descubrir', level: 1 })).toBeVisible();
        await expect(visibleCovers(page).first()).toBeVisible();
        await page.waitForTimeout(1_500);
        expect(gateway.refused).toBe(0);
        expect(gateway.imageTimes.length).toBeGreaterThan(0);
        expect(gateway.directImages).toEqual([]);
        await shoot(page, `${engine}-cold-load`);
      } finally {
        await close();
      }
    });

    test('Given a phone too busy to run more than a frame every 1.2s, Then nothing moves either', async ({
      browser,
      baseURL,
    }) => {
      const { page, close } = await openPhone(engine, browser, baseURL);
      try {
        await slowFrames(page, 1_200);
        await page.goto('/discover');
        await placeholders(page);
        const before = await restingTops(page);
        await expectSettled(page, before);
      } finally {
        await close();
      }
    });

    for (const [label, reply] of [
      ['a 429', { retryAfterMs: 4_000 }],
      ['a 503', 'down'],
    ] as const) {
      test(`Given ${label} on the first requests, Then the placeholders become titles with no error or shift`, async ({
        browser,
        baseURL,
      }) => {
        const { page, gateway, close } = await openPhone(engine, browser, baseURL);
        try {
          let failures = 5;
          gateway.api = () => (failures-- > 0 ? reply : 'ok');
          await page.goto('/discover');
          await placeholders(page);
          const before = await restingTops(page);
          await expectSettled(page, before);
          await expect(page.getByTestId('discover-quiet-note')).toHaveCount(0);
          expect(failures).toBeLessThanOrEqual(0);
        } finally {
          await close();
        }
      });
    }

    test('Given an outage that outlives the retries, Then one calm note sits in the slot and Retry recovers', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        gateway.api = () => 'down';
        await page.goto('/discover');
        await placeholders(page);
        const before = await restingTops(page);
        const note = page.getByTestId('discover-quiet-note');
        await expect(note).toHaveText(new RegExp(NOTE_ES), { timeout: 30_000 });
        await expect(note).toHaveCount(1);
        // In the first slot, so it is on screen without scrolling.
        await expect(note).toBeInViewport({ ratio: 1 });
        await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(6);
        await expectSamePlace(page, before);
        await shoot(page, `${engine}-quiet-note`);
        // The first background attempt (15s later) runs behind the note: it never leaves the slot.
        await note.evaluate((node) => Reflect.set(globalThis, '__note', node));
        const calls = gateway.apiTimes.length;
        await expect
          .poll(() => gateway.apiTimes.length, { timeout: 30_000 })
          .toBeGreaterThan(calls);
        await page.waitForTimeout(1_000);
        expect(
          await page.evaluate(() => (Reflect.get(globalThis, '__note') as Element).isConnected),
        ).toBe(true);
        // Retry is pressed while the source is still down. Were it back, that background attempt
        // could fill the first slot and move the note down the page just before the press.
        await note.getByRole('button', { name: 'Reintentar' }).click();
        await expect(note).toHaveCount(0);
        gateway.api = () => 'ok';
        await expectSettled(page, before);
      } finally {
        await close();
      }
    });

    test('Given loaded titles, When a later refresh fails, Then they stay on screen', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        await page.goto('/discover');
        await expect(page.locator('[data-discover-section-rail]')).toHaveCount(6, {
          timeout: 60_000,
        });
        await page.locator('a[href="/library"]:visible').first().click();
        await expect(page).toHaveURL(/\/library/);
        // The URL changes before the page does; a return before Discover unmounts refreshes nothing.
        await expect(page.locator('[data-discover-section-rail]')).toHaveCount(0);
        // Six minutes later the previews are stale, so returning refreshes them.
        await page.evaluate(() => {
          const now = Date.now.bind(Date);
          Date.now = () => now() + 6 * 60_000;
        });
        gateway.api = () => 'down';
        const calls = gateway.apiTimes.length;
        await page.locator('a[href^="/discover"]:visible').first().click();
        await expect(page).toHaveURL(/\/discover/);
        await expect
          .poll(() => gateway.apiTimes.length, { timeout: 20_000 })
          .toBeGreaterThan(calls);
        await page.waitForTimeout(8_000);
        await expect(page.locator('[data-discover-section-rail]')).toHaveCount(6);
        await expect(page.getByTestId('discover-quiet-note')).toHaveCount(0);
        expect(await alerts(page)).toEqual([]);
        await shoot(page, `${engine}-failed-refresh`);
      } finally {
        await close();
      }
    });

    test('Given a 429 pause on covers, Then queued covers wait it out and all load', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        const pauseMs = 12_000;
        let pausedAt: number | undefined;
        gateway.image = () => {
          pausedAt ??= Date.now();
          const left = pausedAt + pauseMs - Date.now();
          return left > 0 ? { retryAfterMs: left } : 'ok';
        };
        await page.goto('/discover');
        await expect.poll(() => pausedAt, { timeout: 60_000 }).toBeDefined();
        await page.waitForTimeout(3_000);
        const during = gateway.imageTimes.length;
        // Only what was already in flight when the first refusal landed.
        expect(during).toBeLessThanOrEqual(4);
        await expect(visibleCovers(page)).toHaveCount(0);
        await shoot(page, `${engine}-covers-paused`);
        await page.waitForTimeout(6_000);
        expect(gateway.imageTimes.length).toBe(during);
        // Covers load as they near the screen, and on a short one only the first row is on it.
        await page.locator('[data-discover-section-rail]').first().scrollIntoViewIfNeeded();
        await page.locator('#discover-section-trending').scrollIntoViewIfNeeded();
        await expect
          .poll(() => visibleCovers(page).count(), { timeout: 30_000 })
          .toBeGreaterThanOrEqual(3);
        expect(gateway.directImages).toEqual([]);
        expect(await alerts(page)).toEqual([]);
        await shoot(page, `${engine}-covers-resumed`);
      } finally {
        await close();
      }
    });
  });
}
