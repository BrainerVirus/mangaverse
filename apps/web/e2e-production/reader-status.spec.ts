import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { fixturesDir, MANGADEX_APP_MANGA_ID, showReaderControls, test } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 90_000 });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function openReader(page: Page) {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);
}

/** Leaves the strip for a paged layout, which raises the transition status. */
async function announceLayoutChange(page: Page) {
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const scroll = toolbar.getByRole('button', { name: 'Strip', exact: true });
  const single = toolbar.getByRole('button', { name: 'Single', exact: true });
  await scroll.click();
  await expect(scroll).toHaveAttribute('aria-pressed', 'true');
  await single.click();
  await expect(single).toHaveAttribute('aria-pressed', 'true');
  const pill = page.getByTestId('reader-status-pill');
  await expect(pill).toBeVisible();
  return pill;
}

test('Given a layout status, When the timeout passes, Then the pill clears and the live region stays', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectErrors(page);
  await openReader(page);

  const live = page.getByTestId('reader-status');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  const pill = await announceLayoutChange(page);
  await expect(pill).toContainText('left to right');

  // Reduced motion is not a timeout: the info pill still stays for its four seconds.
  await page.waitForTimeout(3_000);
  await expect(pill).toBeVisible();
  await expect(pill).toHaveCount(0, { timeout: 2_500 });
  await expect(live).toBeAttached();
  await expect(live).toHaveText('');
  expect(errors).toEqual([]);
});

test('Given a status is showing, When another status arrives, Then its timer restarts', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectErrors(page);
  await openReader(page);

  const pill = await announceLayoutChange(page);
  await page.waitForTimeout(2_000);
  await expect(pill).toBeVisible();

  // Re-announce before the first four seconds elapse: the second status gets a
  // fresh timeout from its own arrival, so the pill is still up four-and-a-half
  // seconds after the first message.
  await announceLayoutChange(page);
  await page.waitForTimeout(2_500);
  await expect(pill).toBeVisible();
  await expect(pill).toHaveCount(0, { timeout: 2_500 });
  await expect(page.getByTestId('reader-status')).toBeAttached();
  expect(errors).toEqual([]);
});

test('Given a layout status on one chapter, When the next chapter opens, Then the status clears', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8'));
  const next = structuredClone(feed.data[0]);
  next.id = '11111111-1111-4111-8111-111111111111';
  next.attributes.chapter = '2';
  next.attributes.title = 'The next chapter';
  feed.data = [feed.data[0], next];
  feed.total = 2;
  await routeMangaDex(page, 'feed', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(feed) }),
  );

  const errors = collectErrors(page);
  await openReader(page);
  const before = new URL(page.url()).pathname;
  const pill = await announceLayoutChange(page);
  await expect(pill).toBeVisible();

  await page.keyboard.press('Shift+ArrowRight');
  await expect(page).not.toHaveURL(new RegExp(`${before}$`));
  await expect(page.getByTestId('reader-status-pill')).toHaveCount(0, { timeout: 1_500 });
  await expect(page.getByTestId('reader-status')).toBeAttached();
  expect(errors).toEqual([]);
});
