import { readFileSync } from 'node:fs';
import {
  devices,
  expect,
  type Page,
  type PlaywrightWorkerArgs,
  type Route,
} from '@playwright/test';

import {
  clickContinue,
  currentPing,
  fixturesDir,
  test,
  TINY_JPEG,
  waitForPingQuiet,
} from './helpers.js';

/**
 * Web gateway routing (spec W4/W5): local data → direct → gateway. A recipe the
 * owner approved for the web falls back to the gateway when the browser cannot
 * make the direct request, as does bundled MangaDex on an HTTP 403. An
 * unapproved recipe or a signed-out session never reaches the gateway.
 *
 * The build is compiled with GATEWAY_URL=http://gateway.e2e.test (the production
 * Playwright config), and this spec answers that host with a stub, exactly like
 * the sync spec's fake Supabase. No Worker or cloud account is needed.
 */
test.describe.configure({ timeout: 180_000 });

const SUPABASE_HOST = 'supabase.e2e.test';
const GATEWAY_HOST = 'gateway.e2e.test';
const API_HOST = 'api.comick.dev';
const EMAIL = 'reader@example.test';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

const recipeFixtures = new URL(
  '../../../packages/extensions-sdk/src/recipe/fixtures/comick/',
  import.meta.url,
);
const searchFixture = readFileSync(new URL('search.json', recipeFixtures), 'utf8');
const mangaDexSearchFixture = readFileSync(`${fixturesDir}/search.json`, 'utf8');

function recipeDocument(): string {
  return JSON.stringify({
    schemaVersion: 1,
    id: 'comick-recipe',
    name: 'Comick (recipe)',
    version: '1.0.0',
    source: 'https://comick.dev',
    domains: ['api.comick.dev', 'meo.comick.pictures'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: true, violence: false },
    capabilities: ['search', 'detail', 'chapters', 'pages'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/v1.0/search?q={query}&page={page}&limit={limit}',
          params: {
            query: { type: 'string', required: false, default: '', maxLength: 200 },
            page: { type: 'integer', min: 1, max: 10000, default: 1 },
            limit: { type: 'integer', min: 1, max: 100, default: 20 },
          },
        },
        baseUrl: 'https://meo.comick.pictures/',
        items: 'json.data[]',
        map: {
          mangaId: 'hid',
          title: 'title',
          coverUrl: { path: 'md_covers[0].b2key', transform: 'absolute-url' },
        },
        pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
      },
      detail: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/comic/{mangaId}',
          params: { mangaId: { type: 'string', minLength: 1, maxLength: 128 } },
        },
        baseUrl: 'https://meo.comick.pictures/',
        items: 'json.comic',
        map: {
          mangaId: 'hid',
          title: 'title',
          description: 'desc',
          coverUrl: { path: 'md_covers[0].b2key', transform: 'absolute-url' },
          contentRating: 'content_rating',
          tags: 'genres[].name',
        },
      },
      chapters: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/comic/{mangaId}/chapters?lang=en&page={page}',
          params: {
            mangaId: { type: 'string', minLength: 1, maxLength: 128 },
            page: { type: 'integer', min: 1, max: 10000, default: 1 },
          },
        },
        items: 'json.chapters[]',
        map: {
          chapterId: 'hid',
          title: { path: 'title', transform: 'trim' },
          index: { path: 'chap', transform: 'number' },
          publishedAt: { path: 'created_at', transform: 'date-iso' },
        },
        pagination: { mode: 'page', pageParam: 'page' },
      },
      pages: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/comic/{mangaId}/chapter/{chapterId}',
          params: {
            mangaId: { type: 'string', minLength: 1, maxLength: 128 },
            chapterId: { type: 'string', minLength: 1, maxLength: 128 },
          },
        },
        baseUrl: 'https://meo.comick.pictures/',
        items: 'json.chapter.md_images[]',
        map: { imageUrl: { path: 'b2key', transform: 'absolute-url' } },
      },
    },
  });
}

