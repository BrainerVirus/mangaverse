import { expect } from '@playwright/test';

import { artifactPath, horizontalOverflow, test } from './challenge-helpers.js';
import { EDIT_SENT_QUIET_MS, MANGADEX_APP_MANGA_ID } from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

/**
 * #492 Discover/search sweep: the provider fixture path must render cards and
 * a detail page without a request burst after settle. A signed-out profile is
 * held on the landing by the account gate, so a secret-bearing provider body can
 * never reach the page: no request, no toast, no leak. The cross-engine 403
 * stability flow lives in challenge-smoke.spec.ts, and the signed-in failure row
 * (Retry + Copy details redaction) is proven in error-surfaces.spec.ts.
 */

test.describe.configure({ timeout: 180_000 });

const TITLE = 'Kuro no Shoukanshi';

test('Given the fixture provider, When Discover renders every section and one expands, Then cards show, See all opens, Back returns and the page settles', async ({
  page,
  stability,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/discover');
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });

  // Every declared MangaDex section resolves through the fixture, none fails.
  for (const section of [
    'New chapters',
    'Most read',
    'Browse by genre',
    'Finished: read in one go',
    'Trending this month',
    'Recently added',
    'Top rated',
  ]) {
    await expect(page.getByRole('heading', { name: section })).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await expect(page.locator('[data-manga-card]').filter({ hasText: TITLE }).first()).toBeVisible({
    timeout: 30_000,
  });

  const overflow = await horizontalOverflow(page);
  expect(overflow.documentOverflow).toBeLessThanOrEqual(0);
  await page.screenshot({
    path: artifactPath(testInfo, 'discover-fixtures-390.png'),
    fullPage: true,
  });

  // Expand a section and come back: the same document, no reload and no refetch storm.
  await page.getByTestId('discover-section-latest-see-all').click();
  await expect(page.getByTestId('discover-expanded-section')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Latest updates' })).toBeVisible();
  await page.screenshot({
    path: artifactPath(testInfo, 'discover-expanded-390.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Back to discover' }).click();
  await expect(page.getByTestId('discover-expanded-section')).toHaveCount(0);

  await stability.settle();
  const idle = await stability.watch(15_000);
  stability.expectClean('discover fixture after expand/back', idle);
});

test('Given the fixture provider, When a search result opens the detail page and is saved, Then it is added without a post-settle request burst', async ({
  page,
  stability,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });

  // The search is debounced; retry the typing once if the first keystroke raced hydration.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await searchbox.fill('berserk');
    try {
      await expect(
        page.locator('[data-manga-card]').filter({ hasText: TITLE }).first(),
      ).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  await page.screenshot({ path: artifactPath(testInfo, 'search-results-390.png'), fullPage: true });
  await page
    .locator('[data-manga-card]')
    .filter({ hasText: TITLE })
    .first()
    .locator('button')
    .first()
    .click();

  await expect(page).toHaveURL(new RegExp(`/manga/${MANGADEX_APP_MANGA_ID}`), { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible({ timeout: 20_000 });
  await page.screenshot({
    path: artifactPath(testInfo, 'detail-in-library-390.png'),
    fullPage: true,
  });

  // Opening the detail page legitimately reads the fixture feed; after that the
  // page must be silent (no focus/visibility refetch loop).
  await stability.settle(EDIT_SENT_QUIET_MS);
  const idle = await stability.watch(15_000);
  stability.expectClean('detail page after add', idle);

  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
});

test('Given a secret-bearing provider body, When a signed-out profile opens Discover, Then the gate keeps the landing and the provider is never called', async ({
  page,
}, testInfo) => {
  const calls = { count: 0 };
  await routeMangaDex(page, 'all', async (route) => {
    calls.count += 1;
    await route.fulfill({
      status: 403,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({ result: 'error', token: 'SECRET_TOKEN', errors: [{ status: 403 }] }),
    });
  });
  await routeMangaDexImages(page, 'covers', (route) =>
    route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{}' }),
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/discover');

  // The account gate turns a signed-out deep link away before Discover paints.
  await expect
    .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
    .toBe('/discover');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
  await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await expect(page.getByText(/network is blocking/i)).toHaveCount(0);
  expect(calls.count, 'signed out, the provider is never called').toBe(0);

  // The secret provider body never reaches the DOM, because no request was made.
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('SECRET_TOKEN');
  expect(body).not.toContain('403');
  await page.screenshot({
    path: artifactPath(testInfo, 'discover-403-deep-390.png'),
    fullPage: true,
  });
});
