import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import {
  artifactPath,
  createStabilityMonitor,
  dataHostMode,
  horizontalOverflow,
  test,
} from './challenge-helpers.js';
import {
  MANGADEX_APP_MANGA_ID,
  mockSupabaseSignIn,
  openOnboarding,
  signInOnLanding,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

/**
 * #492 data/host sweep: a full browser restart (same persistent profile), a
 * second-tab takeover that converges without a reload loop, and an offline
 * shell reload. Each test asserts which data-host role it actually ran on.
 */

test.describe.configure({ timeout: 240_000 });

const CHAPTER_BUTTON = /Chapter 1 · The Summoner/;

/** Overflow actions render as a menu on a fine pointer and as sheet rows on a coarse one. */
function overflowAction(page: Page, name: string) {
  return page
    .getByRole('menuitem', { name, exact: true })
    .or(page.locator('[data-slot="action-menu-row"]').filter({ hasText: new RegExp(`^${name}$`) }));
}

/** Chapter 1's row in the detail chapter list. */
function chapterRow(page: Page) {
  return page.locator('ol[aria-label="Chapters"] > li').filter({ hasText: CHAPTER_BUTTON });
}

/** Waits until a production service worker exists and controls this page. */
async function waitForControlledShell(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await page.evaluate(() => navigator.serviceWorker.controller !== null)) return;
    await page.reload({ waitUntil: 'domcontentloaded' });
  }
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 20_000,
    })
    .toBe(true);
}

