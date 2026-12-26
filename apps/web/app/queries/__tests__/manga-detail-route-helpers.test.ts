// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  addLibraryEntry,
  addProviderMapping,
  createMangaIdentityWithInitialMapping,
  getLibraryEntryForManga,
  getMangaIdentity,
  refreshLibraryUnreadCount,
  upsertChapterWithPages,
} from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import type { ProviderUiInfo } from '@app/extensions';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex/manifest';
import type { MangaDetailData } from '@/features/library';
import {
  toCategoryId,
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  getDefaultAppSettings,
  UserFacingError,
  type Chapter,
  type MangaId,
  type MangaIdentity,
  type MangaProviderMapping,
} from '@app/shared';
import { listChapterReadStatesForManga } from '@/data/manga-detail-repository';
import { libraryQueryKeys } from '@/features/library';
import { searchQueryKeys } from '@/features/search';
import {
  anyActionPending,
  buildMigrationHandoff,
  chapterHydrationQueryKey,
  chapterLanguageOptions,
  canHydrateChapters,
  canLoadRelated,
  categoriesChangeHandler,
  detailOrNull,
  detailSelectionFor,
  goBackOrLibrary,
  invalidateIdentityMergeCaches,
  invalidateMangaCaches,
  isDbReady,
  isPageError,
  isPageLoading,
  localChapterLanguagesFor,
  pickRelatedProps,
  queryErrorMessage,
  relatedQueryKey,
  runChapterAction,
  runCoverAction,
  runProviderAction,
  sourceLoadError,
  withProviderChapterLanguages,
} from '../manga-detail-route-helpers.js';

const MANGA_ID = toMangaId('manga-1');

const provider: ProviderUiInfo = {
  id: 'prov-b',
  name: 'Provider B',
  enabled: true,
  capabilities: { 'metadata.chapters': true },
  languages: ['en'],
};

function chapterFor(mapping: MangaProviderMapping, id: string, index: number): Chapter {
  return {
    id: toChapterId(id),
    mangaId: MANGA_ID,
    providerMappingId: mapping.id,
    title: id,
    index,
    pages: [],
  };
}

function detailFor(
  mappings: readonly MangaProviderMapping[],
  chapters: readonly Chapter[],
  libraryEntry: MangaDetailData['libraryEntry'],
): MangaDetailData {
  const manga: MangaIdentity = {
    id: MANGA_ID,
    canonicalTitle: 'Manga One',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: mappings,
    defaultProviderMappingId: mappings[0]!.id,
    merged: false,
  };
  return { manga, chapters, libraryEntry };
}

async function seedHarness() {
  const harness = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(harness.db, {
    canonicalTitle: 'Manga One',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-a'),
    providerMangaId: 'remote-a',
  });
  if (!created.ok) throw new Error(created.error.message);
  const mappingA: MangaProviderMapping = {
    id: created.value.mappingId,
    providerId: toProviderId('prov-a'),
    providerMangaId: 'remote-a',
  };
  const added = await addProviderMapping(harness.db, {
    mangaId: created.value.mangaId,
    providerId: toProviderId('prov-b'),
    providerMangaId: 'remote-b',
  });
  if (!added.ok) throw new Error(added.error.message);
  const mappingB: MangaProviderMapping = {
    id: added.value,
    providerId: toProviderId('prov-b'),
    providerMangaId: 'remote-b',
  };
  return { ...harness, mangaId: created.value.mangaId, mappingA, mappingB };
}

async function seedChapter(
  db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
  mangaId: MangaId,
  mapping: MangaProviderMapping,
  id: string,
  index: number,
): Promise<void> {
  const result = await upsertChapterWithPages(db, {
    chapterId: toChapterId(id),
    mangaId,
    providerMappingId: mapping.id,
    providerId: String(mapping.providerId),
    title: id,
    index,
    pages: [],
  });
  if (!result.ok) throw new Error(result.error.message);
}

