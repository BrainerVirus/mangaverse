/**
 * @vitest-environment node
 *
 * S15 cutover at the provider seam: a held or revoked row refuses new provider
 * calls with a typed error, its network registration and binding are dropped,
 * and stored chapters stay readable. Real sql.js database, real lifecycle store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db';
import { holdUnverifiedProvider, recipeChecksum } from '@app/extensions';
import { emptyCatalogTrustState, saveCatalogTrustState } from '@app/extensions/core';
import { validateRecipeDocument } from '@app/extensions-sdk';
import {
  toChapterId,
  toExtensionInstallId,
  toProviderId,
  type ExtensionInstallMetadata,
} from '@app/shared';

const stored = vi.hoisted(() => ({ chapter: undefined as unknown }));
vi.mock('@/data/reader-repository', () => ({
  getChapter: async () => stored.chapter,
}));

import {
  currentProviderRefusal,
  getBundledProviderManifest,
  getProviderBinding,
  getProviderRefusal,
  registerInstalledRecipeProviders,
  resolveInstalledProviderFrom,
} from '../provider-registry.js';
import { loadDownloadChapter, readDownloadChapter } from '../../features/downloads/load-chapter.js';

const RECIPE = {
  schemaVersion: 1,
  id: 'comick-recipe',
  name: 'Comick (recipe)',
  version: '1.0.0',
  source: 'https://comick.dev',
  domains: ['api.comick.dev'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['search'],
  operations: {
    search: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.comick.dev/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      items: 'json.data[]',
      map: { mangaId: 'hid', title: 'title' },
    },
  },
} as const;

async function unsignedRecipeRow(): Promise<ExtensionInstallMetadata> {
  const parsed = validateRecipeDocument(RECIPE);
  if (!parsed.ok) throw new Error('fixture');
  const checksum = await recipeChecksum(parsed.value);
  return {
    id: toExtensionInstallId('comick-recipe'),
    manifest: {
      id: toProviderId('comick-recipe'),
      name: 'Comick (recipe)',
      version: '1.0.0',
      source: { url: 'https://comick.dev' },
      compatibility: { platforms: ['desktop'] },
      network: { domains: ['api.comick.dev'] },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      recipe: RECIPE as unknown as Readonly<Record<string, unknown>>,
      checksum,
    },
    sourceUrl: 'https://comick.dev',
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: '2026-01-01T00:00:00Z',
    checksum,
    state: 'installed',
    health: 'ok',
    warnings: [],
  };
}

function bundledRow(): ExtensionInstallMetadata {
  const MANGADEX_MANIFEST = getBundledProviderManifest('mangadex');
  if (MANGADEX_MANIFEST === undefined) throw new Error('bundled manifest');
  return {
    id: toExtensionInstallId('mangadex'),
    manifest: MANGADEX_MANIFEST,
    sourceUrl: MANGADEX_MANIFEST.source.url,
    installedVersion: MANGADEX_MANIFEST.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  };
}

async function setup() {
  const { db } = await createSqlJsHarness();
  const recipeRow = await unsignedRecipeRow();
  await upsertInstalledExtension(db, recipeRow);
  await upsertInstalledExtension(db, bundledRow());
  return { db, recipeRow };
}

beforeEach(() => {
  (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform = {
    getCapabilities: () => ({}),
  };
});

afterEach(() => {
  delete (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform;
  stored.chapter = undefined;
});

describe('provider seam refusals (S15 cutover)', () => {
  it('an undecided unverified recipe keeps running: nothing changes without an explicit choice', async () => {
    const { db } = await setup();
    const installed = await listInstalledExtensions(db);
    await registerInstalledRecipeProviders(db, installed);
    expect(getProviderRefusal('comick-recipe')).toBeNull();
    expect(await currentProviderRefusal(db, 'comick-recipe')).toBeNull();
    expect(getProviderBinding('comick-recipe')).not.toBeNull();
    expect(resolveInstalledProviderFrom(installed, 'comick-recipe')).not.toBeNull();
  });

  it('a held recipe refuses new calls typed and loses its binding; the bundled provider is untouched', async () => {
    const { db } = await setup();
    expect((await holdUnverifiedProvider(db, 'comick-recipe')).ok).toBe(true);
    const installed = await listInstalledExtensions(db);
    await registerInstalledRecipeProviders(db, installed);

    expect(getProviderRefusal('comick-recipe')?.code).toBe('extensions.install.held');
    expect((await currentProviderRefusal(db, 'comick-recipe'))?.code).toBe(
      'extensions.install.held',
    );
    expect(getProviderBinding('comick-recipe')).toBeNull();
    expect(resolveInstalledProviderFrom(installed, 'comick-recipe')).toBeNull();

    expect(getProviderRefusal('mangadex')).toBeNull();
    expect(resolveInstalledProviderFrom(installed, 'mangadex')).not.toBeNull();
  });

  it('a revocation recorded after the last sync still refuses at job start', async () => {
    const { db, recipeRow } = await setup();
    await registerInstalledRecipeProviders(db, await listInstalledExtensions(db));
    expect(getProviderRefusal('comick-recipe')).toBeNull();

    await saveCatalogTrustState(db, {
      ...emptyCatalogTrustState(),
      revokedDigests: [recipeRow.checksum!],
    });
    // Fresh device-state check, independent of the binding snapshot.
    const refusal = await currentProviderRefusal(db, 'comick-recipe');
    expect(refusal?.code).toBe('extensions.install.revoked');
    expect(refusal?.details).toMatchObject({ revokedBy: 'digest' });

    await registerInstalledRecipeProviders(db, await listInstalledExtensions(db));
    expect(getProviderRefusal('comick-recipe')?.code).toBe('extensions.install.revoked');
    expect(getProviderBinding('comick-recipe')).toBeNull();
  });

  it('a held provider starts no download, while its stored chapter stays readable', async () => {
    const { db } = await setup();
    await holdUnverifiedProvider(db, 'comick-recipe');
    stored.chapter = {
      id: toChapterId('recipe:comick-recipe:ch-1'),
      providerId: 'comick-recipe',
      pages: [{ index: 0, url: 'local://page-0' }],
    };

    // Reading what is already on the device never touches the provider seam.
    const readable = await readDownloadChapter(db, toChapterId('recipe:comick-recipe:ch-1'));
    expect(readable?.chapter).toBe(stored.chapter);

    await expect(
      loadDownloadChapter(db, toChapterId('recipe:comick-recipe:ch-1')),
    ).rejects.toMatchObject({ code: 'extensions.install.held' });
  });
});
