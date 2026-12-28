// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderContract, ProviderPage } from '@app/extensions-sdk';
import type { PlatformAdapter } from '@app/platform';
import {
  err,
  ok,
  toChapterId,
  toChapterPageId,
  toProviderId,
  type AppResult,
  type ExtensionInstallMetadata,
} from '@app/shared';
import {
  createMangaIdentityWithInitialMapping,
  getChapter,
  getChapterPageLocator,
  listCacheEntriesForManga,
  upsertChapterWithPages,
} from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import {
  configureByteFetchScheduler,
  createPageLocatorRefreshSession,
  resetByteFetchScheduler,
  resolvePageObjectUrlOutcome,
} from '@app/cache/core';

import type * as ProviderRegistryModule from '../../lib/provider-registry.js';
import type * as ExtensionsModule from '@app/extensions';
import type { ProviderAppBinding } from '../../lib/provider-registry.js';

const controls = vi.hoisted(() => ({
  binding: null as unknown as ProviderAppBinding,
  provider: null as unknown as ProviderContract,
  installed: [] as ExtensionInstallMetadata[],
  getPages: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  recordProviderFailure: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  markProviderReachable: vi.fn<(providerId: string) => void>(),
}));

vi.mock('../../lib/provider-registry.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderRegistryModule>();
  return {
    ...actual,
    getBindingForChapterId: () => controls.binding,
    getProviderBinding: () => controls.binding,
    resolveInstalledProvider: async () => controls.provider,
    readInstalledExtensions: async () => controls.installed,
    canRunRecipeOnThisRuntime: () => true,
    listProviderBindings: () => [],
  };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return {
    ...actual,
    loadProviderSettings: async () => ({}),
    applyExplicitContentGate: <T>(value: T): T => value,
    recordProviderFailure: controls.recordProviderFailure,
  };
});

vi.mock('../../lib/provider-reachability.js', () => ({
  markProviderReachable: controls.markProviderReachable,
}));

import { refreshProviderChapterPageLocator } from '../provider-query-options.js';

const PROVIDER_ID = 'fake-prov';
const OLD_URL = 'https://old.example/0.jpg';
const NEW_URL = 'https://new.example/0.jpg';
const EXPIRED = new Date(Date.now() - 60_000).toISOString();
const FRESH = new Date(Date.now() + 600_000).toISOString();
const PAGE_ID = toChapterPageId('stable-release-1-0');
const CHAPTER_ID = toChapterId('chapter-locator-1');

function jpegBytes(): ArrayBuffer {
  return new Uint8Array([0xff, 0xd8, 0xff]).buffer;
}

function makeAdapter(
  result: () => AppResult<{ data: ArrayBuffer; mimeType: string }> = () =>
    ok({ data: jpegBytes(), mimeType: 'image/jpeg' }),
) {
  const blobs = new Map<string, { data: ArrayBuffer; mimeType: string }>();
  const fetchUrls: string[] = [];
  const fetchBytes = vi.fn<(url: string) => Promise<unknown>>(async (url) => {
    fetchUrls.push(url);
    return result();
  });
  const adapter = {
    blobStorage: {
      put: async (key: string, data: ArrayBuffer, mimeType: string) => {
        blobs.set(key, { data, mimeType });
        return ok(undefined);
      },
      get: async (key: string) => ok(blobs.get(key)),
      delete: async (key: string) => {
        blobs.delete(key);
        return ok(undefined);
      },
      listKeys: async () => ok([...blobs.keys()]),
      createObjectUrl: async () => ok('blob:page'),
      revokeObjectUrl: async () => ok(undefined),
    },
    network: { fetchBytes },
    providerNetwork: {},
  } as unknown as PlatformAdapter;
  return { adapter, fetchUrls, fetchBytes };
}

function installedEntry(checksum = 'digest-1'): ExtensionInstallMetadata {
  return {
    id: toProviderId(PROVIDER_ID) as never,
    manifest: {
      id: toProviderId(PROVIDER_ID),
      name: 'Fake provider',
      version: '1.0.0',
      source: { url: 'https://example.com' },
      compatibility: { platforms: ['web', 'desktop'] },
      capabilities: { 'metadata.pages': true },
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      checksum,
    },
    sourceUrl: 'https://example.com',
    checksum,
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  };
}

