import { devices, expect, type BrowserContext, type Page } from '@playwright/test';
import { currentPing, EDIT_SENT_QUIET_MS, test, waitForPingQuiet } from './helpers.js';
import { mangaDexRequest, routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 180_000 });

/**
 * The Discover reload loop (#491): two tabs on Discover, the provider refusing every
 * call. Each failed preview used to append a provider-failure row, which is a local
 * database change; the cross-tab change notification invalidated every query, so each
 * tab refetched its failed previews, appended another failure row, and fed the other
 * tab again — provider requests and durable writes never settled, and the page kept
 * flashing skeletons between errors.
 *
 * The source answers 403 like MangaDex's edge does for a refused browser origin.
 * The shared fixture signs in through the account gate, so the page runs with a real
 * session and settles on one inline error row per section: the idle window carries
 * no provider request, navigation or durable write at all, and the session prompt
 * never paints over a signed-in browser.
 */

function countProviderRequests(context: BrowserContext): { count: () => number } {
  let count = 0;
  context.on('request', (request) => {
    if (mangaDexRequest(request)) count += 1;
  });
  return { count: () => count };
}

async function hostMode(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () => (globalThis as { __mangaverseDataHost?: 'owner' | 'relay' }).__mangaverseDataHost,
  );
}

/** 403 for every provider API call, like the owner's signed-out MangaDex edge. */
async function refuseProvider(context: BrowserContext): Promise<void> {
  await routeMangaDex(context, 'all', async (route) => {
    await route.fulfill({ status: 403, contentType: 'application/json', body: '{}' });
  });
}

/** Both tabs must be in the Worker-host mode that produced the loop. */
async function expectWorkerHost(owner: Page, relay: Page): Promise<void> {
  await expect.poll(() => hostMode(owner), { timeout: 20_000 }).toBe('owner');
  await expect.poll(() => hostMode(relay), { timeout: 20_000 }).toBe('relay');
}

/**
 * Waits until the tab has settled on its inline section error rows instead of a
 * skeleton loop, and proves the signed-in session never shows the sign-in prompt.
 */
async function expectSettledErrors(page: Page): Promise<void> {
  await expect(page.locator('[data-testid$="-error"]').first()).toBeVisible({
    timeout: 25_000,
  });
  await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
}

/**
 * Waits until no new provider API request arrives for `quietMs`, so slow CI runners
 * finish all initial Discover capability section requests before the idle window starts.
 */
async function waitForProviderRequestsQuiet(
  page: Page,
  requests: { count: () => number },
  quietMs = 1_500,
  timeoutMs = 20_000,
): Promise<void> {
  const started = Date.now();
  let lastCount = requests.count();
  let lastChange = Date.now();
  while (Date.now() - started < timeoutMs) {
    await page.waitForTimeout(150);
    const current = requests.count();
    if (current !== lastCount) {
      lastCount = current;
      lastChange = Date.now();
    } else if (Date.now() - lastChange >= quietMs) {
      return;
    }
  }
}

test('Given two Discover tabs and a refusing source, When idle, Then provider requests and durable writes stop', async ({
  page,
  context,
  quickOnboarding,
}) => {
  const requests = countProviderRequests(context);
  await refuseProvider(context);

  await page.goto('/discover');
  const tabB = await context.newPage();
  await tabB.goto('/discover');
  await expectWorkerHost(page, tabB);
  await expectSettledErrors(page);
  await expectSettledErrors(tabB);
  // Let every initial section request settle before measuring the idle window.
  await waitForProviderRequestsQuiet(page, requests);
  await waitForPingQuiet(page);

  let navigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations += 1;
  });
  const pingBefore = await currentPing(page);
  const requestsBefore = requests.count();

  await page.waitForTimeout(5_000);

  expect(requests.count() - requestsBefore).toBe(0);
  expect(navigations).toBe(0);
  // A durable write would move the commit ping; idle means none at all.
  expect(await currentPing(page)).toBe(pingBefore);
  // And the refused feed settles as inline error rows, not a skeleton loop.
  await expectSettledErrors(page);
  await expectSettledErrors(tabB);
});

