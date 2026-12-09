import { writeFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  artifactPath,
  dataHostMode,
  horizontalOverflow,
  shellGeometry,
  test,
  waitForSettledShell,
} from './challenge-helpers.js';
import {
  MANGADEX_APP_MANGA_ID,
  reloadDurable,
  showReaderControls,
  waitForPingQuiet,
} from './helpers.js';

/**
 * #492 cross-engine smoke subset: this file is wired into the WebKit (iPhone 14
 * Pro) and Firefox projects in playwright.production.config.ts, and runs in the
 * Chromium desktop project too. It is deliberately small so every engine can
 * prove the first-run shell, the signed-out provider failure and the reader in
 * reasonable CI time, while the full challenge-*.spec.ts suite runs on Chromium.
 *
 * Firefox has no `isMobile` emulation in Playwright; the Firefox mobile project
 * only changes the viewport and touch flag, and this file never asserts a
 * mobile-only browser API (safe-area insets, standalone mode).
 */

test.describe.configure({ timeout: 180_000 });

const PROVIDER_403 = {
  'access-control-allow-origin': '*',
  'content-type': 'application/json',
};

/** Fail every provider request with a real 403, as a signed-out session sees it. */
async function failProviderSignedOut(page: Page, calls: { count: number }) {
  await page.route('**/api.mangadex.org/**', async (route) => {
    calls.count += 1;
    await route.fulfill({
      status: 403,
      headers: PROVIDER_403,
      body: JSON.stringify({ result: 'error', errors: [{ status: 403 }] }),
    });
  });
  await page.route('**/uploads.mangadex.org/**', (route) =>
    route.fulfill({ status: 403, headers: PROVIDER_403, body: '{}' }),
  );
  await page.route('**/*.mangadex.network/**', (route) =>
    route.fulfill({ status: 403, headers: PROVIDER_403, body: '{}' }),
  );
}

async function walkOnboarding(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose your look' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reading defaults' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Content|Language/i }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Add your first provider' })).toBeVisible();
  await page.getByRole('button', { name: 'Finish without provider' }).click();
  await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });
}

test('Given a fresh production profile, When onboarding finishes, Then the shell is stable at 390 and 320 and the library is empty', async ({
  page,
  stability,
}, testInfo) => {
  await walkOnboarding(page);
  const host = await waitForSettledShell(page);
  await expect(page.getByRole('heading', { name: 'Your library is empty' })).toBeVisible({
    timeout: 30_000,
  });
  if (!/mobile/.test(testInfo.project.name)) {
    await page.screenshot({ path: artifactPath(testInfo, 'library-desktop.png'), fullPage: true });
  }

  // The mobile shell at both phone widths: no sideways scroll, flush full-bleed bar.
  for (const width of [390, 320] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(450);
    const overflow = await horizontalOverflow(page);
    expect(overflow.documentOverflow, `document overflow at ${width}px`).toBeLessThanOrEqual(0);
    expect(overflow.mainOverflow, `main overflow at ${width}px`).toBeLessThanOrEqual(0);

    const geometry = await shellGeometry(page);
    // A 320/390 viewport always shows the mobile bar.
    expect(geometry, `bottom bar missing at ${width}px`).not.toBeNull();
    expect(geometry?.barLeft, `bar left at ${width}px`).toBe(0);
    expect(geometry?.barRight, `bar right at ${width}px`).toBe(geometry?.viewportWidth);
    expect(geometry?.barBottom, `bar bottom at ${width}px`).toBe(geometry?.viewportHeight);
    expect(geometry?.barBottomLeftRadius, `bar radius at ${width}px`).toBe('0px');
    expect(
      Math.abs((geometry?.mainPaddingBottom ?? 0) - (geometry?.barHeight ?? 0)),
      `content offset vs bar height at ${width}px`,
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: artifactPath(testInfo, `library-${width}.png`), fullPage: true });
  }

  // Back to the widest phone for the idle watch.
  await page.setViewportSize({ width: 390, height: 844 });
  await stability.settle();
  const idle = await stability.watch(15_000);
  await testInfo.attach('stability', {
    body: JSON.stringify({ host, idle }, null, 2),
    contentType: 'application/json',
  });
  stability.expectClean('library after onboarding', idle);
  // Playwright's WebKit cannot open an OPFS sync access handle in a Worker
  // ("unknown transient reason"), so the app correctly falls back to sql.js
  // there; real iOS Safari 16.4+ takes the Worker path. Chromium/Firefox must
  // prove the Worker host.
  if (!testInfo.project.name.startsWith('webkit')) {
    expect(host, 'expected the Worker data host on this engine').toBe('owner');
  } else {
    expect(host, 'WebKit must be on the sql.js fallback or the Worker host').toBeNull();
  }
  // A second load must not replay setup or navigate on its own.
  await reloadDurable(page);
  await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Your library is empty' })).toBeVisible({
    timeout: 30_000,
  });
});

