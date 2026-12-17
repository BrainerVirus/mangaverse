/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import {
  addProviderMapping,
  createMangaIdentityWithInitialMapping,
  getChapter,
  getChapterProviderMappingId,
  getMangaIdentity,
  setDefaultProviderMapping,
  upsertChapterWithPages,
} from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import {
  toChapterId,
  toChapterPageId,
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
  type ChapterId,
  type ChapterPage,
} from '@app/shared';

import { fetchMangaDetail } from '@/features/library';
import {
  MANGA_DETAIL_STALE_MS,
  persistChapterPagesToDb,
  persistMangaDetailToDb,
  persistMangaLocally,
  shouldRefreshMangaDetail,
} from '../manga-detail-persist.js';

describe('persistChapterPagesToDb', () => {
  it('writes pages back to the chapter mapping after the default mapping moved', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Migrated Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'source-provider',
      providerMangaId: 'source-remote',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;

    const target = await addProviderMapping(db, {
      mangaId,
      providerId: 'target-provider',
      providerMangaId: 'target-remote',
    });
    if (!target.ok) throw new Error(target.error.message);
    const moved = await setDefaultProviderMapping(db, mangaId, target.value);
    expect(moved.ok).toBe(true);

    const chapter = await upsertChapterWithPages(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'source-provider',
      providerChapterId: 'source-chapter-1',
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    if (!chapter.ok) throw new Error(chapter.error.message);

    const local = await getChapter(db, chapter.value);
    if (local === undefined) throw new Error('chapter missing');

    await persistChapterPagesToDb(db, local, [
      {
        id: toChapterPageId('page-1'),
        index: 0,
        image: { url: 'https://example.com/1.png' },
      },
    ]);

    const reloaded = await getChapter(db, chapter.value as ChapterId);
    expect(reloaded?.id).toBe(chapter.value);
    expect(reloaded?.pages).toHaveLength(1);
    expect(await getChapterProviderMappingId(db, chapter.value)).toBe(mappingId);
  });

  it('keeps a switched mapping on the chapter instead of rewriting it under the default mapping', async () => {
    const harness = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(harness.db, {
      canonicalTitle: 'Persisted',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'remote-a',
    });
    if (!created.ok) throw new Error(created.error.message);
    const mapping = await addProviderMapping(harness.db, {
      mangaId: created.value.mangaId,
      providerId: toProviderId('prov-b'),
      providerMangaId: 'remote-b',
    });
    if (!mapping.ok) throw new Error(mapping.error.message);

    const chapterId = toChapterId('switched-chapter');
    const written = await upsertChapterWithPages(harness.db, {
      chapterId,
      mangaId: created.value.mangaId,
      providerMappingId: mapping.value,
      providerId: 'prov-b',
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    if (!written.ok) throw new Error(written.error.message);

    const chapter = await getChapter(harness.db, chapterId);
    if (chapter === undefined) throw new Error('chapter should exist');
    const pages: ChapterPage[] = [
      {
        id: toChapterPageId('page-0'),
        index: 0,
        image: { url: 'https://example.com/0.jpg' },
      },
    ];

    await persistChapterPagesToDb(harness.db, chapter, pages);

    const persisted = await getChapter(harness.db, chapterId);
    expect(persisted?.providerMappingId).toBe(mapping.value);
    expect(persisted?.pages.map((page) => page.image.url)).toEqual(['https://example.com/0.jpg']);
  });
});

describe('persistMangaLocally', () => {
  it('creates a missing card identity with its mappings and leaves a stored title untouched', async () => {
    const { db } = await createSqlJsHarness();
    const remoteId = 'persist-card-1';
    const mapping = {
      id: toProviderMappingId(`map-${remoteId}`),
      providerId: toProviderId('prov-a'),
      providerMangaId: toProviderMangaId(remoteId),
      providerTitle: 'Card Snapshot',
    };
    const snapshot = {
      id: toMangaId(`dev-prov-${remoteId}`),
      canonicalTitle: 'Card Snapshot',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'unknown' as const,
      contentRating: 'unknown' as const,
      providerMappings: [mapping],
      defaultProviderMappingId: mapping.id,
      merged: false,
    };

    await persistMangaLocally(db, snapshot);
    const stored = await getMangaIdentity(db, snapshot.id);
    expect(stored?.canonicalTitle).toBe('Card Snapshot');
    expect(stored?.providerMappings).toHaveLength(1);
    expect(stored?.providerMappings[0]?.id).toBe(mapping.id);

    await persistMangaLocally(db, { ...snapshot, canonicalTitle: 'Stale Card Title' });
    const unchanged = await getMangaIdentity(db, snapshot.id);
    expect(unchanged?.canonicalTitle).toBe('Card Snapshot');
  });
});

describe('shouldRefreshMangaDetail', () => {
  it('refreshes a missing or chapter-less detail, reuses a fresh one, and refreshes once stale', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Freshness',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'fresh-provider',
      providerMangaId: 'fresh-remote',
    });
    if (!created.ok) throw new Error(created.error.message);

    const empty = await fetchMangaDetail(db, created.value.mangaId);
    expect(shouldRefreshMangaDetail(empty)).toBe(true);
    expect(shouldRefreshMangaDetail(null)).toBe(true);

    const chapter = await upsertChapterWithPages(db, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerId: 'fresh-provider',
      providerChapterId: 'fresh-chapter-1',
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    if (!chapter.ok) throw new Error(chapter.error.message);

    const withChapters = await fetchMangaDetail(db, created.value.mangaId);
    if (withChapters === null) throw new Error('detail missing');
    const updatedAt = withChapters.manga.updatedAt;
    if (updatedAt === undefined) throw new Error('identity updatedAt missing');

    const freshNow = Date.parse(updatedAt) + 60_000;
    expect(shouldRefreshMangaDetail(withChapters, freshNow)).toBe(false);
    expect(shouldRefreshMangaDetail(withChapters, freshNow + MANGA_DETAIL_STALE_MS)).toBe(true);
  });
});