interface GatewayCall {
  readonly target: string | null;
  readonly authorization: string | null;
  readonly method: string;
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

/** The minimal fake Supabase the sign-in flow needs; no cloud access. */
async function fakeSupabase(
  page: Page,
  expiresImmediately = false,
  /** How many token refreshes answer an already-expired token (the setup pass may spend one). */
  expireRefreshes = 1,
): Promise<string[]> {
  const refreshes: string[] = [];
  // Requests originate in the Worker when OPFS is active, not in the page.
  await page.context().route(
    (url) => url.hostname === SUPABASE_HOST,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (url.pathname === '/auth/v1/otp') {
        return json(route, {});
      }
      if (url.pathname === '/auth/v1/verify') {
        const body = bodyOf(route);
        return json(route, {
          access_token: 'e2e-access',
          refresh_token: 'e2e-refresh',
          expires_in: expiresImmediately ? 0 : 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: String(body.email) },
        });
      }
      if (url.pathname === '/auth/v1/token') {
        const { refresh_token } = bodyOf(route);
        if (typeof refresh_token !== 'string' || !/^e2e-refresh(?:-\d+)?$/.test(refresh_token)) {
          return json(route, {}, 400);
        }
        refreshes.push(refresh_token);
        const attempt = refreshes.length;
        return json(route, {
          access_token: `e2e-access-${attempt}`,
          refresh_token: `e2e-refresh-${attempt}`,
          // The verify response triggers the normal sign-in sync refresh. Leave
          // that stored session expired too, so the *next* refresh is owed by
          // the gateway, not by application boot or the sign-in action. A flow
          // that finishes setup after sign-in spends one more refresh there.
          expires_in: expiresImmediately && attempt <= expireRefreshes ? 0 : 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: EMAIL },
        });
      }
      if (url.pathname === '/rest/v1/accounts') return json(route, [{ generation: 0 }]);
      if (url.pathname === '/rest/v1/rpc/push') {
        return json(route, { accepted: [], rejected: [], server_time: new Date().toISOString() });
      }
      if (url.pathname === '/rest/v1/rpc/pull') {
        return json(route, { cursor: 0, has_more: false, records: [], setting_fields: [] });
      }
      if (url.pathname === '/rest/v1/rpc/delete_my_data') return json(route, { generation: 1 });
      return json(route, { message: `unexpected ${request.method()} ${url.pathname}` }, 404);
    },
  );
  return refreshes;
}

/** Answers the gateway host and records every /fetch request it receives. */
async function stubGateway(page: Page): Promise<GatewayCall[]> {
  const calls: GatewayCall[] = [];
  await page.route(
    (url) => url.hostname === GATEWAY_HOST,
    async (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const url = new URL(request.url());
      calls.push({
        method: request.method(),
        target: url.searchParams.get('url'),
        authorization: request.headers().authorization ?? null,
      });
      const target = url.searchParams.get('url') ?? '';
      if (url.pathname === '/fetch' && target.startsWith('https://api.mangadex.org/manga?')) {
        return route.fulfill({
          status: 200,
          headers: { ...CORS, 'content-type': 'application/json' },
          body: mangaDexSearchFixture,
        });
      }
      if (url.pathname === '/fetch' && target.includes('/v1.0/search')) {
        return route.fulfill({
          status: 200,
          headers: { ...CORS, 'content-type': 'application/json' },
          body: searchFixture,
        });
      }
      return route.fulfill({
        status: 404,
        headers: { ...CORS, 'content-type': 'application/json' },
        body: JSON.stringify({ error: 'not_available' }),
      });
    },
  );
  return calls;
}

/** The browser's direct request fails as if CORS refused it. */
async function blockDirectComick(page: Page): Promise<void> {
  await page.route(`https://${API_HOST}/**`, (route) => route.abort('failed'));
  await page.route('https://meo.comick.pictures/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/jpeg', body: TINY_JPEG }),
  );
}

