import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { toChapterId, toProviderMappingId, type ProviderMappingId } from '@app/shared';
import { createSqlJsHarness } from './testing/sqljs-harness.js';
import { mangaIdentities, mangaProviderMappings } from './schema.js';
import { createMangaIdentityWithInitialMapping } from './repositories/identities.js';
import { upsertChapterMetadata } from './repositories/chapters.js';
import { listMangaOfflineSummaries, upsertDownload } from './repositories/downloads.js';
import {
  addLibraryEntry,
  getLibraryEntryForManga,
  listLibraryEntryPage,
  listLibraryRecentlyUpdated,
} from './repositories/library.js';
import { getLibraryChapterStats } from './repositories/library-activity.js';
import { setChapterCompleted } from './repositories/read-state.js';

interface Release {
  readonly id: string;
  readonly index: number;
  readonly language: string;
  readonly title?: string;
  readonly volume?: string;
  readonly mapping?: ProviderMappingId;
}

async function setup(releases: readonly Release[]) {
  const { db } = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Two languages',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'prov-a',
    providerMangaId: 'remote',
  });
  if (!created.ok) throw new Error('identity setup failed');
  const { mangaId, mappingId } = created.value;
  const otherMapping = toProviderMappingId('map-other');
  db.insert(mangaProviderMappings)
    .values({ id: otherMapping, mangaId, providerId: 'prov-b', providerMangaId: 'remote-b' })
    .run();
  await addLibraryEntry(db, { mangaId, status: 'reading' });
  for (const { id, index, title = `Chapter ${index}`, mapping, ...rest } of releases) {
    const saved = await upsertChapterMetadata(db, {
      chapterId: toChapterId(id),
      mangaId,
      providerMappingId: mapping ?? mappingId,
      releaseId: id,
      title,
      index,
      ...rest,
    });
    if (!saved.ok) throw new Error(saved.error.message);
  }

  const read = (id: string) => setChapterCompleted(db, toChapterId(id), true);
  const chooseLanguages = (...languages: string[]) =>
    db
      .update(mangaIdentities)
      .set({ chapterSelectionJson: { kind: 'only', tags: languages } })
      .where(eq(mangaIdentities.id, mangaId))
      .run();
  const download = async (id: string, status: 'complete' | 'failed' | 'downloading') => {
    await upsertDownload(db, { chapterId: id, mangaId, providerId: 'prov-a', status });
  };
  /** The same title on a card, on the Continue shelf, and in the stored count sorts read. */
  const unread = async () => {
    const entry = await getLibraryEntryForManga(db, mangaId);
    const stats = (await getLibraryChapterStats(db, [entry!])).get(entry!.id)!;
    const page = await listLibraryEntryPage(db, { limit: 10 });
    expect(page.items[0]?.unreadCount).toBe(stats.unreadCount);
    return { total: stats.chapterCount, unread: stats.unreadCount, stored: entry!.unreadCount };
  };
  const offline = async () => (await listMangaOfflineSummaries(db, [mangaId]))[0];
  return { db, mangaId, otherMapping, read, chooseLanguages, download, unread, offline };
}

const TWO_LANGUAGES: readonly Release[] = [
  { id: 'en-1', index: 1, language: 'en', title: 'Vol. 1 Ch. 1 - The Door', volume: '1' },
  { id: 'es-1', index: 1, language: 'es', title: 'Capítulo 1: La puerta' },
  { id: 'es-1b', index: 1, language: 'es' },
  { id: 'en-2', index: 2, language: 'en' },
  { id: 'es-2', index: 2, language: 'es' },
  { id: 'en-3', index: 3, language: 'en' },
];

describe('chapters counted once per number', () => {
  it('Given a chapter in two languages, Then it is one unread chapter until either is read', async () => {
    const title = await setup(TWO_LANGUAGES);
    expect(await title.unread()).toMatchObject({ total: 3, unread: 3 });

    await title.read('en-1');
    expect(await title.unread()).toEqual({ total: 3, unread: 2, stored: 2 });
  });

  it('Given a chapter read in English, When the title is set to Spanish, Then it stays read', async () => {
    const title = await setup(TWO_LANGUAGES);
    title.chooseLanguages('es');
    await title.read('en-1');
    expect(await title.unread()).toEqual({ total: 2, unread: 1, stored: 1 });
  });

  it('never merges chapters that only share a place: no number, or numbers restarting per volume', async () => {
    const title = await setup([
      { id: 'extra-en', index: 1, language: 'en', title: 'Extra' },
      { id: 'extra-es', index: 1, language: 'es', title: 'Especial' },
      { id: 'v1', index: 2, language: 'en', volume: '1' },
      { id: 'v2', index: 2, language: 'en', volume: '2' },
      { id: 'v2-es', index: 2, language: 'es', volume: '2' },
    ]);
    await title.read('v2-es');
    expect(await title.unread()).toEqual({ total: 4, unread: 3, stored: 3 });
  });

  it('counts offline chapters in the same unit, for the source and languages being read', async () => {
    const title = await setup([
      ...TWO_LANGUAGES,
      { id: 'other-9', index: 9, language: 'en', mapping: toProviderMappingId('map-other') },
    ]);
    await title.download('en-1', 'complete');
    await title.download('es-1', 'failed');
    await title.download('es-2', 'failed');
    await title.download('en-3', 'downloading');
    expect(await title.offline()).toMatchObject({
      totalChapters: 3,
      offlineChapters: 1,
      failedChapters: 1,
    });

    title.chooseLanguages('es');
    expect(await title.offline()).toMatchObject({
      totalChapters: 2,
      offlineChapters: 0,
      failedChapters: 2,
    });
  });

  it('leaves a title out of Recently updated once every chapter is read in some language', async () => {
    const title = await setup(TWO_LANGUAGES);
    await title.read('en-1');
    await title.read('es-2');
    const updated = async () => (await listLibraryRecentlyUpdated(title.db, { limit: 5 })).length;
    expect(await updated()).toBe(1);
    await title.read('en-3');
    expect(await updated()).toBe(0);
  });
});