describe('persistMangaDetailToDb and persistChapterPagesToDb edge cases', () => {
  it('persists every optional chapter field and skips providerId when the default mapping is missing', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Full Detail',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-a',
      providerMangaId: 'remote-a',
    });
    if (!created.ok) throw new Error(created.error.message);
    const detail = await fetchMangaDetail(db, created.value.mangaId);
    if (detail === null) throw new Error('missing detail');
    const fullChapter = {
      id: toChapterId('full-chapter'),
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerId: toProviderId('prov-a'),
      providerChapterId: 'remote-chapter-1',
      releaseId: 'release-1',
      language: 'en',
      title: 'Full chapter',
      index: 1,
      volume: 2,
      publishedAt: '2026-01-02T00:00:00Z',
      pages: [],
    };
    await persistMangaDetailToDb(db, { ...detail, chapters: [fullChapter as never] });
    expect((await getChapter(db, fullChapter.id))?.title).toBe('Full chapter');

    const minimal = {
      id: toChapterId('minimal-chapter'),
      mangaId: created.value.mangaId,
      providerMappingId: 'missing-mapping',
      title: 'Minimal chapter',
      index: 2,
      pages: [],
    };
    await persistMangaDetailToDb(db, {
      ...detail,
      manga: { ...detail.manga, providerMappings: [] },
      chapters: [minimal as never],
    });
    expect((await getChapter(db, minimal.id))?.title).toBe('Minimal chapter');

    await expect(
      persistMangaDetailToDb(db, {
        ...detail,
        manga: { ...detail.manga, defaultProviderMappingId: 'missing-mapping' as never },
        chapters: [{ ...minimal, id: toChapterId('orphan') } as never],
      }),
    ).rejects.toThrow('Provider mapping not found.');
  });

  it('ignores page persistence for a missing manga and branches on optional chapter/page fields', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Pages',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-a',
      providerMangaId: 'remote-p',
    });
    if (!created.ok) throw new Error(created.error.message);
    const missingMangaChapter = {
      id: toChapterId('ghost'),
      mangaId: 'no-such-manga' as never,
      title: 'Ghost',
      index: 0,
      pages: [],
    };
    await persistChapterPagesToDb(db, missingMangaChapter as never, []);

    const minimalChapter = {
      id: toChapterId('minimal-pages'),
      mangaId: created.value.mangaId,
      title: 'Minimal pages',
      index: 1,
      pages: [],
    };
    await persistChapterPagesToDb(db, minimalChapter as never, [
      {
        id: undefined,
        index: 0,
        image: { url: 'https://example.com/a.jpg' },
      } as never,
    ]);
    const minimalPersisted = await getChapter(db, minimalChapter.id);
    expect(minimalPersisted?.pages).toHaveLength(1);
    expect(minimalPersisted?.pages[0]?.id).toBeDefined();

    const fullChapter = {
      id: toChapterId('full-pages'),
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerId: toProviderId('prov-a'),
      providerChapterId: 'remote-full',
      releaseId: 'rel-1',
      language: 'ja',
      title: 'Full pages',
      index: 2,
      volume: 3,
      publishedAt: '2026-02-01T00:00:00Z',
      pages: [],
    };
    await persistChapterPagesToDb(db, fullChapter as never, [
      {
        id: toChapterPageId('explicit-page'),
        index: 0,
        image: { url: 'https://example.com/b.jpg' },
      },
    ]);
    const fullPersisted = await getChapter(db, fullChapter.id);
    expect(fullPersisted?.pages.map((page) => page.id)).toEqual(['explicit-page']);
  });

  it('refreshes details with missing or invalid updatedAt timestamps', () => {
    const base = {
      manga: { updatedAt: undefined },
      chapters: [{ id: 'c' }],
    } as never;
    expect(shouldRefreshMangaDetail(base)).toBe(true);
    expect(
      shouldRefreshMangaDetail(
        { ...base, manga: { updatedAt: 'not-a-date' } } as never,
        Date.parse('2026-01-01T00:00:00Z'),
      ),
    ).toBe(true);
    expect(
      shouldRefreshMangaDetail(
        { ...base, manga: { updatedAt: '2026-01-01T00:00:00Z' } } as never,
        Date.parse('2026-01-01T00:00:00Z'),
      ),
    ).toBe(false);
  });
});
