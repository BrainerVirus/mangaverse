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
import { declineUnverifiedProvider, holdUnverifiedProvider, recipeChecksum } from '@app/extensions';
import {
  emptyCatalogTrustState,
  refreshSourceCatalog,
  saveCatalogTrustState,
  sealSourceCatalog,
  type SourceCatalogKeys,
} from '@app/extensions/core';
import type * as ExtensionsCore from '@app/extensions/core';
import { validateRecipeDocument } from '@app/extensions-sdk';
import {
  toChapterId,
  toExtensionInstallId,
  toMangaId,
  toProviderId,
  type ExtensionInstallMetadata,
} from '@app/shared';

const stored = vi.hoisted(() => ({ chapter: undefined as unknown }));
vi.mock('@/data/reader-repository', () => ({
  getChapter: async () => stored.chapter,
}));
const catalog = vi.hoisted(() => ({ keys: undefined as unknown }));
// The shipped catalogue keys cannot sign a fixture.
vi.mock('@app/extensions/core/install-lifecycle', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsCore>();
  return {
    ...actual,
    loadInstallLifecycles: ((deps, installed) =>
      actual.loadInstallLifecycles(
        catalog.keys === undefined
          ? deps
          : { ...deps, catalogKeys: catalog.keys as SourceCatalogKeys },
        installed,
      )) satisfies typeof actual.loadInstallLifecycles,
  };
});
vi.mock('@app/db/browser', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getChapter: async () => stored.chapter,
}));

import {
  currentProviderRefusal,
  getBundledProviderManifest,
  getProviderBinding,
  getProviderRefusal,
  getRefusalForChapterId,
  getRefusalForMangaId,
  registerInstalledRecipeProviders,
  resolveInstalledProvider,
  resolveInstalledProviderFrom,
} from '../provider-registry.js';
import { loadDownloadChapter, readDownloadChapter } from '../../features/downloads/load-chapter.js';
import {
  ensureProviderChapterPages,
  fetchProviderSearchIdentities,
  refreshProviderChapterPageLocator,
} from '../../queries/provider-query-options.js';
import { canRefreshMangaDetail } from '../../queries/manga-detail-refresh.js';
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
  catalog.keys = undefined;
  vi.restoreAllMocks();
});

const CHAPTER_ID = toChapterId('rcp-comick-recipe-ch-1');
const MANGA_ID = toMangaId('rcp-comick-recipe-m1');

/** Every way a provider call could leave the renderer: page fetch and the desktop bridge. */
function networkSpies() {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'));
  const bridgeRequest = vi.fn<(...args: unknown[]) => unknown>();
  (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform = {
    getCapabilities: () => ({}),
    providerNetwork: { request: bridgeRequest },
    request: bridgeRequest,
  };
  return () => fetchSpy.mock.calls.length + bridgeRequest.mock.calls.length;
}

/** Publishes catalogues whose only, otherwise unreadable, entry is about the fixture recipe. */
async function cataloguePublisher(db: Awaited<ReturnType<typeof createSqlJsHarness>>['db']) {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const publicKey = Buffer.from(raw).toString('base64url');
  const keys = { stable: [{ keyId: 'test', role: 'active', publicKey }], nightly: [] } as const;
  catalog.keys = keys;
  return async (revision: number, source: object, envelopeFields: object = {}) => {
    const envelope = await sealSourceCatalog(
      {
        formatVersion: 1,
        catalogId: 'mangaverse',
        channel: 'stable',
        revision,
        issuedAt: '2026-01-01T00:00:00Z',
        keyId: 'test',
        publisherKeys: [],
        revokedKeys: [],
        revokedDigests: [],
        sources: [{ id: 'comick-recipe', descriptor: { publisherId: 'family' }, ...source }],
        ...envelopeFields,
      },
      async (bytes) =>
        new Uint8Array(
          await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, bytes.slice()),
        ),
    );
    const outcome = await refreshSourceCatalog(db, {
      channel: 'stable',
      keys,
      force: true,
      fetchCatalog: async () => ({ kind: 'current', revision, envelope }),
    });
    expect(outcome.kind).toBe('updated');
  };
}

