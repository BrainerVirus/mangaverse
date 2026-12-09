import { expect, type Page } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, clickContinue, waitForPingQuiet, test } from './helpers.js';

test.describe.configure({ timeout: 180_000 });

const CHAPTER_BUTTON = /Ch\. 1 - The Summoner/;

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

/** Loads once online so the shell, its assets and the current route are cached. */
async function warmShell(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await waitForControlledShell(page);
}

test('Given the app loaded once, When it reloads offline, Then the shell and library open', async ({
  page,
  context,
  quickOnboarding,
}) => {
  await page.goto('/library');
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await waitForControlledShell(page);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: 20_000 });

  // The database must be the Worker host, not the fallback, on this browser.
  await expect
    .poll(
      () =>
        page.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBe('owner');

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  // Served from the service worker, hydrated from OPFS: the library shell still opens.
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(
      () =>
        page.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBe('owner');

  await context.setOffline(false);
});

test('Given a downloaded chapter, When it is reopened offline after a reload, Then every page renders', async ({
  page,
  context,
  quickOnboarding,
  mockMangaDex,
}) => {
  await warmShell(page, `/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Download chapter 1' }).click();
  // A complete download flips the row action from Download to Remove.
  await expect(page.getByRole('button', { name: 'Remove download: chapter 1' })).toBeVisible({
    timeout: 120_000,
  });
  await waitForPingQuiet(page);

  // Pages live as OPFS files, not blobs in the database.
  const opfsPages = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('mangaverse-blobs');
    let count = 0;
    for await (const { name } of directory.values()) {
      if (name.startsWith('blob-')) count += 1;
    }
    return count;
  });
  expect(opfsPages).toBeGreaterThan(0);

  // Open once online: the shell caches the reader route's hashed chunk so the offline
  // reload can load it. A route never visited has no cached chunk.
  await chapter.click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(chapter).toBeVisible({ timeout: 20_000 });

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  await expect(page.getByRole('button', { name: CHAPTER_BUTTON })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: CHAPTER_BUTTON }).click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  const image = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(async () => image.evaluate((img: HTMLImageElement) => img.naturalWidth > 0), {
      timeout: 20_000,
    })
    .toBe(true);

  await context.setOffline(false);
});

test('Given two tabs, When the owning tab closes, Then the other takes over with data intact', async ({
  page,
  context,
  quickOnboarding,
}) => {
  await page.goto('/settings/app');
  const switchA = page.getByRole('switch', { name: 'Explicit content' });
  await expect(switchA).toBeVisible({ timeout: 20_000 });
  expect(
    await page.evaluate(
      () => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost,
    ),
  ).toBe('owner');
  await switchA.click();
  await expect(switchA).toHaveAttribute('aria-checked', 'true');
  await waitForPingQuiet(page);

  const tabB = await context.newPage();
  await tabB.goto('/settings/app');
  const switchB = tabB.getByRole('switch', { name: 'Explicit content' });
  await expect(switchB).toBeVisible({ timeout: 20_000 });
  await expect(switchB).toHaveAttribute('aria-checked', 'true');
  expect(
    await tabB.evaluate(
      () => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost,
    ),
  ).toBe('relay');

  // Closing the owner releases the Web Lock; the relay starts its own Worker on the same OPFS file.
  await page.close();
  await expect
    .poll(
      () =>
        tabB.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 30_000 },
    )
    .toBe('owner');

  // The adopted database still holds the owner's write, and the new owner can write too.
  await expect(switchB).toHaveAttribute('aria-checked', 'true');
  const pingBefore = await tabB.evaluate(() => localStorage.getItem('mangaverse.local-db.version'));
  await switchB.click();
  await expect(switchB).toHaveAttribute('aria-checked', 'false');
  await tabB.waitForFunction(
    (previous) => localStorage.getItem('mangaverse.local-db.version') !== previous,
    pingBefore,
    { timeout: 20_000 },
  );
  await tabB.reload({ waitUntil: 'domcontentloaded' });
  await expect(tabB.getByRole('switch', { name: 'Explicit content' })).toHaveAttribute(
    'aria-checked',
    'false',
    { timeout: 20_000 },
  );
});

test('Given a new shell version, When it is ready, Then it waits for acceptance instead of swapping', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/library');
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await waitForControlledShell(page);

  // Serve a byte-different worker under a query string: same scope, new script.
  const response = await page.request.get('/sw.js');
  const revised = `${await response.text()}\n// e2e update ${Date.now()}\n`;
  await page.route('**/sw.js?update=e2e', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/javascript', body: revised });
  });
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?update=e2e', { scope: '/' });
  });

  const banner = page.getByText('A new version is ready');
  await expect(banner).toBeVisible({ timeout: 30_000 });

  // It is parked, not active: the page still runs the old controller.
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  await page.getByRole('button', { name: 'Update now' }).click();
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
});

test('Given an iPhone that is not installed, When the app opens, Then it explains the storage limit', async ({
  browser,
}) => {
  const iphone = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const page = await iphone.newPage();
  await page.goto('/library');

  await expect(page.getByText('Add MangaVerse to your Home Screen')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/after 7 days without a visit\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Not now' })).toBeVisible();

  await iphone.close();
});

test('Given a browser without OPFS, When two tabs open, Then both use the IndexedDB fallback', async ({
  browser,
}) => {
  const context = await browser.newContext();
  // `navigator.storage.getDirectory` is what the pre-lock probe writes through. Removing
  // it makes every tab take the fallback without taking the Web Lock.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({}),
        persisted: async () => false,
        persist: async () => false,
      },
    });
  });
  const tabA = await context.newPage();
  await tabA.goto('/onboarding');
  for (let step = 0; step < 4; step += 1) await clickContinue(tabA);
  await tabA.getByRole('button', { name: 'Finish without provider' }).click();
  await expect(tabA).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect
    .poll(
      () =>
        tabA.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBeUndefined();

  // The second tab must make the same decision and still see the finished onboarding.
  const tabB = await context.newPage();
  await tabB.goto('/library');
  await expect(tabB).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect
    .poll(
      () =>
        tabB.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBeUndefined();

  await context.close();
});
