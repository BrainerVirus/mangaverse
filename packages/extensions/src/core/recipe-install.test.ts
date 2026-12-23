import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { upsertInstalledExtension } from '@app/db';
import { toExtensionInstallId, toProviderId } from '@app/shared';
import type { ExtensionInstallMetadata, ProviderManifest } from '@app/shared';
import { validateRecipeDocument } from '@app/extensions-sdk';
import type { Recipe } from '@app/extensions-sdk';

import {
  checkInstalledRecipe,
  confirmRecipeInstall,
  installedRecipe,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
} from './recipe-install.js';
import {
  disableInstalledProvider,
  enableInstalledProvider,
  listInstalledProviders,
} from './providers-ops.js';
import { applyProviderUpdate, checkProviderUpdate } from './update-check.js';
import {
  confirmExtensionImport,
  parseExtensionImportDocument,
  prepareExtensionImport,
} from './registry-import.js';
import { createRecipeProvider } from '../recipe-provider.js';
import type { RecipeRuntimePort } from '../recipe-runtime.js';

const policy = { runtime: 'desktop' as const, appVersion: '0.0.1' };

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
  const prepared = await prepareRecipeInstall(
    { kind: 'document', document: baseRecipe() },
    { db, policy },
  );
  if (!prepared.ok) throw new Error(prepared.error.message);
  const confirmed = await confirmRecipeInstall(prepared.value, { db, policy });
  if (!confirmed.ok) throw new Error(confirmed.error.message);
  return { db, review: prepared.value };
}

describe('prepareRecipeInstall', () => {
  it('rejects an invalid document with a path-specific reason and installs nothing', async () => {
    const { db } = await createSqlJsHarness();
    const result = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe({ schemaVersion: 3 }) },
      { db, policy },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.error.code).toBe('extensions.recipe.unsupported_version');
    const listed = await listInstalledProviders(db);
    expect(listed.ok && listed.value).toHaveLength(0);
  });

  it('reviews name, id, version, source, domains, languages, flags, capabilities and checksum', async () => {
    const { db } = await createSqlJsHarness();
    const result = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe() },
      { db, policy },
    );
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

    const result = await prepareRecipeInstall(
      { kind: 'document', document: baseRecipe() },
      { db, policy },
    );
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
      { db, policy },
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
      { db, policy },
    );
    expect(result.ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reviews a web recipe URL without installing it', async () => {
    const { db } = await createSqlJsHarness();
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify(baseRecipe())),
    );
    const result = await prepareRecipeInstallFromUrl(
      'https://example.com/recipe.json',
      { fetch },
      { db, policy: { runtime: 'web' as const } },
    );

    expect(result).toMatchObject({
      ok: true,
      value: { providerId: 'comick-recipe', desktopOnly: true },
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(await listInstalledProviders(db)).toMatchObject({ ok: true, value: [] });
  });
});

