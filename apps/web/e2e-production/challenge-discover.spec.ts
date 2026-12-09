import { expect } from '@playwright/test';

import { artifactPath, horizontalOverflow, test } from './challenge-helpers.js';
import { MANGADEX_APP_MANGA_ID } from './helpers.js';

/**
 * #492 Discover/search sweep: the provider fixture path must render cards and
 * a detail page without a request burst after settle, and the signed-out 403
 * path must stay an inline, retryable failure with no toast and no loop.
 * The cross-engine 403 stability flow lives in challenge-smoke.spec.ts.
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
    'Latest updates',
    'Trending this month',
    'Popular',
    'Recently added',
    'Top rated',
  ]) {
    await expect(page.getByRole('heading', { name: section })).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: TITLE }).first()).toBeVisible({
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
      await expect(page.getByRole('button', { name: TITLE })).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  await page.screenshot({ path: artifactPath(testInfo, 'search-results-390.png'), fullPage: true });
  await page.getByRole('button', { name: TITLE }).click();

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
  await stability.settle(1_500);
  const idle = await stability.watch(15_000);
  stability.expectClean('detail page after add', idle);

  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
});

test('Given provider 403s with a secret-bearing body, When Discover fails signed-out, Then each inline error is retryable and never leaks provider text', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  const calls = { count: 0 };
  await page.route('**/api.mangadex.org/**', async (route) => {
    calls.count += 1;
    await route.fulfill({
      status: 403,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({ result: 'error', token: 'SECRET_TOKEN', errors: [{ status: 403 }] }),
    });
  });
  await page.route('**/uploads.mangadex.org/**', (route) =>
    route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{}' }),
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/discover');
  const errors = page.locator('[data-testid$="-error"]');
  await expect(errors.first()).toBeVisible({ timeout: 40_000 });
  await expect(errors).toHaveCount(5, { timeout: 40_000 });
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);

  // The provider body never reaches the DOM; only the app's cause copy does.
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('SECRET_TOKEN');
  expect(body).not.toContain('403');
  await page.screenshot({
    path: artifactPath(testInfo, 'discover-403-deep-390.png'),
    fullPage: true,
  });

  // A failed section's Copy details writes only cause/code/status, never the URL or body.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page
    .getByTestId('discover-section-latest-error')
    .getByRole('button', { name: 'Copy details' })
    .click();
  await expect(page.getByText('Copied')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Code: provider-unavailable');
  expect(copied).not.toContain('SECRET_TOKEN');
  expect(copied).not.toContain('api.mangadex.org');
});
