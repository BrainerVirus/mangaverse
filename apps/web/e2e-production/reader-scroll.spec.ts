import { expect } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, showReaderControls, test } from './helpers.js';
import {
  READER_PAGE_COUNT,
  expectPageSettled,
  pageCounter,
  scrollStripToPage,
} from './reader-strip-helpers.js';

test.describe.configure({ timeout: 90_000 });

const CHAPTER_BUTTON = /Chapter 1 · The Summoner/;

test('Given an open chapter, When switching to Scroll, Then the strip renders and scrolling drives the page', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  // Reduced motion makes every page change an instant jump, so the assertions
  // read the settled page instead of a smooth-scroll frame in progress.
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(pageCounter(page)).toHaveText(`1 / ${READER_PAGE_COUNT}`, { timeout: 30_000 });
  await showReaderControls(page);

  // Switch to the continuous strip from the settings sheet.
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reader settings' });
  const vertical = dialog.getByRole('radio', { name: 'Strip', exact: true });
  await vertical.click();
  await expect(vertical).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const strip = page.getByTestId('reader-scroll-view');
  await expect(strip).toBeVisible({ timeout: 20_000 });
  // Virtualised: the strip knows all pages, but the DOM only holds a window.
  await expect(strip).toHaveAttribute('data-page-count', String(READER_PAGE_COUNT));
  await expect.poll(() => strip.locator('[data-page-index]').count()).toBeLessThanOrEqual(24);

  // Scrolling to the top of page 11 puts the viewport center inside it.
  await scrollStripToPage(page, strip, 10);

  // Keyboard next moves the strip one page further.
  await page.keyboard.press('ArrowRight');
  await expectPageSettled(page, `12 / ${READER_PAGE_COUNT}`, 10_000);

  // Switching back to Single keeps the current page in the page layout. In the strip the sheet's
  // Layout is disabled with its reason; the chrome's View toggle leaves the strip.
  await page.getByRole('button', { name: 'Settings' }).click();
  const layout = page
    .getByRole('dialog', { name: 'Reader settings' })
    .getByRole('radiogroup', { name: 'Page layout' });
  await expect(layout.getByRole('radio', { name: 'Single', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Reader settings' })).toBeHidden();
  await showReaderControls(page);
  const single = page
    .getByRole('toolbar', { name: 'Reader controls' })
    .getByRole('button', { name: 'Single', exact: true });
  await single.click();
  await expect(single).toHaveAttribute('aria-pressed', 'true');
  await expectPageSettled(page, `12 / ${READER_PAGE_COUNT}`, 20_000);
  await expect(page.getByTestId('reader-surface').locator('img')).toHaveCount(1, {
    timeout: 20_000,
  });
});
