// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getChapterReadState, upsertChapterReadState } from '@/data/reader-repository';
import { getReaderSettings, upsertAppSettings } from '@/data/settings-repository';
import {
  addLibraryEntry,
  createMangaIdentityWithInitialMapping,
  createSqlJsHarness,
  resetTitleReaderSettings,
  setMangaChapterSelection,
  upsertChapterWithPages,
  upsertInstalledExtension,
  upsertReaderSettings,
  upsertTitleReaderSettings,
} from '@/data/testing';
import {
  getDefaultAppSettings,
  toChapterId,
  toChapterPageId,
  toExtensionInstallId,
  toProviderId,
} from '@app/shared';
import { fetchReaderChapters, fetchReaderPage } from './fetch-reader-page.js';

describe('fetchReaderPage', () => {
  it('returns undefined when chapter is missing', async () => {
    const { db } = await createSqlJsHarness();
    const page = await fetchReaderPage(db, toChapterId('missing-chapter'));
    expect(page).toBeUndefined();
  });

  it('loads chapter pages, resume index, and reader settings from local db', async () => {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Reader Target',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'reader-1',
      language: 'en',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const { mangaId, mappingId } = created.value;
    const chapterId = toChapterId('chapter-reader-1');

    await upsertChapterWithPages(db, {
      chapterId,
      mangaId,
      providerMappingId: mappingId,
      language: 'en',
      title: 'Chapter 1',
      index: 1,
      pages: [
        {
          id: toChapterPageId('page-1'),
          index: 0,
          image: {
            url: 'https://example.com/1.jpg',
            referer: 'https://example.com/',
            width: 800,
            height: 1200,
          },
        },
        {
          id: toChapterPageId('page-2'),
          index: 1,
          image: { url: 'https://example.com/2.jpg', width: 800, height: 1200 },
        },
      ],
    });

    await addLibraryEntry(db, { mangaId, status: 'reading' });
    const nextChapterId = toChapterId('chapter-reader-2');
    await upsertChapterWithPages(db, {
      chapterId: nextChapterId,
      mangaId,
      providerMappingId: mappingId,
      language: 'en',
      title: 'Chapter 2',
      index: 2,
      pages: [],
    });

    await upsertChapterReadState(db, {
      chapterId,
      mangaId,
      progress: {
        readPercent: 50,
        lastPageIndex: 1,
        completed: false,
      },
    });

    const page = await fetchReaderPage(db, chapterId);
    expect(page).toBeDefined();
    expect(page?.chapter.title).toBe('Chapter 1');
    expect(page?.chapter.pages[0]?.image).toMatchObject({
      url: 'https://example.com/1.jpg',
      referer: 'https://example.com/',
    });
    expect(page?.chapter.pages[1]?.image.referer).toBeUndefined();
    expect(page?.sourceName).toBeUndefined();
    // The back pill names the series from the stored identity.
    expect(page?.seriesTitle).toBe('Reader Target');
    expect(page?.initialCompleted).toBe(false);
    expect(page?.chapter.pageCount).toBe(2);
    expect(page?.initialPageIndex).toBe(1);
    expect(page?.engineSettings.readingMode).toBe('ltr');
    expect(page?.nextChapterId).toBe(nextChapterId);
    expect(page?.nextChapter).toEqual({ id: nextChapterId, title: 'Chapter 2', pageCount: 0 });
    expect(page?.previousChapterId).toBeUndefined();
    const nextPage = await fetchReaderPage(db, nextChapterId);
    expect(nextPage?.previousChapterId).toBe(chapterId);
    expect(nextPage?.nextChapterId).toBeUndefined();

    const readState = await getChapterReadState(db, chapterId);
    expect(readState?.progress.lastPageIndex).toBe(1);

    await upsertTitleReaderSettings(db, mangaId, { readingMode: 'rtl' });
    expect(await fetchReaderPage(db, chapterId)).toMatchObject({
      settings: { readingMode: 'rtl' },
      titleOverrides: { readingMode: 'rtl' },
      globalSettings: { readingMode: 'auto' },
    });
    expect((await getReaderSettings(db)).readingMode).toBe('auto');
    await upsertReaderSettings(db, {
      ...(await getReaderSettings(db)),
      backgroundColor: '#ffffff',
    });
    expect((await fetchReaderPage(db, chapterId))?.settings).toMatchObject({
      readingMode: 'rtl',
      backgroundColor: '#ffffff',
    });
    await resetTitleReaderSettings(db, mangaId);
    expect((await fetchReaderPage(db, chapterId))?.settings.readingMode).toBe('auto');
  });

  it('Given a title tagged long strip, When the chapter opens on Auto, Then the engine reads it as a strip', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Tagged strip',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'tagged',
    });
    if (!created.ok) throw new Error(created.error.message);
    const chapterId = toChapterId('chapter-tagged');
    await upsertChapterWithPages(db, {
      chapterId,
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      language: 'en',
      title: 'Chapter 1',
      index: 1,
      pages: [{ id: toChapterPageId('tagged-1'), index: 0, image: { url: 'https://x/1.jpg' } }],
    });
    raw.run(
      `INSERT INTO manga_tags (id, label) VALUES ('t-strip', 'Long Strip');
       INSERT INTO manga_tag_memberships (manga_id, tag_id) VALUES ('${created.value.mangaId}', 't-strip');`,
    );

    const page = await fetchReaderPage(db, chapterId);

    expect(page?.titleTags).toEqual(['Long Strip']);
    expect(page?.settings.readingMode).toBe('auto');
    expect(page?.engineSettings).toMatchObject({ readingMode: 'vertical', fitMode: 'width' });
  });

  it('Given an installed provider, When the reader opens a chapter, Then it carries the display name', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Attributed',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'attributed',
    });
    if (!created.ok) throw new Error(created.error.message);
    const chapterId = toChapterId('chapter-attributed');
    await upsertChapterWithPages(db, {
      chapterId,
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerId: 'prov-a',
      language: 'en',
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    const installed = await upsertInstalledExtension(db, {
      id: toExtensionInstallId('ext-prov-a'),
      manifest: {
        id: toProviderId('prov-a'),
        name: 'Provider A',
        version: '1.0.0',
        source: { url: 'https://example.com/src' },
        compatibility: { platforms: ['web'] },
        capabilities: { 'discovery.search': true },
        permissions: ['network.http'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
      },
      sourceUrl: 'https://example.com/ext',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: new Date().toISOString(),
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    expect(installed.ok).toBe(true);

    expect((await fetchReaderPage(db, chapterId))?.sourceName).toBe('Provider A');
  });

  it('Given no neighbour in the open language, Then Next and Previous open the app language', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Translations end',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'translations-end',
    });
    if (!created.ok) throw new Error(created.error.message);
    await upsertAppSettings(db, {
      ...getDefaultAppSettings(),
      contentLanguages: { kind: 'all' },
    });
    // Ids sort another language first in either direction.
    for (const [id, index, language] of [
      ['a-pt-1', 1, 'pt-BR'],
      ['b-en-1', 1, 'en'],
      ['c-it-1', 1, 'it'],
      ['fr-2', 2, 'fr'],
      ['a-pt-3', 3, 'pt-BR'],
      ['b-en-3', 3, 'en'],
      ['c-it-3', 3, 'it'],
    ] as const) {
      await upsertChapterWithPages(db, {
        chapterId: toChapterId(id),
        mangaId: created.value.mangaId,
        providerMappingId: created.value.mappingId,
        releaseId: id,
        providerId: 'prov-a',
        language,
        title: `Chapter ${index}`,
        index,
        pages: [],
      });
    }
    const page = await fetchReaderPage(db, toChapterId('fr-2'));
    expect(page?.nextChapterId).toBe('b-en-3');
    expect(page?.previousChapterId).toBe('b-en-1');
  });

  it('Given a same-language next chapter, Then next does not jump to a nearer translation', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Language chain',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'language-chain',
    });
    if (!created.ok) throw new Error(created.error.message);
    const setup = await upsertAppSettings(db, {
      ...getDefaultAppSettings(),
      contentLanguages: { kind: 'all' },
    });
    expect(setup.ok).toBe(true);
    const { mangaId, mappingId } = created.value;
    for (const [id, index, language] of [
      ['ch-es-1', 1, 'es'],
      ['ch-en-2', 2, 'en'],
      ['ch-es-3', 3, 'es'],
      ['ch-en-4', 4, 'en'],
    ] as const) {
      await upsertChapterWithPages(db, {
        chapterId: toChapterId(id),
        mangaId,
        providerMappingId: mappingId,
        providerId: 'prov-a',
        language,
        title: id,
        index,
        pages: [],
      });
    }
    const page = await fetchReaderPage(db, toChapterId('ch-es-1'));
    expect(page?.nextChapterId).toBe(toChapterId('ch-es-3'));
    await upsertAppSettings(db, {
      ...getDefaultAppSettings(),
      contentLanguages: { kind: 'only', tags: ['es'] },
    });
    const spanishOnly = await fetchReaderPage(db, toChapterId('ch-es-3'));
    expect(spanishOnly?.nextChapterId).toBeUndefined();
    expect(spanishOnly?.previousChapterId).toBe(toChapterId('ch-es-1'));

    // The title's own language beats the app's, from a chapter in either language.
    await setMangaChapterSelection(db, mangaId, { kind: 'only', tags: ['en'] });
    const fromSpanish = await fetchReaderPage(db, toChapterId('ch-es-1'));
    expect(fromSpanish?.nextChapterId).toBe(toChapterId('ch-en-2'));
    const fromEnglish = await fetchReaderPage(db, toChapterId('ch-en-2'));
    expect(fromEnglish?.nextChapterId).toBe(toChapterId('ch-en-4'));
    expect(fromEnglish?.previousChapterId).toBeUndefined();

    // The picker has every saved language, and the filter Next walks through.
    await upsertChapterReadState(db, {
      chapterId: toChapterId('ch-en-2'),
      mangaId,
      progress: { completed: true, readPercent: 100, lastPageIndex: 1 },
    });
    const picker = await fetchReaderChapters(db, { mangaId, providerId: 'prov-a' });
    expect(picker.readIds).toEqual(new Set(['ch-en-2']));
    expect(picker.languages).toEqual(['en']);
    expect(picker.saved).toHaveLength(4);
    expect(picker.title).toEqual({ kind: 'only', tags: ['en'] });
    // The settings' own choice is kept apart from the title's.
    expect(picker.settings).toEqual({ kind: 'only', tags: ['es'] });
    // No installed source to ask, so no unsaved language can be offered.
    expect(picker.canFetch).toBe(false);
    expect(fromEnglish?.chapterLanguage).toBe('en');
  });

  it('Given cached und chapters from a single-language source, Then reader navigation and picker resolve them under that language (#912)', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Asura Reader',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('asura'),
      providerMangaId: 'asura-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;

    await upsertChapterWithPages(db, {
      chapterId: toChapterId('asura-ch-1'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'asura',
      providerChapterId: '1',
      releaseId: 'asura-rel-1',
      language: 'und',
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    await upsertChapterWithPages(db, {
      chapterId: toChapterId('asura-ch-2'),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'asura',
      providerChapterId: '2',
      releaseId: 'asura-rel-2',
      language: 'und',
      title: 'Chapter 2',
      index: 2,
      pages: [],
    });
    await upsertInstalledExtension(db, {
      id: toExtensionInstallId('asura'),
      manifest: {
        id: toProviderId('asura'),
        name: 'Asura Scans',
        version: '1.0.0',
        source: { url: 'https://asurascans.com' },
        compatibility: { platforms: ['desktop', 'web'] },
        network: { domains: ['asurascans.com'] },
        capabilities: { 'metadata.chapters': true },
        permissions: ['network.http'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
        checksum: 'b'.repeat(64),
      },
      sourceUrl: 'https://asurascans.com',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: '2026-12-26T00:00:00.000Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    await upsertAppSettings(db, {
      ...getDefaultAppSettings(),
      contentLanguages: { kind: 'only', tags: ['en'] },
    });

    const page = await fetchReaderPage(db, toChapterId('asura-ch-1'));
    expect(page?.chapterLanguage).toBe('en');
    expect(page?.nextChapterId).toBe(toChapterId('asura-ch-2'));

    const picker = await fetchReaderChapters(db, { mangaId, providerId: 'asura' });
    expect(picker.saved.map((chapter) => [chapter.id, chapter.language])).toEqual([
      ['asura-ch-1', 'en'],
      ['asura-ch-2', 'en'],
    ]);
  });
});