describe('runProviderAction', () => {
  it('Given a library title, When selecting a mapping, Then it becomes active and the badge follows that mapping', async () => {
    const harness = await seedHarness();
    const { db, mangaId, mappingA, mappingB } = harness;
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    await seedChapter(db, mangaId, mappingA, 'c-a1', 1);
    await seedChapter(db, mangaId, mappingA, 'c-a2', 2);
    await refreshLibraryUnreadCount(db, mangaId, mappingA.id);

    const detail = detailFor(
      [mappingA, mappingB],
      [chapterFor(mappingA, 'c-a1', 1), chapterFor(mappingA, 'c-a2', 2)],
      await getLibraryEntryForManga(db, mangaId),
    );

    await runProviderAction(db, mangaId, detail, { type: 'select', mappingId: mappingB.id });

    const entry = await getLibraryEntryForManga(db, mangaId);
    expect(entry?.activeProviderMappingId).toBe(mappingB.id);
    expect(entry?.unreadCount).toBe(0);
    expect((await getMangaIdentity(db, mangaId))?.preferredChapterSourceId).toBeUndefined();
  });

  it('Given a title outside the library, When selecting a mapping, Then the preferred source is stored', async () => {
    const { db, mangaId, mappingA, mappingB } = await seedHarness();
    const detail = detailFor([mappingA, mappingB], [], undefined);

    await runProviderAction(db, mangaId, detail, { type: 'select', mappingId: mappingB.id });

    expect((await getMangaIdentity(db, mangaId))?.preferredChapterSourceId).toBe(mappingB.id);
  });

  it('Given a mapping, When setting it as default, Then the identity default changes', async () => {
    const { db, mangaId, mappingB } = await seedHarness();

    await runProviderAction(db, mangaId, undefined, { type: 'default', mappingId: mappingB.id });

    expect((await getMangaIdentity(db, mangaId))?.defaultProviderMappingId).toBe(mappingB.id);
  });

  it('Given a library title, When choosing a chapter source, Then it is preferred and active', async () => {
    const { db, mangaId, mappingA, mappingB } = await seedHarness();
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    const detail = detailFor([mappingA, mappingB], [], await getLibraryEntryForManga(db, mangaId));

    await runProviderAction(db, mangaId, detail, { type: 'preferred', mappingId: mappingB.id });

    const identity = await getMangaIdentity(db, mangaId);
    expect(identity?.preferredChapterSourceId).toBe(mappingB.id);
    expect((await getLibraryEntryForManga(db, mangaId))?.activeProviderMappingId).toBe(mappingB.id);
  });
});

describe('buildMigrationHandoff', () => {
  it('Given a title mapping, Then the canonical manga id travels as a batch id with its provider', () => {
    const mapping: MangaProviderMapping = {
      id: toProviderMappingId('mapping-a'),
      providerId: toProviderId('mangadex'),
      providerMangaId: 'remote-a',
    };

    expect(buildMigrationHandoff(MANGA_ID, String(mapping.providerId))).toEqual({
      ids: [String(MANGA_ID)],
      source: 'mangadex',
    });
  });
});

describe('chapter hydration helpers', () => {
  it('only hydrates a ready, enabled provider that lacks local chapters', () => {
    const mapping: MangaProviderMapping = {
      id: toProviderMappingId('mapping-b'),
      providerId: toProviderId('prov-b'),
      providerMangaId: 'remote-b',
    };
    expect(canHydrateChapters(provider, mapping, true, false)).toBe(true);
    expect(canHydrateChapters(provider, mapping, true, true)).toBe(false);
    expect(canHydrateChapters(provider, mapping, false, false)).toBe(false);
    expect(canHydrateChapters(undefined, mapping, true, false)).toBe(false);
    expect(canHydrateChapters({ ...provider, enabled: false }, mapping, true, false)).toBe(false);
    expect(canHydrateChapters(provider, undefined, true, false)).toBe(false);
  });

  it('keeps the hydration key outside the library invalidations it triggers', async () => {
    const { mappingA } = await seedHarness();
    expect(chapterHydrationQueryKey(MANGA_ID, mappingA, 'rev|app:all')[0]).not.toBe('library');
  });
});

