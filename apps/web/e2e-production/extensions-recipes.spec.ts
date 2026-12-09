import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

import { TINY_JPEG, test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

const recipeFixtures = new URL(
  '../../../packages/extensions-sdk/src/recipe/fixtures/comick/',
  import.meta.url,
);
const searchFixture = readFileSync(new URL('search.json', recipeFixtures), 'utf8');
const detailFixture = readFileSync(new URL('detail.json', recipeFixtures), 'utf8');
const chaptersFixture = readFileSync(new URL('chapters.json', recipeFixtures), 'utf8');
const pagesFixture = readFileSync(new URL('pages.json', recipeFixtures), 'utf8');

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

async function mockComick(page: Page): Promise<void> {
  await page.route('https://api.comick.dev/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = searchFixture;
    if (path.endsWith('/chapters')) body = chaptersFixture;
    else if (path.includes('/chapter/')) body = pagesFixture;
    else if (path.startsWith('/comic/')) body = detailFixture;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body,
    });
  });
  await page.route('https://meo.comick.pictures/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/jpeg', body: TINY_JPEG }),
  );
}

async function installRecipe(page: Page, document: string): Promise<void> {
  await page.goto('/extensions?recipe=1');
  const dialog = page.getByRole('dialog', { name: /Install recipe|Review recipe update/ });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  // The dialog opens from the URL param before the local database is ready; the
  // Review actions stay disabled until then, so wait for the loaded list first.
  await expect(page.getByTestId('provider-card').first()).toBeVisible({ timeout: 30_000 });
  await dialog.getByLabel('Recipe JSON').fill(document);
  await dialog.getByRole('button', { name: 'Review recipe' }).click();
  await expect(dialog.getByTestId('recipe-review')).toBeVisible({ timeout: 20_000 });
}

test('Given a fixture recipe installed and approved on the web, When searched and updated, Then its diff is reviewed and its enabled state is kept', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  void mockMangaDex;
  await mockComick(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await installRecipe(page, recipeDocument('1.0.0', ['api.comick.dev', 'meo.comick.pictures']));
  const dialog = page.getByRole('dialog', { name: /Install recipe|Review recipe update/ });
  await expect(dialog.getByTestId('recipe-review')).toContainText('Comick (recipe)');
  await expect(dialog.getByTestId('recipe-review')).toContainText('api.comick.dev');
  expect(await dialog.getByTestId('recipe-checksum').textContent()).toMatch(/^[0-9a-f]{64}$/);

  await dialog.getByLabel(/Allow this recipe to run on the web/).check();
  await dialog.getByRole('button', { name: 'Confirm install' }).click();
  await expect(dialog).not.toBeVisible({ timeout: 20_000 });

  const card = page.getByTestId('provider-card').filter({ hasText: 'Comick (recipe)' });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText('Recipe', { exact: true })).toBeVisible();
  await expect(card.getByText('Enabled', { exact: true })).toBeVisible();

  // Search runs through the recipe engine over the intercepted domains.
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await searchbox.fill('solo');
  await expect(page.getByRole('button', { name: 'Solo Leveling' }).first()).toBeVisible({
    timeout: 20_000,
  });

  // The recipe title opens through its own detail and chapters (the registry
  // lookups must resolve recipe bindings, not only bundled providers).
  await page.getByRole('button', { name: 'Solo Leveling' }).first().click();
  await expect(page).toHaveURL(/\/manga\/rcp-comick-recipe-/, { timeout: 30_000 });
  await expect(page.getByText(/Ten years ago, the world was changed forever/)).toBeVisible({
    timeout: 30_000,
  });
  const firstChapter = page.getByRole('button', { name: /The Beginning/ }).first();
  await expect(firstChapter).toBeVisible({ timeout: 30_000 });

  // Opening a chapter hydrates its pages through the recipe `pages` operation.
  await firstChapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/rcp-comick-recipe-ch-/, { timeout: 30_000 });
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('1 / 3')).toBeVisible({ timeout: 30_000 });

  // Update: new version adds a domain, so the review must call it out.
  await installRecipe(
    page,
    recipeDocument('1.1.0', ['api.comick.dev', 'meo.comick.pictures', 'cdn.comick.dev']),
  );
  const diff = page.getByTestId('recipe-update-diff');
  await expect(diff).toContainText('1.0.0 → 1.1.0');
  await expect(diff).toContainText('Domains added');
  await expect(diff).toContainText('cdn.comick.dev');
  await expect(diff.getByText('Network domains changed')).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel(/Allow this recipe/)).toBeVisible();
  await page
    .getByRole('dialog')
    .getByLabel(/Allow this recipe/)
    .check();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply update' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 20_000 });

  // Applying an update keeps the enabled state.
  const updatedCard = page.getByTestId('provider-card').filter({ hasText: 'Comick (recipe)' });
  await expect(updatedCard).toContainText('v1.1.0', { timeout: 20_000 });
  await expect(updatedCard.getByText('Enabled', { exact: true })).toBeVisible();

  // Disable from the extensions list: the provider is no longer searchable.
  await updatedCard.getByRole('button', { name: 'Disable' }).click();
  await expect(updatedCard.getByText('Disabled', { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(updatedCard.getByRole('button', { name: 'Enable' })).toBeVisible();

  await page.goto('/search');
  const afterDisable = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(afterDisable).toBeVisible({ timeout: 30_000 });
  await afterDisable.fill('solo');
  await expect(page.getByText('comick-recipe')).toHaveCount(0, { timeout: 10_000 });
});
