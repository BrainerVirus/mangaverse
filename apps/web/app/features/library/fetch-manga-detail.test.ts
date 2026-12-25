// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { upsertAppSettings } from '@/data/settings-repository';
import {
  addLibraryEntry,
  addProviderMapping,
  createMangaIdentityWithInitialMapping,
  updateLibraryEntryReadingProgress,
  upsertChapterReadState,
  upsertChapterWithPages,
  createSqlJsHarness,
} from '@/data/testing';
import { i18n } from '@/i18n/runtime';
import {
  getDefaultAppSettings,
  toChapterId,
  toMangaId,
  toProviderId,
  type ContentSelection,
} from '@app/shared';
import {
  fetchMangaDetail,
  fetchNextUnreadChapter,
  countLoadedChapters,
  fetchStartChapter,
} from './fetch-manga-detail.js';

describe('fetchMangaDetail', () => {
  it('returns null when manga identity is missing', async () => {
    const { db } = await createSqlJsHarness();
    const detail = await fetchMangaDetail(db, toMangaId('missing-manga'));
    expect(detail).toBeNull();
  });

  it('never returns undefined for dev-style ids missing from local db', async () => {
    const { db } = await createSqlJsHarness();
    const detail = await fetchMangaDetail(db, toMangaId('dev-md-801513ba-test'));
    expect(detail).not.toBeUndefined();
    expect(detail).toBeNull();
  });

  it('returns manga identity, chapters, and library entry from local db', async () => {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Detail Target',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'detail-1',
      language: 'en',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const { mangaId, mappingId } = created.value;

    await upsertChapterWithPages(db, {
      chapterId: toChapterId('chapter-1'),
      mangaId,
      providerMappingId: mappingId,
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });

    await addLibraryEntry(db, { mangaId, status: 'reading' });

    const detail = await fetchMangaDetail(db, mangaId);
    expect(detail).toBeDefined();
    expect(detail?.manga.canonicalTitle).toBe('Detail Target');
    expect(detail?.chapters).toHaveLength(1);
    expect(detail?.libraryEntry?.mangaId).toBe(mangaId);
  });

  it('finds the next unread chapter after the last read, or none once all are read', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Unread Target',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'unread-1',
      language: 'en',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const { mangaId, mappingId } = created.value;
    for (const index of [1, 2, 3]) {
      await upsertChapterWithPages(db, {
        chapterId: toChapterId(`unread-ch-${String(index)}`),
        mangaId,
        providerMappingId: mappingId,
        providerId: toProviderId('prov-a'),
        providerChapterId: `unread-remote-${String(index)}`,
        title: `Chapter ${String(index)}`,
        index,
        pages: [],
      });
    }
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    expect((await fetchNextUnreadChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-1'));
    expect((await fetchStartChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-1'));
    expect(await countLoadedChapters(db, mangaId)).toBe(3);
    expect(await countLoadedChapters(db, toMangaId('missing-title'))).toBe(0);

    await upsertChapterReadState(db, {
      chapterId: toChapterId('unread-ch-1'),
      mangaId,
      providerMappingId: mappingId,
      progress: { readPercent: 100, lastPageIndex: 1, completed: true },
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId,
      chapterId: toChapterId('unread-ch-1'),
      progressPercent: 100,
    });
    expect((await fetchNextUnreadChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-2'));

    for (const index of [2, 3]) {
      await upsertChapterReadState(db, {
        chapterId: toChapterId(`unread-ch-${String(index)}`),
        mangaId,
        providerMappingId: mappingId,
        progress: { readPercent: 100, lastPageIndex: 1, completed: true },
      });
    }
    expect(await fetchNextUnreadChapter(db, mangaId)).toBeUndefined();
    // Starting goes back to the chapter last open, even with every chapter read.
    await updateLibraryEntryReadingProgress(db, {
      mangaId,
      chapterId: toChapterId('unread-ch-2'),
      progressPercent: 100,
    });
    expect((await fetchStartChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-2'));
    expect(await fetchStartChapter(db, toMangaId('missing-title'))).toBeUndefined();
    expect(await fetchNextUnreadChapter(db, toMangaId('missing-title'))).toBeUndefined();
  });

  it('counts loaded chapters as the title page lists them: its source, one per number and volume', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Loaded',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('mangadex'),
      providerMangaId: 'loaded',
    });
    if (!created.ok) throw new Error('expected identity');
    const { mangaId, mappingId } = created.value;
    const other = await addProviderMapping(db, {
      mangaId,
      providerId: toProviderId('mangadex'),
      providerMangaId: 'loaded-elsewhere',
    });
    if (!other.ok) throw new Error('expected mapping');
    for (const [id, language, volume, providerMappingId] of [
      ['en-v1', 'en', '1', mappingId],
      ['en-v2', 'en', '2', mappingId],
      ['es-v2', 'es', '2', mappingId],
      ['elsewhere', 'en', '1', other.value],
    ] as const) {
      await upsertChapterWithPages(db, {
        chapterId: toChapterId(id),
        mangaId,
        providerMappingId,
        releaseId: id,
        language,
        volume,
        title: 'Chapter 1',
        index: 1,
        pages: [],
      });
    }
    expect(await countLoadedChapters(db, mangaId)).toBe(2);
  });
});

describe('the release a chapter opens in (#880)', () => {
  const appLocale = i18n.locale;
  afterEach(() => i18n.activate(appLocale));

  /** Ids sort Portuguese first, as the reported title's did. */
  async function translatedTitle(
    content: ContentSelection,
    releases: readonly (readonly [index: number, language: string])[],
  ) {
    const { db } = await createSqlJsHarness();
    await upsertAppSettings(db, { ...getDefaultAppSettings(), contentLanguages: content });
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Translated',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('mangadex'),
      providerMangaId: 'translated',
    });
    if (!created.ok) throw new Error('expected identity');
    const { mangaId, mappingId } = created.value;
    const order = ['pt-BR', 'it', 'fr', 'es-419', 'en'];
    for (const [index, language] of releases) {
      const id = `${order.indexOf(language)}-${language}-${index}`;
      await upsertChapterWithPages(db, {
        chapterId: toChapterId(id),
        mangaId,
        providerMappingId: mappingId,
        releaseId: id,
        language,
        title: `Chapter ${index}`,
        index,
        pages: [],
      });
    }
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    const languages = async () => [
      (await fetchStartChapter(db, mangaId))?.language,
      (await fetchNextUnreadChapter(db, mangaId))?.language,
    ];
    return { db, mangaId, mappingId, languages };
  }
  const everyLanguage = (index: number) =>
    ['pt-BR', 'it', 'fr', 'es-419', 'en'].map((language) => [index, language] as const);

  it('Given All languages, Then the app language opens, whatever its region', async () => {
    const title = await translatedTitle({ kind: 'all' }, everyLanguage(1));
    expect(await title.languages()).toEqual(['en', 'en']);
    i18n.activate('es');
    expect(await title.languages()).toEqual(['es-419', 'es-419']);
    i18n.activate('pt-BR');
    expect(await title.languages()).toEqual(['pt-BR', 'pt-BR']);
  });

  it('Given no release in the app language, Then English opens, else any language', async () => {
    i18n.activate('ja');
    const withEnglish = await translatedTitle({ kind: 'all' }, everyLanguage(1));
    expect(await withEnglish.languages()).toEqual(['en', 'en']);
    const without = await translatedTitle({ kind: 'all' }, [
      [1, 'fr'],
      [2, 'en'],
    ]);
    expect(await without.languages()).toEqual(['fr', 'fr']);
  });

  it('Given chosen content languages, Then their order beats the app language', async () => {
    const title = await translatedTitle({ kind: 'only', tags: ['it', 'en'] }, everyLanguage(1));
    expect(await title.languages()).toEqual(['it', 'it']);
  });

  it('Given a chapter read in another language, Then the next unread one stays in it', async () => {
    const title = await translatedTitle({ kind: 'all' }, [
      ...everyLanguage(1),
      ...everyLanguage(2),
    ]);
    const chapterId = toChapterId('2-fr-1');
    await upsertChapterReadState(title.db, {
      chapterId,
      mangaId: title.mangaId,
      providerMappingId: title.mappingId,
      progress: { readPercent: 100, lastPageIndex: 1, completed: true },
    });
    await updateLibraryEntryReadingProgress(title.db, {
      mangaId: title.mangaId,
      chapterId,
      progressPercent: 100,
    });
    expect((await fetchNextUnreadChapter(title.db, title.mangaId))?.id).toBe('2-fr-2');
  });
});