test('Given a settled Discover tab and a second tab that writes, When idle, Then the refused previews do not refetch', async ({
  page,
  context,
  quickOnboarding,
}) => {
  const requests = countProviderRequests(context);
  await refuseProvider(context);

  await page.goto('/discover');
  await expect.poll(() => hostMode(page), { timeout: 20_000 }).toBe('owner');
  await expectSettledErrors(page);
  await waitForProviderRequestsQuiet(page, requests);
  await waitForPingQuiet(page);

  const requestsBefore = requests.count();
  const pingBefore = await currentPing(page);

  const tabB = await context.newPage();
  await tabB.goto('/settings/app');
  // A theme write changes no preview key (unlike the content-gate setting), so any
  // preview request after it can only come from the change notification.
  const theme = tabB.getByRole('button', { name: /^Theme: / });
  await expect(theme).toBeVisible({ timeout: 20_000 });
  await theme.click();
  const themeMenu = tabB.getByRole('dialog', { name: 'Theme' });
  await expect(themeMenu).toBeVisible();
  await themeMenu.getByRole('radio', { name: 'Dark' }).click();
  await tabB.keyboard.press('Escape');
  await expect(themeMenu).toBeHidden();
  // The write becomes durable and reaches the owner's change notification. A
  // signed-in session also sends the write and flushes its own sync bookkeeping, so
  // wait for that commit to land before measuring the idle window.
  await expect.poll(() => currentPing(page), { timeout: 20_000 }).not.toBe(pingBefore);
  await waitForPingQuiet(page, EDIT_SENT_QUIET_MS);
  const pingAfterWrite = await currentPing(page);

  await page.waitForTimeout(5_000);

  // The write is durable, but the owner's failed provider previews must not rerun.
  expect(requests.count() - requestsBefore).toBe(0);
  expect(await currentPing(page)).toBe(pingAfterWrite);
});

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];

test.describe('on a phone with the IndexedDB fallback (no Web Locks, like WebKit)', () => {
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  /**
   * The fallback swaps its database copy on every cross-tab commit (the Worker host never
   * does), so the phone path must converge the same way: local reads refetch, the settled
   * error rows neither refetch nor flicker, and the page never drops back to a blank outlet.
   */
  test('Given a settled Discover phone and another tab that writes twice, When idle, Then the error rows neither refetch nor repaint', async ({
    page,
    context,
    localQuickOnboarding,
  }) => {
    const requests = countProviderRequests(context);
    await refuseProvider(context);

    await page.goto('/discover');
    await expectSettledErrors(page);
    await waitForProviderRequestsQuiet(page, requests);
    await waitForPingQuiet(page);
    // Any frame where the settled error rows leave the page counts, however brief.
    await page.evaluate(() => {
      const state = { lostError: 0, lostHeading: 0 };
      Reflect.set(globalThis, '__discoverFrames', state);
      const sample = () => {
        if (document.querySelector('[data-testid$="-error"]') === null) {
          state.lostError += 1;
        }
        if (document.querySelector('h1') === null) state.lostHeading += 1;
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const requestsBefore = requests.count();

    const tabB = await context.newPage();
    await tabB.addInitScript(() => {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
    });
    await tabB.setViewportSize({ width: 1280, height: 800 });
    await tabB.goto('/settings/app');
    const theme = tabB.getByRole('button', { name: /^Theme: / });
    await expect(theme).toBeVisible({ timeout: 20_000 });
    let nextMode: 'Dark' | 'Light' = 'Dark';
    const writeFromTabB = async () => {
      const before = await currentPing(page);
      await theme.click();
      const menu = tabB.getByRole('dialog', { name: 'Theme' });
      await expect(menu).toBeVisible();
      await menu.getByRole('radio', { name: nextMode }).click();
      nextMode = nextMode === 'Dark' ? 'Light' : 'Dark';
      await tabB.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect.poll(() => currentPing(page), { timeout: 20_000 }).not.toBe(before);
    };
    await writeFromTabB();
    await writeFromTabB();
    await tabB.close();
    await page.waitForTimeout(3_000);

    expect(requests.count() - requestsBefore).toBe(0);
    await expectSettledErrors(page);
    const frames = await page.evaluate(() => Reflect.get(globalThis, '__discoverFrames'));
    expect(frames).toEqual({ lostError: 0, lostHeading: 0 });
  });
});