async function seed(expiresAt = EXPIRED) {
  const { db } = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Locator refresh',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId(PROVIDER_ID),
    providerMangaId: 'remote-manga-1',
  });
  if (!created.ok) throw new Error(created.error.message);
  const mapped = await upsertChapterWithPages(db, {
    chapterId: CHAPTER_ID,
    mangaId: created.value.mangaId,
    providerMappingId: created.value.mappingId,
    providerId: PROVIDER_ID,
    providerChapterId: 'remote-chapter-1',
    releaseId: 'release-1',
    title: 'Chapter 1',
    index: 1,
    pages: [
      {
        id: PAGE_ID,
        index: 0,
        image: { url: OLD_URL, locatorExpiresAt: expiresAt, width: 800, height: 1200 },
      },
    ],
  });
  if (!mapped.ok) throw new Error(mapped.error.message);
  return { db, mangaId: created.value.mangaId };
}

function configure(mangaId: string, getPages: (...args: unknown[]) => Promise<unknown>) {
  controls.getPages.mockImplementation(getPages);
  controls.provider = {
    manifest: {
      id: toProviderId(PROVIDER_ID),
      name: 'Fake provider',
      version: '1.0.0',
      source: { url: 'https://example.com' },
      compatibility: { platforms: ['web', 'desktop'] },
      capabilities: { 'metadata.pages': true },
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    },
    getPages: controls.getPages,
  } as unknown as ProviderContract;
  controls.binding = {
    providerId: PROVIDER_ID,
    parseAppMangaId: () => 'remote-manga-1',
    parseAppChapterId: () => 'remote-chapter-1',
    toChapterPages: (_releaseId: string, pages: readonly ProviderPage[]) =>
      pages.map((page) => ({
        id: toChapterPageId(`stable-release-1-${page.index}`),
        index: page.index,
        image: {
          url: page.imageUrl,
          ...(page.referer !== undefined ? { referer: page.referer } : {}),
          ...(page.locatorExpiresAt !== undefined
            ? { locatorExpiresAt: page.locatorExpiresAt }
            : {}),
        },
      })),
  } as unknown as ProviderAppBinding;
  controls.installed = [installedEntry()];
  return mangaId;
}

function request(pageIndex = 0, staleUrl = OLD_URL) {
  return {
    providerId: PROVIDER_ID,
    mangaId: '',
    chapterId: CHAPTER_ID,
    pageIndex,
    staleUrl,
  };
}

