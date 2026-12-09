import { readFileSync } from 'node:fs';
import { expect, type Page, type Route } from '@playwright/test';

import { TINY_JPEG, test } from './helpers.js';

/**
 * Web gateway routing (spec W4/W5): local data → direct → gateway. A recipe the
 * owner approved for the web falls back to the gateway when the browser cannot
 * make the direct request; an unapproved recipe or a signed-out session never
 * reaches the gateway.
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
async function fakeSupabase(page: Page): Promise<void> {
  await page.route(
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
        return json(route, { accepted: [], rejected: [], server_time: new Date().toISOString() });
      }
      if (url.pathname === '/rest/v1/rpc/pull') {
        return json(route, { cursor: 0, has_more: false, records: [], setting_fields: [] });
      }
      if (url.pathname === '/rest/v1/rpc/delete_my_data') return json(route, { generation: 1 });
      return json(route, { message: `unexpected ${request.method()} ${url.pathname}` }, 404);
    },
  );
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

async function signIn(page: Page): Promise<void> {
  await page.goto('/settings/app');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await preview.getByRole('button', { name: `Upload to ${EMAIL}` }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
}

async function search(page: Page, query: string): Promise<void> {
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await searchbox.fill(query);
}

test('Given an approved recipe and a signed-in session, When the direct request is blocked, Then the gateway serves the search with the session token', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await fakeSupabase(page);
  const gateway = await stubGateway(page);
  await blockDirectComick(page);

  await installRecipe(page, true);
  await signIn(page);
  await search(page, 'solo');

  await expect(page.getByRole('button', { name: 'Solo Leveling' }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => gateway.length, { timeout: 20_000 }).toBeGreaterThan(0);
  const fetchCall = gateway.find((call) => call.target?.includes('/v1.0/search'));
  expect(fetchCall).toBeDefined();
  expect(fetchCall?.authorization).toBe('Bearer e2e-access');
});

test('Given an approved recipe and a signed-out session, When the direct request is blocked, Then the gateway is never called', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await fakeSupabase(page);
  const gateway = await stubGateway(page);
  await blockDirectComick(page);

  await installRecipe(page, true);
  await search(page, 'solo');

  // The result can only come through the gateway, which needs a token.
  await expect(page.getByRole('button', { name: 'Solo Leveling' })).toHaveCount(0, {
    timeout: 20_000,
  });
  expect(gateway).toHaveLength(0);
});

test('Given an unapproved recipe and a signed-in session, When the direct request is blocked, Then the gateway is never called', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await fakeSupabase(page);
  const gateway = await stubGateway(page);
  await blockDirectComick(page);

  await installRecipe(page, false);
  await signIn(page);
  await search(page, 'solo');

  await expect(page.getByRole('button', { name: 'Solo Leveling' })).toHaveCount(0, {
    timeout: 20_000,
  });
  expect(gateway).toHaveLength(0);
});
