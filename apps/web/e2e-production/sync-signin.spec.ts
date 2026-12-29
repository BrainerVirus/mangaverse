import { expect, type Page, type Route } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, routeAuthBroker, test, waitForPingQuiet } from './helpers.js';
import { holdAccountKey, otherDevice } from './sealed-account.js';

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
  /** Lifetime handed to every new token; 0 means the next pass must refresh first. */
  expiresIn: number;
  /** A refused refresh is the server's negative answer that ends the session. */
  refuseRefresh: boolean;
  /** The account the next verification answers with; a second id proves no hand-off. */
  userId: string;
  /** Refresh-token requests the server answered (the S4/S5 refresh-count harness). */
  readonly refreshes: string[];
  /** Refresh requests the server refused, i.e. the session it ended. */
  readonly refusals: string[];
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
 *
 * `expiresIn: 0` hands out an already-expired access token, so the next sync pass must
 * refresh — the S5 harness pattern. `refuseRefresh` makes that refresh the server's
 * negative answer, which is how a real expiry or revocation ends a session.
 */
async function fakeSupabase(
  page: Page,
  options: {
    readonly expiresIn?: number;
    readonly userId?: string;
    readonly accessToken?: string;
  } = {},
): Promise<FakeSupabase> {
  const state: FakeSupabase = {
    requests: [],
    generation: 0,
    deleted: false,
    expiresIn: options.expiresIn ?? 3600,
    refuseRefresh: false,
    userId: options.userId ?? 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    refreshes: [],
    refusals: [],
  };
  page.on('request', (request) => {
    if (request.url().endsWith('/api/auth/verify')) state.requests.push('POST /api/auth/verify');
  });
  let seq = 0;

  // The app's OTP request and sync engine talk to the project host directly; the
  // broker's verify/refresh/logout run in Node and need their own upstream. Both
  // are this fake; without the broker half, a refresh would always succeed and no
  // expiry could be exercised.
  const tokenBody = (email: unknown, expiresIn = state.expiresIn) =>
    Response.json({
      access_token: options.accessToken ?? 'e2e-access',
      refresh_token: 'e2e-refresh',
      expires_in: expiresIn,
      user: { id: state.userId, email: typeof email === 'string' ? email : EMAIL },
    });
  await routeAuthBroker(page.context(), async (url, init) => {
    const path = new URL(String(url)).pathname;
    state.requests.push(`BROKER ${path}`);
    if (path === '/rest/v1/accounts') {
      return Response.json([{ generation: state.generation }]);
    }
    if (path === '/rest/v1/rpc/session_state') {
      return Response.json({ status: 'active', required: false });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      readonly email?: unknown;
      readonly refresh_token?: unknown;
    };
    if (path === '/auth/v1/token') {
      if (state.refuseRefresh) {
        state.refusals.push(String(body.refresh_token));
        return Response.json(
          { error: 'invalid_grant', error_description: 'Refresh token not found' },
          { status: 401 },
        );
      }
      state.refreshes.push(String(body.refresh_token));
      // An initially-expired fixture token must become usable for gateway-backed
      // reads after a refresh, while staying inside the refresh margin so the
      // next background pass exercises rotation/outage behavior.
      return tokenBody(EMAIL, state.expiresIn === 0 ? 60 : state.expiresIn);
    }
    return tokenBody(body.email);
  });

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
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  return preview;
}