describe('confirmRecipeInstall', () => {
  it('stores the reviewed recipe and checksum with no web approval or automatic update source', async () => {
    const { db } = await installV1();
    const listed = await listInstalledProviders(db);
    expect(listed.ok).toBe(true);
    if (!listed.ok) throw new Error('expected listed');
    expect(listed.value).toHaveLength(1);
    const entry = listed.value[0]!;
    expect(entry.installedVersion).toBe('1.0.0');
    expect(entry.enabled).toBe(true);
    expect(entry.manifest.approvedForWeb).toBeUndefined();
    expect(entry.manifestUrl).toBeUndefined();
    expect(entry.manifest.network?.domains).toContain('api.comick.dev');
    expect(entry.checksum).toMatch(/^[0-9a-f]{64}$/);
    const stored = installedRecipe(entry);
    expect(stored?.id).toBe('comick-recipe');
  });

  it('runs search through a reviewed desktop recipe after reloading its install record', async () => {
    const { db } = await installV1();
    const listed = await listInstalledProviders(db);
    if (!listed.ok || listed.value[0] === undefined) throw new Error('missing provider');
    const [entry] = listed.value;
    const reviewed = await checkInstalledRecipe(entry, policy);
    if (!reviewed.ok) throw new Error(reviewed.error.message);
    if (entry.checksum === undefined) throw new Error('missing checksum');
    const run: RecipeRuntimePort['run'] = async (operation) =>
      operation === 'search'
        ? {
            ok: true,
            value: { items: [{ providerMangaId: 'solo', title: 'Solo Leveling' }] } as never,
          }
        : { ok: false, error: { code: 'test.unsupported', message: 'no' } };
    const provider = createRecipeProvider(reviewed.value, {
      manifest: entry.manifest,
      digest: entry.checksum,
      runtime: { run },
    });
    if (!provider.search) throw new Error('missing search operation');
    const results = await provider.search(
      { manifest: entry.manifest, providerId: String(entry.id) },
      { query: 'solo', limit: 20 },
    );
    expect(results.items).toMatchObject([{ title: 'Solo Leveling' }]);
  });

  it('enables and checks web updates but rejects an invalid update document', async () => {
    const { db, review } = await installV1();
    const providers = await listInstalledProviders(db);
    if (!providers.ok || providers.value[0] === undefined) throw new Error('missing provider');
    const entry = providers.value[0];
    await upsertInstalledExtension(db, {
      ...entry,
      enabled: false,
      manifest: { ...entry.manifest, approvedForWeb: true },
      manifestUrl: 'https://example.com/recipe.json',
    });
    const web = { runtime: 'web' as const };
    expect(await enableInstalledProvider(review.providerId, { db, policy: web })).toMatchObject({
      ok: true,
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}'));
    expect(await checkProviderUpdate(review.providerId, { db, policy: web, fetch })).toMatchObject({
      status: 'invalid',
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('checks a newer recipe at the recorded URL without using the provider homepage', async () => {
    const { db } = await createSqlJsHarness();
    const url = 'https://example.com/recipe.json';
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify(baseRecipe())),
    );
    const prepared = await prepareRecipeInstallFromUrl(url, { fetch }, { db, policy });
    if (!prepared.ok) throw new Error(prepared.error.message);
    expect(await confirmRecipeInstall(prepared.value, { db, policy })).toEqual({
      ok: true,
      value: undefined,
    });
    const listed = await listInstalledProviders(db);
    expect(listed.ok && listed.value[0]).toMatchObject({
      manifestUrl: url,
      sourceUrl: 'https://comick.dev',
    });

    fetch.mockImplementation(
      async () => new Response(JSON.stringify(baseRecipe({ version: '1.1.0' }))),
    );
    const update = await checkProviderUpdate(prepared.value.providerId, { db, fetch, policy });
    expect(update).toMatchObject({ status: 'available', remoteVersion: '1.1.0' });
    expect(fetch.mock.lastCall?.[0]).toBe(url);
    if (update.remoteManifest === undefined) throw new Error('missing update to confirm');
    expect(
      await applyProviderUpdate(prepared.value.providerId, update.remoteManifest, { db, policy }),
    ).toMatchObject({ ok: true });
    const updated = await listInstalledProviders(db);
    expect(updated.ok && updated.value[0]).toMatchObject({
      installedVersion: '1.1.0',
      manifestUrl: url,
    });
  });

  it('allows only one concurrently confirmed update of a reviewed install', async () => {
    const { db } = await installV1();
    const [first, second] = await Promise.all([
      prepareRecipeInstall(
        { kind: 'document', document: baseRecipe({ version: '1.1.0' }) },
        { db, policy },
      ),
      prepareRecipeInstall(
        { kind: 'document', document: baseRecipe({ version: '1.2.0' }) },
        { db, policy },
      ),
    ]);
    if (!first.ok || !second.ok) throw new Error('cannot prepare both updates');
    const confirmed = await Promise.all([
      confirmRecipeInstall(first.value, { db, policy }),
      confirmRecipeInstall(second.value, { db, policy }),
    ]);
    expect(confirmed.filter((result) => result.ok)).toHaveLength(1);
    expect(confirmed.find((result) => !result.ok)).toMatchObject({
      error: { code: 'db.extensions.stale_review' },
    });
  });

  it('rejects a pasted document that requests unknown permissions', async () => {
    const { db } = await createSqlJsHarness();
    const result = await prepareRecipeInstall(
      { kind: 'text', text: JSON.stringify(baseRecipe({ permissions: ['network.raw'] })) },
      { db, policy },
    );
    expect(result.ok).toBe(false);
  });

  it('imports a reviewed recipe on desktop, and refuses an unapproved one on web', async () => {
    const { db } = await createSqlJsHarness();
    const manifestUrl = 'https://example.com/recipe.json';
    const preview = parseExtensionImportDocument({
      version: 2,
      providers: [{ name: 'Comick (recipe)', manifestUrl, approvedForWeb: true, enabled: false }],
    });
    if (!preview.ok) throw new Error(preview.error.message);
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify(baseRecipe())),
    );
    const prepared = await prepareExtensionImport(preview.value, { fetch }, policy);
    if (!prepared.ok) throw new Error(prepared.error.message);

    const importOn = (runtime: 'web' | 'desktop') =>
      confirmExtensionImport(prepared.value, { db, policy: { runtime } });
    expect(await importOn('web')).toMatchObject({
      ok: true,
      value: { installed: [], warnings: [{ code: 'extensions.recipe.desktop_only' }] },
    });
    expect(await listInstalledProviders(db)).toMatchObject({ ok: true, value: [] });
    expect(await importOn('desktop')).toMatchObject({
      ok: true,
      value: { installed: ['Comick (recipe)'], warnings: [] },
    });
    const listed = await listInstalledProviders(db);
    expect(listed.ok && listed.value[0]).toMatchObject({
      enabled: false,
      manifestUrl,
      sourceUrl: 'https://comick.dev',
    });
    expect(listed.ok && listed.value[0]?.manifest.approvedForWeb).toBeUndefined();
  });

  it('refuses to enable or check updates from a desktop row with a tampered digest', async () => {
    const { db, review } = await installV1();
    const providers = await listInstalledProviders(db);
    if (!providers.ok || providers.value[0] === undefined) throw new Error('missing provider');
    await upsertInstalledExtension(db, {
      ...providers.value[0],
      enabled: false,
      checksum: 'corrupted',
      manifestUrl: 'https://example.com/recipe.json',
    });
    expect(await enableInstalledProvider(review.providerId, { db, policy })).toMatchObject({
      ok: false,
      error: { code: 'extensions.recipe.install.invalid_stored_recipe' },
    });
    const fetch = vi.fn<typeof globalThis.fetch>();
    expect(await checkProviderUpdate(review.providerId, { db, policy, fetch })).toMatchObject({
      status: 'invalid',
    });
    expect(fetch).not.toHaveBeenCalled();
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
      { db, policy },
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.error.message);
    expect(prepared.value.state).toBe('update');
    expect(prepared.value.update?.domainsAdded).toEqual(['cdn.comick.dev']);
    expect(prepared.value.update?.domainChange).toBe(true);
    expect(prepared.value.update?.version).toEqual({ from: '1.0.0', to: '1.1.0' });

    const confirmed = await confirmRecipeInstall(prepared.value, { db, policy });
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
      { db, policy },
    );
    if (!prepared.ok) throw new Error(prepared.error.message);
    const tampered = {
      ...prepared.value,
      recipe: parse(baseRecipe({ version: '1.0.1' })),
    };
    const confirmed = await confirmRecipeInstall(tampered, { db, policy });
    expect(confirmed.ok).toBe(false);
    if (confirmed.ok) throw new Error('expected refusal');
    expect(confirmed.error.code).toBe('extensions.recipe.install.checksum_changed');
  });
});
