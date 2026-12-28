import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppError, err, ok } from '@app/shared';

const mocks = vi.hoisted(() => ({
  resolveInstalledProvider: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getProviderBinding: vi.fn<(...args: never[]) => unknown>(),
  getBindingForChapterId: vi.fn<(...args: never[]) => unknown>(),
  listProviderBindings: vi.fn<() => unknown[]>(() => []),
  readInstalledExtensions: vi.fn<() => Promise<unknown>>(async () => []),
  loadProviderSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  applyExplicitContentGate: vi.fn<(...args: never[]) => unknown>(),
  recordProviderFailure: vi.fn<(...args: never[]) => Promise<void>>(),
  markProviderReachable: vi.fn<(providerId: string) => void>(),
  persistMangaDetailToDb: vi.fn<(...args: never[]) => Promise<void>>(),
  persistChapterPagesToDb: vi.fn<(...args: never[]) => Promise<void>>(),
  shouldRefreshMangaDetail: vi.fn<(...args: never[]) => boolean>(),
  fetchMangaDetail: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getChapter: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getLibraryEntryForManga: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getMangaIdentity: vi.fn<(...args: never[]) => Promise<unknown>>(),
  refreshLibraryUnreadCount: vi.fn<(...args: never[]) => Promise<unknown>>(),
  upsertChaptersBatch: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('../../lib/provider-registry.js', () => ({
  currentProviderRefusal: async () => null,
  resolveInstalledProvider: mocks.resolveInstalledProvider,
  getProviderBinding: mocks.getProviderBinding,
  getBindingForChapterId: mocks.getBindingForChapterId,
  listProviderBindings: mocks.listProviderBindings,
  readInstalledExtensions: mocks.readInstalledExtensions,
  canRunRecipeOnThisRuntime: () => true,
}));

vi.mock('@app/extensions', () => ({
  loadProviderSettings: mocks.loadProviderSettings,
  applyExplicitContentGate: mocks.applyExplicitContentGate,
  recordProviderFailure: mocks.recordProviderFailure,
}));

vi.mock('../../lib/manga-detail-persist.js', () => ({
  persistMangaDetailToDb: mocks.persistMangaDetailToDb,
  persistChapterPagesToDb: mocks.persistChapterPagesToDb,
  shouldRefreshMangaDetail: mocks.shouldRefreshMangaDetail,
}));

vi.mock('../../lib/provider-reachability.js', () => ({
  markProviderReachable: mocks.markProviderReachable,
}));

vi.mock('@app/db/browser', () => ({
  getChapter: mocks.getChapter,
  getLibraryEntryForManga: mocks.getLibraryEntryForManga,
  getMangaIdentity: mocks.getMangaIdentity,
  refreshLibraryUnreadCount: mocks.refreshLibraryUnreadCount,
  upsertChaptersBatch: mocks.upsertChaptersBatch,
}));

vi.mock('@/features/library/fetch-manga-detail.js', () => ({
  fetchMangaDetail: mocks.fetchMangaDetail,
}));

import {
  ensureProviderChapterPages,
  ensureProviderChaptersForMapping,
  fetchProviderMangaDetail,
  fetchProviderRelatedTitles,
  fetchProviderSearchIdentities,
  hydrateProviderChaptersForMapping,
} from '../provider-query-options.js';
import type { MangaProviderMapping } from '@app/shared';
import {
  toMangaId,
  toChapterId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
} from '@app/shared';

const db = { id: 'fake-db' } as never;
const MANGA_ID = toMangaId('app-fake-1');
const MAPPING: MangaProviderMapping = {
  id: toProviderMappingId('map-1'),
  providerId: toProviderId('fake'),
  providerMangaId: toProviderMangaId('remote-1'),
};

function makeProvider(overrides: Record<string, unknown> = {}) {
  return {
    manifest: {
      id: 'fake',
      name: 'Fake',
      capabilities: {
        'discovery.search': true,
        'metadata.chapters': true,
        'metadata.recommendations': true,
        'metadata.relatedTitles': true,
      },
    },
    search: vi.fn<() => Promise<unknown>>(async () => ({ items: [{ id: 's1' }, { id: 's2' }] })),
    getDetails: vi.fn<() => Promise<unknown>>(async () => ({ title: 'Remote Title' })),
    getChapters: vi.fn<() => Promise<unknown>>(async () => [{ providerChapterId: 'pch-1' }]),
    getPages: vi.fn<() => Promise<unknown>>(async () => [{ index: 0 }]),
    getRecommendations: vi.fn<() => Promise<unknown>>(async () => ({ items: [{ id: 'r1' }] })),
    getRelatedTitles: vi.fn<() => Promise<unknown>>(async () => ({ items: [{ id: 'r2' }] })),
    ...overrides,
  };
}

function makeBinding(overrides: Record<string, unknown> = {}) {
  return {
    providerId: 'fake',
    parseAppMangaId: vi.fn<(mangaId: string) => unknown>((mangaId: string) =>
      mangaId === 'app-fake-1' ? 'remote-1' : null,
    ),
    parseAppChapterId: vi.fn<(chapterId: string) => unknown>((chapterId: string) =>
      chapterId === 'app-ch-1' ? 'pch-1' : null,
    ),
    toSearchIdentities: vi.fn<(items: readonly { id: string }[]) => unknown>(
      (items: readonly { id: string }[]) => items.map((item) => ({ id: item.id })),
    ),
    toMangaDetailData: vi.fn<
      (providerMangaId: string, details: unknown, chapters: unknown) => unknown
    >((providerMangaId: string, details: unknown, chapters: unknown) => ({
      remoteId: providerMangaId,
      details,
      chapters,
    })),
    toChapter: vi.fn<(_providerMangaId: string, chapter: unknown) => unknown>(
      (_providerMangaId: string, chapter: unknown) => chapter,
    ),
    toChapterPages: vi.fn<(_providerChapterId: string, pages: unknown) => unknown>(
      (_providerChapterId: string, pages: unknown) => pages,
    ),
    ...overrides,
  };
}

type Provider = ReturnType<typeof makeProvider>;
type Binding = ReturnType<typeof makeBinding>;

let provider: Provider;
let binding: Binding;

beforeEach(() => {
  provider = makeProvider();
  binding = makeBinding();
  mocks.resolveInstalledProvider.mockReset().mockResolvedValue(provider);
  mocks.getProviderBinding.mockReset().mockReturnValue(binding);
  mocks.getBindingForChapterId.mockReset().mockReturnValue(binding);
  mocks.loadProviderSettings.mockReset().mockResolvedValue({ lang: 'en' });
  mocks.applyExplicitContentGate
    .mockReset()
    .mockImplementation((settings: unknown, explicit: unknown) => ({
      ...(settings as Record<string, unknown>),
      gatedWith: explicit,
    }));
  mocks.recordProviderFailure.mockReset().mockResolvedValue(undefined);
  mocks.markProviderReachable.mockReset();
  mocks.persistMangaDetailToDb.mockReset().mockResolvedValue(undefined);
  mocks.persistChapterPagesToDb.mockReset().mockResolvedValue(undefined);
  mocks.shouldRefreshMangaDetail.mockReset().mockReturnValue(true);
  mocks.fetchMangaDetail.mockReset();
  mocks.getChapter.mockReset();
  mocks.getLibraryEntryForManga.mockReset().mockResolvedValue(undefined);
  mocks.getMangaIdentity.mockReset().mockResolvedValue(undefined);
  mocks.refreshLibraryUnreadCount.mockReset().mockResolvedValue(undefined);
  mocks.upsertChaptersBatch.mockReset().mockResolvedValue(ok([]));
});

describe('fetchProviderSearchIdentities', () => {
  it('Given a blank query, Then it returns empty without resolving a provider', async () => {
    await expect(fetchProviderSearchIdentities(db, 'fake', '   ')).resolves.toEqual([]);
    expect(mocks.resolveInstalledProvider).not.toHaveBeenCalled();
  });

  it('Given the provider cannot be resolved, Then it returns empty', async () => {
    mocks.resolveInstalledProvider.mockResolvedValue(null);
    await expect(fetchProviderSearchIdentities(db, 'fake', 'naruto')).resolves.toEqual([]);
  });

  it('Given no binding for the provider, Then it returns empty', async () => {
    mocks.getProviderBinding.mockReturnValue(null);
    await expect(fetchProviderSearchIdentities(db, 'fake', 'naruto')).resolves.toEqual([]);
  });

  it('Given a provider without search, Then it returns empty', async () => {
    provider = makeProvider({ search: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    await expect(fetchProviderSearchIdentities(db, 'fake', 'naruto')).resolves.toEqual([]);
  });

  it('searches trimmed at the app limit with the gated settings and marks reachable', async () => {
    const signal = new AbortController().signal;
    const result = await fetchProviderSearchIdentities(db, 'fake', '  naruto ', signal, true);

    expect(provider.search).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'fake',
        signal,
        settings: expect.objectContaining({ lang: 'en', gatedWith: true }),
      }),
      { query: 'naruto', limit: 24 },
    );
    expect(mocks.markProviderReachable).toHaveBeenCalledWith('fake');
    expect(binding.toSearchIdentities).toHaveBeenCalledWith([{ id: 's1' }, { id: 's2' }]);
    expect(result).toEqual([{ id: 's1' }, { id: 's2' }]);
  });

  it('without a signal the context carries no signal key', async () => {
    await fetchProviderSearchIdentities(db, 'fake', 'naruto');
    const ctx = (provider.search as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(ctx).not.toHaveProperty('signal');
    expect(ctx.settings).toMatchObject({ gatedWith: false });
  });

  it('a search failure is recorded and normalized for the UI', async () => {
    const failure = new Error('upstream exploded');
    provider.search = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(fetchProviderSearchIdentities(db, 'fake', 'naruto')).rejects.toThrow(
      'An unexpected error occurred.',
    );
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'search',
      error: failure,
    });
  });

  it('an aborted search failure records the signal and rethrows the original error', async () => {
    const controller = new AbortController();
    controller.abort();
    const failure = new Error('aborted boom');
    provider.search = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(
      fetchProviderSearchIdentities(db, 'fake', 'naruto', controller.signal),
    ).rejects.toThrow('aborted boom');
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'search',
      error: failure,
      signal: controller.signal,
    });
  });
});

