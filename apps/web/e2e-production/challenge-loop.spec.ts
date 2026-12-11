import { writeFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import { artifactPath, dataHostMode, test } from './challenge-helpers.js';
import { reloadDurable, waitForPingQuiet } from './helpers.js';

/**
 * #491 probe (#492 sweep): the owner's iPhone loop was a *returning* signed-out
 * profile on the Worker host, with focus/visibility churn and often a second tab.
 * Fresh-profile probes were clean, so this spec reproduces that state shape:
 * finish setup, visit the failing Discover, reload (persisted DB + service
 * worker), then churn focus/visibility and bring a second tab forward.
 *
 * Before #491 landed this churn produced a refetch burst (125 provider requests
 * in the first sweep probe). With the scoped invalidation the churn must issue
 * zero provider requests, the settled session outcome must survive, and nothing
 * may navigate or fire during the idle watch. Signed out, that outcome is the
 * compact sign-in prompt (decision 78e75e0d) rather than an inline error row.
 * Counts are attached.
 */

test.describe.configure({ timeout: 240_000 });

const PROVIDER_403 = {
  'access-control-allow-origin': '*',
  'content-type': 'application/json',
};

async function failProvider(page: Page, calls: { count: number }) {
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

test('Given a returning signed-out profile, When focus/visibility churn and a second tab run, Then Discover settles with no navigation and no request loop', async ({
  page,
  context,
  stability,
  durableOnboarding,
}, testInfo) => {
  const calls = { count: 0 };
  await failProvider(page, calls);
  await page.route('**supabase.e2e.test/**', (route) => route.fulfill({ status: 401, body: '{}' }));
  await page.route('**gateway.e2e.test/**', (route) => route.fulfill({ status: 401, body: '{}' }));

  // First visit on the persisted (durableOnboarding) profile.
  await page.goto('/discover');
  const prompt = page.getByTestId('provider-sign-in-prompt');
  await expect(prompt).toBeVisible({ timeout: 40_000 });
  await expect(prompt).toContainText('Sign in to browse providers');
  await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
  const firstVisitCalls = calls.count;
  expect(firstVisitCalls).toBeGreaterThan(0);
  await waitForPingQuiet(page);

  // Returning profile: a reload with the persisted database and the service worker.
  await reloadDurable(page);
  await expect(prompt).toBeVisible({ timeout: 40_000 });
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

  await stability.settle(2_000);
  const settledCalls = calls.count;
  const idle = await stability.watch(20_000);
  const promptSurvived = await prompt.isVisible();
  const errorRows = await page.locator('[data-testid$="-error"]').count();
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
        errorRows,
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
        errorRows,
        url: page.url(),
        idle,
      },
      null,
      2,
    ),
    contentType: 'application/json',
  });
  stability.expectClean('returning signed-out Discover after churn', idle);
  expect(settledCalls, 'focus/visibility churn must not refetch provider reads (#491)').toBe(
    beforeChurn,
  );
  expect(promptSurvived, 'the settled sign-in prompt must survive the churn (#491)').toBe(true);
  expect(errorRows, 'signed out is a prompt, never section error rows').toBe(0);
  expect(calls.count, 'no provider request during the idle watch').toBe(settledCalls);
  expect(page.url(), 'focus churn must not navigate').toMatch(/\/discover/);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});