const BOGUS_MAPPING: MangaProviderMapping = {
  id: toProviderMappingId('mapping-bogus'),
  providerId: toProviderId('prov-bogus'),
  providerMangaId: 'remote-bogus',
};

describe('route status gates', () => {
  it('db is ready only when the status is ready and a handle exists', async () => {
    const { db } = await seedHarness();
    expect(isDbReady(db, 'ready')).toBe(true);
    expect(isDbReady(db, 'loading')).toBe(false);
    expect(isDbReady(null, 'ready')).toBe(false);
    expect(isDbReady(null, 'error')).toBe(false);
  });

  it('page loading is the loading status or a pending query', () => {
    expect(isPageLoading('loading', false)).toBe(true);
    expect(isPageLoading('ready', true)).toBe(true);
    expect(isPageLoading('ready', false)).toBe(false);
    expect(isPageError('error', false)).toBe(true);
    expect(isPageError('ready', true)).toBe(true);
    expect(isPageError('ready', false)).toBe(false);
  });

  it('missing detail data normalizes to null', () => {
    const data = detailFor([BOGUS_MAPPING], [], undefined);
    expect(detailOrNull(data)).toBe(data);
    expect(detailOrNull(undefined)).toBeNull();
    expect(detailOrNull(null)).toBeNull();
  });

  it('anyActionPending is the OR of the mutation flags', () => {
    expect(anyActionPending([])).toBe(false);
    expect(anyActionPending([false, false])).toBe(false);
    expect(anyActionPending([false, true, false])).toBe(true);
  });
});

describe('cache invalidation helpers', () => {
  it('invalidateMangaCaches invalidates only the library root', () => {
    const invalidateQueries = vi.fn<(...args: never[]) => unknown>();
    invalidateMangaCaches({ invalidateQueries } as never);
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: libraryQueryKeys.all });
  });

  it('invalidateIdentityMergeCaches also refreshes duplicates and provider search', () => {
    const invalidateQueries = vi.fn<(...args: never[]) => unknown>();
    invalidateIdentityMergeCaches({ invalidateQueries } as never);
    expect(invalidateQueries).toHaveBeenCalledTimes(3);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: libraryQueryKeys.all });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: libraryQueryKeys.allDuplicates() });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: searchQueryKeys.all });
  });
});