async function installRecipe(page: Page, approveForWeb: boolean): Promise<void> {
  await page.goto('/extensions?recipe=1');
  const dialog = page.getByRole('dialog', { name: /Install recipe|Review recipe update/ });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel('Recipe JSON').fill(recipeDocument());
  await dialog.getByRole('button', { name: 'Review recipe' }).click();
  await expect(dialog.getByTestId('recipe-review')).toBeVisible({ timeout: 20_000 });
  const approval = dialog.getByLabel(/Allow this recipe to run on the web/);
  if (approveForWeb) await approval.check();
  else await approval.uncheck();
  await dialog.getByRole('button', { name: 'Confirm install' }).click();
  await expect(dialog).not.toBeVisible({ timeout: 20_000 });
}

/**
 * Signs in through the landing form the account gate shows a signed-out visitor.
 * The caller registers its fake Supabase host first, so a scenario can hand the
 * session an already-expired token.
 */
async function signIn(page: Page): Promise<void> {
  await page.goto('/?signIn=true');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await preview.getByRole('button', { name: 'Keep local only' }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
  await waitForPingQuiet(page);
}

/** Finishes setup after sign-in; the gate sends a signed-in visitor here first. */
async function finishOnboarding(page: Page): Promise<void> {
  await page.goto('/onboarding');
  for (let step = 0; step < 4; step += 1) await clickContinue(page);
  await page.getByRole('button', { name: 'Finish without provider' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
}

async function search(page: Page, query: string): Promise<void> {
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await searchbox.fill(query);
}

async function expectWorkerHost(page: Page) {
  await expect
    .poll(() => page.evaluate(() => Reflect.get(globalThis, '__mangaverseDataHost') === 'owner'))
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const opfs = await navigator.storage.getDirectory();
        const slotSizes = await Promise.all(
          ['mangaverse.sqlite.0', 'mangaverse.sqlite.1'].map(async (name) => {
            const slot = await opfs.getFileHandle(name);
            return (await slot.getFile()).size;
          }),
        );
        return Math.max(...slotSizes);
      }),
    )
    .toBeGreaterThan(12);
}

test('Given bundled MangaDex and a signed-in session, When Discover gets a direct 403, Then the gateway supplies its titles', async ({
  page,
  noServiceWorkerOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const gateway = await stubGateway(page);
  // The shared fixture signed in through the account gate before the page ran.
  await expectWorkerHost(page);

  const direct = new Set<string>();
  await page.route('https://api.mangadex.org/manga?**', async (route) => {
    direct.add(route.request().url());
    await json(route, { result: 'error' }, 403);
  });
  await page.goto('/discover');

  const popular = page.getByTestId('discover-section-popular');
  // Discover boots the worker host and five rails before the first gateway
  // retry can land; on a contended CI runner that chain exceeds 10s even
  // though every step works (measured locally at ~2s end-to-end). The poll
  // stays a hard fail if the gateway is never engaged: settled error rails
  // produce no gateway call at any timeout.
  await expect
    .poll(() => gateway.find((call) => call.target !== null && direct.has(call.target)), {
      timeout: 30_000,
    })
    .toMatchObject({ method: 'GET', authorization: 'Bearer e2e-access' });
  await expect(popular.getByRole('button', { name: 'Kuro no Shoukanshi' })).toBeVisible({
    timeout: 20_000,
  });
});

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];

