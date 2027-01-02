import { expect, type Page, type Route } from '@playwright/test';

import { artifactPath, dataHostMode, test } from './challenge-helpers.js';
import {
  EDIT_SENT_QUIET_MS,
  MANGADEX_APP_MANGA_ID,
  signInOnLanding,
  waitForPingQuiet,
} from './helpers.js';

/**
 * #492 sync sweep: the invite-only OTP flow on the production build. The app is
 * compiled with SUPABASE_URL=http://supabase.e2e.test (playwright.production
 * config); this file answers that host with a stub that rejects a wrong code,
 * so the happy path and the error path share one real engine.
 */

test.describe.configure({ timeout: 180_000 });

const SUPABASE_HOST = 'supabase.e2e.test';
const EMAIL = 'reader@example.test';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, apikey, content-type, accept-profile, content-profile',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

interface FakeSupabase {
  readonly requests: string[];
}

function bodyOf(route: Route): Record<string, unknown> {
  return (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function fakeSupabase(page: Page): Promise<FakeSupabase> {
  const state: FakeSupabase = { requests: [] };
  page.on('request', (request) => {
    if (request.url().endsWith('/api/auth/verify')) state.requests.push('POST /api/auth/verify');
  });
  let seq = 0;
  await page.route(
    (url) => url.hostname === SUPABASE_HOST,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      state.requests.push(`${request.method()} ${url.pathname}`);
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

      if (url.pathname === '/auth/v1/otp') return json(route, {});

      if (url.pathname === '/auth/v1/verify') {
        const body = bodyOf(route);
        if (String(body.token) !== '123456') {
          return json(
            route,
            { error: 'invalid_otp', error_description: 'Token has expired or is invalid' },
            401,
          );
        }
        return json(route, {
          access_token: 'e2e-access',
          refresh_token: 'e2e-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: String(body.email) },
        });
      }

      if (url.pathname === '/auth/v1/token') {
        return json(route, {
          access_token: 'e2e-access',
          refresh_token: 'e2e-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: EMAIL },
        });
      }

      if (url.pathname === '/rest/v1/accounts') return json(route, [{ generation: 0 }]);

      if (url.pathname === '/rest/v1/rpc/push') {
        const body = bodyOf(route);
        const records = Array.isArray(body.p_records) ? body.p_records : [];
        const accepted: unknown[] = [];
        for (const item of records as Record<string, unknown>[]) {
          const fields = item.fields;
          if (typeof fields === 'object' && fields !== null) {
            for (const [field, value] of Object.entries(
              fields as Record<string, { hlc: string }>,
            )) {
              seq += 1;
              accepted.push({
                collection: item.collection,
                record_key: item.record_key,
                field,
                hlc: value.hlc,
                server_seq: seq,
              });
            }
            continue;
          }
          seq += 1;
          accepted.push({
            collection: item.collection,
            record_key: item.record_key,
            hlc: item.hlc,
            server_seq: seq,
          });
        }
        return json(route, { accepted, rejected: [], server_time: new Date().toISOString() });
      }

      if (url.pathname === '/rest/v1/rpc/pull') {
        return json(route, { cursor: 0, has_more: false, records: [], setting_fields: [] });
      }

      return json(route, { message: `unexpected ${url.pathname}` }, 404);
    },
  );
  return state;
}

async function addOneTitle(page: Page): Promise<void> {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { name: 'Kuro no Shoukanshi' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await waitForPingQuiet(page);
}

test('Given a signed-out device, When a wrong OTP is entered and then the right one, Then the error is typed-once and the upload and sign-out keep the library', async ({
  page,
  stability,
  localQuickOnboarding,
  mockMangaDex,
}, testInfo) => {
  const supabase = await fakeSupabase(page);
  await addOneTitle(page);
  await page.goto('/settings/app');
  await expect(page.getByRole('heading', { name: 'Sync' })).toBeVisible({ timeout: 20_000 });
  expect(await dataHostMode(page), 'sync spec runs on the forced sql.js fallback').toBeNull();

  // The fixture is signed in; the gate's signed-out entry is the landing sign-in, so
  // end the session and let the preserved path bring us back after the upload.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/' &&
      url.searchParams.get('signIn') === 'true' &&
      url.searchParams.get('redirect') === '/settings/app',
    { timeout: 30_000 },
  );

  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await expect(page.getByLabel('One-time code')).toBeVisible({ timeout: 20_000 });

  // Wrong code: filling the last slot submits it; a visible, local error stays with
  // the form on screen.
  await page.getByLabel('One-time code').fill('000000');
  await expect(page.getByRole('alert').filter({ hasText: /code|expired|invalid/i })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByLabel('One-time code')).toBeVisible();
  await page.screenshot({ path: artifactPath(testInfo, 'sync-wrong-code-390.png') });

  // Correct code: non-empty device opens upload preview without Keep local only.
  await page.getByLabel('One-time code').fill('123456');
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(preview.getByText('Titles')).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Keep local only' })).toHaveCount(0);
  await preview.getByRole('button', { name: 'Upload library', exact: true }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });

  const section = page.getByRole('region', { name: 'App settings' });
  await expect(section.getByText(EMAIL)).toBeVisible({ timeout: 30_000 });
  expect(supabase.requests.filter((r) => r === 'POST /api/auth/verify')).toHaveLength(2);
  expect(supabase.requests).toContain('POST /rest/v1/rpc/push');

  // The wrong-code attempt must not retry itself while idle.
  await stability.settle(1_500);
  const idle = await stability.watch(15_000);
  stability.expectClean('sync after upload', idle);
  expect(supabase.requests.filter((r) => r === 'POST /api/auth/verify')).toHaveLength(2);

  // Signing out returns the visitor to the landing; signing back in proves the local
  // library survived it.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await signInOnLanding(page, undefined, { expectUploadDialog: true });
  await page.goto('/library');
  await expect(page.locator('[data-library-card]')).toHaveCount(1, { timeout: 20_000 });
});

test('Given a signed-in reader, When they change the color mode, Then that change reaches the server within seconds, once', async ({
  page,
  quickOnboarding,
}) => {
  await fakeSupabase(page);
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/rest/v1/rpc/push')) return;
    const { p_records } = request.postDataJSON() as {
      readonly p_records: readonly { readonly collection: string; readonly payload?: unknown }[];
    };
    for (const { collection, payload } of p_records) {
      if (collection === 'theme_preferences') sent.push(JSON.stringify(payload));
    }
  });
  await page.goto('/theme');
  const modes = page.getByRole('radiogroup', { name: 'Color mode' });
  const dark = modes.getByRole('radio', { name: 'Dark', exact: true });
  await expect(dark).toBeVisible({ timeout: 30_000 });
  await expect(dark).toHaveAttribute('aria-checked', 'false');
  await waitForPingQuiet(page, EDIT_SENT_QUIET_MS);
  expect(sent).toEqual([]);

  await dark.click();
  await expect.poll(() => sent, { timeout: 15_000 }).toHaveLength(1);
  expect(sent[0]).toContain('"dark":true');
  await waitForPingQuiet(page, EDIT_SENT_QUIET_MS);
  expect(sent).toHaveLength(1);
});