test('Given a persisted profile, When the whole browser restarts, Then onboarding, the dark theme and the host role survive', async ({
  browser,
}, testInfo) => {
  const profile = mkdtempSync(join(tmpdir(), 'mangaverse-sweep-'));
  const projectUse = testInfo.project.use as {
    userAgent?: string;
    viewport?: { width: number; height: number } | null;
    deviceScaleFactor?: number;
    isMobile?: boolean;
    hasTouch?: boolean;
  };
  const options = {
    headless: true,
    // A persistent context does not inherit the project's `baseURL`; the shared
    // sign-in helper navigates to `/?signIn=true`, so hand it over explicitly.
    baseURL: String(testInfo.project.use.baseURL),
    ...(projectUse.userAgent === undefined ? {} : { userAgent: projectUse.userAgent }),
    ...(projectUse.viewport === null || projectUse.viewport === undefined
      ? {}
      : { viewport: projectUse.viewport }),
    ...(projectUse.deviceScaleFactor === undefined
      ? {}
      : { deviceScaleFactor: projectUse.deviceScaleFactor }),
    ...(projectUse.isMobile === undefined ? {} : { isMobile: projectUse.isMobile }),
    ...(projectUse.hasTouch === undefined ? {} : { hasTouch: projectUse.hasTouch }),
  };
  const baseURL = String(testInfo.project.use.baseURL);

  // First session: sign in past the account gate, finish setup, apply dark mode,
  // and prove each write is durable -- the session row and the finished profile
  // both live in the persistent profile, which is what the restart below reads.
  const first = await browser.browserType().launchPersistentContext(profile, options);
  try {
    const page = first.pages()[0] ?? (await first.newPage());
    await signInOnLanding(page);
    await openOnboarding(page);
    for (let step = 0; step < 5; step += 1) {
      const next = page.getByRole('button', { name: /^(Get started|Continue)$/ });
      await expect(next).toBeEnabled({ timeout: 20_000 });
      await next.click();
    }
    await page.getByRole('button', { name: 'Open Library' }).click();
    await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });

    const dark = page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: 'Dark', exact: true });
    await page.goto('/theme');
    await expect(dark).toBeVisible({ timeout: 30_000 });
    if ((await dark.getAttribute('aria-checked')) !== 'true') await dark.click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await waitForPingQuiet(page);
    expect(await dataHostMode(page), 'first session host role').toBe('owner');
  } finally {
    await first.close();
  }

  // Second session: same profile on disk, a brand-new browser process. The
  // session row survives in that profile, so the gate must serve the library
  // without a fresh sign-in. The fake host still answers any sync traffic the
  // restored session triggers, so the idle watch sees no real network.
  const second = await browser.browserType().launchPersistentContext(profile, options);
  try {
    const page = second.pages()[0] ?? (await second.newPage());
    await mockSupabaseSignIn(page);
    const stability = createStabilityMonitor(page);
    await page.goto(`${baseURL}/library`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('heading', { name: 'Your shelf is empty' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    const host = await dataHostMode(page);
    await page.screenshot({ path: artifactPath(testInfo, 'restart-library.png') });

    const overflow = await horizontalOverflow(page);
    expect(overflow.documentOverflow).toBeLessThanOrEqual(0);
    await stability.settle();
    const idle = await stability.watch(15_000);
    stability.expectClean('restarted profile library', idle);
    expect(host, 'Worker host after a restart').toBe('owner');
    stability.dispose();
  } finally {
    await second.close();
  }
});

test('Given an owner tab, When it closes and the relay takes over, Then the relay becomes owner, converges and stays stable', async ({
  page,
  context,
  stability,
  durableOnboarding,
}) => {
  await page.goto('/settings/app');
  const switchA = page.getByRole('switch', { name: 'Explicit content' });
  await expect(switchA).toBeVisible({ timeout: 20_000 });
  expect(await dataHostMode(page), 'first tab role').toBe('owner');
  if ((await switchA.getAttribute('aria-checked')) !== 'true') await switchA.click();
  await expect(switchA).toHaveAttribute('aria-checked', 'true');
  await waitForPingQuiet(page);

  const tabB = await context.newPage();
  await tabB.goto('/settings/app');
  const switchB = tabB.getByRole('switch', { name: 'Explicit content' });
  await expect(switchB).toBeVisible({ timeout: 20_000 });
  await expect(switchB).toHaveAttribute('aria-checked', 'true');
  expect(await dataHostMode(tabB), 'second tab role').toBe('relay');

  // Closing the owner releases the Web Lock; the relay opens the same OPFS file.
  await page.close();
  await expect
    .poll(() => dataHostMode(tabB), { timeout: 30_000, message: 'relay must take over' })
    .toBe('owner');
  await expect(switchB).toHaveAttribute('aria-checked', 'true');

  // The new owner can write, and the write is durable.
  const before = await tabB.evaluate(() => localStorage.getItem('mangaverse.local-db.version'));
  await switchB.click();
  await expect(switchB).toHaveAttribute('aria-checked', 'false');
  await tabB.waitForFunction(
    (previous) => localStorage.getItem('mangaverse.local-db.version') !== previous,
    before,
    { timeout: 20_000 },
  );

  const relayMonitor = createStabilityMonitor(tabB);
  await relayMonitor.settle(1_500);
  const idle = await relayMonitor.watch(15_000);
  relayMonitor.expectClean('relay after takeover', idle);
  expect(idle.requests, 'a takeover must not refetch provider data').toEqual([]);
  relayMonitor.dispose();
});

test('Given a warm shell, When it reloads offline, Then the library opens from the Worker host without a navigation loop', async ({
  page,
  context,
  stability,
  quickOnboarding,
}, testInfo) => {
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await waitForControlledShell(page);
  await expect
    .poll(() => dataHostMode(page), { timeout: 20_000, message: 'online host role' })
    .toBe('owner');

  await context.setOffline(true);
  const navigations: string[] = [];
  const onFrame = (frame: { url(): string }) => {
    if (frame === page.mainFrame()) navigations.push(frame.url());
  };
  page.on('framenavigated', onFrame);
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(() => dataHostMode(page), { timeout: 20_000, message: 'offline Worker host' })
    .toBe('owner');
  // One document load, not a reload cycle.
  expect(navigations.length, `navigations during offline reload: ${navigations.join(', ')}`).toBe(
    1,
  );
  page.off('framenavigated', onFrame);
  await page.screenshot({ path: artifactPath(testInfo, 'offline-library.png') });

  await stability.settle(1_500);
  const idle = await stability.watch(15_000);
  stability.expectClean('offline library reload', idle);
  await context.setOffline(false);
});

test('Given a downloaded chapter, When the network is cut and the page reloads, Then every page renders from OPFS', async ({
  page,
  context,
  stability,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  // Control the page before the first reader visit so the reader chunk is cached.
  await waitForControlledShell(page);
  // Download chapter 1 from its row overflow (its single-chapter Download item).
  await chapterRow(page).getByRole('button', { name: 'More actions for chapter 1' }).click();
  await overflowAction(page, 'Download').click();
  // A complete download flips the row's download badge to Offline (overflow offers Remove).
  await expect(chapterRow(page).getByText('Offline', { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  await waitForPingQuiet(page);

  // Open once online so the reader route chunk is in the service worker cache.
  await chapter.click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(chapter).toBeVisible({ timeout: 20_000 });
  await waitForPingQuiet(page);

  await context.setOffline(true);
  await routeMangaDex(page, 'all', (route) => route.abort('failed'));
  await routeMangaDexImages(page, 'covers', (route) => route.abort('failed'));
  await routeMangaDexImages(page, 'pages', (route) => route.abort('failed'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  const offlineChapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(offlineChapter).toBeVisible({ timeout: 30_000 });
  // Invoke the control's own handler: force-clicking near the fixed bottom bar can
  // land on the bar once the restored scroll puts the row under it.
  await offlineChapter.evaluate((button) => (button as HTMLButtonElement).click());
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  const image = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(async () => image.evaluate((img: HTMLImageElement) => img.naturalWidth > 0), {
      timeout: 20_000,
    })
    .toBe(true);
  expect(await dataHostMode(page), 'offline reader host role').toBe('owner');

  await stability.settle(1_500);
  const idle = await stability.watch(15_000);
  stability.expectClean('offline downloaded chapter', idle);
  await context.setOffline(false);
});