async function signIn(page: Page): Promise<void> {
  const preview = await openPreview(page);
  await expect(preview.getByText('Titles')).toBeVisible();
  await expect(preview.getByText('Library entries')).toBeVisible();
  await preview.getByRole('button', { name: 'Upload library', exact: true }).click();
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
  await expect(page.locator('[data-library-card]')).toContainText('Kuro no Shoukanshi');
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

test('Given an encrypted account, When a device that holds the key syncs, Then only sealed rows leave it and the other device shows by its name', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const claims = Buffer.from(JSON.stringify({ session_id: 'sess-here' })).toString('base64url');
  const supabase = await fakeSupabase(page, { accessToken: `e30.${claims}.x` });
  // The onboarding account is not encrypted. It is signed out before the server changes, so no
  // pass that began with the old answers can still be sending.
  await addOneTitle(page);
  await page.goto('/settings/app');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 30_000 });

  const other = await otherDevice(supabase.userId);
  const PHONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const phoneName = await other.seal(PHONE, {
    collection: 'devices',
    recordKey: PHONE,
    field: '',
    deleted: false,
    value: { label: 'Pocket phone', platform: 'ios' },
  });
  const pushed: Parameters<typeof other.open>[0][] = [];
  const sent: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  let here = '';
  await page.route(
    (url) => url.hostname === SUPABASE_HOST && url.pathname.startsWith('/rest/v1/rpc/'),
    async (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const name = new URL(route.request().url()).pathname.split('/').at(-1);
      const body = bodyOf(route);
      const server_time = new Date().toISOString();
      sent.push(`${name} ${route.request().postData()}`);
      const session = (device_id: string, current: boolean) => ({
        session_ref: `sess-${device_id}`,
        device_id,
        registered_at: server_time,
        last_seen_at: today,
        status: 'active',
        revoked_at: null,
        current,
      });
      switch (name) {
        case 'session_state':
          return json(route, { status: 'active', required: false });
        case 'register_session':
          here = String(body.p_device_id);
          return json(route, { session_ref: 'sess-here', device_id: here, server_time });
        case 'list_sessions':
          return json(route, { sessions: [session(here, true), session(PHONE, false)] });
        case 'key_state':
          return json(route, { key_no: 1, last_key_no: 1, sealed: true, slots: [], waiting: [] });
        case 'push_sealed': {
          const rows = body.p_rows as typeof pushed;
          pushed.push(...rows);
          const accepted = rows.map(({ tag }, at) => ({ tag, server_seq: at + 2 }));
          return json(route, { accepted, rejected: [], server_time });
        }
        case 'pull_sealed': {
          const rows = body.p_cursor === 0 ? [{ ...phoneName, key_no: 1, server_seq: 1 }] : [];
          return json(route, { cursor: 1, has_more: false, rows, server_time });
        }
        default:
          return json(route, { code: 'SG006', message: 'refused' }, 400);
      }
    },
  );

  await holdAccountKey(page, supabase.userId, other.accountKey);
  await signIn(page);

  const section = page.getByRole('region', { name: 'App settings' });
  await expect(section.getByText('Nothing waiting')).toBeVisible({ timeout: 30_000 });
  // Explanatory sync notices are desktop-only; web omits them.
  await expect(
    section.getByText(/Page images and reading history stay on this device/),
  ).toHaveCount(0);
  await expect(section.getByText(/What syncs is encrypted/)).toHaveCount(0);
  await expect(section.getByText(/project owner can read/)).toHaveCount(0);
  await expect(section.getByText(/Copy library metadata and reading progress/)).toHaveCount(0);
  await section.getByRole('button', { name: 'Show signed-in devices' }).click();
  await expect(section.getByText('Pocket phone')).toBeVisible();
  await expect(section.getByText('iOS · today · Active')).toBeVisible();

  // The other device opens what this browser sealed; the server's copy names nothing.
  const contents = await Promise.all(pushed.map((row) => other.open(row)));
  expect(JSON.stringify(contents)).toContain('Kuro no Shoukanshi');
  expect(contents.map(({ collection }) => collection)).toContain('devices');
  expect(sent.join('\n')).not.toMatch(/Kuro|library_entries|manga_identities/);
  expect(sent.filter((request) => /^(?:push|pull) /.test(request))).toEqual([]);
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
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');

  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  // The full address wraps inside the description; the action keeps its short label.
  const description = preview.getByText(/These rows will be added to/);
  await expect(description).toContainText(longEmail);
  await expect(description).toHaveClass(/wrap-anywhere/);
  const descriptionFits = await description.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  );
  expect(descriptionFits).toBe(true);
  const box = await preview.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const upload = preview.getByRole('button', { name: 'Upload library', exact: true });
  await expect(upload).toBeVisible();
  const footer = preview.locator('[data-slot="dialog-footer"]');
  const buttons = footer.getByRole('button');
  await expect(buttons).toHaveCount(3);
  const footerBoxes = await buttons.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, left: rect.left, right: rect.right, width: rect.width };
    }),
  );
  const overflow = await preview
    .getByRole('button')
    .evaluateAll((buttons) =>
      buttons
        .filter((button) => button.getBoundingClientRect().right > window.innerWidth)
        .map((button) => button.textContent),
    );
  expect(overflow).toEqual([]);
  // Footer buttons stay inset 24px from the dialog panel on every width.
  for (const rect of footerBoxes) {
    expect(rect.left).toBeGreaterThanOrEqual(box!.x + 23);
    expect(rect.right).toBeLessThanOrEqual(box!.x + box!.width - 23);
  }
  // Phone column-reverse puts the primary action on top: Upload, Keep local only, Cancel.
  const [cancelBox, keepBox, uploadBox] = footerBoxes;
  expect(uploadBox!.top).toBeLessThan(keepBox!.top);
  expect(keepBox!.top).toBeLessThan(cancelBox!.top);
  const refreshCookies = async () =>
    (await page.context().cookies()).filter((cookie) => cookie.name.startsWith('__Host-mv-'));
  expect(await refreshCookies()).toHaveLength(1);
  const logout = page.waitForResponse('**/api/auth/logout');
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(preview).toBeHidden();
  expect(await (await logout).json()).toMatchObject({ ok: true });
  await expect.poll(refreshCookies).toHaveLength(0);
});