describe('runProviderAction failures', () => {
  it('Given no db, When running any provider action, Then it throws before touching storage', async () => {
    const { mangaId, mappingB } = await seedHarness();
    await expect(
      runProviderAction(null, mangaId, undefined, { type: 'select', mappingId: mappingB.id }),
    ).rejects.toThrow('Local database is not ready.');
    await expect(
      runProviderAction(null, mangaId, undefined, { type: 'default', mappingId: mappingB.id }),
    ).rejects.toThrow('Local database is not ready.');
    await expect(
      runProviderAction(null, mangaId, undefined, { type: 'preferred', mappingId: mappingB.id }),
    ).rejects.toThrow('Local database is not ready.');
  });

  it('Given a library title, When selecting a mapping that does not exist, Then the db error surfaces', async () => {
    const { db, mangaId, mappingA } = await seedHarness();
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    const detail = detailFor([mappingA], [], await getLibraryEntryForManga(db, mangaId));

    await expect(
      runProviderAction(db, mangaId, detail, { type: 'select', mappingId: BOGUS_MAPPING.id }),
    ).rejects.toThrow('Provider mapping not found.');
    // The stored active mapping is untouched by the failed switch.
    expect((await getLibraryEntryForManga(db, mangaId))?.activeProviderMappingId).toBeUndefined();
  });

  it('Given a title outside the library, When selecting a bogus mapping, Then the preferred-source error surfaces', async () => {
    const { db, mangaId, mappingA } = await seedHarness();
    const detail = detailFor([mappingA], [], undefined);

    await expect(
      runProviderAction(db, mangaId, detail, { type: 'select', mappingId: BOGUS_MAPPING.id }),
    ).rejects.toThrow('Provider mapping does not exist for this manga.');
  });

  it('Given a bogus mapping as default, When setting the default, Then the db error surfaces', async () => {
    const { db, mangaId } = await seedHarness();

    await expect(
      runProviderAction(db, mangaId, undefined, { type: 'default', mappingId: BOGUS_MAPPING.id }),
    ).rejects.toThrow('Provider mapping does not exist for this manga.');
  });

  it('Given a bogus mapping as preferred source, When choosing it, Then nothing is stored', async () => {
    const { db, mangaId } = await seedHarness();

    await expect(
      runProviderAction(db, mangaId, undefined, {
        type: 'preferred',
        mappingId: BOGUS_MAPPING.id,
      }),
    ).rejects.toThrow('Provider mapping does not exist for this manga.');
    expect((await getMangaIdentity(db, mangaId))?.preferredChapterSourceId).toBeUndefined();
  });

  it('Given a library entry id that no longer exists, When choosing a source, Then the active-mapping failure surfaces after the preference lands', async () => {
    const { db, mangaId, mappingA, mappingB } = await seedHarness();
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    const stale = {
      ...(await getLibraryEntryForManga(db, mangaId))!,
      id: toLibraryEntryId('entry-gone'),
    };
    const detail = detailFor([mappingA, mappingB], [], stale);

    await expect(
      runProviderAction(db, mangaId, detail, { type: 'preferred', mappingId: mappingB.id }),
    ).rejects.toThrow('Library entry not found.');
    // The preferred source write happened first and is not rolled back by the helper.
    expect((await getMangaIdentity(db, mangaId))?.preferredChapterSourceId).toBe(mappingB.id);
  });

  it('Given a title outside the library, When choosing a preferred source, Then no active mapping is written', async () => {
    const { db, mangaId, mappingA, mappingB } = await seedHarness();
    const detail = detailFor([mappingA, mappingB], [], undefined);

    await runProviderAction(db, mangaId, detail, {
      type: 'preferred',
      mappingId: mappingB.id,
    });

    const identity = await getMangaIdentity(db, mangaId);
    expect(identity?.preferredChapterSourceId).toBe(mappingB.id);
    expect(identity?.defaultProviderMappingId).toBe(mappingA.id);
  });
});

describe('runCoverAction', () => {
  it('Given an http cover URL, When setting it, Then the identity carries the override', async () => {
    const { db, mangaId } = await seedHarness();

    await runCoverAction(db, mangaId, 'https://example.com/cover.jpg');

    expect((await getMangaIdentity(db, mangaId))?.userOverrides?.coverImageUrl).toBe(
      'https://example.com/cover.jpg',
    );
  });

  it('Given clearing the cover, When running with undefined, Then the override is removed', async () => {
    const { db, mangaId } = await seedHarness();
    await runCoverAction(db, mangaId, 'https://example.com/cover.jpg');

    await runCoverAction(db, mangaId, undefined);

    expect((await getMangaIdentity(db, mangaId))?.userOverrides?.coverImageUrl).toBeUndefined();
  });

  it('Given a non-http cover URL, When setting it, Then the db validation error surfaces', async () => {
    const { db, mangaId } = await seedHarness();

    await expect(runCoverAction(db, mangaId, 'ftp://example.com/cover.jpg')).rejects.toThrow(
      'Cover image URL must be an http(s) URL.',
    );
    await expect(runCoverAction(db, mangaId, 'not a url')).rejects.toThrow(
      'Cover image URL must be an http(s) URL.',
    );
  });

  it('Given an unknown manga, When setting a cover, Then the missing-identity error surfaces', async () => {
    const { db } = await seedHarness();

    await expect(
      runCoverAction(db, toMangaId('manga-gone'), 'https://example.com/cover.jpg'),
    ).rejects.toThrow('Manga identity was not found.');
  });

  it('Given no db, When setting a cover, Then it throws not-ready', async () => {
    const { mangaId } = await seedHarness();

    await expect(runCoverAction(null, mangaId, undefined)).rejects.toThrow(
      'Local database is not ready.',
    );
  });
});

