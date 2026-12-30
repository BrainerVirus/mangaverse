import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  MANGADEX_APP_MANGA_ID,
  reloadDurable,
  showReaderControls,
  test,
  waitForPingQuiet,
  pressLibraryAction,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 180_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';
const SECOND_MANGA_ID = 'e2e00000-0000-4000-8000-000000000002';
const SECOND_TITLE = 'Second Signal';
const SECOND_PATH = `/manga/dev-md-${SECOND_MANGA_ID}`;

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(`${fixturesDir}/${name}`, 'utf8')) as T;
}

/** Serves a second manga by cloning the recorded fixtures under another id. */
async function mockSecondTitle(page: Page): Promise<void> {
  const detail = readFixture<{
    data: { id: string; attributes: { title: Record<string, string> } };
  }>('detail.json');
  const secondDetail = structuredClone(detail);
  secondDetail.data.id = SECOND_MANGA_ID;
  secondDetail.data.attributes.title = { en: SECOND_TITLE };

  const feed = readFixture<{ data: { id: string }[] }>('feed.json');
  const secondFeed = {
    ...feed,
    data: feed.data.map((chapter, index) => ({
      ...chapter,
      id: chapter.id.replace(/^[0-9a-f]{8}/, `e2e0000${index + 1}`),
    })),
  };

  await routeMangaDex(page, 'all', async (route, url) => {
    if (url.includes(`/manga/${SECOND_MANGA_ID}/feed`)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(secondFeed),
      });
    }
    if (new RegExp(`/manga/${SECOND_MANGA_ID}(\\?|$)`).test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(secondDetail),
      });
    }
    return route.fallback();
  });
}

async function addTitleToLibrary(page: Page, path: string, title: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await waitForPingQuiet(page);
}

function statCell(page: Page, label: string) {
  return page
    .locator('dl > div')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('Given read and added titles, When the recap is enabled, Then period switch, reload persistence, turn-off and Library back work', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await mockSecondTitle(page);
  await addTitleToLibrary(page, SECOND_PATH, SECOND_TITLE);
  await addTitleToLibrary(page, MANGA_PATH, TITLE);

  // Reading two pages of one chapter writes multiple progress checkpoints; the
  // recap must still count that chapter once.
  await page.goto(MANGA_PATH);
  const chapter = page.getByRole('button', { name: /^Open Chapter 1\b/ }).first();
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('2 / 37')).toBeVisible();
  await waitForPingQuiet(page);

  await page.goto('/library');
  await expect(page.locator('[data-library-card]')).toHaveCount(2, { timeout: 20_000 });
  await pressLibraryAction(page, 'Activity');
  await expect(page).toHaveURL(/\/library\/activity/);
  await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeVisible({
    timeout: 20_000,
  });

  // Opt-in prompt before any stats.
  await expect(page.getByRole('heading', { name: 'Turn on your reading recap' })).toBeVisible();
  await expect(page.getByText('Chapters read')).toHaveCount(0);
  await page.getByRole('button', { name: 'Enable recap' }).click();

  await expect(page.getByRole('heading', { name: 'This week in reading' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(statCell(page, 'Chapters read').locator('dd .sr-only')).toHaveText('1');
  await expect(statCell(page, 'Series read').locator('dd .sr-only')).toHaveText('1');
  await expect(statCell(page, 'New titles').locator('dd .sr-only')).toHaveText('2');
  // What is painted is the digit itself, and nothing clips a theme's glow around it.
  const digit = await statCell(page, 'New titles')
    .locator('.rolling-digit')
    .evaluate((element) => {
      const reel = element.querySelector('.rolling-digit-reel')!;
      const moved = Number.parseFloat(getComputedStyle(reel, '::before').translate.split(' ')[1]!);
      return {
        overflow: getComputedStyle(element).overflow,
        shown: Math.round(-moved / element.getBoundingClientRect().height),
      };
    });
  expect(digit).toEqual({ overflow: 'visible', shown: 2 });
  await expect(page.getByText('Local only')).toBeVisible();
  const recapText = await page.locator('[data-page-container="read"]').innerText();
  expect(recapText).not.toMatch(/\b(duration|minutes?|hours?|time spent)\b/i);

  // Period switch is URL-backed and switches the card heading and stats.
  await page.getByRole('radio', { name: 'This month' }).click();
  await expect(page).toHaveURL(/\/library\/activity\?period=month/);
  await expect(page.getByRole('heading', { name: 'This month in reading' })).toBeVisible();
  await expect(statCell(page, 'Chapters read').locator('dd .sr-only')).toHaveText('1');
  await page.getByRole('radio', { name: 'This week' }).click();
  await expect(page).toHaveURL(/\/library\/activity$/);
  await expect(page.getByRole('heading', { name: 'This week in reading' })).toBeVisible();

  // The opt-in setting and stats survive a reload.
  await reloadDurable(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('heading', { name: 'This week in reading' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(statCell(page, 'Chapters read').locator('dd .sr-only')).toHaveText('1');

  // Phone width stays within the frame.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'This week in reading' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Turning off clears the stats surface and persists after a reload.
  await page.getByRole('button', { name: 'Turn off recap' }).click();
  await expect(page.getByRole('heading', { name: 'Turn on your reading recap' })).toBeVisible();
  await expect(page.getByText('Chapters read')).toHaveCount(0);
  await reloadDurable(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('heading', { name: 'Turn on your reading recap' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Chapters read')).toHaveCount(0);

  // Back returns to Library.
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible({
    timeout: 20_000,
  });
});
