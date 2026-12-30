import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

import { fixturesDir, MANGADEX_APP_MANGA_ID, test, waitForPingQuiet } from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';
import { pagePng } from './raster-page.js';
import { pageCounter, READER_PAGE_COUNT } from './reader-strip-helpers.js';

/**
 * Scrolling like crazy over a slow, flaky network: whatever the reader stops on is there soon, and
 * at no moment does anything look broken or ask to retry.
 */
test.describe.configure({ timeout: 150_000 });
test.use({ viewport: { width: 390, height: 844 } });

const SLOW_MS = 250;
/** After the last fling, what is on screen has this long to be complete. */
const SETTLE_MS = 5_000;

/** Answers after a pause, and drops the first request of every seventh image. */
async function serveSlowImages(page: Page, kind: 'covers' | 'pages', body: Buffer) {
  const seen = new Map<string, number>();
  await routeMangaDexImages(page, kind, async (route, target) => {
    const asked = (seen.get(target) ?? 0) + 1;
    seen.set(target, asked);
    const place = [...seen.keys()].indexOf(target);
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    return asked === 1 && place % 7 === 6
      ? route.fulfill({ status: 503, body: '' })
      : route.fulfill({ status: 200, contentType: 'image/png', body });
  });
  return seen;
}

/** Notes every Retry control and alert the page ever shows, even for one frame. */
async function watchForComplaints(page: Page) {
  await page.evaluate(() => {
    const seen = new Set<string>();
    const look = () => {
      for (const node of document.querySelectorAll('button, [role="alert"]')) {
        const text = node.textContent?.trim() ?? '';
        if (text === 'Retry' || (node.getAttribute('role') === 'alert' && text !== '')) {
          seen.add(text);
        }
      }
      document.documentElement.dataset['complaints'] = [...seen].join(' | ');
    };
    look();
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => document.documentElement.dataset['complaints']);
}

test('Given a strip chapter on a slow, flaky network, When the reader flings through it, Then the pages follow and nothing asks to retry', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveSlowImages(page, 'pages', pagePng(800, 1200));
  await page.goto('/settings/reader');
  await page.getByRole('combobox', { name: 'Reading mode', exact: true }).click();
  await page.getByRole('option', { name: 'Strip', exact: true }).click();
  await waitForPingQuiet(page);

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click({ force: true });
  await expect(pageCounter(page)).toHaveText(`1 / ${READER_PAGE_COUNT}`, { timeout: 30_000 });
  const strip = page.getByTestId('reader-scroll-view');
  await expect(strip.locator('img').first()).toBeVisible({ timeout: 30_000 });
  const complaints = await watchForComplaints(page);

  /** Pages on screen that do not show their picture yet. */
  const waiting = () =>
    strip.evaluate((element) => {
      const view = element.getBoundingClientRect();
      const rows = [...element.querySelectorAll('[data-page-index]')].filter((row) => {
        const box = row.getBoundingClientRect();
        return box.bottom > view.top + 1 && box.top < view.bottom - 1;
      });
      const missing = rows.filter((row) => {
        const images = [...row.querySelectorAll('img')];
        return images.length === 0 || !images.every((image) => image.naturalWidth > 0);
      });
      return rows.length === 0 ? 1 : missing.length;
    });

  // Two screens every 60 ms, down and back up, stopping in between where a reader would look.
  for (const direction of [1, -1, 1]) {
    for (let fling = 0; fling < 12; fling += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- flings follow each other; that is the test
      await strip.evaluate(
        (element, by) => element.scrollBy(0, element.clientHeight * by),
        direction * 2,
      );
      // oxlint-disable-next-line eslint/no-await-in-loop -- the pause between two flings
      await page.waitForTimeout(60);
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- the reader stops here before the next run
    await expect.poll(waiting, { timeout: SETTLE_MS, intervals: [50] }).toBe(0);
  }
  await page.screenshot({ path: testInfo.outputPath('strip-settled.png') });
  expect(await complaints()).toBe('');
});

test('Given a long grid of new titles on a slow, flaky network, When the reader flings through it, Then the covers on screen load first and nothing looks broken', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
    data: { attributes: object; relationships: { type: string; attributes?: object }[] }[];
  };
  const first = base.data[0]!;
  await routeMangaDex(page, 'search', (route, target) => {
    const { searchParams } = new URL(target);
    const offset = Number(searchParams.get('offset') ?? 0);
    const limit = Number(searchParams.get('limit') ?? 24);
    const data = Array.from({ length: limit }, (_, index) => {
      const id = `${String(offset + index).padStart(8, '0')}-0000-4000-8000-000000000000`;
      return {
        ...first,
        id,
        attributes: {
          ...first.attributes,
          altTitles: [],
          title: { en: `Title ${offset + index}` },
        },
      };
    });
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ...base, data, offset, limit, total: 500 }),
    });
  });
  const asked = await serveSlowImages(page, 'covers', pagePng(200, 300));
  await page.goto('/discover');
  await page.getByTestId('discover-section-latest-see-all').click();
  const list = page.getByTestId('discover-expanded-section');
  await expect(list.locator('img[data-cover-url]').first()).toBeVisible({ timeout: 30_000 });
  const complaints = await watchForComplaints(page);

  const main = page.locator('main');
  const covers = () =>
    list.evaluate((element) => {
      const onScreen = [...element.querySelectorAll('[data-manga-cover]')].filter((cover) => {
        const box = cover.getBoundingClientRect();
        return box.bottom > 0 && box.top < innerHeight;
      });
      const loaded = onScreen.filter((cover) => {
        const image = cover.querySelector<HTMLImageElement>('img[data-cover-url]');
        return image !== null && image.naturalWidth > 0;
      });
      return onScreen.length > 0 && loaded.length === onScreen.length;
    });
  const onScreenUrls = () =>
    list.evaluate((element) =>
      [...element.querySelectorAll<HTMLImageElement>('img[data-cover-url]')]
        .filter((image) => {
          const box = image.getBoundingClientRect();
          return box.bottom > 0 && box.top < innerHeight;
        })
        .map((image) => image.dataset['coverUrl'] ?? ''),
    );
  /** Whether cards fill the screen, with no placeholder of a list page that is still on its way. */
  const cardsFillScreen = () =>
    list.evaluate((element) => {
      const boxes = [...element.querySelectorAll('[data-manga-cover]')]
        .map((cover) => cover.getBoundingClientRect())
        .filter((box) => box.bottom > 0 && box.top < innerHeight);
      return (
        boxes.length > 0 &&
        Math.min(...boxes.map((box) => box.top)) < 100 &&
        Math.max(...boxes.map((box) => box.bottom)) > innerHeight - 100
      );
    });
  let askedAfterStops = 0;
  for (const direction of [1, -1, 1]) {
    for (let fling = 0; fling < 15; fling += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- flings follow each other; that is the test
      await main.evaluate((node, by) => node.scrollBy(0, node.clientHeight * by), direction * 1.5);
      // oxlint-disable-next-line eslint/no-await-in-loop -- the pause between two flings
      await page.waitForTimeout(60);
    }
    // Before the next list page is there, nothing on screen has a cover to ask for.
    // oxlint-disable-next-line eslint/no-await-in-loop -- the reader stops here before the next run
    await expect.poll(cardsFillScreen, { timeout: SETTLE_MS, intervals: [10] }).toBe(true);
    const askedBefore = asked.size;
    // oxlint-disable-next-line eslint/no-await-in-loop -- the reader stops here before the next run
    await expect.poll(covers, { timeout: SETTLE_MS, intervals: [50] }).toBe(true);
    // Once the list stands still, no cover off screen goes before one on screen.
    // oxlint-disable-next-line eslint/no-await-in-loop -- read before the next run
    const shown = new Set(await onScreenUrls());
    const after = [...asked.keys()].slice(askedBefore);
    const lastShown = after.findLastIndex((url) => shown.has(url));
    askedAfterStops += lastShown + 1;
    expect(after.slice(0, lastShown + 1).filter((url) => !shown.has(url))).toEqual([]);
  }
  expect(askedAfterStops).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath('grid-settled.png') });
  expect(await complaints()).toBe('');
});