/* ------------------------------------------------------------------ *
 * S6 — expiry without lost reading state.
 *
 * An account gate that sends an expired reader to the landing is only
 * acceptable if the chapter and page come back on the next sign-in as the
 * same account, another account is never handed that route, and neither
 * recovery path spends refreshes on paint (one attempt per expiry, no loop).
 * ------------------------------------------------------------------ */

const USER_B = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const CHAPTER = /Chapter 1 · The Summoner/;
const READER_PATH = /^\/reader\/dev-md-ch-/;

/** The landing a closed gate leaves: the entry with its sign-in card, no app content. */
async function expectLanding(page: Page): Promise<void> {
  await expect(page).toHaveURL(
    (url) => url.pathname === '/' && url.searchParams.get('signIn') === 'true',
    { timeout: 30_000 },
  );
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-app-shell]')).toHaveCount(0);
}

/**
 * The landing form without the library-count assertions: an expiry scenario can run
 * on a profile whose library is empty, and the counts are not what it proves.
 * `dialog` names the confirmation: a first sign-in and a second account word it
 * differently.
 */
async function signInOnLanding(page: Page, dialog = /Upload this device’s library/): Promise<void> {
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  const preview = page.getByRole('dialog', { name: dialog });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await preview.getByRole('button', { name: 'Upload library', exact: true }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
}

/** Signs in through the spec's fake, ending any fixture session first. */
async function signInThroughFake(page: Page): Promise<void> {
  await page.goto('/settings/app');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expectLanding(page);
  await signInOnLanding(page);
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
}

/** Opens the fixture chapter, turns to `targetPage`, and waits for the checkpoint. */
async function openChapterAt(page: Page, targetPage: number): Promise<string> {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: CHAPTER });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL((url) => READER_PATH.test(url.pathname), { timeout: 30_000 });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  for (let index = 1; index < targetPage; index += 1) {
    await page.keyboard.press('ArrowRight');
  }
  await expect(page.getByText(`${targetPage} / 37`)).toBeVisible({ timeout: 20_000 });
  // Durable before anything expires: the resume assertion is about saved progress.
  await waitForPingQuiet(page);
  const pathname = new URL(page.url()).pathname;
  expect(pathname).toMatch(READER_PATH);
  return pathname;
}