describe('runChapterAction', () => {
  it('Given a chapter, When marking it read then unread, Then its read state follows', async () => {
    const { db, mangaId, mappingA } = await seedHarness();
    await seedChapter(db, mangaId, mappingA, 'c-a1', 1);

    await runChapterAction(db, mangaId, {
      type: 'set',
      chapterId: toChapterId('c-a1'),
      read: true,
    });
    let states = await listChapterReadStatesForManga(db, mangaId);
    expect(states.find((s) => s.chapterId === toChapterId('c-a1'))?.progress.completed).toBe(true);

    await runChapterAction(db, mangaId, {
      type: 'set',
      chapterId: toChapterId('c-a1'),
      read: false,
    });
    states = await listChapterReadStatesForManga(db, mangaId);
    expect(states.find((s) => s.chapterId === toChapterId('c-a1'))?.progress.completed).toBe(false);
  });

  it('Given earlier chapters, When marking previous read, Then only earlier chapters complete', async () => {
    const { db, mangaId, mappingA } = await seedHarness();
    await seedChapter(db, mangaId, mappingA, 'c-a1', 1);
    await seedChapter(db, mangaId, mappingA, 'c-a2', 2);
    await seedChapter(db, mangaId, mappingA, 'c-a3', 3);

    await runChapterAction(db, mangaId, { type: 'previous', chapterId: toChapterId('c-a3') });

    const states = await listChapterReadStatesForManga(db, mangaId);
    const completed = (id: string) =>
      states.find((s) => s.chapterId === toChapterId(id))?.progress.completed;
    expect(completed('c-a1')).toBe(true);
    expect(completed('c-a2')).toBe(true);
    expect(completed('c-a3')).not.toBe(true);
  });

  it('Given an unknown chapter, When marking read, Then the chapter-missing error surfaces', async () => {
    const { db, mangaId } = await seedHarness();

    await expect(
      runChapterAction(db, mangaId, {
        type: 'set',
        chapterId: toChapterId('c-gone'),
        read: true,
      }),
    ).rejects.toThrow('Chapter does not exist.');
    await expect(
      runChapterAction(db, mangaId, { type: 'previous', chapterId: toChapterId('c-gone') }),
    ).rejects.toThrow('Chapter does not exist.');
  });

  it('Given no db, When running a chapter action, Then it throws not-ready', async () => {
    const { mangaId } = await seedHarness();

    await expect(
      runChapterAction(null, mangaId, { type: 'set', chapterId: toChapterId('c-a1'), read: true }),
    ).rejects.toThrow('Local database is not ready.');
  });
});