test.describe('iOS install guidance', () => {
  // The guidance kind is a user-agent fact, so this runs on every engine with an
  // iPhone UA, which lets WebKit/Chromium/Firefox be compared on the same flow.
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });

  test('Given the iOS user agent, When the library mounts, Then the install guidance appears after hydration, dismisses and stays dismissed', async ({
    page,
    stability,
  }, testInfo) => {
    await page.goto('/library', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible({
      timeout: 30_000,
    });
    // The seed library is empty here; finish setup with the first-step skip.
    await page.getByRole('button', { name: 'Skip setup' }).click();
    await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });

    const guidance = page.getByText('Add MangaVerse to your Home Screen');
    await expect(guidance).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: artifactPath(testInfo, 'ios-guidance.png') });

    // #490 geometry on every engine: a flush compact strip at 390 and 320, one
    // plain sentence and one action row (the pre-fix card was 226px at 390).
    const banner = page.locator('[data-alert]').filter({ hasText: 'Add MangaVerse' });
    await expect(banner).toContainText(
      "So your library and progress aren't deleted after 7 days without a visit.",
    );
    const geometry: Record<number, unknown> = {};
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(250);
      const box = await banner.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const buttons = [...element.querySelectorAll('button')].map((button) =>
          button.getBoundingClientRect(),
        );
        return {
          height: Math.round(rect.height),
          left: rect.left,
          right: rect.right,
          viewport: window.innerWidth,
          radius: style.borderTopLeftRadius,
          bottomGap: Math.round(rect.bottom - Math.max(...buttons.map((b) => b.bottom))),
          oneActionRow: buttons.length === 2 && Math.abs(buttons[0].y - buttons[1].y) < 4,
        };
      });
      geometry[width] = box;
      await page.screenshot({ path: artifactPath(testInfo, `ios-guidance-${width}.png`) });
      expect(box.left, `strip left at ${width}`).toBe(0);
      expect(box.right, `strip right at ${width}`).toBe(box.viewport);
      expect(box.radius, `strip radius at ${width}`).toBe('0px');
      expect(box.height, `strip height at ${width}`).toBeLessThan(844 * 0.25);
      expect(box.bottomGap, `void under actions at ${width}`).toBeLessThanOrEqual(20);
      expect(box.oneActionRow, `one action row at ${width}`).toBe(true);
    }
    writeFileSync(
      artifactPath(testInfo, 'ios-guidance-geometry.json'),
      JSON.stringify(geometry, null, 2),
    );

    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(guidance).toHaveCount(0);
    await waitForPingQuiet(page);
    await reloadDurable(page);
    await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(guidance).toHaveCount(0, { timeout: 10_000 });

    await stability.settle();
    const idle = await stability.watch(15_000);
    stability.expectClean('dismissed guidance after reload', idle);
  });
});