describe('fetchProviderMangaDetail', () => {
  it('Given an app manga id the binding cannot parse, Then it returns null without resolving', async () => {
    await expect(
      fetchProviderMangaDetail(db, binding as never, toMangaId('other-1'), null),
    ).resolves.toBeNull();
    expect(mocks.resolveInstalledProvider).not.toHaveBeenCalled();
  });

  it('Given the provider cannot be resolved, Then it returns null', async () => {
    mocks.resolveInstalledProvider.mockResolvedValue(null);
    await expect(
      fetchProviderMangaDetail(db, binding as never, MANGA_ID, null),
    ).resolves.toBeNull();
  });

  it('Given a provider without details support, Then it returns null', async () => {
    provider = makeProvider({ getDetails: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    await expect(
      fetchProviderMangaDetail(db, binding as never, MANGA_ID, null),
    ).resolves.toBeNull();
  });

  it('Given local data fresh enough to skip the refresh, Then no provider call happens', async () => {
    mocks.shouldRefreshMangaDetail.mockReturnValue(false);
    await expect(
      fetchProviderMangaDetail(db, binding as never, MANGA_ID, { manga: {} } as never),
    ).resolves.toBeNull();
    expect(provider.getDetails).not.toHaveBeenCalled();
  });

  it("Given a title with its own chapter language, Then only the chapter feed uses it, not the title's name", async () => {
    provider = makeProvider();
    Object.assign(provider.manifest, { languages: ['en', 'fr'] });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    const french = { kind: 'only', tags: ['fr'] };
    await fetchProviderMangaDetail(db, binding as never, MANGA_ID, {
      manga: { chapterSelection: french },
    } as never);

    expect(provider.getChapters).toHaveBeenCalledWith(
      expect.objectContaining({ contentSelection: french }),
      'remote-1',
    );
    expect(provider.getDetails).not.toHaveBeenCalledWith(
      expect.objectContaining({ contentSelection: french }),
      'remote-1',
    );
  });

  it('fetches details and chapters, persists the remote detail and returns the refreshed local read', async () => {
    const refreshed = { manga: { id: 'local' } };
    mocks.fetchMangaDetail.mockResolvedValue(refreshed);

    const result = await fetchProviderMangaDetail(db, binding as never, MANGA_ID, null);

    expect(provider.getDetails).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'fake' }),
      'remote-1',
    );
    expect(provider.getChapters).toHaveBeenCalledTimes(1);
    expect(binding.toMangaDetailData).toHaveBeenCalledWith('remote-1', { title: 'Remote Title' }, [
      { providerChapterId: 'pch-1' },
    ]);
    expect(mocks.persistMangaDetailToDb).toHaveBeenCalledWith(db, {
      remoteId: 'remote-1',
      details: { title: 'Remote Title' },
      chapters: [{ providerChapterId: 'pch-1' }],
    });
    expect(mocks.fetchMangaDetail).toHaveBeenCalledWith(db, MANGA_ID);
    expect(result).toBe(refreshed);
    expect(mocks.markProviderReachable).toHaveBeenCalledWith('fake');
  });

  it('returns the remote detail when the post-persist read comes back empty', async () => {
    mocks.fetchMangaDetail.mockResolvedValue(null);
    provider = makeProvider({ getChapters: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    const result = await fetchProviderMangaDetail(db, binding as never, MANGA_ID, null);

    expect(binding.toMangaDetailData).toHaveBeenCalledWith(
      'remote-1',
      { title: 'Remote Title' },
      [],
    );
    expect(result).toEqual({
      remoteId: 'remote-1',
      details: { title: 'Remote Title' },
      chapters: [],
    });
  });

  it('a details failure is recorded with its operation and normalized', async () => {
    const failure = new Error('details exploded');
    provider.getDetails = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    const signal = new AbortController().signal;

    await expect(
      fetchProviderMangaDetail(db, binding as never, MANGA_ID, null, signal),
    ).rejects.toThrow('An unexpected error occurred.');
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'details',
      error: failure,
      signal,
    });
    expect(mocks.persistMangaDetailToDb).not.toHaveBeenCalled();
  });

  it('a chapters failure is recorded and keeps the fetched details from persisting', async () => {
    const failure = new Error('chapters exploded');
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(fetchProviderMangaDetail(db, binding as never, MANGA_ID, null)).rejects.toThrow(
      'An unexpected error occurred.',
    );
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'chapters',
      error: failure,
    });
    expect(provider.getDetails).toHaveBeenCalledTimes(1);
    expect(mocks.persistMangaDetailToDb).not.toHaveBeenCalled();
  });
  it('runs getDetails and getChapters in parallel before either settles', async () => {
    let releaseDetails!: (value: unknown) => void;
    let releaseChapters!: (value: unknown) => void;
    let detailsStarted = false;
    let chaptersStarted = false;

    provider = makeProvider({
      getDetails: vi.fn<() => Promise<unknown>>(
        () =>
          new Promise((resolve) => {
            detailsStarted = true;
            releaseDetails = resolve;
          }),
      ),
      getChapters: vi.fn<() => Promise<unknown>>(
        () =>
          new Promise((resolve) => {
            chaptersStarted = true;
            releaseChapters = resolve;
          }),
      ),
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    mocks.fetchMangaDetail.mockResolvedValue({ manga: { id: 'parallel' } });

    const pending = fetchProviderMangaDetail(db, binding as never, MANGA_ID, null);
    await vi.waitFor(() => {
      expect(detailsStarted).toBe(true);
      expect(chaptersStarted).toBe(true);
    });

    releaseDetails({ title: 'Parallel Title' });
    releaseChapters([{ providerChapterId: 'pch-1' }]);
    await expect(pending).resolves.toEqual({ manga: { id: 'parallel' } });
  });

  it('a rate-limited chapters failure keeps the details for the next retry', async () => {
    const rateLimited = createAppError({
      code: 'platform.gateway-refused',
      message: 'MangaDex is limiting requests. Try again in 30s.',
      details: {
        status: 429,
        gatewayError: 'rate_limited',
        source: 'upstream_mangadex',
        scope: 'endpoint_parked',
        retryAfterMs: 30_000,
        retryAfterSeconds: 30,
      },
    });
    provider = makeProvider({
      getChapters: vi
        .fn<() => Promise<unknown>>()
        .mockRejectedValueOnce(rateLimited)
        .mockResolvedValueOnce([{ providerChapterId: 'pch-1' }]),
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(fetchProviderMangaDetail(db, binding as never, MANGA_ID, null)).rejects.toThrow(
      'MangaDex is limiting requests. Try again in 30s.',
    );
    expect(provider.getDetails).toHaveBeenCalledTimes(1);

    await expect(
      fetchProviderMangaDetail(db, binding as never, MANGA_ID, null),
    ).resolves.toBeDefined();
    // The metadata succeeded on the first attempt; only the feed was retried.
    expect(provider.getDetails).toHaveBeenCalledTimes(1);
    expect(provider.getChapters).toHaveBeenCalledTimes(2);
  });
});

describe('fetchProviderRelatedTitles gaps', () => {
  it('Given no binding, Then it returns empty without resolving a provider', async () => {
    mocks.getProviderBinding.mockReturnValue(null);
    await expect(fetchProviderRelatedTitles(db, MAPPING, 'relatedTitles')).resolves.toEqual([]);
    expect(mocks.resolveInstalledProvider).not.toHaveBeenCalled();
  });

  it('Given the capability declared but the method missing, Then it returns empty', async () => {
    provider = makeProvider({ getRelatedTitles: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    await expect(fetchProviderRelatedTitles(db, MAPPING, 'relatedTitles')).resolves.toEqual([]);
  });

  it('Given an aborted signal, Then the original provider error is rethrown', async () => {
    const controller = new AbortController();
    controller.abort();
    provider.getRecommendations = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('aborted boom');
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(
      fetchProviderRelatedTitles(db, MAPPING, 'recommendations', controller.signal),
    ).rejects.toThrow('aborted boom');
  });
});

describe('ensureProviderChaptersForMapping gaps', () => {
  it('Given no binding, Then zero chapters are written', async () => {
    mocks.getProviderBinding.mockReturnValue(null);
    await expect(ensureProviderChaptersForMapping(db, MANGA_ID, MAPPING)).resolves.toBe(0);
    expect(mocks.resolveInstalledProvider).not.toHaveBeenCalled();
  });

  it('Given no resolved provider, Then zero chapters are written', async () => {
    mocks.resolveInstalledProvider.mockResolvedValue(null);
    await expect(ensureProviderChaptersForMapping(db, MANGA_ID, MAPPING)).resolves.toBe(0);
  });

  it('Given a provider without getChapters, Then zero chapters are written', async () => {
    provider = makeProvider({ getChapters: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    await expect(ensureProviderChaptersForMapping(db, MANGA_ID, MAPPING)).resolves.toBe(0);
  });

  it('writes each mapped chapter with its optional fields only when present', async () => {
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => [
      { providerChapterId: 'pch-1' },
      { providerChapterId: 'pch-2' },
    ]);
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    binding.toChapter = vi
      .fn<(_providerMangaId: string, _chapter: unknown) => unknown>()
      .mockReturnValueOnce({
        id: 'ch-1',
        title: 'One',
        index: 1,
        providerChapterId: 'pch-1',
        volume: 2,
        publishedAt: '2026-01-01',
      })
      .mockReturnValueOnce({ id: 'ch-2', title: 'Two', index: 2 });

    await expect(ensureProviderChaptersForMapping(db, MANGA_ID, MAPPING)).resolves.toBe(2);

    expect(mocks.upsertChaptersBatch).toHaveBeenCalledTimes(1);
    expect(mocks.upsertChaptersBatch).toHaveBeenCalledWith(db, [
      {
        chapterId: 'ch-1',
        mangaId: MANGA_ID,
        providerMappingId: MAPPING.id,
        providerId: 'fake',
        providerChapterId: 'pch-1',
        title: 'One',
        index: 1,
        volume: 2,
        publishedAt: '2026-01-01',
      },
      {
        chapterId: 'ch-2',
        mangaId: MANGA_ID,
        providerMappingId: MAPPING.id,
        providerId: 'fake',
        title: 'Two',
        index: 2,
      },
    ]);
    const batch = (mocks.upsertChaptersBatch.mock.calls[0]?.[1] ?? []) as readonly Record<
      string,
      unknown
    >[];
    const second = batch[1] ?? {};
    expect(second).not.toHaveProperty('providerChapterId');
    expect(second).not.toHaveProperty('volume');
    expect(second).not.toHaveProperty('publishedAt');
    expect(mocks.markProviderReachable).toHaveBeenCalledWith('fake');
  });

  it('a failed chapter write surfaces as a normalized provider failure', async () => {
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => [
      { providerChapterId: 'pch-1' },
    ]);
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    binding.toChapter = vi.fn<() => unknown>(() => ({ id: 'ch-1', title: 'One', index: 1 }));
    mocks.upsertChaptersBatch.mockResolvedValue(
      err({ code: 'db.write', message: 'write exploded' }),
    );

    await expect(ensureProviderChaptersForMapping(db, MANGA_ID, MAPPING)).rejects.toThrow(
      'An unexpected error occurred.',
    );
    expect(mocks.recordProviderFailure).not.toHaveBeenCalled();
  });

  it('an aborted chapters failure rethrows the original error', async () => {
    const controller = new AbortController();
    controller.abort();
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('aborted chapters');
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(
      ensureProviderChaptersForMapping(db, MANGA_ID, MAPPING, controller.signal),
    ).rejects.toThrow('aborted chapters');
  });
});

describe('hydrateProviderChaptersForMapping badge refresh', () => {
  function mangaWith(overrides: Record<string, unknown> = {}) {
    return {
      providerMappings: [MAPPING],
      defaultProviderMappingId: MAPPING.id,
      ...overrides,
    };
  }

  it('refreshes the unread count when the mapping is the entry active mapping', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue({ activeProviderMappingId: MAPPING.id });
    mocks.getMangaIdentity.mockResolvedValue(mangaWith());

    await expect(
      hydrateProviderChaptersForMapping(db, MANGA_ID, MAPPING),
    ).resolves.toBeGreaterThanOrEqual(0);
    expect(mocks.refreshLibraryUnreadCount).toHaveBeenCalledWith(db, MANGA_ID, MAPPING.id);
  });

  it('falls back to the preferred chapter source when no entry is active', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue({ activeProviderMappingId: undefined });
    mocks.getMangaIdentity.mockResolvedValue(
      mangaWith({ preferredChapterSourceId: MAPPING.id, defaultProviderMappingId: 'map-other' }),
    );

    await hydrateProviderChaptersForMapping(db, MANGA_ID, MAPPING);
    expect(mocks.refreshLibraryUnreadCount).toHaveBeenCalledWith(db, MANGA_ID, MAPPING.id);
  });

  it('a stale active id falls back to the default mapping', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue({ activeProviderMappingId: 'map-stale' });
    mocks.getMangaIdentity.mockResolvedValue(
      mangaWith({ preferredChapterSourceId: 'map-stale-2' }),
    );

    await hydrateProviderChaptersForMapping(db, MANGA_ID, MAPPING);
    expect(mocks.refreshLibraryUnreadCount).toHaveBeenCalledWith(db, MANGA_ID, MAPPING.id);
  });

  it('a stale active and default fall back to the first attached mapping', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue({ activeProviderMappingId: 'map-stale' });
    mocks.getMangaIdentity.mockResolvedValue(mangaWith({ defaultProviderMappingId: 'map-stale' }));

    await hydrateProviderChaptersForMapping(db, MANGA_ID, MAPPING);
    expect(mocks.refreshLibraryUnreadCount).toHaveBeenCalledWith(db, MANGA_ID, MAPPING.id);
  });

  it('does not refresh when another attached mapping is active', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue({ activeProviderMappingId: 'map-other' });
    mocks.getMangaIdentity.mockResolvedValue(
      mangaWith({
        providerMappings: [MAPPING, { ...MAPPING, id: toProviderMappingId('map-other') }],
      }),
    );

    await hydrateProviderChaptersForMapping(db, MANGA_ID, MAPPING);
    expect(mocks.refreshLibraryUnreadCount).not.toHaveBeenCalled();
  });

  it('does not refresh when the manga is unknown locally', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue(undefined);
    mocks.getMangaIdentity.mockResolvedValue(undefined);

    await hydrateProviderChaptersForMapping(db, MANGA_ID, MAPPING);
    expect(mocks.refreshLibraryUnreadCount).not.toHaveBeenCalled();
  });

  it('does not refresh when the signal aborted during hydration', async () => {
    const controller = new AbortController();
    controller.abort();
    mocks.getLibraryEntryForManga.mockResolvedValue({ activeProviderMappingId: MAPPING.id });
    mocks.getMangaIdentity.mockResolvedValue(mangaWith());

    await hydrateProviderChaptersForMapping(db, MANGA_ID, MAPPING, controller.signal);
    expect(mocks.refreshLibraryUnreadCount).not.toHaveBeenCalled();
  });
});

