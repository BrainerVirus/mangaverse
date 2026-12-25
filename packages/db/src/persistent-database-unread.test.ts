// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toChapterId } from '@app/shared';
import { createMemoryPersistedBytesStore } from './persisted-bytes-store.js';
import { openPersistentDatabase } from './persistent-database.js';
import { upsertChapterMetadata } from './repositories/chapters.js';
import { createMangaIdentityWithInitialMapping } from './repositories/identities.js';
import { addLibraryEntry, getLibraryEntryForManga } from './repositories/library.js';
import { libraryEntries } from './schema.js';
import { createSqlJsHarness } from './testing/sqljs-harness.js';

describe('stored unread counts', () => {
  it('Given counts stored one per language, When the library opens, Then they are recounted once', async () => {
    const { db, raw, sqlModule } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Two languages',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-a',
      providerMangaId: 'remote',
    });
    if (!created.ok) throw new Error('identity setup failed');
    const { mangaId, mappingId } = created.value;
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    for (const language of ['en', 'es']) {
      await upsertChapterMetadata(db, {
        chapterId: toChapterId(language),
        mangaId,
        providerMappingId: mappingId,
        releaseId: language,
        language,
        title: 'Chapter 1',
        index: 1,
      });
    }
    db.update(libraryEntries).set({ unreadCount: 2 }).run();

    const store = createMemoryPersistedBytesStore();
    await store.write(raw.export(), 0);
    const open = () =>
      openPersistentDatabase({
        store,
        sqlModule,
        migrations: { journal: { version: '0', dialect: 'sqlite', entries: [] }, files: [] },
      });
    const first = await open();
    expect((await getLibraryEntryForManga(first.db, mangaId))?.unreadCount).toBe(1);

    // Later opens leave the count alone: whatever changes it writes it.
    first.db.update(libraryEntries).set({ unreadCount: 7 }).run();
    await first.flush();
    first.close();
    const second = await open();
    expect((await getLibraryEntryForManga(second.db, mangaId))?.unreadCount).toBe(7);
    second.close();
  });
});
