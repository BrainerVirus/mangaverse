import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  MANGADEX_APP_MANGA_ID,
  showReaderControls,
  test,
  waitForPingQuiet,
  ONE_TITLE_GRID,
} from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

test.describe.configure({ timeout: 180_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const SECOND_CHAPTER_ID = 'e2e00000-0000-4000-8000-000000000099';

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(`${fixturesDir}/${name}`, 'utf8')) as T;
}

/** The shown line, once: a rolling number also keeps its text for assistive tech. */
const rollingLine = (page: Page, text: string) =>
  page.locator('[data-slot="rolling-text"]').filter({ hasText: text });

/**
 * Two chapters with two-page chapters, and an image switch the test flips to fail the
 * second chapter's pages so the download ends failed, then reloads through Retry missing pages.
 */
async function mockTwoChapterTitle(page: Page): Promise<{ failImages: (failed: boolean) => void }> {
  const feed = readFixture<{ data: { id: string; attributes: Record<string, unknown> }[] }>(
    'feed.json',
  );
  const first = feed.data[0]!;
  const second = {
    ...first,
    id: SECOND_CHAPTER_ID,
    attributes: {
      ...first.attributes,
      chapter: '2',
      title: 'Second Chapter',
      pages: 2,
    },
  };
  const twoChapters = { ...feed, data: [first, second] };
  const atHome = readFixture<{
    chapter: { data: string[]; dataSaver: string[] };
  }>('at-home.json');
  atHome.chapter.data = atHome.chapter.data.slice(0, 2);
  atHome.chapter.dataSaver = atHome.chapter.dataSaver.slice(0, 2);
  let failImages = false;

  await routeMangaDex(page, 'all', async (route, url) => {
    if (/\/manga\/[^/?]+\/feed/.test(url)) {
      return route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(twoChapters),
      });
    }
    if (url.includes('/at-home/server/')) {
      return route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(atHome),
      });
    }
    return route.fallback();
  });
  await routeMangaDexImages(page, 'pages', async (route) => {
    if (failImages) return route.abort('failed');
    return route.fallback();
  });
  return {
    failImages: (failed: boolean) => {
      failImages = failed;
    },
  };
}

async function startChapterDownload(page: Page, chapterIndex: number): Promise<void> {
  await page
    .getByRole('listitem')
    .getByRole('button', { name: `Download chapter ${chapterIndex}`, exact: true })
    .click();
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

/** Wait for the offline shell to control the page and cache the reader chunk. */
async function warmReaderChunk(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (await page.evaluate(() => navigator.serviceWorker.controller === null)) {
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
        timeout: 15_000,
      })
      .toBe(true);
  }
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click({ force: true });
  await expect(page.getByText('1 / 2')).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Kuro no Shoukanshi' })).toBeVisible({
    timeout: 30_000,
  });
}

test('Given a title with offline chapters, Then cards, detail facts, storage summary and Retry missing pages agree', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const network = await mockTwoChapterTitle(page);

  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: 'Kuro no Shoukanshi' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await waitForPingQuiet(page);

  // One of two chapters downloaded: partial title state on detail and the library card.
  await startChapterDownload(page, 1);
  const detailBadge = page.locator('[data-detail-header]').getByText('1/2 offline');
  await expect(detailBadge).toBeVisible({ timeout: 60_000 });
  await expect(detailBadge).toHaveAttribute('aria-label', '1 of 2 chapters offline');
  await page.getByRole('tab', { name: 'About' }).click();
  await expect(rollingLine(page, '1 of 2 chapters offline')).toBeVisible();
  await page.getByRole('tab', { name: 'Chapters' }).click();
  await waitForPingQuiet(page);

  await page.goto(ONE_TITLE_GRID);
  const card = page.locator('[data-library-card]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  // A small cover shows the icon alone; the badge still says the whole count.
  const cardBadge = card.getByLabel('1 of 2 chapters offline');
  await expect(cardBadge).toBeVisible();
  await expect(cardBadge).toHaveText('1/2 offline');

  await page.goto('/storage');
  const ready = page.getByTestId('storage-ready-offline');
  await expect(ready).toContainText('Ready offline', { timeout: 20_000 });
  await expect(ready).toContainText('0 titles · 1 partial');
  await expect(page.getByRole('button', { name: 'Retry missing pages' })).toHaveCount(0);

  // Fail the second chapter's pages so it ends failed: the summary offers Retry missing pages.
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: 'Kuro no Shoukanshi' })).toBeVisible({
    timeout: 30_000,
  });
  network.failImages(true);
  await startChapterDownload(page, 2);
  const secondRow = page
    .locator('ol[aria-label="Chapters"] > li')
    .filter({ hasText: 'Second Chapter' });
  await expect(secondRow.getByText('Download failed', { exact: true })).toBeVisible({
    timeout: 60_000,
  });

  await page.goto('/storage');
  await expect(ready).toContainText('0 titles · 1 partial', { timeout: 20_000 });
  const retryMissing = page.getByRole('button', { name: 'Retry missing pages' });
  await expect(retryMissing).toBeVisible();

  // Retry missing pages resumes the failed chapter through the download engine.
  network.failImages(false);
  await retryMissing.click();
  await expect(ready).toContainText('1 title', { timeout: 60_000 });
  await expect(ready).not.toContainText('partial');
  await expect(page.getByRole('button', { name: 'Retry missing pages' })).toHaveCount(0, {
    timeout: 60_000,
  });

  // The title is now fully offline on its card and on the detail header and facts.
  await page.goto(ONE_TITLE_GRID);
  const completeCard = page.locator('[data-library-card]').first();
  await expect(completeCard).toBeVisible({ timeout: 20_000 });
  const completeCardBadge = completeCard.getByLabel('2 of 2 chapters offline');
  await expect(completeCardBadge).toBeVisible();
  await expect(completeCardBadge).toHaveText('Offline');
  await page.goto(MANGA_PATH);
  const completeDetailBadge = page
    .locator('[data-detail-header]')
    .getByLabel('2 of 2 chapters offline');
  await expect(completeDetailBadge).toBeVisible({ timeout: 30_000 });
  await expect(completeDetailBadge).toHaveAttribute('aria-label', '2 of 2 chapters offline');
  await page.getByRole('tab', { name: 'About' }).click();
  await expect(rollingLine(page, '2 of 2 chapters offline')).toBeVisible();
  await page.getByRole('tab', { name: 'Chapters' }).click();

  // Offline reading of a downloaded chapter stays local and names its state in the reader chrome.
  await warmReaderChunk(page);
  await page.context().setOffline(true);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click({ force: true });
  await expect(page.getByText('1 / 2')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);
  await expect(page.getByTestId('reader-offline-metadata')).toHaveText('Downloaded · Offline');
  await expect(page.getByTestId('reader-offline-note')).toHaveCount(0);
  await page.context().setOffline(false);
});