describe('refreshProviderChapterPageLocator', () => {
  beforeEach(() => {
    resetByteFetchScheduler();
    configureByteFetchScheduler({ minSpacingMs: 0 });
    controls.getPages.mockReset();
    controls.recordProviderFailure.mockClear();
    controls.markProviderReachable.mockClear();
    controls.installed = [installedEntry()];
  });

  afterEach(() => {
    resetByteFetchScheduler();
  });

  it('Given a provider page with a referer, When the locator refresh re-resolves it, Then the refreshed referer is persisted and fetched', async () => {
    const { db, mangaId } = await seed();
    configure(mangaId, async () => [
      {
        index: 0,
        imageUrl: NEW_URL,
        referer: 'https://www.mangagoku.com/',
        locatorExpiresAt: FRESH,
      },
    ]);
    const adapter = makeAdapter();
    const seen: unknown[] = [];
    const originalFetch = adapter.adapter.network.fetchBytes.bind(adapter.adapter.network);
    adapter.adapter.network.fetchBytes = async (url, options) => {
      seen.push(options);
      return originalFetch(url, options);
    };
    const outcome = await resolvePageObjectUrlOutcome({
      db,
      adapter: adapter.adapter,
      providerId: PROVIDER_ID,
      mangaId,
      chapterId: CHAPTER_ID,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: createPageLocatorRefreshSession((input) =>
        refreshProviderChapterPageLocator(db, input),
      ),
    });

    expect(outcome).toMatchObject({ kind: 'resolved', result: { fromCache: false } });
    expect(seen).toEqual([
      { providerId: PROVIDER_ID, referer: 'https://www.mangagoku.com/', operation: 'page' },
    ]);
    expect(await getChapterPageLocator(db, CHAPTER_ID, 0)).toEqual({
      pageId: PAGE_ID,
      pageIndex: 0,
      url: NEW_URL,
      referer: 'https://www.mangagoku.com/',
      locatorExpiresAt: FRESH,
    });
  });

  it('Given an expired locator, Then cache refresh re-resolves through pages, updates the stable row and stores gated bytes', async () => {
    const { db, mangaId } = await seed();
    configure(mangaId, async () => [{ index: 0, imageUrl: NEW_URL, locatorExpiresAt: FRESH }]);
    const adapter = makeAdapter();
    const refresh = createPageLocatorRefreshSession((input) =>
      refreshProviderChapterPageLocator(db, input),
    );

    const outcome = await resolvePageObjectUrlOutcome({
      db,
      adapter: adapter.adapter,
      providerId: PROVIDER_ID,
      mangaId,
      chapterId: CHAPTER_ID,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: refresh,
    });

    expect(outcome).toMatchObject({ kind: 'resolved', result: { fromCache: false } });
    expect(controls.getPages).toHaveBeenCalledTimes(1);
    expect(controls.getPages).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: PROVIDER_ID }),
      'remote-manga-1',
      'remote-chapter-1',
    );
    expect(adapter.fetchUrls).toEqual([NEW_URL]);
    const locator = await getChapterPageLocator(db, CHAPTER_ID, 0);
    expect(locator).toEqual({
      pageId: PAGE_ID,
      pageIndex: 0,
      url: NEW_URL,
      locatorExpiresAt: FRESH,
    });
    const chapter = await getChapter(db, CHAPTER_ID);
    expect(chapter?.pages).toHaveLength(1);
    expect(chapter?.pages[0]?.image).toMatchObject({ width: 800, height: 1200 });
    const entries = await listCacheEntriesForManga(db, PROVIDER_ID, mangaId);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.sourceUrl).toBe(NEW_URL);

    // Cached bytes are served directly and never re-resolve.
    const cached = await resolvePageObjectUrlOutcome({
      db,
      adapter: adapter.adapter,
      providerId: PROVIDER_ID,
      mangaId,
      chapterId: CHAPTER_ID,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: refresh,
    });
    expect(cached).toMatchObject({ kind: 'resolved', result: { fromCache: true } });
    expect(controls.getPages).toHaveBeenCalledTimes(1);
    expect(adapter.fetchUrls).toEqual([NEW_URL]);
  });

  it('dedupes concurrent refreshes for a chapter to one pages operation', async () => {
    const { db, mangaId } = await seed();
    let release!: () => void;
    configure(
      mangaId,
      () =>
        new Promise((resolve) => {
          release = () => resolve([{ index: 0, imageUrl: NEW_URL, locatorExpiresAt: FRESH }]);
        }),
    );

    const first = refreshProviderChapterPageLocator(db, { ...request(), mangaId });
    const second = refreshProviderChapterPageLocator(db, { ...request(), mangaId });
    await vi.waitFor(() => expect(controls.getPages).toHaveBeenCalledTimes(1));
    release();

    await expect(first).resolves.toMatchObject({ ok: true, value: { url: NEW_URL } });
    await expect(second).resolves.toMatchObject({ ok: true, value: { url: NEW_URL } });
    expect(controls.getPages).toHaveBeenCalledTimes(1);
  });

  it('Given a generic HTTP 403 on the page bytes, Then the expired/unexpired locator never refreshes and surfaces one typed failure', async () => {
    const { db, mangaId } = await seed(FRESH);
    configure(mangaId, async () => {
      throw new Error('should not be called');
    });
    const adapter = makeAdapter(() => err({ code: 'network.http-status', message: 'HTTP 403.' }));

    const outcome = await resolvePageObjectUrlOutcome({
      db,
      adapter: adapter.adapter,
      providerId: PROVIDER_ID,
      mangaId,
      chapterId: CHAPTER_ID,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: createPageLocatorRefreshSession((input) =>
        refreshProviderChapterPageLocator(db, input),
      ),
    });

    expect(outcome).toMatchObject({ kind: 'failed', failure: { code: 'network' } });
    expect(controls.getPages).not.toHaveBeenCalled();
    expect(adapter.fetchBytes).toHaveBeenCalledTimes(1);
    expect(adapter.fetchUrls).toEqual([OLD_URL]);
  });

  it('Given an expired locator and a 403 from the pages operation, Then one typed refresh failure surfaces and retries do not loop', async () => {
    const { db, mangaId } = await seed();
    const accessDenied = err({ code: 'extensions.sdk.request.http_error', message: 'HTTP 403.' });
    configure(mangaId, async () => {
      throw accessDenied.ok ? new Error('unreachable') : accessDenied.error;
    });
    const adapter = makeAdapter();
    const refresh = createPageLocatorRefreshSession((input) =>
      refreshProviderChapterPageLocator(db, input),
    );

    const first = await resolvePageObjectUrlOutcome({
      db,
      adapter: adapter.adapter,
      providerId: PROVIDER_ID,
      mangaId,
      chapterId: CHAPTER_ID,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: refresh,
    });
    const second = await resolvePageObjectUrlOutcome({
      db,
      adapter: adapter.adapter,
      providerId: PROVIDER_ID,
      mangaId,
      chapterId: CHAPTER_ID,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: refresh,
    });

    expect(first).toMatchObject({ kind: 'failed', failure: { code: 'network' } });
    expect(second).toEqual(first);
    expect(controls.getPages).toHaveBeenCalledTimes(1);
    expect(adapter.fetchUrls).toEqual([]);
  });

  it('aborts before I/O when the provider is disabled and after I/O when its digest changes mid-refresh', async () => {
    const { db, mangaId } = await seed();
    configure(mangaId, async () => [{ index: 0, imageUrl: NEW_URL, locatorExpiresAt: FRESH }]);

    controls.installed = [];
    const disabled = await refreshProviderChapterPageLocator(db, { ...request(), mangaId });
    expect(disabled).toMatchObject({ ok: false, error: { code: 'page.locator.stale' } });
    expect(controls.getPages).not.toHaveBeenCalled();

    controls.installed = [installedEntry()];
    let release!: () => void;
    controls.getPages.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve([{ index: 0, imageUrl: NEW_URL, locatorExpiresAt: FRESH }]);
        }),
    );
    const pending = refreshProviderChapterPageLocator(db, { ...request(), mangaId });
    await vi.waitFor(() => expect(controls.getPages).toHaveBeenCalledTimes(1));
    controls.installed = [installedEntry('digest-2')];
    release();

    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { code: 'page.locator.stale' },
    });
    expect(await getChapterPageLocator(db, CHAPTER_ID, 0)).toEqual({
      pageId: PAGE_ID,
      pageIndex: 0,
      url: OLD_URL,
      locatorExpiresAt: EXPIRED,
    });
  });

  it('surfaces a shared provider budget refusal from the pages operation on a later stale refresh', async () => {
    const { db, mangaId } = await seed();
    let calls = 0;
    configure(mangaId, async () => {
      calls += 1;
      if (calls > 1) {
        throw err({ code: 'extensions.recipe.limit.budget', message: 'Provider budget exhausted.' })
          .error;
      }
      return [{ index: 0, imageUrl: NEW_URL, locatorExpiresAt: EXPIRED }];
    });
    // First resolve applies the first (still-expired) locator once; the next
    // stale read asks the pages operation again and receives the shared budget refusal.
    const first = await refreshProviderChapterPageLocator(db, { ...request(), mangaId });
    expect(first).toMatchObject({ ok: true, value: { url: NEW_URL } });
    const second = await refreshProviderChapterPageLocator(db, {
      ...request(),
      mangaId,
      staleUrl: NEW_URL,
    });
    expect(second).toMatchObject({
      ok: false,
      error: { code: 'extensions.recipe.limit.budget' },
    });
    expect(controls.getPages).toHaveBeenCalledTimes(2);
    expect(controls.recordProviderFailure).toHaveBeenCalled();
  });

  it('requests refreshed pages with chapter.providerChapterId when parseAppChapterId returns releaseId (#942)', async () => {
    const { db, mangaId } = await seed();
    configure(mangaId, async () => [{ index: 0, imageUrl: NEW_URL, locatorExpiresAt: FRESH }]);
    const toChapterPages = vi.fn<ProviderAppBinding['toChapterPages']>(
      controls.binding.toChapterPages,
    );
    controls.binding = {
      ...controls.binding,
      // Recipe identity bindings parse the app chapter id back to the stable releaseId,
      // not the upstream request id stored in chapter.providerChapterId.
      parseAppChapterId: () => 'release-1',
      toChapterPages,
    };

    const refreshed = await refreshProviderChapterPageLocator(db, { ...request(), mangaId });
    expect(refreshed).toMatchObject({ ok: true, value: { url: NEW_URL } });
    expect(controls.getPages).toHaveBeenCalledWith(
      expect.anything(),
      'remote-manga-1',
      'remote-chapter-1',
    );
    expect(toChapterPages).toHaveBeenCalledWith('release-1', [
      { index: 0, imageUrl: NEW_URL, locatorExpiresAt: FRESH },
    ]);
  });
});
