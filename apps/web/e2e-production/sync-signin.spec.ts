import { expect, type Page, type Route } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test, waitForPingQuiet } from './helpers.js';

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
  generation: number;
  deleted: boolean;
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

/**
 * A fake Supabase on a build-time host: email OTP, pull/push and delete. The app was
 * compiled with SUPABASE_URL pointing at this host (playwright.production.config.ts), so
 * the test drives the real sign-in seam and engine without any cloud access.
 */
async function fakeSupabase(page: Page): Promise<FakeSupabase> {
  const state: FakeSupabase = { requests: [], generation: 0, deleted: false };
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
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }

      if (url.pathname === '/auth/v1/otp') {
        // Neutral for every address, like GoTrue with create_user: false.
        return json(route, {});
      }

      if (url.pathname === '/auth/v1/verify') {
        const body = bodyOf(route);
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

      if (url.pathname === '/rest/v1/accounts') {
        return json(route, [{ generation: state.generation }]);
      }

      if (url.pathname === '/rest/v1/rpc/push') {
        const body = bodyOf(route);
        const records = Array.isArray(body.p_records) ? body.p_records : [];
        const accepted: unknown[] = [];
        for (const item of records as Record<string, unknown>[]) {
          if (typeof item.fields === 'object' && item.fields !== null) {
            for (const [field, value] of Object.entries(
              item.fields as Record<string, { hlc: string }>,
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

      if (url.pathname === '/rest/v1/rpc/delete_my_data') {
        state.deleted = true;
        state.generation += 1;
        return json(route, { generation: state.generation });
      }

      return json(route, { message: `unexpected ${request.method()} ${url.pathname}` }, 404);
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

async function openPreview(page: Page) {
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  return preview;
}

async function signIn(page: Page): Promise<void> {
  const preview = await openPreview(page);
  await expect(preview.getByText('Titles')).toBeVisible();
  await expect(preview.getByText('Library entries')).toBeVisible();
  await preview.getByRole('button', { name: `Upload to ${EMAIL}` }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
}

test('Given a verified preview, When reloaded without consent, Then startup clears the cookie and stays signed out', async ({
  page,
}) => {
  const upstream = await fakeSupabase(page);
  await page.goto('/?signIn=true');
  await openPreview(page);
  const cookies = async () =>
    (await page.context().cookies()).filter((cookie) => cookie.name.startsWith('__Host-mv-'));
  expect(await cookies()).toHaveLength(1);
  const logout = page.waitForResponse('**/api/auth/logout');
  await page.reload();
  expect(await (await logout).json()).toMatchObject({ ok: true });
  await expect.poll(cookies).toHaveLength(0);
  await expect(page.getByLabel('Email')).toBeVisible();
  expect(upstream.requests).not.toContain('POST /rest/v1/rpc/push');
});

test('Given a signed-out device, When the invite is accepted from the landing and uploaded, Then Settings shows the synced account and a later sign-in keeps the library', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  const supabase = await fakeSupabase(page);
  await addOneTitle(page);

  // The gate keeps every app route behind a signed-in session, so signing out is the
  // signed-out entry: it hands /settings/app to the landing with the path preserved.
  await page.goto('/settings/app');
  await expect(page.getByRole('heading', { name: 'Sync' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/' &&
      url.searchParams.get('signIn') === 'true' &&
      url.searchParams.get('redirect') === '/settings/app',
    { timeout: 30_000 },
  );
  await expect(page.getByText(/Sync is invite-only/)).toBeVisible();
  await signIn(page);

  // The preserved redirect returned to the settings page after the upload.
  const section = page.getByRole('region', { name: 'App settings' });
  await expect(section.getByText(EMAIL)).toBeVisible({ timeout: 30_000 });
  await expect(section.getByText('Last synced')).toBeVisible();
  await expect(section.getByText('Just now')).toBeVisible();
  await expect(section.getByText('Nothing waiting')).toBeVisible();
  expect(supabase.requests).toContain('POST /auth/v1/otp');
  expect(supabase.requests).toContain('POST /api/auth/verify');
  expect(supabase.requests).toContain('POST /rest/v1/rpc/push');
  expect(supabase.requests).toContain('POST /rest/v1/rpc/pull');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByText(/Sync is invite-only/)).toBeVisible();

  // Signing back in proves the local library survived the sign-out.
  await signIn(page);
  await waitForPingQuiet(page);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('[data-library-card] [data-manga-card-title]')).toHaveText([
    'Kuro no Shoukanshi',
  ]);
});

test('Given a synced account, When Delete my sync data is confirmed, Then the server rows are deleted and the device stays signed in', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  const supabase = await fakeSupabase(page);
  await addOneTitle(page);

  await page.goto('/settings/app');
  // The fixture's session must end first so the sync flow signs in through the gate.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname === '/' && url.searchParams.get('redirect') === '/settings/app',
    { timeout: 30_000 },
  );
  await signIn(page);
  await expect(page.getByText(EMAIL)).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Delete my sync data…' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete my sync data?' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Other devices stop syncing and ask');
  await confirm.getByRole('button', { name: 'Delete sync data' }).click();

  await expect(confirm).toBeHidden({ timeout: 20_000 });
  expect(supabase.deleted).toBe(true);
  // The account is still signed in; only the synced copy is gone.
  await expect(page.getByText(EMAIL)).toBeVisible();
  await expect(page.getByText('Sync stopped')).toHaveCount(0);
});

test('Given an account with a long address on a phone, When the upload preview opens, Then the dialog and its actions stay inside the screen', async ({
  page,
}) => {
  const longEmail = 'a.very.long.reader.address@example-library.test';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(
    (url) => url.hostname === SUPABASE_HOST,
    (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/v1/otp') return json(route, {});
      if (path === '/auth/v1/verify') {
        return json(route, {
          access_token: 'long-access',
          refresh_token: 'long-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: longEmail },
        });
      }
      if (path === '/rest/v1/accounts') return json(route, [{ generation: 0 }]);
      return json(route, { message: 'unexpected' }, 404);
    },
  );

  await page.goto('/?signIn=true');
  await page.getByLabel('Email').fill(longEmail);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();

  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  // The full address stays in the action's name even where the label truncates.
  const upload = preview.getByRole('button', { name: `Upload to ${longEmail}` });
  await expect(upload).toBeVisible();
  const box = await preview.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await preview
    .getByRole('button')
    .evaluateAll((buttons) =>
      buttons
        .filter((button) => button.getBoundingClientRect().right > window.innerWidth)
        .map((button) => button.textContent),
    );
  expect(overflow).toEqual([]);
  const refreshCookies = async () =>
    (await page.context().cookies()).filter((cookie) => cookie.name.startsWith('__Host-mv-'));
  expect(await refreshCookies()).toHaveLength(1);
  const logout = page.waitForResponse('**/api/auth/logout');
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(preview).toBeHidden();
  expect(await (await logout).json()).toMatchObject({ ok: true });
  await expect.poll(refreshCookies).toHaveLength(0);
});
