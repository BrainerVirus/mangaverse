import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { upsertInstalledExtension } from '@app/db';
import {
  toExtensionInstallId,
  toProviderId,
  type ExtensionInstallMetadata,
  type ProviderManifest,
} from '@app/shared';

import {
  checkInstalledRecipe,
  confirmRecipeInstall,
  installedRecipe,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
} from './recipe-install.js';

const policy = { runtime: 'desktop' as const, appVersion: '0.0.3' };
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function recipe(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: 'branch-recipe',
    name: 'Branch Recipe',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
    ...overrides,
  };
}

const codeManifest: ProviderManifest = {
  id: toProviderId('branch-recipe'),
  name: 'Code Provider',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['desktop'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

describe('recipe install branch paths', () => {
  it('accepts pasted recipe text and rejects non-desktop runtime before reading it', async () => {
    const { db } = await createSqlJsHarness();
    const text = await prepareRecipeInstall(
      { kind: 'text', text: JSON.stringify(recipe()) },
      { db, policy },
    );
    expect(text.ok).toBe(true);
    const web = await prepareRecipeInstall(
      { kind: 'text', text: JSON.stringify(recipe()) },
      { db, policy: { runtime: 'web' } },
    );
    expect(web).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.recipe_desktop_only' },
    });
  });

  it('refuses to update when the stored recipe is invalid and returns invalid stored metadata', async () => {
    const { db } = await createSqlJsHarness();
    const metadata: ExtensionInstallMetadata = {
      id: toExtensionInstallId('branch-recipe'),
      manifest: {
        ...codeManifest,
        recipe: { schemaVersion: 1, id: 'broken' },
      },
      sourceUrl: 'https://example.com',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    };
    expect((await upsertInstalledExtension(db, metadata)).ok).toBe(true);

    const update = await prepareRecipeInstall(
      { kind: 'document', document: recipe({ version: '1.1.0' }) },
      { db, policy },
    );
    expect(update).toMatchObject({
      ok: false,
      error: { code: 'extensions.recipe.install.previous_invalid' },
    });

    expect(installedRecipe({ ...metadata, manifest: codeManifest })).toBeNull();
    const checked = await checkInstalledRecipe({ ...metadata, manifest: codeManifest }, policy);
    expect(checked).toMatchObject({
      ok: false,
      error: { code: 'extensions.recipe.install.invalid_stored_recipe' },
    });
  });

  it('maps fetched recipe transport and validation failures', async () => {
    const { db } = await createSqlJsHarness();
    const offline = vi.fn<FetchLike>(async () => new Response('nope', { status: 500 }));
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/recipe.json',
        { fetch: offline },
        { db, policy },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.fetch.http_error' } });

    const invalid = vi.fn<FetchLike>(async () => new Response(JSON.stringify({}), { status: 200 }));
    expect(
      await prepareRecipeInstallFromUrl(
        'https://example.com/recipe.json',
        { fetch: invalid },
        { db, policy },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.recipe.invalid' } });
  });

  it('validates the reviewed document before checking checksum provenance', async () => {
    const { db } = await createSqlJsHarness();
    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: recipe() },
      { db, policy },
    );
    if (!prepared.ok) throw new Error(prepared.error.message);
    const tamperedRecipe = { ...prepared.value.recipe, schemaVersion: 9 };
    const confirmed = await confirmRecipeInstall(
      { ...prepared.value, recipe: tamperedRecipe as never },
      { db, policy },
    );
    expect(confirmed).toMatchObject({
      ok: false,
      error: { code: 'extensions.recipe.unsupported_version' },
    });
  });
});
