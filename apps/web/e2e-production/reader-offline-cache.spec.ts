import { expect, type Page } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  test,
  TINY_JPEG,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

test.describe.configure({ timeout: 120_000 });

const CHAPTER_BUTTON = /Chapter 1 · The Summoner/;

/**
 * Serves the image CDN but fails the named pages, so the chapter ends up only
 * partially cached: those pages never reach the page cache.
 */
async function failPages(page: Page, pageTokens: readonly string[]) {
  await routeMangaDexImages(page, 'pages', async (route, url) => {
    if (pageTokens.some((token) => url.includes(`/x${token}-`))) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: TINY_JPEG });
  });
}

async function openReader(page: Page) {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);
}

test('Given a partially cached chapter, When reopened offline, Then the missing pages are named', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  // The shared mock serves the image CDN; this route is registered after it and
  // fails only pages 3 and 5, so everything else caches normally.
  await failPages(page, ['3', '5']);

  await openReader(page);
  // Online every page comes from the network, so the offline note must not render.
  await expect(page.getByTestId('reader-offline-note')).toHaveCount(0);
  // Reading now warms only bounded neighbours: visit the chapter to cache its
  // successful pages, rather than relying on an unbounded background download.
  for (let index = 2; index <= 37; index += 1) {
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(page.getByText(`${index} / 37`)).toBeVisible();
  }
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Home');
  await expect(page.getByText('1 / 37')).toBeVisible();
  await waitForPingQuiet(page);

  // Leave the reader, then cut every provider host before returning offline.
  await page.goBack();
  await page.context().setOffline(true);
  await routeMangaDex(page, 'all', (route) => route.abort('failed'));
  await routeMangaDexImages(page, 'pages', (route) => route.abort('failed'));

  await page.goForward();
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  // The cached pages still render from the page cache.
  // Not by its text alone: the back pill says it too during its short intro.
  await expect(page.getByTestId('reader-hidden-page-count')).toHaveText('1 / 37', {
    timeout: 30_000,
  });
  const image = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(async () => image.evaluate((img: HTMLImageElement) => img.naturalWidth > 0), {
      timeout: 20_000,
    })
    .toBe(true);

  // The two cached pages that never saved are named instead of silently blank.
  const note = page.getByTestId('reader-offline-note');
  await expect(note).toBeVisible({ timeout: 20_000 });
  await expect(note).toHaveText('Offline: pages 3 and 5 are not saved locally.');
  // Split Plates: the two chrome plates and the note's own stage surface.
  await expect(page.locator('[data-glass-tier="stage"]')).toHaveCount(3);

  await showReaderControls(page);
  const rail = page.getByRole('slider', { name: 'Page slider' });
  const railBox = await settledBox(rail);
  await page.mouse.move(railBox.x + railBox.width / 2, railBox.y + railBox.height / 2);
  await expect(page.getByTestId('reader-rail-preview')).toBeVisible();
  // The two chrome plates, the note and the preview's stage surface.
  await expect(page.locator('[data-glass-tier="stage"]')).toHaveCount(4);

  await showReaderControls(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(dialog).toBeVisible();
  // O4: the settings sheet is stage glass now, not thick app glass.
  await expect(dialog.locator('[data-glass-tier="stage"]')).toBeVisible();
  // The preview leaves as the pointer moves; the sheet replaces it on the stage tier.
  await expect(page.locator('[data-glass-tier="stage"]')).toHaveCount(4);
  expect(
    await page.locator('[data-glass-tier]:not([data-glass-tier="thin"]), .glass-scrim').count(),
  ).toBe(5);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.context().setOffline(false);
});
