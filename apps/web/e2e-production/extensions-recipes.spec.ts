import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * Community recipes are desktop-only (docs/overhaul/spec.md, W5): the web build
 * refuses them before review can be confirmed, so no approval control exists and
 * nothing is written. Desktop recipe install, update and search behavior is
 * covered by the extensions package tests; the historical web approval flow was
 * removed with the gateway self-approval path.
 */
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

test('Given a web session, When a community recipe is reviewed, Then it is refused as desktop-only and nothing is installed', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const dialog = await openRecipeReview(
    page,
    recipeDocument('1.0.0', ['api.comick.dev', 'meo.comick.pictures']),
  );

  await expect(
    dialog.getByText('Community recipes can only be installed and run in the desktop app.'),
  ).toBeVisible({ timeout: 20_000 });
  // No review, no approval control and no confirm action may appear on the web.
  await expect(dialog.getByTestId('recipe-review')).toHaveCount(0);
  await expect(dialog.getByLabel(/Allow this recipe/)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Confirm install' })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(
    page
      .getByRole('navigation', { name: 'Installed providers' })
      .filter({ hasText: 'Comick (recipe)' }),
  ).toHaveCount(0);
});
