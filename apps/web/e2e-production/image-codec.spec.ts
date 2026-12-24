import { expect } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, showReaderControls, test, TINY_JPEG } from './helpers.js';
import { routeMangaDexImages } from './mangadex-route.js';

test.describe.configure({ timeout: 120_000 });

// 4x4 synthetic AVIF generated with avifenc; raw JXL mislabeled as image/jpeg.
const AVIF_BASE64 =
  'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAJQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAABAAAAAQAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAALW1kYXQSAAoIOAR9pAQ0GkAyFxeCYwTCSSSTKAAAAEhUNmEldEkseAWB';
const AVIF = Buffer.from(AVIF_BASE64, 'base64');
const RAW_JXL = Buffer.from([0xff, 0x0a, 0x00, 0x01, 0x02]);

test('Given AVIF and mislabeled JXL pages, When the reader opens, Then AVIF renders and JXL shows the typed state', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await routeMangaDexImages(page, 'pages', (route, url) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (url.includes('/x1-')) {
      return route.fulfill({
        status: 200,
        headers: { ...headers, 'content-type': 'image/avif' },
        body: AVIF,
      });
    }
    if (url.includes('/x2-')) {
      return route.fulfill({
        status: 200,
        headers: { ...headers, 'content-type': 'image/jpeg' },
        body: RAW_JXL,
      });
    }
    return route.fulfill({
      status: 200,
      headers: { ...headers, 'content-type': 'image/jpeg' },
      body: TINY_JPEG,
    });
  });

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });

  const first = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(() => first.evaluate((node: HTMLImageElement) => node.naturalWidth), {
      timeout: 30_000,
    })
    .toBe(4);

  await showReaderControls(page);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(page.getByText('2 / 37')).toBeVisible({ timeout: 30_000 });
  const alert = page.locator('[data-page-failure]');
  await expect(alert).toBeVisible({ timeout: 30_000 });
  await expect(alert).toHaveAttribute('data-page-failure', 'mime-mismatch');
  await expect(alert).toContainText("This image doesn't match the type its source declared.");
  await expect(alert.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  // The refused page box holds the typed state, never an <img>.
  await expect(alert.locator('img')).toHaveCount(0);
});
