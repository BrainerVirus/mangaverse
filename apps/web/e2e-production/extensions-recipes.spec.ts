import { expect, type Page } from '@playwright/test';
import {
  canonicalDocumentText,
  recipeDocumentDigest,
  validateRecipeDocument,
} from '@app/extensions-sdk';
import {
  DESCRIPTOR_SIGNING_DOMAIN,
  displayPublisherKeyFingerprint,
  publisherKeyFingerprint,
} from '@app/extensions/core';

import { test } from './helpers.js';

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

async function signedBundle(url: string, document: string) {
  const parsed = validateRecipeDocument(JSON.parse(document));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const recipe = parsed.value;
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ]);
  const key = {
    publisherId: 'comick-fixture',
    keyId: 'fixture-key',
    algorithm: 'Ed25519',
    status: 'active',
    publicKey: Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url'),
  } as const;
  const fingerprint = await publisherKeyFingerprint(key);
  if (!fingerprint.ok) throw new Error(fingerprint.error.message);
  const descriptor = {
    formatVersion: 2,
    descriptorType: 'recipe',
    registryId: 'fixture',
    publisherId: key.publisherId,
    keyId: key.keyId,
    providerId: recipe.id,
    version: recipe.version,
    revision: 1,
    digest: await recipeDocumentDigest(recipe),
    artifactLocator: url,
    validFrom: '2020-01-01T00:00:00.000Z',
    validUntil: '2099-01-01T00:00:00.000Z',
    declaredDomains: recipe.domains,
    permissions: ['network.http', 'storage.local'],
    operations: recipe.capabilities,
    languages: recipe.languages,
    contentFlags: recipe.contentFlags,
  };
  const payload = `${DESCRIPTOR_SIGNING_DOMAIN}\n${canonicalDocumentText(descriptor)}`;
  const signature = Buffer.from(
    await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(payload)),
  ).toString('base64url');
  return {
    fp: displayPublisherKeyFingerprint(fingerprint.value),
    body: JSON.stringify({
      descriptor: { ...descriptor, signature },
      recipe: JSON.parse(document),
      publisherKeys: [key],
    }),
  };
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

test('Given a web session, cancelling review writes nothing; an add link requires confirmation', async ({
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
  const { fp, body } = await signedBundle(recipe, document);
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
  await expect(page).toHaveURL(/\/extensions\/comick-recipe/);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Installed providers' })).toContainText(
    'Comick (recipe)',
  );
});
