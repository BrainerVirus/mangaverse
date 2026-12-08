import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { upsertInstalledExtension } from '@app/db';
import { toExtensionInstallId, toProviderId } from '@app/shared';
import type { ExtensionInstallMetadata, ProviderManifest } from '@app/shared';
import { validateRecipeDocument } from '@app/extensions-sdk';
import type { Recipe } from '@app/extensions-sdk';

import {
  confirmRecipeInstall,
  installedRecipe,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
} from './recipe-install.js';
import { disableInstalledProvider, listInstalledProviders } from './providers-ops.js';

function baseRecipe(overrides: Record<string, unknown> = {}): unknown {
  return {
    schemaVersion: 1,
    id: 'comick-recipe',
    name: 'Comick (recipe)',
    version: '1.0.0',
    source: 'https://comick.dev',
    domains: ['api.comick.dev', 'meo.comick.pictures'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: true, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/v1.0/search?q={query}',
          params: {
            query: { type: 'string', required: false, default: '', maxLength: 200 },
          },
        },
        items: 'json.data[]',
        map: { mangaId: 'hid', title: 'title' },
      },
    },
    ...overrides,
  };
}

function parse(document: unknown): Recipe {
  const parsed = validateRecipeDocument(document);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

async function installV1() {
  const { db } = await createSqlJsHarness();
  const prepared = await prepareRecipeInstall({ kind: 'document', document: baseRecipe() }, { db });
  if (!prepared.ok) throw new Error(prepared.error.message);
  const confirmed = await confirmRecipeInstall(prepared.value, { approvedForWeb: false }, { db });
  if (!confirmed.ok) throw new Error(confirmed.error.message);
  return { db, review: prepared.value };
}

describe('prepareRecipeInstall', () => {
  it('rejects an invalid document with a path-specific reason and installs nothing', async () => {
    const { db } = await createSqlJsHarness();
    const result = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe({ schemaVersion: 2 }) },
      { db },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.error.code).toBe('extensions.recipe.unsupported_version');
    const listed = await listInstalledProviders(db);
    expect(listed.ok && listed.value).toHaveLength(0);
  });

  it('reviews name, id, version, source, domains, languages, flags, capabilities and checksum', async () => {
    const { db } = await createSqlJsHarness();
    const result = await prepareRecipeInstall({ kind: 'document', document: baseRecipe() }, { db });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.state).toBe('install');
    expect(result.value.providerId).toBe('comick-recipe');
    expect(result.value.name).toBe('Comick (recipe)');
    expect(result.value.version).toBe('1.0.0');
    expect(result.value.sourceUrl).toBe('https://comick.dev');
    expect(result.value.domains).toEqual(['api.comick.dev', 'meo.comick.pictures']);
    expect(result.value.languages).toEqual(['en']);
    expect(result.value.contentFlags.suggestive).toBe(true);
    expect(result.value.capabilities).toEqual(['search']);
    expect(result.value.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(result.value.update).toBeNull();
  });

  it('reports an id conflict with an installed code provider', async () => {
    const { db } = await createSqlJsHarness();
    const manifest: ProviderManifest = {
      id: toProviderId('comick-recipe'),
      name: 'Code provider',
      version: '1.0.0',
      source: { url: 'https://example.com' },
      compatibility: { platforms: ['web'] },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    };
    const metadata: ExtensionInstallMetadata = {
      id: toExtensionInstallId('comick-recipe'),
      manifest,
      sourceUrl: manifest.source.url,
      installedVersion: manifest.version,
      enabled: true,
      installedAt: new Date().toISOString(),
      state: 'installed',
      health: 'ok',
      warnings: [],
    };
    expect((await upsertInstalledExtension(db, metadata)).ok).toBe(true);

    const result = await prepareRecipeInstall({ kind: 'document', document: baseRecipe() }, { db });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected conflict');
    expect(result.error.code).toBe('extensions.recipe.install.id_conflict');
  });

  it('fetches a recipe through the injected transport and installs nothing before confirm', async () => {
    const { db } = await createSqlJsHarness();
    const fetch = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify(baseRecipe()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const result = await prepareRecipeInstallFromUrl(
      'https://example.com/recipe.json',
      { fetch },
      { db },
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(result.ok).toBe(true);
    const listed = await listInstalledProviders(db);
    expect(listed.ok && listed.value).toHaveLength(0);
  });

  it('refuses a non-http(s) recipe URL before fetching', async () => {
    const { db } = await createSqlJsHarness();
    const fetch = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      async () => new Response('{}'),
    );
    const result = await prepareRecipeInstallFromUrl(
      'ftp://example.com/recipe.json',
      { fetch },
      { db },
    );
    expect(result.ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('confirmRecipeInstall', () => {
  it('stores the recipe, checksum and web approval with the install record', async () => {
    const { db } = await installV1();
    const listed = await listInstalledProviders(db);
    expect(listed.ok).toBe(true);
    if (!listed.ok) throw new Error('expected listed');
    expect(listed.value).toHaveLength(1);
    const entry = listed.value[0]!;
    expect(entry.installedVersion).toBe('1.0.0');
    expect(entry.enabled).toBe(true);
    expect(entry.manifest.approvedForWeb).toBe(false);
    expect(entry.manifest.network?.domains).toContain('api.comick.dev');
    expect(entry.checksum).toMatch(/^[0-9a-f]{64}$/);
    const stored = installedRecipe(entry);
    expect(stored?.id).toBe('comick-recipe');
  });

  it('stores web approval when the owner allows it', async () => {
    const { db } = await createSqlJsHarness();
    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe() },
      { db },
    );
    if (!prepared.ok) throw new Error(prepared.error.message);
    await confirmRecipeInstall(prepared.value, { approvedForWeb: true }, { db });
    const listed = await listInstalledProviders(db);
    expect(listed.ok && listed.value[0]?.manifest.approvedForWeb).toBe(true);

    // A later update review starts from the stored approval, so applying an
    // update never silently revokes web access.
    const update = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe({ version: '1.1.0' }) },
      { db },
    );
    expect(update.ok && update.value.approvedForWeb).toBe(true);
  });

  it('detects an update, shows the domain diff, and keeps the enabled state', async () => {
    const { db } = await installV1();
    const latest = await listInstalledProviders(db);
    if (!latest.ok) throw new Error('expected listed');
    const providerId = String(latest.value[0]!.id);
    await disableInstalledProvider(providerId, { db });

    const prepared = await prepareRecipeInstall(
      {
        kind: 'document',
        document: baseRecipe({
          version: '1.1.0',
          domains: ['api.comick.dev', 'meo.comick.pictures', 'cdn.comick.dev'],
        }),
      },
      { db },
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.error.message);
    expect(prepared.value.state).toBe('update');
    expect(prepared.value.update?.domainsAdded).toEqual(['cdn.comick.dev']);
    expect(prepared.value.update?.domainChange).toBe(true);
    expect(prepared.value.update?.version).toEqual({ from: '1.0.0', to: '1.1.0' });

    const confirmed = await confirmRecipeInstall(prepared.value, { approvedForWeb: false }, { db });
    expect(confirmed.ok).toBe(true);

    const after = await listInstalledProviders(db);
    if (!after.ok) throw new Error('expected listed');
    expect(after.value[0]!.enabled).toBe(false);
    expect(after.value[0]!.installedVersion).toBe('1.1.0');
    expect(after.value[0]!.manifest.network?.domains).toContain('cdn.comick.dev');
  });

  it('refuses when the document changed after review', async () => {
    const { db } = await createSqlJsHarness();
    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe() },
      { db },
    );
    if (!prepared.ok) throw new Error(prepared.error.message);
    const tampered = {
      ...prepared.value,
      recipe: parse(baseRecipe({ version: '1.0.1' })),
    };
    const confirmed = await confirmRecipeInstall(tampered, { approvedForWeb: false }, { db });
    expect(confirmed.ok).toBe(false);
    if (confirmed.ok) throw new Error('expected refusal');
    expect(confirmed.error.code).toBe('extensions.recipe.install.checksum_changed');
  });
});
