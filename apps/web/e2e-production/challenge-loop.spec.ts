import { writeFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import { artifactPath, dataHostMode, test } from './challenge-helpers.js';
import { EDIT_SENT_QUIET_MS, reloadDurable, waitForPingQuiet } from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

/**
 * #491 probe (#492 sweep): the owner's iPhone loop was a *returning* profile on
 * the Worker host, with focus/visibility churn and often a second tab. Fresh-profile
 * probes were clean, so this spec reproduces that state shape: finish setup while
 * signed in, visit the failing Discover, reload (persisted DB + service worker),
 * then churn focus/visibility and bring a second tab forward.
 *
 * Before #491 landed this churn produced a refetch burst (125 provider requests
 * in the first sweep probe). With the scoped invalidation the churn must issue
 * zero provider requests, the settled session outcome must survive, and nothing
 * may navigate or fire during the idle watch. The fixture signs in through the
 * account gate and the provider refuses its calls, so the settled state is one
 * inline error row per section (or the typed prompt, if the refusal classifies
 * as a session outcome), held once rather than refetched. Counts are attached.
 */

test.describe.configure({ timeout: 240_000 });

const PROVIDER_403 = {
  'access-control-allow-origin': '*',
  'content-type': 'application/json',
};

async function failProvider(page: Page, calls: { count: number }) {
  await routeMangaDex(page, 'all', async (route) => {
    calls.count += 1;
    await route.fulfill({
      status: 403,
      headers: PROVIDER_403,
      body: JSON.stringify({ result: 'error', errors: [{ status: 403 }] }),
    });
  });
  await routeMangaDexImages(page, 'covers', (route) =>
    route.fulfill({ status: 403, headers: PROVIDER_403, body: '{}' }),
  );
  await routeMangaDexImages(page, 'pages', (route) =>
    route.fulfill({ status: 403, headers: PROVIDER_403, body: '{}' }),
  );
}

test('Given a returning signed-in profile whose session is refused, When focus/visibility churn and a second tab run, Then Discover settles with no navigation and no request loop', async ({
  page,
  context,
  stability,
  durableOnboarding,
}, testInfo) => {
  const calls = { count: 0 };
  await failProvider(page, calls);

  // First visit on the persisted (durableOnboarding) profile.
  await page.goto('/discover');
  const prompt = page.getByTestId('provider-sign-in-prompt');
  const errorRows = page.locator('[data-testid$="-error"]');
  // A refused token surfaces as the typed session prompt, or as the signed-in
  // inline rows when the refusal is not classified as a session outcome. Either
  // is a settled account boundary; neither may loop.
  await expect
    .poll(async () => (await prompt.count()) + (await errorRows.count()), { timeout: 40_000 })
    .toBeGreaterThan(0);
  if (await prompt.isVisible()) {
    await expect(prompt).toContainText(/Sign in to browse shops|Your session ended/);
  }
  const firstVisitCalls = calls.count;
  expect(firstVisitCalls).toBeGreaterThan(0);
  await waitForPingQuiet(page);

  // Returning profile: a reload with the persisted database and the service worker.
  await reloadDurable(page);
  await expect
    .poll(async () => (await prompt.count()) + (await errorRows.count()), { timeout: 40_000 })
    .toBeGreaterThan(0);
  await waitForPingQuiet(page);
  expect(await dataHostMode(page), 'returning profile host role').toBe('owner');
  await stability.settle(1_500);

  const tabB = await context.newPage();
  await tabB.goto('/library');
  await expect(tabB.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 30_000,
  });

  // The churn that used to refetch: tab focus plus visibilitychange, 12 rounds.
  const beforeChurn = calls.count;
  for (let round = 0; round < 12; round += 1) {
    await tabB.bringToFront();
    await page.waitForTimeout(120);
    await page.bringToFront();
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }
  await tabB.close();

  // Churn can exceed SYNC_TRIGGER_COOLDOWN_MS (15s) on slower runners, allowing one
  // coalesced visibilitychange sync pass (up to SYNC_MIN_GAP_MS = 5s). Settle past that
  // window so the idle watch still catches any repeated sync or provider request loop.
  await stability.settle(EDIT_SENT_QUIET_MS);
  const settledCalls = calls.count;
  const idle = await stability.watch(20_000);
  const promptSurvived = await prompt.isVisible();
  const errorRowsSurvived = await errorRows.count();
  await page.screenshot({
    path: artifactPath(testInfo, 'discover-after-churn.png'),
    fullPage: true,
  });
  writeFileSync(
    artifactPath(testInfo, 'loop-probe.json'),
    JSON.stringify(
      {
        firstVisitCalls,
        beforeChurn,
        afterChurn: settledCalls,
        promptSurvived,
        errorRowsSurvived,
        url: page.url(),
      },
      null,
      2,
    ),
  );
  await testInfo.attach('loop-probe', {
    body: JSON.stringify(
      {
        firstVisitCalls,
        beforeChurn,
        afterChurn: settledCalls,
        promptSurvived,
        errorRowsSurvived,
        url: page.url(),
        idle,
      },
      null,
      2,
    ),
    contentType: 'application/json',
  });
  stability.expectClean('returning refused-session Discover after churn', idle);
  expect(settledCalls, 'focus/visibility churn must not refetch provider reads (#491)').toBe(
    beforeChurn,
  );
  expect(
    promptSurvived || errorRowsSurvived > 0,
    'the settled refusal surface must survive the churn (#491)',
  ).toBe(true);
  expect(calls.count, 'no provider request during the idle watch').toBe(settledCalls);
  expect(page.url(), 'focus churn must not navigate').toMatch(/\/discover/);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});