/**
 * A pass runs only after the scheduler's post-pass cooldown; dispatching `online`
 * inside it would be swallowed and the test would wait on nothing.
 */
async function runBackgroundPass(page: Page): Promise<void> {
  await page.waitForTimeout(16_000);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
}

test('Given a chapter open when the session is refused, When the same account signs back in, Then the chapter and page resume with no refresh loop', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  // Every access token is already expired, so the next pass must refresh.
  const supabase = await fakeSupabase(page, { expiresIn: 0 });
  await signInThroughFake(page);
  const chapterPath = await openChapterAt(page, 3);

  // The server refuses the refresh: this is what ends the session.
  supabase.refuseRefresh = true;
  await runBackgroundPass(page);

  await expectLanding(page);
  // One refresh attempt, then the typed expiry: no refresh loop.
  expect(supabase.refusals).toHaveLength(1);
  await page.waitForTimeout(3_000);
  expect(supabase.refusals).toHaveLength(1);

  const refreshesBeforeRecovery = supabase.refreshes.length;
  supabase.refuseRefresh = false;
  supabase.expiresIn = 3600;
  await signInOnLanding(page);

  // Same account: the reader route and its checkpointed page come back.
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe(chapterPath);
  await expect(page.getByText('3 / 37')).toBeVisible({ timeout: 30_000 });
  // Recovering the reader spends no refresh at all.
  expect(supabase.refreshes.length).toBe(refreshesBeforeRecovery);
  expect(supabase.refusals).toHaveLength(1);
});

test('Given a chapter open during a refresh outage, When the network returns, Then the reader and session survive and one retry succeeds', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  const supabase = await fakeSupabase(page, { expiresIn: 0 });
  await signInThroughFake(page);
  const chapterPath = await openChapterAt(page, 2);

  let outage = true;
  await page.route('**/api/auth/refresh', async (route) => {
    if (outage) {
      await route.abort('failed');
      return;
    }
    await route.fallback();
  });
  const refreshesBeforeOutage = supabase.refreshes.length;
  await runBackgroundPass(page);

  // A network failure is not a logout: no landing, no erased reader.
  await page.waitForTimeout(4_000);
  expect(new URL(page.url()).pathname).toBe(chapterPath);
  await expect(page.getByText('2 / 37')).toBeVisible();
  expect(supabase.refreshes.length).toBe(refreshesBeforeOutage);
  expect(supabase.refusals).toHaveLength(0);

  // The pass backed off; once the route works again the session recovers in place.
  outage = false;
  await expect
    .poll(() => supabase.refreshes.length, { timeout: 45_000 })
    .toBeGreaterThan(refreshesBeforeOutage);
  expect(new URL(page.url()).pathname).toBe(chapterPath);
  await expect(page.getByText('2 / 37')).toBeVisible();

  // Still signed in on this device: the account view, not the sign-in form.
  await page.goto('/settings/app');
  await expect(page.getByText(EMAIL).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Email me a code', exact: true })).toHaveCount(0);
});

test('Given a reader open in one tab, When another tab signs out and a different account signs in here, Then the reading route is never handed over', async ({
  page,
  context,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  const supabase = await fakeSupabase(page);
  await openChapterAt(page, 2);

  const tabB = await context.newPage();
  try {
    // The same fallback host as this page, so tab B restores the signed-in snapshot
    // instead of opening a fresh OPFS profile of its own.
    await tabB.addInitScript(() => {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
    });
    await tabB.goto('/settings/app');
    await tabB.getByRole('button', { name: 'Sign out' }).click();
    await expect(tabB.getByLabel('Email')).toBeVisible({ timeout: 30_000 });
  } finally {
    await tabB.close();
  }

  // This tab closes its private routes on the cross-tab session signal.
  await expectLanding(page);

  // A different account gets a fresh app: the ended account's route is discarded.
  supabase.userId = USER_B;
  await signInOnLanding(page, /Sign in with a different account/);
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/discover');
});
