import { devices, expect, type BrowserContext, type Page } from '@playwright/test';
import { currentPing, test } from './helpers.js';

test.describe.configure({ timeout: 180_000 });

/**
 * The Discover reload loop (#491): two tabs on Discover, the provider refusing every
 * call. Each failed preview used to append a provider-failure row, which is a local
 * database change; the cross-tab change notification invalidated every query, so each
 * tab refetched its failed previews, appended another failure row, and fed the other
 * tab again — provider requests and durable writes never settled, and the page kept
 * flashing skeletons between errors.
 *
 * The source answers 403 like MangaDex's edge does for a signed-out browser origin.
 * A signed-out profile now shows the compact sign-in prompt (decision 78e75e0d)
 * instead of error rows, so the settled state is stronger: the prompt is visible and
 * the idle window carries no provider request, navigation or durable write at all.
 */

const PROVIDER_REQUEST = /api\.mangadex\.org/;

function countProviderRequests(context: BrowserContext): { count: () => number } {
  let count = 0;
  context.on('request', (request) => {
    if (PROVIDER_REQUEST.test(request.url())) count += 1;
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
  await context.route('**/api.mangadex.org/**', async (route) => {
    await route.fulfill({ status: 403, contentType: 'application/json', body: '{}' });
  });
}

/** Both tabs must be in the Worker-host mode that produced the loop. */
async function expectWorkerHost(owner: Page, relay: Page): Promise<void> {
  await expect.poll(() => hostMode(owner), { timeout: 20_000 }).toBe('owner');
  await expect.poll(() => hostMode(relay), { timeout: 20_000 }).toBe('relay');
}

/**
 * Waits until the tab has settled on the signed-out prompt instead of a skeleton
 * loop, and proves the failure is not rendered as section error rows.
 */
async function expectSignInPrompt(page: Page): Promise<void> {
  await expect(page.getByTestId('provider-sign-in-prompt')).toBeVisible({
    timeout: 25_000,
  });
  await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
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
  // Let the feed's first calls land before measuring the idle window.
  await page.waitForTimeout(3_000);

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
  // And the refused feed settles as one sign-in prompt, not a skeleton loop.
  await expectSignInPrompt(page);
  await expectSignInPrompt(tabB);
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
  await expectSignInPrompt(page);
  await page.waitForTimeout(1_500);

  const requestsBefore = requests.count();
  const pingBefore = await currentPing(page);

  const tabB = await context.newPage();
  await tabB.goto('/settings/app');
  // A theme write changes no preview key (unlike the content-gate setting), so any
  // preview request after it can only come from the change notification.
  const theme = tabB.getByRole('button', { name: 'Toggle theme' });
  await expect(theme).toBeVisible({ timeout: 20_000 });
  await theme.click();
  // The write becomes durable and reaches the owner's change notification.
  await expect.poll(() => currentPing(page), { timeout: 20_000 }).not.toBe(pingBefore);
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
   * sign-in prompt neither refetches nor flickers, and the page never drops back to a
   * blank outlet.
   */
  test('Given a settled Discover phone and another tab that writes twice, When idle, Then the sign-in prompt neither refetches nor repaints', async ({
    page,
    context,
    localQuickOnboarding,
  }) => {
    const requests = countProviderRequests(context);
    await refuseProvider(context);

    await page.goto('/discover');
    await expectSignInPrompt(page);
    await page.waitForTimeout(1_500);
    // Any frame where the settled prompt leaves the page counts, however brief.
    await page.evaluate(() => {
      const state = { lostPrompt: 0, lostHeading: 0 };
      Reflect.set(globalThis, '__discoverFrames', state);
      const sample = () => {
        if (document.querySelector('[data-testid="provider-sign-in-prompt"]') === null) {
          state.lostPrompt += 1;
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
    const theme = tabB.getByRole('button', { name: 'Toggle theme' });
    await expect(theme).toBeVisible({ timeout: 20_000 });
    const writeFromTabB = async () => {
      const before = await currentPing(page);
      await theme.click();
      await expect.poll(() => currentPing(page), { timeout: 20_000 }).not.toBe(before);
    };
    await writeFromTabB();
    await writeFromTabB();
    await tabB.close();
    await page.waitForTimeout(3_000);

    expect(requests.count() - requestsBefore).toBe(0);
    await expectSignInPrompt(page);
    const frames = await page.evaluate(() => Reflect.get(globalThis, '__discoverFrames'));
    expect(frames).toEqual({ lostPrompt: 0, lostHeading: 0 });
  });
});