describe('held-by-default unsigned rows at every provider seam (S15 cutover)', () => {
  it('refuses typed at search, detail/chapters/discover/migration, pages, locator, refresh and download start with zero network', async () => {
    const networkCalls = networkSpies();
    const { db } = await setup();
    const installed = await listInstalledExtensions(db);
    await registerInstalledRecipeProviders(db, installed);

    // Default state: no decision yet, so the unsigned row is held.
    expect(getProviderRefusal('comick-recipe')).toMatchObject({
      code: 'extensions.install.held',
      details: { heldBy: 'default' },
    });
    expect(getProviderBinding('comick-recipe')).toBeNull();
    expect(resolveInstalledProviderFrom(installed, 'comick-recipe')).toBeNull();

    const held = { code: 'extensions.install.held' };
    // search
    await expect(fetchProviderSearchIdentities(db, 'comick-recipe', 'solo')).rejects.toMatchObject(
      held,
    );
    // detail, chapters, Discover and migration all start from this resolve
    await expect(resolveInstalledProvider(db, 'comick-recipe')).rejects.toMatchObject(held);
    // pages: a chapter with no stored page list
    stored.chapter = { id: CHAPTER_ID, mangaId: MANGA_ID, providerId: 'comick-recipe', pages: [] };
    await expect(ensureProviderChapterPages(db, CHAPTER_ID)).rejects.toMatchObject(held);
    // expired page locator re-resolution
    const locator = await refreshProviderChapterPageLocator(db, {
      providerId: 'comick-recipe',
      mangaId: String(MANGA_ID),
      chapterId: String(CHAPTER_ID),
      pageIndex: 0,
      staleUrl: 'https://img.comick.dev/a.jpg',
    });
    expect(locator.ok ? null : locator.error.code).toBe('extensions.install.held');
    // detail refresh: runs (instead of silently skipping) and maps to the refusal
    expect(canRefreshMangaDetail(MANGA_ID)).toBe(true);
    expect(getRefusalForMangaId(MANGA_ID)?.code).toBe('extensions.install.held');
    expect(getRefusalForChapterId(CHAPTER_ID)?.code).toBe('extensions.install.held');
    // download start
    await expect(loadDownloadChapter(db, CHAPTER_ID)).rejects.toMatchObject(held);

    expect(networkCalls()).toBe(0);
  });

  it('stored chapters stay readable: stored pages need no provider and reach no refusal', async () => {
    const networkCalls = networkSpies();
    const { db } = await setup();
    await registerInstalledRecipeProviders(db, await listInstalledExtensions(db));
    stored.chapter = {
      id: CHAPTER_ID,
      mangaId: MANGA_ID,
      providerId: 'comick-recipe',
      pages: [{ index: 0, url: 'local://page-0' }],
    };
    await expect(ensureProviderChapterPages(db, CHAPTER_ID)).resolves.toBeUndefined();
    const readable = await readDownloadChapter(db, CHAPTER_ID);
    expect(readable?.chapter).toBe(stored.chapter);
    expect(networkCalls()).toBe(0);
  });

  it('keep restores calls: the binding returns and no refusal remains', async () => {
    const { db } = await setup();
    expect((await declineUnverifiedProvider(db, 'comick-recipe')).ok).toBe(true);
    const installed = await listInstalledExtensions(db);
    await registerInstalledRecipeProviders(db, installed);
    expect(getProviderRefusal('comick-recipe')).toBeNull();
    expect(await currentProviderRefusal(db, 'comick-recipe')).toBeNull();
    expect(getProviderBinding('comick-recipe')).not.toBeNull();
    expect(resolveInstalledProviderFrom(installed, 'comick-recipe')).not.toBeNull();
    await expect(resolveInstalledProvider(db, 'comick-recipe')).resolves.not.toBeNull();
    expect(getRefusalForChapterId(CHAPTER_ID)).toBeNull();
  });

  it('hold again after keep refuses again; the bundled provider is untouched throughout', async () => {
    const { db } = await setup();
    await declineUnverifiedProvider(db, 'comick-recipe');
    expect((await holdUnverifiedProvider(db, 'comick-recipe')).ok).toBe(true);
    const installed = await listInstalledExtensions(db);
    await registerInstalledRecipeProviders(db, installed);
    expect(getProviderRefusal('comick-recipe')).toMatchObject({
      code: 'extensions.install.held',
      details: { heldBy: 'explicit' },
    });
    expect(getProviderBinding('comick-recipe')).toBeNull();
    expect(getProviderRefusal('mangadex')).toBeNull();
    expect(resolveInstalledProviderFrom(installed, 'mangadex')).not.toBeNull();
  });

  it('a revocation recorded after the last sync still refuses at job start, even for a kept row', async () => {
    const { db, recipeRow } = await setup();
    await declineUnverifiedProvider(db, 'comick-recipe');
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
    await expect(resolveInstalledProvider(db, 'comick-recipe')).rejects.toMatchObject({
      code: 'extensions.install.revoked',
    });

    await registerInstalledRecipeProviders(db, await listInstalledExtensions(db));
    expect(getProviderRefusal('comick-recipe')?.code).toBe('extensions.install.revoked');
    expect(getProviderBinding('comick-recipe')).toBeNull();
  });

  it('a source paused in the catalogue refuses new calls, keeps stored chapters and can resume', async () => {
    const networkCalls = networkSpies();
    const { db, recipeRow } = await setup();
    await upsertInstalledExtension(db, {
      ...recipeRow,
      manifest: {
        ...recipeRow.manifest,
        signature: 'signature',
        source: { ...recipeRow.manifest.source, publisher: 'family' },
      },
    });
    const publish = await cataloguePublisher(db);
    const register = async () =>
      registerInstalledRecipeProviders(db, await listInstalledExtensions(db));
    await register();
    expect(getProviderBinding('comick-recipe')).not.toBeNull();

    await publish(1, { status: 'paused' });
    const paused = { code: 'extensions.source.paused' };
    // Before anything is registered again.
    await expect(resolveInstalledProvider(db, 'comick-recipe')).rejects.toMatchObject(paused);
    await register();
    expect(getProviderBinding('comick-recipe')).toBeNull();
    expect(getRefusalForChapterId(CHAPTER_ID)).toMatchObject(paused);
    stored.chapter = {
      id: CHAPTER_ID,
      mangaId: MANGA_ID,
      providerId: 'comick-recipe',
      pages: [{ index: 0, url: 'local://page-0' }],
    };
    await expect(ensureProviderChapterPages(db, CHAPTER_ID)).resolves.toBeUndefined();
    expect((await readDownloadChapter(db, CHAPTER_ID))?.chapter).toBe(stored.chapter);
    expect(networkCalls()).toBe(0);

    await publish(2, { status: 'available' });
    await register();
    expect(getProviderBinding('comick-recipe')).not.toBeNull();
    await expect(resolveInstalledProvider(db, 'comick-recipe')).resolves.not.toBeNull();
  });

  it('on web, an expired catalogue is not reported as a desktop-only source', async () => {
    const { db, recipeRow } = await setup();
    await upsertInstalledExtension(db, {
      ...recipeRow,
      manifest: {
        ...recipeRow.manifest,
        signature: 'signature',
        source: { ...recipeRow.manifest.source, publisher: 'family' },
      },
    });
    delete (globalThis as { mangaversePlatform?: unknown }).mangaversePlatform;
    const publish = await cataloguePublisher(db);
    const expiresAt = '2030-01-01T00:00:00Z';
    const refusal = async () => {
      await registerInstalledRecipeProviders(db, await listInstalledExtensions(db));
      return getProviderRefusal('comick-recipe')?.code;
    };
    const webReleases = [{ recipeDigest: recipeRow.checksum }];
    await publish(1, { webReleases }, { expiresAt });
    expect(await refusal()).toBe('extensions.recipe.desktop_only');
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(expiresAt));
    expect(await refusal()).toBe('extensions.source.catalog_expired');
  });
});