describe('ensureProviderChapterPages gaps', () => {
  const CHAPTER_ID = toChapterId('app-ch-1');

  it('Given the chapter row is gone, Then it returns without touching a provider', async () => {
    mocks.getChapter.mockResolvedValue(undefined);
    await expect(ensureProviderChapterPages(db, CHAPTER_ID)).resolves.toBeUndefined();
    expect(mocks.resolveInstalledProvider).not.toHaveBeenCalled();
  });

  it('Given a provider without getPages, Then it rejects as not available', async () => {
    provider = makeProvider({ getPages: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    mocks.getChapter.mockResolvedValue({ mangaId: MANGA_ID, pages: [] });

    await expect(ensureProviderChapterPages(db, CHAPTER_ID)).rejects.toThrow(
      'fake provider is not available to load this chapter',
    );
  });

  it('loads pages through the provider and persists the mapped pages', async () => {
    const chapter = { id: CHAPTER_ID, mangaId: MANGA_ID, pages: [] };
    mocks.getChapter.mockResolvedValue(chapter);
    provider.getPages = vi.fn<() => Promise<unknown>>(async () => [{ index: 0 }, { index: 1 }]);
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    const mappedPages = [{ index: 0 }, { index: 1 }];
    binding.toChapterPages = vi.fn<() => unknown>(() => mappedPages);

    await ensureProviderChapterPages(db, CHAPTER_ID);

    expect(provider.getPages).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'fake' }),
      'remote-1',
      'pch-1',
    );
    expect(binding.toChapterPages).toHaveBeenCalledWith('pch-1', [{ index: 0 }, { index: 1 }]);
    expect(mocks.persistChapterPagesToDb).toHaveBeenCalledWith(db, chapter, mappedPages);
    expect(mocks.markProviderReachable).toHaveBeenCalledWith('fake');
  });

  it('requests pages with chapter.providerChapterId when the app chapter id is keyed on a distinct releaseId (#942)', async () => {
    const releaseChapterId = toChapterId('rcp-asurascans-ch-272814');
    binding.parseAppChapterId = vi.fn<(chapterId: string) => unknown>((id: string) =>
      id === releaseChapterId ? '272814' : null,
    );
    const chapter = {
      id: releaseChapterId,
      mangaId: MANGA_ID,
      providerChapterId: '1',
      releaseId: '272814',
      pages: [],
    };
    mocks.getChapter.mockResolvedValue(chapter);
    provider.getPages = vi.fn<() => Promise<unknown>>(async () => [{ index: 0 }]);
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    const mappedPages = [{ index: 0 }];
    binding.toChapterPages = vi.fn<() => unknown>(() => mappedPages);

    await ensureProviderChapterPages(db, releaseChapterId);

    expect(provider.getPages).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'fake' }),
      'remote-1',
      '1',
    );
    expect(binding.toChapterPages).toHaveBeenCalledWith('272814', [{ index: 0 }]);
    expect(mocks.persistChapterPagesToDb).toHaveBeenCalledWith(db, chapter, mappedPages);
  });

  it('falls back to the parsed app chapter id when chapter.providerChapterId is blank', async () => {
    const chapter = {
      id: CHAPTER_ID,
      mangaId: MANGA_ID,
      providerChapterId: '   ',
      pages: [],
    };
    mocks.getChapter.mockResolvedValue(chapter);
    provider.getPages = vi.fn<() => Promise<unknown>>(async () => [{ index: 0 }]);
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await ensureProviderChapterPages(db, CHAPTER_ID);

    expect(provider.getPages).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'fake' }),
      'remote-1',
      'pch-1',
    );
  });

  it('Given a no-match content selection, pages of a stored chapter are still fetched', async () => {
    const chapter = { id: CHAPTER_ID, mangaId: MANGA_ID, pages: [] };
    (provider.manifest as { languages?: readonly string[] }).languages = ['en'];
    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
    });
    mocks.getChapter.mockResolvedValue(chapter);
    provider.getPages = vi.fn<() => Promise<unknown>>(async () => [{ index: 0 }]);
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await ensureProviderChapterPages(db, CHAPTER_ID);

    expect(provider.getPages).toHaveBeenCalledWith(
      expect.objectContaining({
        contentSelectionResolution: expect.objectContaining({ noMatch: true }),
      }),
      'remote-1',
      'pch-1',
    );
  });

  it('a page load failure is recorded and normalized', async () => {
    const failure = new Error('pages exploded');
    provider.getPages = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    mocks.getChapter.mockResolvedValue({ mangaId: MANGA_ID, pages: [] });
    const signal = new AbortController().signal;

    await expect(ensureProviderChapterPages(db, CHAPTER_ID, signal)).rejects.toThrow(
      'An unexpected error occurred.',
    );
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'pages',
      error: failure,
      signal,
    });
    expect(mocks.persistChapterPagesToDb).not.toHaveBeenCalled();
  });
});
