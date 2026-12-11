import { expect, type Page, type Route } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

const SUPABASE_HOST = 'supabase.e2e.test';
const EMAIL = 'reader@example.test';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** The minimal fake sync host for the app's own sign-in flow. */
async function fakeSupabase(page: Page): Promise<void> {
  await page.route(
    (url) => url.hostname === SUPABASE_HOST,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (path === '/auth/v1/otp') return json(route, {});
      if (path === '/auth/v1/verify' || path === '/auth/v1/token') {
        return json(route, {
          access_token: 'e2e-access',
          refresh_token: 'e2e-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: EMAIL },
        });
      }
      if (path === '/rest/v1/accounts') return json(route, [{ generation: 0 }]);
      if (path === '/rest/v1/rpc/push') {
        return json(route, { accepted: [], rejected: [], server_time: new Date().toISOString() });
      }
      if (path === '/rest/v1/rpc/pull') {
        return json(route, { cursor: 0, has_more: false, records: [], setting_fields: [] });
      }
      return json(route, { message: 'unexpected' }, 404);
    },
  );
}

/**
 * Signs in through the app's own form. A signed-out profile now renders the
 * compact sign-in prompt instead of provider error rows (decision 78e75e0d), and
 * the prompt has no Check connection control, so the connection check below runs
 * on a genuine signed-in provider failure.
 */
async function signIn(page: Page): Promise<void> {
  await page.goto('/settings/app');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await preview.getByRole('button', { name: /^Upload to / }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
}

test('Given a signed-in session, When Check connection runs offline, Then it says so inline and never blames the provider', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await fakeSupabase(page);
  // Fail the provider call first. TanStack Query pauses queries while the page
  // is offline, so the failure is produced online and the browser is taken
  // offline before the check, which is the state the web probe reads.
  await page.route('**/api.mangadex.org/**', (route) => route.abort('failed'));

  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  // Signed out, a refused provider is the compact prompt, and it offers no check.
  await page.goto('/search');
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await searchbox.fill('berserk');
  await expect(page.getByTestId('provider-sign-in-prompt')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Check connection' })).toHaveCount(0);

  // The Check connection control lives on the genuine signed-in failure row.
  await signIn(page);
  await page.goto('/search');
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'MangaDex' })).toBeVisible();

  await searchbox.fill('berserk');
  await expect(page.getByText(/provider search unavailable/i)).toBeVisible({ timeout: 30_000 });

  await page.context().setOffline(true);
  const check = page.getByRole('button', { name: 'Check connection' });
  await expect(check).toBeVisible();
  await check.click();

  // The web probe is offline, so the combined report says offline, announces it,
  // and offers no DNS or VPN advice it cannot verify.
  await expect(page.getByText("You're offline. Reconnect and try again.")).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: "You're offline." })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change DNS resolver' })).toHaveCount(0);
  await expect(page.getByText(/try a vpn/i)).toHaveCount(0);

  await page.context().setOffline(false);
});
