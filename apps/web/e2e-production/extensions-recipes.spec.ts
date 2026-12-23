import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';
import { createPublisherKey, signedBundle } from './signed-recipe.js';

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
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const document = recipeDocument('1.0.0', ['api.comick.dev', 'meo.comick.pictures']);
  const dialog = await openRecipeReview(page, document);

  await expect(dialog.getByTestId('recipe-review')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByLabel(/Allow this recipe/)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Confirm install' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(
    page
      .getByRole('navigation', { name: 'Installed providers' })
      .filter({ hasText: 'Comick (recipe)' }),
  ).toHaveCount(0);
  const recipe = 'https://recipes.example.org/comick.json';
  const { fp, body } = await signedBundle(
    recipe,
    document,
    await createPublisherKey('comick-fixture'),
  );
  await page.route(recipe, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body,
    }),
  );
  await page.goto(`/providers/add?${new URLSearchParams({ recipe, fp: 'a'.repeat(43) })}`);
  await expect(
    page.getByText(/does not match the publisher fingerprint|fingerprint does not match/),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm install' })).toHaveCount(0);
  await page.goto(`/providers/add?${new URLSearchParams({ recipe, fp })}`);
  await expect(dialog.getByTestId('recipe-review')).toContainText('api.comick.dev', {
    timeout: 20_000,
  });
  await expect(dialog.getByTestId('recipe-checksum')).toHaveText(/^[a-f0-9]{64}$/);
  await expect(dialog.getByTestId('recipe-review')).toContainText('comick-fixture');
  await dialog.getByRole('button', { name: 'Confirm install' }).click();
  await expect(dialog).toContainText('available only in the MangaVerse desktop app', {
    timeout: 20_000,
  });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  const installed = page.getByRole('navigation', { name: 'Installed providers' });
  await expect(installed.locator('li').first()).toBeVisible({ timeout: 30_000 });
  await expect(installed).not.toContainText('Comick (recipe)');
});