describe('categoriesChangeHandler', () => {
  it('Given a library entry, When categories change, Then the organization action carries that entry', async () => {
    const { db, mangaId, mappingA } = await seedHarness();
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    const entry = await getLibraryEntryForManga(db, mangaId);
    const detail = detailFor([mappingA], [], entry);
    const mutateAsync = vi.fn<() => Promise<unknown>>(async () => undefined);
    const categoryIds = [toCategoryId('cat-1'), toCategoryId('cat-2')];

    await categoriesChangeHandler(detail, mutateAsync)(categoryIds);

    expect(mutateAsync).toHaveBeenCalledWith({
      type: 'set_entry_categories',
      entryIds: [entry!.id],
      categoryIds,
    });
  });

  it('Given no library entry, When categories change, Then nothing is mutated', () => {
    const mutateAsync = vi.fn<() => Promise<unknown>>(async () => undefined);
    const fromDetail = detailFor([BOGUS_MAPPING], [], undefined);

    expect(
      categoriesChangeHandler(fromDetail, mutateAsync)([toCategoryId('cat-1')]),
    ).toBeUndefined();
    expect(
      categoriesChangeHandler(undefined, mutateAsync)([toCategoryId('cat-1')]),
    ).toBeUndefined();
    expect(categoriesChangeHandler(null, mutateAsync)([toCategoryId('cat-1')])).toBeUndefined();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

describe('related-title gates and keys', () => {
  const mapping: MangaProviderMapping = {
    id: toProviderMappingId('mapping-b'),
    providerId: toProviderId('prov-b'),
    providerMangaId: 'remote-b',
  };
  const full: ProviderUiInfo = {
    id: 'prov-b',
    name: 'Provider B',
    enabled: true,
    capabilities: { 'metadata.recommendations': true, 'metadata.relatedTitles': true },
    languages: ['en'],
  };

  it('loads recommendations only with readiness, a mapping and the recommendations capability', () => {
    expect(canLoadRelated(full, mapping, 'recommendations', true)).toBe(true);
    expect(canLoadRelated(full, mapping, 'recommendations', false)).toBe(false);
    expect(canLoadRelated(full, undefined, 'recommendations', true)).toBe(false);
    expect(canLoadRelated(undefined, mapping, 'recommendations', true)).toBe(false);
    expect(canLoadRelated({ ...full, enabled: false }, mapping, 'recommendations', true)).toBe(
      false,
    );
    expect(
      canLoadRelated(
        { ...full, capabilities: { 'metadata.relatedTitles': true } },
        mapping,
        'recommendations',
        true,
      ),
    ).toBe(false);
  });

  it('loads related titles through the related-titles capability', () => {
    expect(canLoadRelated(full, mapping, 'related', true)).toBe(true);
    expect(
      canLoadRelated(
        { ...full, capabilities: { 'metadata.recommendations': true } },
        mapping,
        'related',
        true,
      ),
    ).toBe(false);
    expect(canLoadRelated(full, mapping, 'related', false)).toBe(false);
  });

  it('related keys extend the detail key with kind, mapping id and selection scope', () => {
    expect(relatedQueryKey(MANGA_ID, 'recommendations', mapping, 'rev|app:only:en')).toEqual([
      ...libraryQueryKeys.detail(MANGA_ID),
      'recommendations',
      mapping.id,
      'rev|app:only:en',
    ]);
    expect(relatedQueryKey(MANGA_ID, 'related', undefined, 'rev|app:all')).toEqual([
      ...libraryQueryKeys.detail(MANGA_ID),
      'related',
      'none',
      'rev|app:all',
    ]);
    expect(chapterHydrationQueryKey(MANGA_ID, mapping, 'rev|app:all')).toEqual([
      'manga-detail-chapters',
      MANGA_ID,
      mapping.id,
      'rev|app:all',
    ]);
    expect(chapterHydrationQueryKey(MANGA_ID, undefined, 'rev|app:all')).toEqual([
      'manga-detail-chapters',
      MANGA_ID,
      'none',
      'rev|app:all',
    ]);
    expect(relatedQueryKey(MANGA_ID, 'related', mapping, 'other')).not.toEqual(
      relatedQueryKey(MANGA_ID, 'related', mapping, 'rev|app:all'),
    );
  });
});

describe('error message helpers', () => {
  it('queryErrorMessage is undefined without an error and classified text with one', () => {
    expect(queryErrorMessage(null, 'The provider request failed.')).toBeUndefined();
    expect(queryErrorMessage(undefined, 'The provider request failed.')).toBeUndefined();
    expect(queryErrorMessage(new UserFacingError('Source exploded.'), 'Fallback.')).toBe(
      'Source exploded.',
    );
    expect(queryErrorMessage(new Error('boom'), 'Fallback.')).toBe('Fallback.');
  });

  it('sourceLoadError stays silent until failure, and not-found becomes the not-found page', () => {
    const failure = new UserFacingError('Source exploded.');
    const fallback = 'This title could not be loaded from its source. Try again.';
    expect(sourceLoadError(false, failure, fallback)).toBeUndefined();
    expect(
      sourceLoadError(true, new UserFacingError('No such title.', { kind: 'not-found' }), fallback),
    ).toBeUndefined();
    expect(sourceLoadError(true, failure, fallback)).toBe('Source exploded.');
    expect(sourceLoadError(true, new Error('boom'), fallback)).toBe(fallback);
  });
});

describe('pickRelatedProps', () => {
  const identity = { id: toMangaId('manga-2') } as MangaIdentity;
  const query = (
    overrides: Partial<Parameters<typeof pickRelatedProps>[0]['recommendations']> = {},
  ) => ({
    data: undefined,
    isLoading: false,
    error: null,
    refetch: vi.fn<(...args: never[]) => unknown>(),
    ...overrides,
  });

  it('Given both kinds gated off, Then neither prop is present', () => {
    const props = pickRelatedProps({
      canRecommend: false,
      canRelate: false,
      recommendations: query(),
      relatedTitles: query(),
      fallbackMessage: 'The provider request failed.',
    });
    expect(props).toEqual({});
    expect(props).not.toHaveProperty('recommendations');
    expect(props).not.toHaveProperty('relatedTitles');
  });

  it('Given loaded queries, Then items pass through and retry refetches', () => {
    const recommendations = query({ data: [identity] });
    const relatedTitles = query({ data: [] });
    const props = pickRelatedProps({
      canRecommend: true,
      canRelate: true,
      recommendations,
      relatedTitles,
      fallbackMessage: 'The provider request failed.',
    });

    expect(props.recommendations?.items).toEqual([identity]);
    expect(props.recommendations?.isLoading).toBe(false);
    expect(props.recommendations).not.toHaveProperty('error');
    expect(props.relatedTitles?.items).toEqual([]);
    props.recommendations?.onRetry();
    expect(recommendations.refetch).toHaveBeenCalledTimes(1);
  });

  it('Given pending queries without data, Then items are omitted while loading shows', () => {
    const props = pickRelatedProps({
      canRecommend: true,
      canRelate: false,
      recommendations: query({ isLoading: true }),
      relatedTitles: query(),
      fallbackMessage: 'The provider request failed.',
    });

    expect(props.recommendations?.isLoading).toBe(true);
    expect(props.recommendations).not.toHaveProperty('items');
  });

  it('Given a failed query, Then its classified message is attached for the panel', () => {
    const props = pickRelatedProps({
      canRecommend: false,
      canRelate: true,
      recommendations: query(),
      relatedTitles: query({
        error: new UserFacingError('Related exploded.'),
      }),
      fallbackMessage: 'The provider request failed.',
    });

    expect(props.relatedTitles?.error).toBe('Related exploded.');
    expect(props.relatedTitles).not.toHaveProperty('items');
  });
});

describe('goBackOrLibrary', () => {
  it('Given history to go back to, Then it navigates back', () => {
    const back = vi.fn<(...args: never[]) => unknown>();
    const openLibrary = vi.fn<(...args: never[]) => unknown>();
    goBackOrLibrary({ canGoBack: () => true, back, openLibrary });
    expect(back).toHaveBeenCalledTimes(1);
    expect(openLibrary).not.toHaveBeenCalled();
  });

  it('Given a deep link with no history, Then it falls back to the library', () => {
    const back = vi.fn<(...args: never[]) => unknown>();
    const openLibrary = vi.fn<(...args: never[]) => unknown>();
    goBackOrLibrary({ canGoBack: () => false, back, openLibrary });
    expect(openLibrary).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
  });
});

describe('detail content selection', () => {
  it('Given unknown-language local rows, Then available lists und and only und selects them', () => {
    const mapping = {
      id: toProviderMappingId('map-1'),
      mangaId: MANGA_ID,
      providerId: toProviderId('prov-b'),
      providerMangaId: 'remote-1',
      createdAt: '2026-01-01T00:00:00Z',
    } as MangaProviderMapping;
    const chapters = [
      { ...chapterFor(mapping, 'c-und', 1), language: 'und' },
      { ...chapterFor(mapping, 'c-en', 2), language: 'en' },
    ];
    const localLanguages = localChapterLanguagesFor(chapters, mapping.id);
    expect(localLanguages).toEqual(['und', 'en']);
    const info: ProviderUiInfo = { ...provider, languages: ['en', 'ja'] };

    const englishOnly = detailSelectionFor({
      appSettings: {
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      },
      providerInfo: [info],
      providerSettings: {},
      mapping,
      provider: info,
      localLanguages,
    });
    expect(englishOnly).toMatchObject({
      noMatch: false,
      languages: ['en'],
      available: ['en', 'ja', 'und'],
    });

    // MangaDex declares more languages than one selection may hold; its last one is still asked for.
    expect(MANGADEX_MANIFEST.languages.length).toBeGreaterThan(32);
    const mangaDex: ProviderUiInfo = { ...provider, languages: MANGADEX_MANIFEST.languages };
    const lastDeclared = detailSelectionFor({
      appSettings: getDefaultAppSettings(),
      providerInfo: [mangaDex],
      providerSettings: {},
      mapping,
      provider: mangaDex,
      localLanguages,
      title: { kind: 'only', tags: ['te'] },
    });
    expect(lastDeclared).toMatchObject({ noMatch: false, languages: ['te'] });

    const unknownOnly = detailSelectionFor({
      appSettings: {
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['und'] },
      },
      providerInfo: [info],
      providerSettings: {},
      mapping,
      provider: info,
      localLanguages,
    });
    expect(unknownOnly).toMatchObject({
      noMatch: false,
      languages: ['und'],
      available: ['en', 'ja', 'und'],
    });
  });

  it('Given cached und chapters from a single-language source, Then they resolve to its language while multi-language und rows stay unknown (#912)', () => {
    const singleMapping = {
      id: toProviderMappingId('map-asura'),
      mangaId: MANGA_ID,
      providerId: toProviderId('asurascans'),
      providerMangaId: 'remote-asura',
      createdAt: '2026-01-01T00:00:00Z',
    } as MangaProviderMapping;
    const multiMapping = {
      id: toProviderMappingId('map-md'),
      mangaId: MANGA_ID,
      providerId: toProviderId('mangadex'),
      providerMangaId: 'remote-md',
      createdAt: '2026-01-01T00:00:00Z',
    } as MangaProviderMapping;
    const chapters = [
      { ...chapterFor(singleMapping, 'asura-1', 1), language: 'und' },
      { ...chapterFor(singleMapping, 'asura-2', 2), language: 'und' },
      { ...chapterFor(multiMapping, 'md-1', 1), language: 'und' },
    ];
    const providers: ProviderUiInfo[] = [
      { ...provider, id: 'asurascans', languages: ['en'] },
      { ...provider, id: 'mangadex', languages: ['en', 'es'] },
    ];

    const resolved = withProviderChapterLanguages(
      chapters,
      [singleMapping, multiMapping],
      providers,
    );
    expect(resolved.map((ch) => [ch.id, ch.language])).toEqual([
      ['asura-1', 'en'],
      ['asura-2', 'en'],
      ['md-1', 'und'],
    ]);

    expect(localChapterLanguagesFor(chapters, singleMapping.id, ['en'])).toEqual(['en']);
    expect(localChapterLanguagesFor(chapters, multiMapping.id, ['en', 'es'])).toEqual(['und']);
    expect(
      chapterLanguageOptions({
        chapters,
        mappingId: singleMapping.id,
        available: undefined,
        canFetch: false,
        providerLanguages: ['en'],
      }),
    ).toEqual([{ tag: 'en', count: 2 }]);
    expect(
      chapterLanguageOptions({
        chapters,
        mappingId: multiMapping.id,
        available: undefined,
        canFetch: false,
        providerLanguages: ['en', 'es'],
      }),
    ).toEqual([{ tag: 'und', count: 1 }]);
  });
});
