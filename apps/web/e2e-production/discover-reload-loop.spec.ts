import { expect, type BrowserContext, type Page } from '@playwright/test';
import { currentPing, test } from './helpers.js';

test.describe.configure({ timeout: 180_000 });

/**
 * The Discover reload loop (#491): two tabs on Discover, the provider refusing every
 * call. Each failed preview appends a provider-failure row, which is a local database
 * change; the cross-tab change notification used to invalidate every query, so each
 * tab refetched its failed previews, appended another failure row, and fed the other
 * tab again — provider requests and durable writes never settled, and the page kept
 * flashing skeletons between errors.
 *
 * The source answers 403 like MangaDex's edge does for a signed-out browser origin.
 * The app must stay settled: no extra provider request, navigation or durable write
 * while idle after the inline errors appear.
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

/** Waits until each tab's fed section shows its inline error instead of a skeleton. */
async function expectSettledError(page: Page): Promise<void> {
  await expect(page.getByTestId('discover-section-latest-error')).toBeVisible({
    timeout: 20_000,
  });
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
  // And the failed feed settles as one inline error, not a skeleton loop.
  await expectSettledError(page);
  await expectSettledError(tabB);
});

test('Given a settled Discover tab and a second tab that writes, When idle, Then the failed previews do not refetch', async ({
  page,
  context,
  quickOnboarding,
}) => {
  const requests = countProviderRequests(context);
  await refuseProvider(context);

  await page.goto('/discover');
  await expect.poll(() => hostMode(page), { timeout: 20_000 }).toBe('owner');
  await expectSettledError(page);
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