test.describe('on a phone with the IndexedDB fallback (no Web Locks, like WebKit)', () => {
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  /**
   * The fallback replaces its sql.js handle when another tab commits, and closes the handle
   * from two syncs ago. The gateway token loader kept the handle the database opened with,
   * so after two cross-tab writes every token lookup read a closed database, resolved
   * "signed out", and Discover settled MangaDex's direct 403 as error rails.
   */
  test('Given a signed-in phone and two writes from another tab, When Discover gets a direct 403, Then each rail is served through the gateway once', async ({
    page,
    context,
    localQuickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const gateway = await stubGateway(page);
    // The shared fixture signed in through the account gate before the page ran.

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
      // Tab A hears the commit and swaps its handle; the second swap closes the first one.
      await expect.poll(() => currentPing(page), { timeout: 20_000 }).not.toBe(before);
      await page.waitForTimeout(500);
    };
    await writeFromTabB();
    await writeFromTabB();
    await tabB.close();

    const direct = new Set<string>();
    await page.route('https://api.mangadex.org/manga?**', async (route) => {
      direct.add(route.request().url());
      await json(route, { result: 'error' }, 403);
    });
    // Stay in this document: a reload would open a fresh handle and hide the defect.
    await page.getByRole('link', { name: 'Discover', exact: true }).first().click();

    const popular = page.getByTestId('discover-section-popular');
    await expect(popular.getByRole('button', { name: 'Kuro no Shoukanshi' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('discover-section-popular-error')).toHaveCount(0);
    const settled = gateway.length;
    await page.waitForTimeout(3_000);
    // Settled: no refetch loop, and no direct request reached the gateway twice.
    expect(gateway.length).toBe(settled);
    const perTarget = new Map<string, number>();
    for (const call of gateway) {
      if (call.target === null || !direct.has(call.target)) continue;
      expect(call.authorization).toBe('Bearer e2e-access');
      perTarget.set(call.target, (perTarget.get(call.target) ?? 0) + 1);
    }
    expect(perTarget.size).toBeGreaterThan(0);
    expect([...perTarget.values()].every((count) => count === 1)).toBe(true);
  });
});

for (const expired of [false, true]) {
  test(`Given an approved recipe and a ${expired ? 'signed-in but expired' : 'fresh signed-in'} Worker-host session, When the direct request is blocked, Then the gateway serves search with a fresh token`, async ({
    page,
    noServiceWorker,
    mockMangaDex,
  }) => {
    const refreshes = await fakeSupabase(page, expired);
    const gateway = await stubGateway(page);
    await blockDirectComick(page);
    const consoleMessages: string[] = [];
    page.on('console', (message) => consoleMessages.push(message.text()));

    // The gate only exposes the app after sign-in, so sign in first, finish
    // setup, then install the recipe in the same document.
    await signIn(page);
    await finishOnboarding(page);
    if (expired) expect(refreshes[0]).toBe('e2e-refresh');
    else expect(refreshes).toEqual([]);
    await installRecipe(page, true);
    await expectWorkerHost(page);

    // Stay in this document so application boot cannot refresh the session.
    await page.getByRole('link', { name: 'Search', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search manga' }).fill('solo');

    await expect
      .poll(() => gateway.find((call) => call.target?.includes('/v1.0/search'))?.authorization, {
        timeout: 10_000,
      })
      .toBe(`Bearer ${expired ? 'e2e-access-2' : 'e2e-access'}`);
    await expect(page.getByRole('button', { name: 'Solo Leveling' }).first()).toBeVisible({
      timeout: 30_000,
    });
    expect(refreshes).toEqual(expired ? ['e2e-refresh', 'e2e-refresh-1'] : []);
    const rendererStorage = await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage]),
    );
    for (const marker of ['e2e-access', 'e2e-refresh']) {
      expect(rendererStorage).not.toContain(marker);
      expect(JSON.stringify(consoleMessages)).not.toContain(marker);
    }
  });
}

test('Given a signed-out session, When a provider search deep link opens, Then the gate keeps the landing and the gateway is never called', async ({
  page,
}) => {
  const gateway = await stubGateway(page);
  await blockDirectComick(page);

  // The account gate turns the signed-out deep link away before Search paints.
  await page.goto('/search?q=solo');
  await expect
    .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
    .toBe('/search');
  await expect(page).toHaveURL(/\/\?signIn=true/);
  await expect(page.getByRole('heading', { name: 'MangaVerse' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveCount(0);
  await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
  await expect(page.getByText(/Provider search unavailable/)).toHaveCount(0);
  await expect(page.getByText(/blocking/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Solo Leveling' })).toHaveCount(0);
  expect(gateway).toHaveLength(0);
});

/**
 * Real WebKit on an iPhone profile, on the IndexedDB fallback host (#550 round 2).
 *
 * The webkit-mobile project only matches the challenge smoke spec, so these cases
 * launch WebKit themselves and run under the chromium project. Web Locks are
 * removed, as on the Safari builds that land on the sql.js fallback, and the
 * service worker is blocked so `route` sees every provider request.
 */
test.describe('on real WebKit with the IndexedDB fallback host', () => {
  async function webkitPhone(
    playwright: PlaywrightWorkerArgs['playwright'],
    baseURL: string | undefined,
    keepLocks = false,
  ) {
    const browser = await playwright.webkit.launch();
    const context = await browser.newContext({
      ...devices['iPhone 14 Pro'],
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      baseURL,
    });
    if (!keepLocks) {
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      });
    }
    const page = await context.newPage();
    return { browser, page };
  }

  /** Covers and images load; every MangaDex API request is refused direct (403). */
  async function refuseMangaDexDirect(page: Page): Promise<Set<string>> {
    const direct = new Set<string>();
    await page.route('**/api.mangadex.org/**', async (route) => {
      direct.add(route.request().url());
      await json(route, { result: 'error' }, 403);
    });
    for (const host of ['**/uploads.mangadex.org/**', '**/*.mangadex.network/**']) {
      await page.route(host, (route) =>
        route.fulfill({
          status: 200,
          headers: { ...CORS, 'content-type': 'image/jpeg' },
          body: TINY_JPEG,
        }),
      );
    }
    return direct;
  }

  async function expectFallbackHost(page: Page): Promise<void> {
    expect(await page.evaluate(() => Reflect.get(globalThis, '__mangaverseDataHost'))).toBe(
      undefined,
    );
  }

  /** Discover in this document (a reload would re-open the database and refresh on boot). */
  async function openDiscover(page: Page): Promise<void> {
    await page.getByRole('link', { name: 'Discover', exact: true }).first().click();
    await expect(page).toHaveURL(/\/discover/, { timeout: 20_000 });
  }

  const errorRails = (page: Page) =>
    page.locator('[data-testid^="discover-section-"][data-testid$="-error"]');

  test('Given a signed-in iPhone, When Discover and Search are refused direct, Then the gateway serves them with the session token and no rail errors', async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await webkitPhone(playwright, baseURL);
    try {
      await fakeSupabase(page);
      const gateway = await stubGateway(page);
      const direct = await refuseMangaDexDirect(page);
      await signIn(page);
      await finishOnboarding(page);
      await expectFallbackHost(page);

      await openDiscover(page);
      await expect(
        page
          .getByTestId('discover-section-popular')
          .getByRole('button', { name: 'Kuro no Shoukanshi' }),
      ).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(2_000);
      await expect(errorRails(page)).toHaveCount(0);

      await page.getByRole('link', { name: 'Search', exact: true }).first().click();
      await page.getByRole('searchbox', { name: 'Search manga' }).fill('kuro');
      await expect(page.getByRole('button', { name: 'Kuro no Shoukanshi' }).first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText(/Provider search unavailable/)).toHaveCount(0);

      const refused = gateway.filter((call) => call.target !== null && direct.has(call.target));
      expect(refused.length).toBeGreaterThan(0);
      expect(refused.every((call) => call.authorization === 'Bearer e2e-access')).toBe(true);
      expect(gateway.some((call) => call.target?.includes('title=kuro'))).toBe(true);
    } finally {
      await browser.close();
    }
  });

  test('Given a signed-in iPhone whose token is near expiry, When Discover needs the gateway, Then a refreshed token is used and the session stays', async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await webkitPhone(playwright, baseURL);
    try {
      const refreshes = await fakeSupabase(page, true);
      const gateway = await stubGateway(page);
      // A stale token is what the real gateway refuses: answer it with a 401.
      await page.route(
        (url) => url.hostname === GATEWAY_HOST,
        async (route) => {
          const authorization = route.request().headers().authorization ?? '';
          if (
            route.request().method() !== 'OPTIONS' &&
            /^Bearer e2e-access(-1)?$/.test(authorization)
          ) {
            gateway.push({ method: route.request().method(), target: 'stale', authorization });
            return json(route, { error: 'invalid_token' }, 401);
          }
          return route.fallback();
        },
      );
      const direct = await refuseMangaDexDirect(page);
      await signIn(page);
      await finishOnboarding(page);
      await expectFallbackHost(page);

      await openDiscover(page);
      await expect(
        page
          .getByTestId('discover-section-popular')
          .getByRole('button', { name: 'Kuro no Shoukanshi' }),
      ).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(2_000);
      await expect(errorRails(page)).toHaveCount(0);

      expect(gateway.filter((call) => call.target === 'stale')).toHaveLength(0);
      const refused = gateway.filter((call) => call.target !== null && direct.has(call.target));
      expect(refused.length).toBeGreaterThan(0);
      expect(refused.every((call) => call.authorization === 'Bearer e2e-access-2')).toBe(true);
      expect(refreshes).toEqual(['e2e-refresh', 'e2e-refresh-1']);

      // Still signed in: the account form, not the sign-in form.
      await page.goto('/settings/app');
      await expect(page.getByRole('button', { name: 'Send code', exact: true })).toHaveCount(0, {
        timeout: 20_000,
      });
      await expect(page.getByText(EMAIL).first()).toBeVisible({ timeout: 20_000 });
    } finally {
      await browser.close();
    }
  });

  /**
   * A token the page still believes valid can be refused: another tab rotated the
   * session, or the server expired it. The recovery is one forced lookup and one
   * retry. This pins the failure side — when the lookup cannot produce a different
   * token, the typed-expired outcome replaces the rails with the sign-in prompt
   * instead of spending refresh after refresh.
   */
  test('Given a signed-in iPhone whose gateway keeps refusing the token, When Discover needs it, Then each rail is refused once with no refresh loop and the session stays', async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await webkitPhone(playwright, baseURL);
    try {
      const refreshes = await fakeSupabase(page);
      const gateway = await stubGateway(page);
      await page.route(
        (url) => url.hostname === GATEWAY_HOST,
        async (route) => {
          if (route.request().method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: CORS });
          }
          const url = new URL(route.request().url());
          gateway.push({
            method: route.request().method(),
            target: url.searchParams.get('url'),
            authorization: route.request().headers().authorization ?? null,
          });
          return json(route, { error: 'invalid_token' }, 401);
        },
      );
      const direct = await refuseMangaDexDirect(page);
      await signIn(page);
      await finishOnboarding(page);
      await expectFallbackHost(page);

      await openDiscover(page);
      const prompt = page.getByTestId('provider-sign-in-prompt');
      await expect(prompt).toBeVisible({ timeout: 30_000 });
      await expect(prompt).toContainText('Your session ended');
      await expect(errorRails(page)).toHaveCount(0);
      await page.waitForTimeout(3_000);

      const settled = gateway.length;
      const perTarget = new Map<string, number>();
      for (const call of gateway) {
        if (call.target === null || !direct.has(call.target)) continue;
        perTarget.set(call.target, (perTarget.get(call.target) ?? 0) + 1);
      }
      expect(perTarget.size).toBeGreaterThan(0);
      // One gateway attempt per refused target: no retry loop after the typed outcome.
      expect([...perTarget.values()].every((count) => count === 1)).toBe(true);
      expect(gateway.length).toBe(settled);
      // The refused token was re-read, not refreshed in a loop.
      expect(refreshes).toEqual([]);

      // The session is kept: the outcome is surfaced, never a silent sign-out.
      await page.goto('/settings/app');
      await expect(page.getByText(EMAIL).first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Send code', exact: true })).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });

  /**
   * Safari restores several tabs after the token has expired, and each one refreshes on
   * boot. This tab's gateway refresh is held until another tab has rotated the session;
   * the holder then refuses to overwrite the newer session and answered "signed out",
   * so every rail settled its direct 403 as an error while the user was signed in.
   */
  test('Given a signed-in iPhone whose session another tab rotates mid-refresh, When Discover needs the gateway, Then the rotated token serves every rail', async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await webkitPhone(playwright, baseURL);
    try {
      // The sign-in refresh and the setup pass's refresh both answer an expired
      // token, so the gateway still owes the next refresh after setup finishes.
      const refreshes = await fakeSupabase(page, true, 2);
      const gateway = await stubGateway(page);
      const direct = await refuseMangaDexDirect(page);
      await signIn(page);
      await finishOnboarding(page);
      await expectFallbackHost(page);
      await expect.poll(() => refreshes.length, { timeout: 20_000 }).toBe(2);

      let held = 0;
      await page.route(
        (url) => url.hostname === SUPABASE_HOST && url.pathname === '/auth/v1/token',
        async (route) => {
          held += 1;
          await new Promise((resolve) => setTimeout(resolve, 6_000));
          await route.fallback();
        },
      );
      await openDiscover(page);
      await expect.poll(() => held, { timeout: 10_000 }).toBeGreaterThan(0);
      // The other tab's boot refresh is not held, so it rotates the session first.
      const tabB = await page.context().newPage();
      await tabB.goto('/library');
      await expect.poll(() => refreshes.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);

      await expect(
        page
          .getByTestId('discover-section-popular')
          .getByRole('button', { name: 'Kuro no Shoukanshi' }),
      ).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(2_000);
      await expect(errorRails(page)).toHaveCount(0);
      const refused = gateway.filter((call) => call.target !== null && direct.has(call.target));
      expect(refused.length).toBeGreaterThan(0);
      // The rotated session serves the rails; the refresh this tab held started
      // from the expired access-2 token and is never the one used.
      expect(
        refused.every((call) => /^Bearer e2e-access-[34]$/.test(call.authorization ?? '')),
      ).toBe(true);
    } finally {
      await browser.close();
    }
  });

  test('Given a signed-out iPhone, When a Discover deep link opens, Then the gate keeps the landing and the gateway is never called', async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await webkitPhone(playwright, baseURL);
    try {
      await fakeSupabase(page);
      const gateway = await stubGateway(page);
      await refuseMangaDexDirect(page);

      // The gate turns the signed-out deep link away before Discover paints.
      await page.goto('/discover');
      await expect
        .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
        .toBe('/discover');
      await expect(page.getByRole('heading', { name: 'MangaVerse' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
      await expect(errorRails(page)).toHaveCount(0);
      await expect(page.getByText(/blocking/i)).toHaveCount(0);
      await page.waitForTimeout(2_000);
      expect(gateway).toHaveLength(0);
    } finally {
      await browser.close();
    }
  });
});

test('Given an unapproved recipe and a signed-in session, When the direct request is blocked, Then the gateway is never called', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  const gateway = await stubGateway(page);
  await blockDirectComick(page);

  // The shared fixture signed in and finished setup before the page ran.
  await installRecipe(page, false);
  await search(page, 'solo');

  await expect(page.getByRole('button', { name: 'Solo Leveling' })).toHaveCount(0, {
    timeout: 20_000,
  });
  expect(gateway).toHaveLength(0);
});