test('Given a signed-out session, When Discover meets provider 403s, Then it settles to inline errors and each Retry fires exactly once', async ({
  page,
  stability,
  quickOnboarding,
}, testInfo) => {
  const calls = { count: 0 };
  await failProviderSignedOut(page, calls);
  // The app is compiled with these fake hosts; answering them keeps the sweep offline.
  await page.route('**supabase.e2e.test/**', (route) => route.fulfill({ status: 401, body: '{}' }));
  await page.route('**gateway.e2e.test/**', (route) => route.fulfill({ status: 401, body: '{}' }));

  await page.goto('/discover');
  const latestError = page.getByTestId('discover-section-latest-error');
  await expect(latestError).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible();

  // Every failed section keeps its own inline error; none of it becomes a toast.
  const sectionErrors = page.locator('[data-testid$="-error"]');
  const errorCount = await sectionErrors.count();
  expect(errorCount, 'failed discover sections').toBeGreaterThan(0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await page.screenshot({ path: artifactPath(testInfo, 'discover-403.png'), fullPage: true });

  // Warm-up can legitimately issue the five section previews once.
  const initialCalls = calls.count;
  expect(initialCalls).toBeGreaterThan(0);
  await stability.settle(1_500);
  const idle = await stability.watch(15_000);
  await testInfo.attach('discover-idle', {
    body: JSON.stringify({ initialCalls, callsAfter: calls.count, idle }, null, 2),
    contentType: 'application/json',
  });
  stability.expectClean('signed-out discover 403', idle);
  expect(calls.count, 'no provider request during the idle watch').toBe(initialCalls);

  // One Retry re-runs one section once: no cascade into the other sections.
  const beforeRetry = calls.count;
  const latestRetry = latestError.getByRole('button', { name: 'Retry' });
  await latestRetry.click();
  await expect(latestError).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => calls.count, { timeout: 10_000, message: 'Retry must issue exactly one request' })
    .toBe(beforeRetry + 1);
  // And the failure loop, if any, is absent after the retry settles.
  await stability.settle(1_500);
  const afterRetry = await stability.watch(10_000);
  stability.expectClean('signed-out discover after Retry', afterRetry);
  expect(calls.count, 'no request burst after Retry settles').toBe(beforeRetry + 1);

  // A second click is still exactly one request, not a queued burst.
  await latestRetry.click();
  await expect
    .poll(() => calls.count, { timeout: 10_000, message: 'second Retry must issue one request' })
    .toBe(beforeRetry + 2);
});

test('Given a fixture chapter, When read and turned on this engine, Then the reader stays stable and resumes its page', async ({
  page,
  stability,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: /Ch\. 1 - The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/, { timeout: 30_000 });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);

  // Page turn by keyboard and by a right-edge tap zone, once each. The mobile
  // chrome hides the desktop-only Next/Previous icon buttons by design (R8), so
  // the touch path is the tap zones the phone actually uses.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('2 / 37')).toBeVisible();
  await showReaderControls(page);
  const surface = page.getByTestId('reader-surface');
  const surfaceBox = await surface.boundingBox();
  expect(surfaceBox).not.toBeNull();
  await page.mouse.click(
    (surfaceBox?.x ?? 0) + (surfaceBox?.width ?? 0) * 0.85,
    (surfaceBox?.y ?? 0) + (surfaceBox?.height ?? 0) / 2,
  );
  await expect(page.getByText('3 / 37')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText('2 / 37')).toBeVisible();

  // Chrome hide/show must not navigate or refetch.
  await page.keyboard.press('h');
  await expect(page.getByRole('toolbar', { name: 'Reader controls' })).toHaveCount(0);
  await page.keyboard.press('h');
  await expect(page.getByRole('toolbar', { name: 'Reader controls' })).toBeVisible();

  // Mid-read resize: the surface keeps covering the viewport without sideways scroll.
  for (const width of [390, 320, 844] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(350);
    const overflow = await horizontalOverflow(page);
    expect(overflow.documentOverflow, `reader document overflow at ${width}px`).toBeLessThanOrEqual(
      0,
    );
    await expect(page.getByTestId('reader-surface')).toBeVisible();
  }
  await page.screenshot({ path: artifactPath(testInfo, 'reader-resized.png') });

  // Resume after a durable reload lands on the page the reader last showed.
  await waitForPingQuiet(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await reloadDurable(page);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('2 / 37')).toBeVisible({ timeout: 30_000 });
  const pageImage = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(async () => pageImage.evaluate((img: HTMLImageElement) => img.naturalWidth > 0), {
      timeout: 20_000,
      message: 'the resumed page image must be decoded',
    })
    .toBe(true);

  await stability.settle();
  const idle = await stability.watch(15_000);
  await testInfo.attach('reader-idle', {
    body: JSON.stringify(idle, null, 2),
    contentType: 'application/json',
  });
  stability.expectClean('reader idle after resume', idle);
  const host = await dataHostMode(page);
  if (!testInfo.project.name.startsWith('webkit')) {
    expect(host, 'expected the Worker data host for the reader cache').toBe('owner');
  } else {
    expect(host, 'WebKit reader host role').toBeNull();
  }
});
