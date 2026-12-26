import { expect, type Page } from '@playwright/test';

import {
  E2E_ACCOUNT_EMAIL,
  finishOnboarding,
  openOnboarding,
  routeAuthBroker,
  signInOnLanding,
  test,
} from './helpers.js';
import { createPublisherKey, signedBundle } from './signed-recipe.js';

/** The server refuses a token without a session id, so the app does not even ask with one. */
const SESSION_TOKEN = [{ alg: 'none' }, { session_id: 'eeeeeeee-eeee-4eee-8eee-000000000001' }, {}]
  .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
  .join('.');

test.describe.configure({ timeout: 120_000 });

function recipeDocument(version: string, domains: readonly string[]): string {
  return JSON.stringify({
    schemaVersion: 1,
    id: 'comick-recipe',
    name: 'Comick (recipe)',
    version,
    source: 'https://comick.dev',
    domains,
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: true, violence: false },
    capabilities: ['search'],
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
    },
  });
}

async function openRecipeReview(page: Page, document: string) {
  await page.goto('/extensions?recipe=1');
  const dialog = page.getByRole('dialog', { name: /Install recipe|Review recipe update/ });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  // The dialog opens from the URL param before the local database is ready; the
  // Review actions stay disabled until then, so wait for the loaded list first.
  await expect(
    page.getByRole('navigation', { name: 'Installed providers' }).locator('li').first(),
  ).toBeVisible({ timeout: 30_000 });
  await dialog.getByLabel('Recipe JSON').fill(document);
  await dialog.getByRole('button', { name: 'Review recipe' }).click();
  return dialog;
}

test('Given a web session, cancelling review writes nothing; an add link cannot install an unapproved recipe', async ({
  page,
  noServiceWorker,
  mockMangaDex,
}) => {
  await routeAuthBroker(page.context(), async (url) => {
    const { pathname } = new URL(String(url));
    if (pathname === '/rest/v1/accounts') return Response.json([{ generation: 0 }]);
    if (pathname === '/rest/v1/rpc/session_state') {
      return Response.json({ status: 'active', cutover_enabled: true });
    }
    return Response.json({
      access_token: SESSION_TOKEN,
      refresh_token: 'fixture-cookie',
      expires_in: 3600,
      user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: E2E_ACCOUNT_EMAIL },
    });
  });
  await signInOnLanding(page);
  await openOnboarding(page);
  await finishOnboarding(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/rest/v1/rpc/get_catalog', (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*, authorization',
      'content-type': 'application/json',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    return route.fulfill({ headers, body: JSON.stringify({ status: 'empty' }) });
  });

  const document = recipeDocument('1.0.0', ['api.comick.dev', 'meo.comick.pictures']);
  const dialog = await openRecipeReview(page, document);

  await expect(dialog.getByTestId('recipe-review')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByLabel(/Allow this recipe/)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Confirm install' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await page.goto('/extensions?view=list');
  await expect(page.getByRole('link', { name: /^MangaDex, .*Installed/ })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('store-page')).not.toContainText('Comick (recipe)');

  const recipe = 'https://recipes.example.org/comick.json';
  const { fp, body } = await signedBundle(
    recipe,
    document,
    await createPublisherKey('comick-fixture'),
  );
  const fetchedRecipes: string[] = [];
  await page.route('https://recipes.example.org/**', (route) => {
    fetchedRecipes.push(route.request().url());
    return route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body,
    });
  });

  for (const params of [
    { recipe, fp: 'a'.repeat(43) },
    { recipe, fp },
  ]) {
    await page.goto(`/providers/add?${new URLSearchParams(params)}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'This source is not in the store' }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByText(
        'The link is for a source that MangaVerse does not offer. Nothing was installed or changed.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm install' })).toHaveCount(0);
  }
  expect(fetchedRecipes).toEqual([]);

  await page.goto('/extensions?view=list');
  await expect(page.getByRole('link', { name: /^MangaDex, .*Installed/ })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('store-page')).not.toContainText('Comick (recipe)');
});
