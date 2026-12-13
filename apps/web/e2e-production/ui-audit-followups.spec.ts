import { expect, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test } from './helpers.js';

test.describe.configure({ timeout: 180_000 });

const DETAIL_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';
const INTERNAL_TEXT = 'INTERNAL_SECRET upstream';

/**
 * Registered after the recorded fixtures, so it wins: every MangaDex manga call
 * answers 503 until the returned function lifts it.
 */
async function failMangaDexDetail(page: Page): Promise<() => Promise<void>> {
  const handler = (route: Parameters<Parameters<Page['route']>[1]>[0]) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ result: 'error', errors: [{ detail: INTERNAL_TEXT }] }),
    });
  await page.route('**/api.mangadex.org/manga/**', handler);
  return () => page.unroute('**/api.mangadex.org/manga/**', handler);
}

/** Rounded like the shell layout suite: mobile emulation reports sub-pixel boxes (43.99997). */
async function height(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => Math.round(element.getBoundingClientRect().height));
}

function rounded(value: number | undefined): number {
  return Math.round(value ?? 0);
}

test('Given an unsaved title and a failing source, When Retry runs after it recovers, Then the title loads', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const restore = await failMangaDexDetail(page);
  await page.goto(DETAIL_PATH);

  await expect(page.getByText('Could not load this title')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Manga not found')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Go Back' })).toBeVisible();
  expect(await page.locator('body').textContent()).not.toContain('INTERNAL_SECRET');

  await restore();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  expect(mockMangaDex.count).toBeGreaterThan(0);
});

for (const width of [768, 1024]) {
  test(`Given the detail page at ${width}px, Then Back sits in the flow and the summary keeps its width`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(DETAIL_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });

    const geometry = await page.evaluate(() => {
      const section = document.querySelector('section[aria-label="Manga details"]') as HTMLElement;
      const style = getComputedStyle(section);
      const contentWidth =
        section.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      const back = [...section.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Back',
      ) as HTMLElement;
      const title = section.querySelector('h1') as HTMLElement;
      return {
        contentWidth,
        backBottom: back.getBoundingClientRect().bottom,
        titleTop: title.getBoundingClientRect().top,
        titleWidth: title.getBoundingClientRect().width,
      };
    });

    // Back is a row above the content, not a column beside it.
    expect(geometry.backBottom).toBeLessThanOrEqual(geometry.titleTop);
    // Since the tablet rail (W2.1), 768px yields a 648px content column that
    // crosses the hero's @2xl two-column threshold: cover beside summary at
    // both widths. The summary column keeps a legible width (not full-width,
    // not collapsed) — the old relative-width pins encoded the 220px sidebar.
    expect(geometry.titleWidth).toBeGreaterThanOrEqual(250);
    expect(geometry.titleWidth).toBeLessThan(geometry.contentWidth);
    expect(mockMangaDex.count).toBeGreaterThan(0);
  });
}

test.describe('touch targets', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

  test('Given a coarse pointer, Then the search field, the 404 link and the skip link are at least 44px', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);

    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
      timeout: 30_000,
    });
    // An empty, unfiltered library renders no toolbar, so there is no library search field here.
    await expect(page.locator('input[aria-label="Search library"]')).toHaveCount(0);

    await page.goto('/search');
    await expect(page.getByRole('heading', { name: 'Search' }).first()).toBeVisible({
      timeout: 30_000,
    });
    expect(await height(page, 'input[aria-label="Search manga"]')).toBeGreaterThanOrEqual(44);

    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    const skipBox = await skip.boundingBox();
    expect(rounded(skipBox?.height)).toBeGreaterThanOrEqual(44);
    expect(rounded(skipBox?.width)).toBeGreaterThanOrEqual(44);

    await page.goto('/this/does/not/exist');
    const back = page.getByRole('link', { name: 'Back to library' });
    await expect(back).toBeVisible({ timeout: 30_000 });
    expect(rounded((await back.boundingBox())?.height)).toBeGreaterThanOrEqual(44);
    expect(mockMangaDex.count).toBeGreaterThanOrEqual(0);
  });

  test('Given a coarse pointer at 320px, Then the Extensions Source link is at least 44px', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/extensions');
    // Master-detail (proposal §3.5): the phone list row is icon, name, version,
    // health badge and switch — no Source link. It is presented in the provider
    // detail, reached by tapping the row, so open the detail first.
    const row = page
      .getByRole('navigation', { name: 'Installed providers' })
      .getByRole('button', { name: /MangaDex/ });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    await expect(page).toHaveURL((url) => url.pathname === '/extensions/mangadex', {
      timeout: 30_000,
    });
    await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
      timeout: 30_000,
    });
    const source = page.getByRole('link', { name: 'View source' });
    await expect(source).toBeVisible({ timeout: 30_000 });
    expect(rounded((await source.boundingBox())?.height)).toBeGreaterThanOrEqual(44);
    expect(mockMangaDex.count).toBeGreaterThanOrEqual(0);
  });
});

test('Given a fine pointer at 1440px, Then the search field is a 44px hero', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/search');
  await expect(page.getByRole('heading', { name: 'Search' }).first()).toBeVisible({
    timeout: 30_000,
  });
  expect(await height(page, 'input[aria-label="Search manga"]')).toBe(44);
});

test('Given /search, Then an empty query prompts neutrally and ?q= fills the query', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto('/search');
  await expect(page.getByRole('heading', { name: 'Search' }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Search your manga')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('No results found')).toHaveCount(0);

  await page.goto('/search?q=kuro');
  await expect(page.getByLabel('Search manga')).toHaveValue('kuro', { timeout: 30_000 });
  await expect(page.getByText(/^\d+ results?$/)).toHaveCount(1, { timeout: 30_000 });
  expect(mockMangaDex.count).toBeGreaterThanOrEqual(0);
});

test('Given a signed-in provider search failure at 390px, Then the error row shows above the filters before the heading and never claims results', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api.mangadex.org/manga?**', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }),
  );
  // The web build falls back to the gateway; refuse it too, so nothing can answer.
  await page.route('**/gateway.e2e.test/**', (route) =>
    route.fulfill({ status: 502, contentType: 'application/json', body: '{}' }),
  );
  await page.goto('/search?q=kuro');
  // The shared fixture signs in, so the refused provider is the genuine inline row.
  const failure = page.getByText('Provider search unavailable');
  await expect(failure).toBeVisible({ timeout: 30_000 });
  await expect(failure).toBeInViewport();
  await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);

  // The notice sits above the filters it would otherwise sit inside. On a phone the
  // filters themselves are behind the Filters button in the sticky bar (W3.5), so the
  // equivalent claim is that the notice begins immediately below that bar — there is no
  // filter form left to scroll past to reach it.
  const filtersButton = page.getByRole('button', { name: /Filters/ });
  await expect(filtersButton).toBeVisible();
  const failureBox = await failure.boundingBox();
  const filtersBox = await filtersButton.boundingBox();
  expect(failureBox).not.toBeNull();
  expect(filtersBox).not.toBeNull();
  expect(failureBox?.y ?? -1).toBeGreaterThan(filtersBox?.y ?? Infinity);

  // A failed provider contributes nothing: the heading may say 0 results, never a positive count.
  const count = page.getByText(/^\d+ results?$/);
  if ((await count.count()) > 0) await expect(count).toHaveText('0 results');
  expect(mockMangaDex.count).toBeGreaterThanOrEqual(0);
});
