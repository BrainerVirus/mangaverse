import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  fixturesDir,
  MANGADEX_APP_MANGA_ID,
  showReaderControls,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { pagePng } from './raster-page.js';
import { READER_PAGE_COUNT, pageCounter, scrollStripToPage } from './reader-strip-helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

test.describe.configure({ timeout: 120_000 });

const CHAPTER_BUTTON = /Chapter 1 · The Summoner/;

/** A 7.5-screen tall page at 390px: real decode work, tiled and virtualised. */
const TALL_PAGE = pagePng(800, 6000);

test('Given a tall-raster strip, When the reader jumps end to end repeatedly, Then the mounted window stays bounded and the tab stays alive', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await routeMangaDexImages(page, 'pages', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: TALL_PAGE }),
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // Make the strip explicit so the test measures virtualisation, not Auto shape detection.
  await page.goto('/settings/reader');
  await page.getByRole('combobox', { name: 'Reading mode', exact: true }).click();
  await page.getByRole('option', { name: 'Strip', exact: true }).click();
  await waitForPingQuiet(page);

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: CHAPTER_BUTTON }).click({ force: true });
  await expect(pageCounter(page)).toHaveText(`1 / ${READER_PAGE_COUNT}`, { timeout: 30_000 });
  const strip = page.getByTestId('reader-scroll-view');
  await expect(strip).toBeVisible({ timeout: 20_000 });
  await expect(strip.locator('img').first()).toBeVisible({ timeout: 30_000 });

  // Jump between the ends without settling: every sample of the DOM window must stay bounded.
  for (let jump = 0; jump < 12; jump += 1) {
    const fraction = jump % 2 === 0 ? 1 : 0;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each jump must land before the next; parallel jumps would not move the reader
    await strip.evaluate((element, position) => {
      element.scrollTop = (element.scrollHeight - element.clientHeight) * position;
    }, fraction);
    // oxlint-disable-next-line eslint/no-await-in-loop -- the 80 ms pause is the stress interval between jumps
    await page.waitForTimeout(80);
    // oxlint-disable-next-line eslint/no-await-in-loop -- the mounted window is sampled between jumps
    const mounted = await strip.locator('[data-page-index]').count();
    expect(mounted, `mounted rows after jump ${jump}`).toBeLessThanOrEqual(24);
  }

  await scrollStripToPage(page, strip, READER_PAGE_COUNT - 1);
  const rows = await strip.locator('[data-page-index]').count();
  const images = await strip.locator('[data-page-index] img').count();
  expect(rows).toBeLessThanOrEqual(24);
  expect(images).toBeLessThanOrEqual(8);
  // A tall page is split into tiles for the compositor.
  await expect(strip.locator('[data-page-tile]').first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('reader-strip-stress.png') });

  expect(errors).toEqual([]);
  // The renderer is alive after 12 end-to-end jumps and 37 tall pages.
  expect(await page.evaluate(() => 2 + 2)).toBe(4);
});

test('Given a cached chapter, When turns fire without waiting for paint, Then the reader settles alive with a bounded image window', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await routeMangaDexImages(page, 'pages', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: pagePng(800, 1200) }),
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: CHAPTER_BUTTON }).click({ force: true });
  await expect(pageCounter(page)).toHaveText(`1 / ${READER_PAGE_COUNT}`, { timeout: 30_000 });
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });

  // 80 alternating turns with no wait between requests: stale loads must cancel,
  // not stack, and the final state must still be a valid page.
  for (let turn = 0; turn < 80; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each key press must dispatch before the next; this is the rapid-turn sequence
    await page.keyboard.press(turn % 2 === 0 ? 'ArrowRight' : 'ArrowLeft');
  }
  await page.waitForTimeout(1_500);

  // The chrome may have auto-hidden; the badge text still holds the settled page.
  await expect(pageCounter(page)).toHaveText(/^\d+ \/ 37$/);
  expect(await page.getByTestId('reader-surface').locator('img').count()).toBeLessThanOrEqual(4);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => 2 + 2)).toBe(4);
});

test('Given a chapter that is all here, When its site then stops answering, Then the next chapter still opens on its page', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const nextId = '11111111-1111-4111-8111-111111111111';
  const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8'));
  const next = structuredClone(feed.data[0]);
  next.id = nextId;
  next.attributes.chapter = '2';
  next.attributes.title = 'The next chapter';
  feed.data = [feed.data[0], next];
  feed.total = 2;
  await routeMangaDex(page, 'feed', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(feed) }),
  );
  let served = 0;
  await routeMangaDexImages(page, 'pages', (route) => {
    served += 1;
    return route.fulfill({ status: 200, contentType: 'image/png', body: pagePng(800, 1200) });
  });

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: CHAPTER_BUTTON }).click({ force: true });
  await expect(pageCounter(page)).toHaveText(`1 / ${READER_PAGE_COUNT}`, { timeout: 30_000 });
  // Nothing is turned: the whole chapter arrives, then the first pages of the next one.
  await expect.poll(() => served, { timeout: 60_000 }).toBe(READER_PAGE_COUNT + 6);
  await waitForPingQuiet(page);

  await routeMangaDexImages(page, 'pages', (route) => route.abort());
  await routeMangaDex(page, 'pages', (route) => route.abort());
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Next chapter', exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(nextId));
  const shown = page.getByTestId('reader-surface').locator('img').first();
  await expect(shown).toBeVisible();
  await expect
    .poll(() => shown.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBe(800);
});
