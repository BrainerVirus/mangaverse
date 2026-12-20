import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  APP_SETTINGS_STORAGE_KEY,
  BACKUP_SCHEMA_VERSION,
  getDefaultAppSettings,
  getDefaultReaderSettings,
  validateBackupDocument,
  toChapterPageId,
  toProviderId,
  toExtensionInstallId,
  type BackupDocumentV1,
  type ExtensionInstallMetadata,
  type MangaId,
} from '@app/shared';
import {
  addLibraryEntry,
  addProviderMapping,
  appendReadingHistory,
  appendSearchHistory,
  applyBackupRestore,
  clearAllCacheEntries,
  clearSearchHistory,
  countSearchHistory,
  createLibraryCategory,
  createMangaIdentityWithInitialMapping,
  deleteCacheEntries,
  exportBackupDocumentV1,
  getChapter,
  getChapterReadState,
  getLibraryEntryForManga,
  getMangaIdentity,
  getAppSetting,
  getAppSettings,
  getReaderSettings,
  getThemeDefinition,
  getThemeSettings,
  getProviderSettingsRecord,
  listChapterReadStates,
  listChapterWindow,
  listChaptersForManga,
  listInstalledExtensions,
  listLibraryCategories,
  listLibraryEntries,
  listMigrationHistory,
  listReadingHistory,
  listRecentReadingHistory,
  previewBackupRestore,
  recordMigrationHistory,
  setLibraryCategoryPinned,
  setLibraryEntryActiveProviderMapping,
  setLibraryEntryCategories,
  summarizeCacheStorage,
  upsertAppSettings,
  upsertCacheEntry,
  updateLibraryEntryReadingProgress,
  upsertChapterReadState,
  upsertChapterWithPages,
  upsertInstalledExtension,
  upsertProviderSettingsRecord,
  upsertThemeDefinition,
  upsertThemeSettings,
  writeAuthSession,
  withTransaction,
} from './index.js';
import { migrateDatabaseToLatest } from './node.js';
import { createSqlJsHarness } from './testing/sqljs-harness.js';
import {
  appSettings,
  categories,
  chapterReadState,
  libraryEntries,
  migrationHistory,
  readerPreferences,
  readingHistory,
  themePreferences,
} from './schema.js';

/** Converts a canonical v5 document into the legacy v1-v4 shape for compatibility tests. */
function toLegacyDocument(doc: BackupDocumentV1, version: 1 | 2 | 3 | 4): Record<string, unknown> {
  const legacy = structuredClone(doc) as unknown as Record<string, unknown>;
  legacy['schemaVersion'] = version;
  legacy['installedExtensions'] = [];
  legacy['providerSettings'] = { providerSnapshots: [] };
  delete legacy['sourceReferences'];
  if (legacy['appSettings'] !== undefined) {
    legacy['appSettings'] = {
      ...getDefaultAppSettings(),
      ...(legacy['appSettings'] as Record<string, unknown>),
    };
  }
  const chapters = legacy['chapters'] as Record<string, unknown>[] | undefined;
  if (chapters !== undefined) {
    legacy['chapters'] = chapters.map((chapter) => {
      const { providerChapterId, releaseId, language, ...rest } = chapter;
      return {
        ...rest,
        ...(providerChapterId !== null && providerChapterId !== undefined
          ? { providerChapterId }
          : {}),
        ...(releaseId !== null && releaseId !== undefined ? { releaseId } : {}),
        ...(language !== 'und' && language !== undefined ? { language } : {}),
      };
    });
  }
  return legacy;
}

describe('@app/db', () => {
  it('applies migrations idempotently on sql.js', async () => {
    const { raw, db } = await createSqlJsHarness();
    expect(db).toBeDefined();
    migrateDatabaseToLatest(raw);
    migrateDatabaseToLatest(raw);
    const tables = raw.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='manga_identities'",
    );
    expect(tables.length).toBeGreaterThan(0);
  });

  it('creates identity, library entry, chapter progress, and exports a valid backup', async () => {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Test Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-a',
      providerMangaId: 'remote-1',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const { mangaId, mappingId } = created.value;

    const lib = await addLibraryEntry(db, { mangaId, status: 'reading' });
    expect(lib.ok).toBe(true);

    const chapterId = await upsertChapterWithPages(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: toProviderId('prov-a'),
      providerChapterId: 'ch-remote-1',
      title: 'Chapter 1',
      index: 1,
      pages: [
        {
          id: toChapterPageId(crypto.randomUUID()),
          index: 0,
          image: { url: 'https://example.com/1.png' },
        },
      ],
    });
    expect(chapterId.ok).toBe(true);
    if (!chapterId.ok) return;

    const read = await upsertChapterReadState(db, {
      chapterId: chapterId.value,
      mangaId,
      progress: { readPercent: 50, lastPageIndex: 0, completed: false },
    });
    expect(read.ok).toBe(true);

    await appendReadingHistory(db, {
      mangaId,
      chapterId: chapterId.value,
      providerMappingId: mappingId,
    });

    const history = await listRecentReadingHistory(db, 5);
    expect(history.length).toBe(1);

    await appendSearchHistory(db, { query: 'naruto', providerId: 'prov-a' });

    const manifest = {
      id: toProviderId('prov-a'),
      name: 'Provider A',
      version: '1.0.0',
      source: { url: 'https://example.com/src' },
      compatibility: { platforms: ['web'] as const },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http' as const],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    };

    const extMeta: ExtensionInstallMetadata = {
      id: toExtensionInstallId('ext-1'),
      manifest,
      sourceUrl: 'https://example.com/ext',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: new Date().toISOString(),
      state: 'installed',
      health: 'ok',
      warnings: [],
    };
    const extUpsert = await upsertInstalledExtension(db, extMeta);
    expect(extUpsert.ok).toBe(true);

    const doc = await exportBackupDocumentV1(db, {
      createdAt: new Date().toISOString(),
      appVersion: '0.0.0-test',
    });
    expect(doc.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    const validated = validateBackupDocument(doc);
    expect(validated.ok).toBe(true);

    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
  });

  it('runs synchronous writes inside withTransaction', async () => {
    const { db } = await createSqlJsHarness();
    const now = new Date().toISOString();
    const settings = getDefaultReaderSettings();
    withTransaction(db, (tx) => {
      tx.insert(readerPreferences)
        .values({
          id: 'global',
          settingsJson: settings as unknown as Record<string, unknown>,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: readerPreferences.id,
          set: {
            settingsJson: settings as unknown as Record<string, unknown>,
            updatedAt: now,
          },
        });
    });
    const loaded = await getReaderSettings(db);
    expect(loaded.readingMode).toBe(settings.readingMode);
  });

  it('keeps unrelated reader settings when legacy or invalid shortcuts are stored', async () => {
    const { db } = await createSqlJsHarness();
    const now = new Date().toISOString();
    const { keyboardShortcuts: _omitted, ...legacy } = {
      ...getDefaultReaderSettings(),
      readingMode: 'rtl' as const,
      doubleTapZoom: 2.25,
    };

    await db.insert(readerPreferences).values({
      id: 'global',
      settingsJson: legacy as unknown as Record<string, unknown>,
      updatedAt: now,
    });

    const migrated = await getReaderSettings(db);
    expect(migrated.readingMode).toBe('rtl');
    expect(migrated.doubleTapZoom).toBe(2.25);
    expect(migrated.keyboardShortcuts).toEqual([]);

    await db
      .update(readerPreferences)
      .set({
        settingsJson: {
          ...legacy,
          keyboardShortcuts: [{ action: 'teleport', key: 'x' }],
        } as unknown as Record<string, unknown>,
      })
      .where(eq(readerPreferences.id, 'global'));

    const sanitized = await getReaderSettings(db);
    expect(sanitized.readingMode).toBe('rtl');
    expect(sanitized.doubleTapZoom).toBe(2.25);
    expect(sanitized.keyboardShortcuts).toEqual([]);
  });

  it('rolls back writes when a synchronous error is thrown inside withTransaction', async () => {
    const { db } = await createSqlJsHarness();
    const now = new Date().toISOString();
    const settings = getDefaultReaderSettings();
    expect(() => {
      withTransaction(db, (tx) => {
        tx.insert(readerPreferences)
          .values({
            id: 'doomed',
            settingsJson: settings as unknown as Record<string, unknown>,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: readerPreferences.id,
            set: {
              settingsJson: settings as unknown as Record<string, unknown>,
              updatedAt: now,
            },
          });
        throw new Error('abort transaction');
      });
    }).toThrow('abort transaction');

    const row = db
      .select({ id: readerPreferences.id })
      .from(readerPreferences)
      .where(eq(readerPreferences.id, 'doomed'))
      .get();
    expect(row).toBeUndefined();
  });

  it('reports duplicate remote mappings in restore preview', async () => {
    const { db } = await createSqlJsHarness();
    const doc = {
      schemaVersion: 4,
      metadata: { createdAt: new Date().toISOString(), appVersion: 't' },
      library: [],
      mangaIdentities: [
        {
          id: 'm1',
          canonicalTitle: 'A',
          alternativeTitles: [],
          authors: [],
          artists: [],
          tags: [],
          status: 'unknown',
          contentRating: 'unknown',
          providerMappings: [
            {
              id: 'map1',
              providerId: 'p',
              providerMangaId: 'same',
            },
            {
              id: 'map2',
              providerId: 'p',
              providerMangaId: 'same',
            },
          ],
          defaultProviderMappingId: 'map1',
          merged: false,
        },
      ],
      installedExtensions: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { presetId: 'default', dark: false },
    };
    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
    expect(preview.previewIssues.some((i) => i.code === 'restore.duplicate_remote_mapping')).toBe(
      true,
    );
  });

  it('loads a round-tripped identity', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Roundtrip',
      status: 'completed',
      contentRating: 'safe',
      providerId: 'prov-b',
      providerMangaId: 'remote-b',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const identity = await getMangaIdentity(db, created.value.mangaId);
    expect(identity?.canonicalTitle).toBe('Roundtrip');
    const entries = await listLibraryEntries(db);
    expect(entries.length).toBe(0);
  });

  it('rejects setting active mapping from a different manga', async () => {
    const { db } = await createSqlJsHarness();
    const a = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Manga A',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-x',
      providerMangaId: 'remote-x',
    });
    const b = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Manga B',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-y',
      providerMangaId: 'remote-y',
    });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    const lib = await addLibraryEntry(db, { mangaId: a.value.mangaId, status: 'reading' });
    expect(lib.ok).toBe(true);
    if (!lib.ok) return;

    const result = await setLibraryEntryActiveProviderMapping(db, lib.value, b.value.mappingId);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error.code).toBe('db.library.mapping_wrong_manga');
  });

  it('rejects chapter upsert when mapping does not belong to the manga', async () => {
    const { db } = await createSqlJsHarness();
    const a = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Manga A',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-x',
      providerMangaId: 'remote-x',
    });
    const b = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Manga B',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-y',
      providerMangaId: 'remote-y',
    });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    const result = await upsertChapterWithPages(db, {
      mangaId: a.value.mangaId,
      providerMappingId: b.value.mappingId,
      title: 'Bad Chapter',
      index: 1,
      pages: [],
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error.code).toBe('db.chapters.mapping_wrong_manga');
  });

  it('rejects read state when chapter and manga do not match', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-x',
      providerMangaId: 'remote-x',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const ch = await upsertChapterWithPages(db, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    expect(ch.ok).toBe(true);
    if (!ch.ok) return;

    const result = await upsertChapterReadState(db, {
      chapterId: ch.value,
      mangaId: 'wrong-manga-id' as MangaId,
      progress: { readPercent: 0, lastPageIndex: 0, completed: false },
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error.code).toBe('db.read_state.manga_chapter_mismatch');
  });

  it('keeps newer progress and same-instant furthest progress atomically', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Progress Ordering Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-progress',
      providerMangaId: 'progress-1',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const library = await addLibraryEntry(db, {
      mangaId: created.value.mangaId,
      status: 'reading',
    });
    expect(library.ok).toBe(true);

    const chapter = await upsertChapterWithPages(db, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    expect(chapter.ok).toBe(true);
    if (!chapter.ok) return;

    const newer = '2026-01-01T00:00:10.000Z';
    const older = '2026-01-01T00:00:01.000Z';
    const write = (updatedAt: string, lastPageIndex: number, readPercent: number) =>
      upsertChapterReadState(db, {
        chapterId: chapter.value,
        mangaId: created.value.mangaId,
        progress: { readPercent, lastPageIndex, completed: false, updatedAt },
      });

    await write(newer, 2, 20);
    await write(older, 9, 90);
    let state = await getChapterReadState(db, chapter.value);
    expect(state?.progress.lastPageIndex).toBe(2);

    await write(newer, 4, 40);
    await write(newer, 4, 55);
    await write(newer, 4, 45);
    state = await getChapterReadState(db, chapter.value);
    expect(state?.progress.lastPageIndex).toBe(4);
    expect(state?.progress.readPercent).toBe(55);

    await upsertChapterReadState(db, {
      chapterId: chapter.value,
      mangaId: created.value.mangaId,
      progress: { readPercent: 55, lastPageIndex: 4, completed: true, updatedAt: newer },
    });
    await upsertChapterReadState(db, {
      chapterId: chapter.value,
      mangaId: created.value.mangaId,
      progress: { readPercent: 55, lastPageIndex: 4, completed: false, updatedAt: newer },
    });
    state = await getChapterReadState(db, chapter.value);
    expect(state?.progress.completed).toBe(true);

    // Only stale events lose: a later event replaces a higher page/percent.
    await write('2026-01-01T00:00:20.000Z', 1, 10);
    state = await getChapterReadState(db, chapter.value);
    expect(state?.progress.lastPageIndex).toBe(1);
    expect(state?.progress.readPercent).toBe(10);
    expect(state?.progress.completed).toBe(false);

    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: chapter.value,
      progressPercent: 40,
      updatedAt: newer,
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: chapter.value,
      progressPercent: 90,
      updatedAt: older,
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: chapter.value,
      progressPercent: 60,
      updatedAt: newer,
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: chapter.value,
      progressPercent: 50,
      updatedAt: newer,
    });

    const entry = await getLibraryEntryForManga(db, created.value.mangaId);
    expect(entry?.progressPercent).toBe(60);

    // A later event wins even with a lower percent; only stale events lose.
    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: chapter.value,
      progressPercent: 5,
      updatedAt: '2026-01-01T00:00:20.000Z',
    });
    const afterNewerLower = await getLibraryEntryForManga(db, created.value.mangaId);
    expect(afterNewerLower?.progressPercent).toBe(5);

    // A restored backup can carry a resume chapter with no updatedAt; that
    // sentinel shape must not permanently freeze future progress.
    await db
      .update(libraryEntries)
      .set({ updatedAt: null })
      .where(eq(libraryEntries.mangaId, created.value.mangaId));
    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: chapter.value,
      progressPercent: 70,
      updatedAt: newer,
    });
    const afterNull = await getLibraryEntryForManga(db, created.value.mangaId);
    expect(afterNull?.progressPercent).toBe(70);
  });

  it('reports remote mapping collisions with current database', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Existing Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-col',
      providerMangaId: 'collision-id',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const doc = {
      schemaVersion: 4,
      metadata: { createdAt: new Date().toISOString(), appVersion: 't' },
      library: [],
      mangaIdentities: [
        {
          id: 'other-manga',
          canonicalTitle: 'Other Manga',
          alternativeTitles: [],
          authors: [],
          artists: [],
          tags: [],
          status: 'unknown',
          contentRating: 'unknown',
          providerMappings: [
            {
              id: 'map-col',
              providerId: 'prov-col',
              providerMangaId: 'collision-id',
            },
          ],
          defaultProviderMappingId: 'map-col',
          merged: false,
        },
      ],
      installedExtensions: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { presetId: 'default', dark: false },
    };
    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
    expect(preview.previewIssues.some((i) => i.code === 'restore.remote_collision_with_db')).toBe(
      true,
    );
  });

  it('enforces foreign keys on invalid references', async () => {
    const { db } = await createSqlJsHarness();
    await expect(
      db.insert(libraryEntries).values({
        id: 'bad-entry',
        mangaId: 'nonexistent-manga',
        favorite: false,
        status: 'reading',
        unreadCount: 0,
        addedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    ).rejects.toThrow(/FOREIGN KEY/i);
  });

  it('applies a valid backup to an empty database', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(sourceDb, {
      canonicalTitle: 'Restore Me',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-restore',
      providerMangaId: 'remote-restore',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await addLibraryEntry(sourceDb, { mangaId: created.value.mangaId, status: 'reading' });

    const doc = await exportBackupDocumentV1(sourceDb, {
      createdAt: new Date().toISOString(),
      appVersion: '0.0.0-test',
    });

    const { db: targetDb } = await createSqlJsHarness();
    const result = await applyBackupRestore(targetDb, doc);
    expect(result.ok).toBe(true);

    const entries = await listLibraryEntries(targetDb);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.status).toBe('reading');

    const identity = await getMangaIdentity(targetDb, created.value.mangaId);
    expect(identity?.canonicalTitle).toBe('Restore Me');
  });

  it('restores a v3 backup with pre-PR free-form shortcuts using defaults', async () => {
    const { db } = await createSqlJsHarness();
    const doc = {
      schemaVersion: 3,
      metadata: { createdAt: new Date().toISOString(), appVersion: 't' },
      library: [],
      mangaIdentities: [],
      installedExtensions: [],
      readerSettings: {
        ...getDefaultReaderSettings(),
        readingMode: 'vertical',
        fitMode: 'height',
        verticalGapPx: 24,
        keyboardShortcuts: [
          { action: 'teleport', key: 'x' },
          { action: 'nextPage', key: 'Tab' },
        ],
      },
      providerSettings: { providerSnapshots: [] },
      themeSettings: { themeId: 'default', dark: false },
    };

    const result = await applyBackupRestore(db, doc);
    expect(result.ok).toBe(true);

    const settings = await getReaderSettings(db);
    expect(settings.keyboardShortcuts).toEqual([]);
    expect(settings.readingMode).toBe('vertical');
    expect(settings.fitMode).toBe('height');
    expect(settings.verticalGapPx).toBe(24);
  });

  it('blocks restore when preview reports error severity issues', async () => {
    const { db } = await createSqlJsHarness();
    const doc = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      metadata: { createdAt: new Date().toISOString(), appVersion: 't' },
      library: [
        {
          id: 'le1',
          mangaId: 'missing',
          favorite: false,
          categoryIds: [],
          status: 'reading',
          unreadCount: 0,
        },
      ],
      mangaIdentities: [],
      sourceReferences: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { presetId: 'default', dark: false },
    };

    const result = await applyBackupRestore(db, doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('backup.restore.blocked');
  });

  it('merges pre-0003 duplicate library entries on preview and apply', async () => {
    const { db } = await createSqlJsHarness();
    const doc = {
      schemaVersion: 1,
      metadata: { createdAt: new Date().toISOString(), appVersion: 't' },
      library: [
        {
          id: 'lib-keeper',
          mangaId: 'm-dup',
          favorite: false,
          categoryIds: ['cat-a', 'cat-b'],
          status: 'on_hold',
          unreadCount: 4,
          lastReadChapterId: 'ch-keeper',
          activeProviderMappingId: 'map-1',
          progressPercent: 20,
          notes: 'keeper note',
          addedAt: '2025-01-10T00:00:00.000Z',
          updatedAt: '2025-02-01T00:00:00.000Z',
        },
        {
          id: 'lib-loser',
          mangaId: 'm-dup',
          favorite: true,
          categoryIds: ['cat-b', 'cat-c'],
          status: 'reading',
          unreadCount: 9,
          lastReadChapterId: 'ch-loser',
          progressPercent: 75,
          notes: 'loser note',
          addedAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-15T00:00:00.000Z',
        },
      ],
      mangaIdentities: [
        {
          id: 'm-dup',
          canonicalTitle: 'Duplicate Manga',
          alternativeTitles: [],
          authors: [],
          artists: [],
          tags: [],
          status: 'unknown',
          contentRating: 'unknown',
          providerMappings: [{ id: 'map-1', providerId: 'prov-1', providerMangaId: 'remote-1' }],
          defaultProviderMappingId: 'map-1',
          merged: false,
        },
      ],
      installedExtensions: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { themeId: 'default', dark: false },
    };

    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
    expect(preview.previewIssues).toContainEqual(
      expect.objectContaining({
        code: 'restore.library_duplicates_merged',
        severity: 'warning',
        details: { mangaId: 'm-dup', keptId: 'lib-keeper', droppedCount: 1 },
      }),
    );
    // The merged resume pointer names a chapter this database never had, and
    // v1 carries no chapter section to restore it from: clear it instead.
    expect(preview.previewIssues).toContainEqual(
      expect.objectContaining({
        code: 'restore.library_resume_chapter_dropped',
        severity: 'warning',
      }),
    );

    const result = await applyBackupRestore(db, doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.library).toEqual([
      {
        id: 'lib-keeper',
        mangaId: 'm-dup',
        favorite: true,
        categoryIds: ['cat-a', 'cat-b', 'cat-c'],
        status: 'on_hold',
        unreadCount: 4,
        activeProviderMappingId: 'map-1',
        notes: 'keeper note',
        addedAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-02-01T00:00:00.000Z',
      },
    ]);

    const entries = await listLibraryEntries(db);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: 'lib-keeper',
      favorite: true,
      status: 'on_hold',
      unreadCount: 4,
      activeProviderMappingId: 'map-1',
      notes: 'keeper note',
      addedAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-02-01T00:00:00.000Z',
    });
    expect(entries[0]?.lastReadChapterId).toBeUndefined();
    expect(entries[0]?.progressPercent).toBeUndefined();
  });

  it('rejects a backup with authors: null before touching local data', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const exportedFrom = await createMangaIdentityWithInitialMapping(sourceDb, {
      canonicalTitle: 'Exported',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-export',
      providerMangaId: 'remote-export',
    });
    expect(exportedFrom.ok).toBe(true);
    const exported = await exportBackupDocumentV1(sourceDb, {
      createdAt: new Date().toISOString(),
      appVersion: '0.0.0-test',
    });

    const { db } = await createSqlJsHarness();
    const local = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Local Keep',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-local',
      providerMangaId: 'remote-local',
    });
    expect(local.ok).toBe(true);
    if (!local.ok) return;
    await addLibraryEntry(db, { mangaId: local.value.mangaId, status: 'reading' });

    const malformed = structuredClone(exported) as unknown as {
      mangaIdentities: { authors: unknown }[];
    };
    malformed.mangaIdentities[0]!.authors = null;

    const result = await applyBackupRestore(db, malformed);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('backup.invalid');
    expect(result.error.message).toContain('mangaIdentities.0.authors');

    const entries = await listLibraryEntries(db);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.mangaId).toBe(local.value.mangaId);
    expect((await getMangaIdentity(db, local.value.mangaId))?.canonicalTitle).toBe('Local Keep');
  });

  it('summarizes and clears cache metadata and search history', async () => {
    const { db } = await createSqlJsHarness();

    await upsertCacheEntry(db, {
      providerId: 'prov-a',
      mangaId: 'manga-1',
      cacheKind: 'chapter',
    });
    await upsertCacheEntry(db, {
      providerId: 'prov-b',
      mangaId: 'manga-2',
      cacheKind: 'chapter',
    });
    await appendSearchHistory(db, { query: 'chainsaw man' });

    const summary = await summarizeCacheStorage(db);
    expect(summary.totalCount).toBe(2);
    expect(summary.byProvider).toEqual([
      { providerId: 'prov-a', count: 1, bytes: 0 },
      { providerId: 'prov-b', count: 1, bytes: 0 },
    ]);

    expect(await countSearchHistory(db)).toBe(1);
    expect(await clearAllCacheEntries(db)).toBe(2);
    expect(await clearSearchHistory(db)).toBe(1);
    expect((await summarizeCacheStorage(db)).totalCount).toBe(0);
    expect(await countSearchHistory(db)).toBe(0);
  });

  it('deletes cache entries in one statement and tolerates missing ids', async () => {
    const { db } = await createSqlJsHarness();
    const first = await upsertCacheEntry(db, {
      providerId: 'prov-a',
      mangaId: 'manga-1',
      cacheKind: 'page',
    });
    const second = await upsertCacheEntry(db, {
      providerId: 'prov-a',
      mangaId: 'manga-2',
      cacheKind: 'page',
    });
    await upsertCacheEntry(db, { providerId: 'prov-b', mangaId: 'manga-3', cacheKind: 'cover' });

    expect(await deleteCacheEntries(db, [first, second, 'missing'])).toBe(2);
    expect(await deleteCacheEntries(db, [first])).toBe(0);
    expect(await deleteCacheEntries(db, [])).toBe(0);
    expect((await summarizeCacheStorage(db)).totalCount).toBe(1);
  });
});

const CUSTOM_THEME = {
  schemaVersion: 1 as const,
  id: 'custom:integration',
  name: 'Integration Custom',
  basedOn: 'sakura',
  light: {
    seeds: {
      background: 'oklch(0.98 0.01 350)',
      foreground: '#4a2c36',
      accent: '#ffd6e3',
      primary: '#d4577a',
      surface: '#fff0f4',
      border: '#f5ccd8',
      readerBackground: '#fff7f9',
      destructive: '#dc2626',
      success: '#16a34a',
      warning: '#d97706',
    },
    overrides: { '--ring': '#d4577a' },
  },
  dark: {
    seeds: {
      background: '#1a1014',
      foreground: '#fce7ef',
      accent: '#3d2430',
      primary: '#f472b6',
      surface: '#261820',
      border: '#4a2c36',
      readerBackground: '#140c10',
      destructive: '#f87171',
      success: '#4ade80',
      warning: '#fbbf24',
    },
  },
};

describe('theme settings and custom theme storage', () => {
  it('reports the default theme, Hanko Pop in light, when no settings row exists', async () => {
    const { db, raw } = await createSqlJsHarness();

    expect(await getThemeSettings(db)).toEqual({ themeId: 'hanko-pop', dark: false });
    expect(raw.exec('SELECT COUNT(*) FROM theme_preferences')[0]?.values[0]?.[0]).toBe(0);
  });

  it('maps a legacy preset_id row to themeId without rewriting it', async () => {
    const { db, raw } = await createSqlJsHarness();
    await db.insert(themePreferences).values({ id: 'global', presetId: 'sakura', dark: true });

    expect(await getThemeSettings(db)).toEqual({ themeId: 'sakura', dark: true });

    const stored = raw.exec('SELECT preset_id FROM theme_preferences')[0]?.values[0]?.[0];
    expect(stored).toBe('sakura');
  });

  it('round-trips a custom theme through export and restore', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const saved = await upsertThemeDefinition(sourceDb, CUSTOM_THEME);
    expect(saved.ok).toBe(true);
    await upsertThemeSettings(sourceDb, { themeId: CUSTOM_THEME.id, dark: true });

    const doc = await exportBackupDocumentV1(sourceDb, {
      createdAt: new Date().toISOString(),
      appVersion: '0.0.0-test',
    });
    expect(doc.themes).toHaveLength(1);
    expect(doc.themes[0]?.id).toBe(CUSTOM_THEME.id);
    expect(doc.themeSettings).toEqual({ themeId: CUSTOM_THEME.id, dark: true });
    expect(validateBackupDocument(doc).ok).toBe(true);

    const { db: targetDb } = await createSqlJsHarness();
    const restored = await applyBackupRestore(targetDb, doc);
    expect(restored.ok).toBe(true);
    expect(await getThemeDefinition(targetDb, CUSTOM_THEME.id)).toEqual(CUSTOM_THEME);
    expect(await getThemeSettings(targetDb)).toEqual({ themeId: CUSTOM_THEME.id, dark: true });
  });

  it('persists appearance and the pet override, and a row without them still reads as before', async () => {
    const { db } = await createSqlJsHarness();
    await db.insert(themePreferences).values({ id: 'global', presetId: 'gekiga', dark: false });
    expect(await getThemeSettings(db)).toEqual({ themeId: 'gekiga', dark: false });

    await upsertThemeSettings(db, {
      themeId: 'gekiga',
      dark: true,
      appearance: 'system',
      pet: 'momo',
    });
    expect(await getThemeSettings(db)).toEqual({
      themeId: 'gekiga',
      dark: true,
      appearance: 'system',
      pet: 'momo',
    });

    await upsertThemeSettings(db, { themeId: 'gekiga', dark: true });
    expect(await getThemeSettings(db)).toEqual({ themeId: 'gekiga', dark: true });
  });

  it('reads an unknown stored pet as auto and an unknown appearance as unset', async () => {
    const { db, raw } = await createSqlJsHarness();
    await db.insert(themePreferences).values({ id: 'global', presetId: 'gekiga', dark: false });
    raw.run("UPDATE theme_preferences SET appearance = 'sepia', pet = 'dragon'");

    expect(await getThemeSettings(db)).toEqual({ themeId: 'gekiga', dark: false, pet: 'auto' });
  });

  it('round-trips appearance and the pet override through export and restore', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    await upsertThemeSettings(sourceDb, {
      themeId: 'neon-yatai',
      dark: true,
      appearance: 'dark',
      pet: 'kiko',
    });

    const doc = await exportBackupDocumentV1(sourceDb, {
      createdAt: new Date().toISOString(),
      appVersion: '0.0.0-test',
    });
    expect(doc.themeSettings).toEqual({
      themeId: 'neon-yatai',
      dark: true,
      appearance: 'dark',
      pet: 'kiko',
    });
    expect(validateBackupDocument(doc).ok).toBe(true);

    const { db: targetDb } = await createSqlJsHarness();
    expect((await applyBackupRestore(targetDb, doc)).ok).toBe(true);
    expect(await getThemeSettings(targetDb)).toEqual({
      themeId: 'neon-yatai',
      dark: true,
      appearance: 'dark',
      pet: 'kiko',
    });
  });

  it('persists the status style and animation, reads unknown values as unset and clears them with the row', async () => {
    const { db, raw } = await createSqlJsHarness();
    await db.insert(themePreferences).values({ id: 'global', presetId: 'gekiga', dark: false });
    expect(await getThemeSettings(db)).toEqual({ themeId: 'gekiga', dark: false });

    await upsertThemeSettings(db, {
      themeId: 'gekiga',
      dark: false,
      statusStyle: 'broken-koma',
      statusAnimation: 'stamp-impact',
    });
    expect(await getThemeSettings(db)).toEqual({
      themeId: 'gekiga',
      dark: false,
      statusStyle: 'broken-koma',
      statusAnimation: 'stamp-impact',
    });

    raw.run("UPDATE theme_preferences SET status_style = 'neon', status_animation = 'wobble'");
    expect(await getThemeSettings(db)).toEqual({ themeId: 'gekiga', dark: false });

    await upsertThemeSettings(db, { themeId: 'gekiga', dark: false });
    expect(await getThemeSettings(db)).toEqual({ themeId: 'gekiga', dark: false });
  });

  it('round-trips the status style and animation through export and restore, and an old backup restores to the defaults', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    await upsertThemeSettings(sourceDb, {
      themeId: 'mecha-draft',
      dark: true,
      statusStyle: 'hanko-kun',
      statusAnimation: 'panel-slide',
    });
    const doc = await exportBackupDocumentV1(sourceDb, {
      createdAt: new Date().toISOString(),
      appVersion: '0.0.0-test',
    });
    expect(doc.themeSettings).toEqual({
      themeId: 'mecha-draft',
      dark: true,
      statusStyle: 'hanko-kun',
      statusAnimation: 'panel-slide',
    });
    expect(validateBackupDocument(doc).ok).toBe(true);

    const { db: targetDb } = await createSqlJsHarness();
    expect((await applyBackupRestore(targetDb, doc)).ok).toBe(true);
    expect(await getThemeSettings(targetDb)).toEqual(doc.themeSettings);

    // A backup written before the status options (or with unknown values) restores clean.
    const oldDoc = {
      ...doc,
      themeSettings: {
        themeId: 'mecha-draft',
        dark: true,
        statusStyle: 'retro',
        statusAnimation: 3,
      },
    };
    expect(validateBackupDocument(oldDoc).ok).toBe(true);
    expect((await applyBackupRestore(targetDb, oldDoc)).ok).toBe(true);
    expect(await getThemeSettings(targetDb)).toEqual({ themeId: 'mecha-draft', dark: true });
  });

  it('reports that a backup without themes removes local custom themes', async () => {
    const { db } = await createSqlJsHarness();
    expect((await upsertThemeDefinition(db, CUSTOM_THEME)).ok).toBe(true);

    const doc = {
      schemaVersion: 1,
      metadata: { createdAt: new Date().toISOString(), appVersion: 't' },
      library: [],
      mangaIdentities: [],
      installedExtensions: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { presetId: 'default', dark: false },
    };

    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
    expect(
      preview.previewIssues.find((issue) => issue.code === 'restore.destructive.themes_removed'),
    ).toMatchObject({ severity: 'info', details: { count: 1 } });
  });

  it('accepts a legacy backup presetId and restores it as themeId', async () => {
    const { db } = await createSqlJsHarness();
    const doc = {
      schemaVersion: 4,
      metadata: { createdAt: new Date().toISOString(), appVersion: 't' },
      library: [],
      mangaIdentities: [],
      installedExtensions: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { presetId: 'high-contrast', dark: true },
    };

    const parsed = validateBackupDocument(doc);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.themeSettings).toEqual({ themeId: 'high-contrast', dark: true });
    expect(parsed.value.themes).toEqual([]);

    const result = await applyBackupRestore(db, doc);
    expect(result.ok).toBe(true);
    expect(await getThemeSettings(db)).toEqual({ themeId: 'high-contrast', dark: true });
  });
});

describe('app settings backup', () => {
  const metadata = { createdAt: new Date().toISOString(), appVersion: 'test' };

  it('round-trips shareable app preferences and keeps device/local settings out of the file', async () => {
    const { db } = await createSqlJsHarness();
    const saved = {
      ...getDefaultAppSettings(),
      explicitContent: true,
      reduceMotion: true,
      reduceTransparency: true,
      suspendCharacterShortcuts: true,
      contentLanguages: { kind: 'only' as const, tags: ['en', 'ja'] },
      lowMemoryMode: true,
      imageCacheLimitBytes: 1_048_576_000,
      locale: 'ja',
      dnsResolver: 'custom' as const,
      dnsCustomUrl: 'https://resolver.example/dns-query',
    };
    await upsertAppSettings(db, saved);

    const doc = await exportBackupDocumentV1(db, metadata);
    expect(doc.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(doc.appSettings).toEqual({
      explicitContent: true,
      showProviderErrors: true,
      contentLanguages: { kind: 'only', tags: ['en', 'ja'] },
      reduceMotion: true,
      reduceTransparency: true,
      suspendCharacterShortcuts: true,
      locale: 'ja',
    });
    expect(JSON.stringify(doc)).not.toContain('resolver.example');
    expect(validateBackupDocument(doc).ok).toBe(true);

    const editedLocal = {
      ...saved,
      explicitContent: false,
      contentLanguages: { kind: 'only' as const, tags: ['en'] },
      dnsResolver: 'quad9' as const,
      dnsCustomUrl: '',
      imageCacheLimitBytes: 600_000_000,
    };
    await upsertAppSettings(db, editedLocal);

    const restored = await applyBackupRestore(db, doc);
    expect(restored.ok).toBe(true);
    expect(await getAppSettings(db)).toEqual({
      ...editedLocal,
      explicitContent: true,
      contentLanguages: { kind: 'only', tags: ['en', 'ja'] },
      reduceMotion: true,
      reduceTransparency: true,
      suspendCharacterShortcuts: true,
      locale: 'ja',
    });
  });

  it('leaves local app settings untouched when a v2 backup has none', async () => {
    const { db } = await createSqlJsHarness();
    const local = {
      ...getDefaultAppSettings(),
      explicitContent: true,
      contentLanguages: { kind: 'all' as const },
    };
    await upsertAppSettings(db, local);

    const legacy = toLegacyDocument(await exportBackupDocumentV1(db, metadata), 2);
    delete legacy['appSettings'];
    expect(validateBackupDocument(legacy).ok).toBe(true);

    const restored = await applyBackupRestore(db, legacy);
    expect(restored.ok).toBe(true);
    expect(await getAppSettings(db)).toEqual(local);
  });
});

describe('backup v4 library organization and reading state', () => {
  const metadata = { createdAt: '2026-04-01T00:00:00.000Z', appVersion: 'test' };

  async function seedCoveredData(db: Awaited<ReturnType<typeof createSqlJsHarness>>['db']) {
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Covered Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-cover',
      providerMangaId: 'remote-cover',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;

    const entry = await addLibraryEntry(db, { mangaId, status: 'reading' });
    if (!entry.ok) throw new Error(entry.error.message);

    const category = await createLibraryCategory(db, { name: 'Fantasy', color: '#ff00aa' });
    if (!category.ok) throw new Error(category.error.message);
    await setLibraryCategoryPinned(db, category.value, true);
    await setLibraryEntryActiveProviderMapping(db, entry.value, mappingId);
    const assigned = await setLibraryEntryCategories(db, entry.value, [category.value]);
    if (!assigned.ok) throw new Error(assigned.error.message);

    const chapter = await upsertChapterWithPages(db, {
      mangaId,
      providerMappingId: mappingId,
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });
    if (!chapter.ok) throw new Error(chapter.error.message);

    const state = await upsertChapterReadState(db, {
      chapterId: chapter.value,
      mangaId,
      providerMappingId: mappingId,
      progress: {
        readPercent: 42,
        lastPageIndex: 1,
        completed: false,
        startedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
    });
    if (!state.ok) throw new Error(state.error.message);

    await appendReadingHistory(db, {
      mangaId,
      chapterId: chapter.value,
      providerMappingId: mappingId,
    });
    await recordMigrationHistory(db, {
      mangaId,
      sourceProviderId: 'prov-source',
      sourceProviderMangaId: 'remote-source',
      targetProviderId: 'prov-cover',
      targetProviderMangaId: 'remote-cover',
      batchId: 'batch-cover',
      previousDefaultMappingId: mappingId,
      previousActiveMappingId: mappingId,
    });

    return {
      mangaId,
      mappingId,
      entryId: entry.value,
      categoryId: category.value,
      chapterId: chapter.value,
    };
  }

  type MutableV4Doc = {
    mangaIdentities: {
      id: string;
      canonicalTitle: string;
      providerMappings: { id: string; providerId: string; providerMangaId: string }[];
      defaultProviderMappingId: string;
    }[];
    library: { id: string; mangaId: string; lastReadChapterId?: string }[];
    chapters?: { id: string; mangaId: string; providerMappingId: string; index: number }[];
    chapterReadStates?: { chapterId: string; mangaId: string; providerMappingId?: string }[];
    readingHistory?: {
      id: string;
      mangaId: string;
      chapterId: string;
      providerMappingId?: string;
    }[];
  };

  /** Adds a second identity so cross-identity mapping references can be tested. */
  function mutableDocWithSecondIdentity(doc: BackupDocumentV1): MutableV4Doc {
    const mutable = structuredClone(doc) as unknown as MutableV4Doc;
    const first = mutable.mangaIdentities[0]!;
    const second = structuredClone(first);
    second.id = 'manga-second';
    second.canonicalTitle = 'Second Manga';
    second.providerMappings = [
      {
        id: 'mapping-second',
        providerId: first.providerMappings[0]!.providerId,
        providerMangaId: 'remote-second',
      },
    ];
    second.defaultProviderMappingId = 'mapping-second';
    mutable.mangaIdentities.push(second);
    return mutable;
  }

  async function expectSeededDataIntact(
    db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
    seeded: Awaited<ReturnType<typeof seedCoveredData>>,
  ): Promise<void> {
    expect((await listLibraryEntries(db)).map((entry) => entry.id)).toEqual([seeded.entryId]);
    expect((await listLibraryCategories(db)).map((category) => category.id)).toEqual([
      seeded.categoryId,
    ]);
    expect(await listChaptersForManga(db, seeded.mangaId)).toHaveLength(1);
    expect(await listChapterReadStates(db)).toHaveLength(1);
    expect(await listReadingHistory(db)).toHaveLength(1);
    expect(await listMigrationHistory(db, undefined)).toHaveLength(1);
    expect((await getChapterReadState(db, seeded.chapterId))?.progress).toMatchObject({
      readPercent: 42,
      lastPageIndex: 1,
    });
  }

  it('round-trips categories, memberships, read state, reading history and migration history', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const seeded = await seedCoveredData(sourceDb);

    const doc = await exportBackupDocumentV1(sourceDb, metadata);
    expect(doc.schemaVersion).toBe(5);
    expect(doc.categories).toHaveLength(1);
    expect(doc.library[0]?.categoryIds).toEqual([seeded.categoryId]);
    expect(doc.chapterReadStates).toHaveLength(1);
    expect(doc.readingHistory).toHaveLength(1);
    expect(doc.migrationHistory).toHaveLength(1);

    const preview = await previewBackupRestore(sourceDb, doc);
    expect(preview.schemaVersion).toBe(5);
    expect(preview.counts).toEqual({
      libraryEntries: 1,
      categories: 1,
      categoryMemberships: 1,
      chapters: 1,
      chapterReadStates: 1,
      readingHistory: 1,
      migrationHistory: 1,
      libraryViews: 0,
      releaseEvents: 0,
      releaseBaselines: 0,
    });
    expect(preview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);

    const { db: targetDb } = await createSqlJsHarness();
    const restored = await applyBackupRestore(targetDb, doc);
    expect(restored.ok).toBe(true);

    expect(await listLibraryCategories(targetDb)).toEqual([
      expect.objectContaining({
        id: seeded.categoryId,
        name: 'Fantasy',
        color: '#ff00aa',
        pinned: true,
        sortIndex: 0,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      }),
    ]);
    const entries = await listLibraryEntries(targetDb);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.categoryIds).toEqual([seeded.categoryId]);

    const restoredChapter = await getChapter(targetDb, seeded.chapterId);
    expect(restoredChapter).toMatchObject({
      id: seeded.chapterId,
      mangaId: seeded.mangaId,
      title: 'Chapter 1',
      index: 1,
    });

    expect(await listChapterReadStates(targetDb)).toEqual([
      {
        chapterId: seeded.chapterId,
        mangaId: seeded.mangaId,
        providerMappingId: seeded.mappingId,
        progress: {
          readPercent: 42,
          lastPageIndex: 1,
          completed: false,
          startedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      },
    ]);

    const history = await listReadingHistory(targetDb);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      providerMappingId: seeded.mappingId,
    });

    const migrations = await listMigrationHistory(targetDb, undefined);
    expect(migrations).toHaveLength(1);
    expect(migrations[0]).toMatchObject({
      mangaId: seeded.mangaId,
      sourceProviderId: 'prov-source',
      sourceProviderMangaId: 'remote-source',
      targetProviderId: 'prov-cover',
      targetProviderMangaId: 'remote-cover',
      batchId: 'batch-cover',
      previousDefaultMappingId: seeded.mappingId,
      previousActiveMappingId: seeded.mappingId,
      canonicalTitle: 'Covered Manga',
    });
  });

  it('keeps local categories and progress when a v3 backup carries none of the new sections', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const seeded = await seedCoveredData(sourceDb);
    const doc = await exportBackupDocumentV1(sourceDb, metadata);

    const { db } = await createSqlJsHarness();
    expect((await applyBackupRestore(db, doc)).ok).toBe(true);

    const localCategory = await createLibraryCategory(db, { name: 'Local only' });
    if (!localCategory.ok) throw new Error(localCategory.error.message);
    const localAssign = await setLibraryEntryCategories(db, seeded.entryId, [
      seeded.categoryId,
      localCategory.value,
    ]);
    expect(localAssign.ok).toBe(true);

    const secondChapter = await upsertChapterWithPages(db, {
      mangaId: seeded.mangaId,
      providerMappingId: seeded.mappingId,
      title: 'Chapter 2',
      index: 2,
      pages: [],
    });
    if (!secondChapter.ok) throw new Error(secondChapter.error.message);
    await upsertChapterReadState(db, {
      chapterId: secondChapter.value,
      mangaId: seeded.mangaId,
      progress: { readPercent: 10, lastPageIndex: 0, completed: false },
    });
    await appendReadingHistory(db, { mangaId: seeded.mangaId, chapterId: secondChapter.value });
    await recordMigrationHistory(db, {
      mangaId: seeded.mangaId,
      sourceProviderId: 'local-source',
      sourceProviderMangaId: 'local-source-remote',
      targetProviderId: 'prov-cover',
      targetProviderMangaId: 'remote-cover',
      batchId: 'local-batch',
    });
    expect(await listChaptersForManga(db, seeded.mangaId)).toHaveLength(2);

    const legacy = toLegacyDocument(doc, 3);
    delete legacy['categories'];
    delete legacy['chapters'];
    delete legacy['chapterReadStates'];
    delete legacy['readingHistory'];
    delete legacy['migrationHistory'];

    const preview = await previewBackupRestore(db, legacy);
    expect(preview.schemaVersion).toBe(3);
    expect(preview.counts).toMatchObject({ categories: 0, chapterReadStates: 0 });
    expect(
      preview.previewIssues.some((issue) => issue.code === 'restore.legacy_sections_preserved'),
    ).toBe(true);

    const restored = await applyBackupRestore(db, legacy);
    expect(restored.ok).toBe(true);

    expect(
      (await listLibraryCategories(db))
        .map((category) => category.name)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['Fantasy', 'Local only']);
    expect((await listLibraryEntries(db))[0]?.categoryIds).toEqual([seeded.categoryId]);
    expect(await listChaptersForManga(db, seeded.mangaId)).toHaveLength(2);
    expect(await listChapterReadStates(db)).toHaveLength(2);
    expect(await listReadingHistory(db)).toHaveLength(2);
    expect(await listMigrationHistory(db, undefined)).toHaveLength(2);
  });

  it('drops legacy progress for a chapter whose mapping an old backup does not carry', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);

    // Re-apply the same document as an old client would: no chapter, progress
    // or history sections. Mapping B is added after that export.
    const legacy = toLegacyDocument(await exportBackupDocumentV1(db, metadata), 3);
    delete legacy['categories'];
    delete legacy['chapters'];
    delete legacy['chapterReadStates'];
    delete legacy['readingHistory'];
    delete legacy['migrationHistory'];

    const mappingB = await addProviderMapping(db, {
      mangaId: seeded.mangaId,
      providerId: 'prov-cover',
      providerMangaId: 'remote-cover-b',
    });
    if (!mappingB.ok) throw new Error(mappingB.error.message);
    const chapterB = await upsertChapterWithPages(db, {
      mangaId: seeded.mangaId,
      providerMappingId: mappingB.value,
      title: 'Chapter B',
      index: 1,
      pages: [],
    });
    if (!chapterB.ok) throw new Error(chapterB.error.message);
    await upsertChapterReadState(db, {
      chapterId: chapterB.value,
      mangaId: seeded.mangaId,
      providerMappingId: mappingB.value,
      progress: { readPercent: 30, lastPageIndex: 0, completed: false },
    });
    await appendReadingHistory(db, {
      mangaId: seeded.mangaId,
      chapterId: chapterB.value,
      providerMappingId: mappingB.value,
    });

    const restored = await applyBackupRestore(db, legacy);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);

    // Mapping B is absent from the backup, so its chapter goes with it and the
    // progress attached to that chapter must not survive as an orphan.
    const keptChapters = await listChaptersForManga(db, seeded.mangaId);
    expect(keptChapters.map((chapter) => chapter.id)).toEqual([seeded.chapterId]);
    const keptChapterIds = new Set(keptChapters.map((chapter) => chapter.id));
    const readStates = await listChapterReadStates(db);
    expect(readStates.every((state) => keptChapterIds.has(state.chapterId))).toBe(true);
    expect(readStates.map((state) => state.chapterId)).toEqual([seeded.chapterId]);
    const history = await listReadingHistory(db);
    expect(history.every((entry) => keptChapterIds.has(entry.chapterId))).toBe(true);
    expect(history.map((entry) => entry.chapterId)).toEqual([seeded.chapterId]);

    // The next export must preview and restore cleanly: no orphan progress.
    const reexport = await exportBackupDocumentV1(db, metadata);
    expect(reexport.schemaVersion).toBe(5);
    expect(reexport.chapters?.map((chapter) => chapter.id)).toEqual([seeded.chapterId]);
    const preview = await previewBackupRestore(db, reexport);
    expect(preview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect((await applyBackupRestore(db, reexport)).ok).toBe(true);
  });

  it('clears a legacy resume pointer whose chapter the restore does not keep', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    // A v3 export carries no chapter metadata, so the resume pointer it ships
    // can name a chapter this database does not have.
    const legacy = toLegacyDocument(await exportBackupDocumentV1(db, metadata), 3) as {
      schemaVersion: number;
      library: { lastReadChapterId?: string; progressPercent?: number }[];
      [key: string]: unknown;
    };
    delete legacy['categories'];
    delete legacy['chapters'];
    delete legacy['chapterReadStates'];
    delete legacy['readingHistory'];
    delete legacy['migrationHistory'];
    legacy.library[0]!.lastReadChapterId = 'ghost-chapter';
    legacy.library[0]!.progressPercent = 30;

    const preview = await previewBackupRestore(db, legacy);
    expect(preview.previewIssues).toContainEqual(
      expect.objectContaining({
        code: 'restore.library_resume_chapter_dropped',
        severity: 'warning',
        details: { libraryEntryId: seeded.entryId, chapterId: 'ghost-chapter' },
      }),
    );

    const restored = await applyBackupRestore(db, legacy);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);
    expect(restored.value.library[0]?.lastReadChapterId).toBeUndefined();
    expect(restored.value.library[0]?.progressPercent).toBeUndefined();

    const entry = await getLibraryEntryForManga(db, seeded.mangaId);
    expect(entry?.lastReadChapterId).toBeUndefined();
    expect(entry?.progressPercent).toBeUndefined();

    // The dangling pointer must not leak into the next v4 export.
    const reexport = await exportBackupDocumentV1(db, metadata);
    expect(reexport.library[0]?.lastReadChapterId).toBeUndefined();
    expect(reexport.library[0]?.progressPercent).toBeUndefined();
    const reexportPreview = await previewBackupRestore(db, reexport);
    expect(reexportPreview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect((await applyBackupRestore(db, reexport)).ok).toBe(true);
  });

  it('blocks malformed category, chapter and migration references without touching local data', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    const doc = await exportBackupDocumentV1(db, metadata);

    type MutableDoc = {
      schemaVersion: number;
      library: { categoryIds: string[] }[];
      chapterReadStates: {
        chapterId: string;
        mangaId: string;
        providerMappingId?: string;
        progress: { readPercent: number; lastPageIndex: number; completed: boolean };
      }[];
      readingHistory: { id: string; mangaId: string }[];
      migrationHistory: { id: string; previousDefaultMappingId?: string }[];
    };
    const mutableDoc = (): MutableDoc => structuredClone(doc) as unknown as MutableDoc;

    const assertUntouched = async (): Promise<void> => {
      expect((await listLibraryEntries(db))[0]?.id).toBe(seeded.entryId);
      expect((await listLibraryCategories(db))[0]?.id).toBe(seeded.categoryId);
      expect(await listChapterReadStates(db)).toHaveLength(1);
      expect(await listReadingHistory(db)).toHaveLength(1);
      expect(await listMigrationHistory(db, undefined)).toHaveLength(1);
    };

    const missingManga = mutableDoc();
    missingManga.chapterReadStates[0]!.mangaId = 'ghost-manga';
    const missingMangaResult = await applyBackupRestore(db, missingManga);
    expect(missingMangaResult.ok ? 'ok' : missingMangaResult.error.code).toBe(
      'backup.restore.blocked',
    );
    await assertUntouched();

    const missingCategory = mutableDoc();
    missingCategory.library[0]!.categoryIds = ['ghost-category'];
    const missingCategoryResult = await applyBackupRestore(db, missingCategory);
    expect(missingCategoryResult.ok).toBe(false);
    await assertUntouched();

    const missingMapping = mutableDoc();
    missingMapping.chapterReadStates[0]!.providerMappingId = 'ghost-mapping';
    const missingMappingResult = await applyBackupRestore(db, missingMapping);
    expect(missingMappingResult.ok).toBe(false);
    await assertUntouched();

    const duplicateState = mutableDoc();
    duplicateState.chapterReadStates.push(structuredClone(duplicateState.chapterReadStates[0]!));
    const duplicateResult = await applyBackupRestore(db, duplicateState);
    expect(duplicateResult.ok).toBe(false);
    await assertUntouched();

    const missingHistoryManga = mutableDoc();
    missingHistoryManga.readingHistory[0]!.mangaId = 'ghost-manga';
    expect((await applyBackupRestore(db, missingHistoryManga)).ok).toBe(false);
    await assertUntouched();

    const missingPreviousMapping = mutableDoc();
    missingPreviousMapping.migrationHistory[0]!.previousDefaultMappingId = 'ghost-mapping';
    expect((await applyBackupRestore(db, missingPreviousMapping)).ok).toBe(false);
    await assertUntouched();

    // A direct insert of a category link with a missing category would fail the
    // transaction; the preview error above must stop it before that point.
    expect(db.select().from(categories).all()).toHaveLength(1);
    expect(db.select().from(chapterReadState).all()).toHaveLength(1);
    expect(db.select().from(readingHistory).all()).toHaveLength(1);
    expect(db.select().from(migrationHistory).all()).toHaveLength(1);
  });

  it('rolls back every local section when an insert fails mid-restore', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    const doc = await exportBackupDocumentV1(db, metadata);

    // Local rows the backup does not carry: they only survive a rollback.
    const localCategory = await createLibraryCategory(db, { name: 'Local only' });
    if (!localCategory.ok) throw new Error(localCategory.error.message);
    const localChapter = await upsertChapterWithPages(db, {
      mangaId: seeded.mangaId,
      providerMappingId: seeded.mappingId,
      title: 'Local chapter',
      index: 2,
      pages: [],
    });
    if (!localChapter.ok) throw new Error(localChapter.error.message);
    await upsertChapterReadState(db, {
      chapterId: localChapter.value,
      mangaId: seeded.mangaId,
      progress: { readPercent: 5, lastPageIndex: 0, completed: false },
    });
    await appendReadingHistory(db, { mangaId: seeded.mangaId, chapterId: localChapter.value });
    const localAppSettings = {
      ...getDefaultAppSettings(),
      explicitContent: false,
      contentLanguages: { kind: 'only' as const, tags: ['en'] },
      dnsResolver: 'quad9' as const,
    };
    await upsertAppSettings(db, localAppSettings);
    await upsertProviderSettingsRecord(db, {
      providerId: 'prov-cover',
      settings: { contentSelection: { kind: 'inherit' }, token: 'LOCAL_TOKEN' },
    });

    // Validation and preview accept two library entries sharing an id across two
    // identities; the second insert hits the primary key inside the transaction.
    const failing = mutableDocWithSecondIdentity(doc);
    const second = failing.mangaIdentities[1]!;
    failing.library.push({ ...structuredClone(failing.library[0]!), mangaId: second.id });

    const result = await applyBackupRestore(db, failing);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the restore to fail.');
    expect(result.error.code).toBe('backup.restore.failed');

    expect(
      (await listLibraryCategories(db))
        .map((category) => category.name)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['Fantasy', 'Local only']);
    expect((await listLibraryEntries(db)).map((entry) => entry.id)).toEqual([seeded.entryId]);
    expect(await listChaptersForManga(db, seeded.mangaId)).toHaveLength(2);
    expect(await listChapterReadStates(db)).toHaveLength(2);
    expect(await listReadingHistory(db)).toHaveLength(2);
    expect(await listMigrationHistory(db, undefined)).toHaveLength(1);
    expect(await getAppSettings(db)).toEqual(localAppSettings);
    expect(await getProviderSettingsRecord(db, 'prov-cover')).toEqual({
      settings: { contentSelection: { kind: 'inherit' }, token: 'LOCAL_TOKEN' },
    });
  });

  it('blocks a chapter whose provider mapping belongs to another backup identity', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    const doc = await exportBackupDocumentV1(db, metadata);

    // The mapping id still exists in the document (so the FK passes), but it
    // belongs to the first identity while the chapter claims the second.
    const wrongOwner = mutableDocWithSecondIdentity(doc);
    wrongOwner.chapters![0]!.mangaId = wrongOwner.mangaIdentities[1]!.id;

    const preview = await previewBackupRestore(db, wrongOwner);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'restore.chapter_mapping_missing', severity: 'error' }),
      ]),
    );

    const result = await applyBackupRestore(db, wrongOwner);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the restore to be blocked.');
    expect(result.error.code).toBe('backup.restore.blocked');
    await expectSeededDataIntact(db, seeded);
  });

  it('blocks read state that points at a chapter missing from the backup', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    const doc = await exportBackupDocumentV1(db, metadata);

    const ghostChapter = structuredClone(doc) as unknown as MutableV4Doc;
    ghostChapter.chapterReadStates![0]!.chapterId = 'ghost-chapter';

    const preview = await previewBackupRestore(db, ghostChapter);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.read_state_chapter_missing',
          severity: 'error',
        }),
      ]),
    );

    const result = await applyBackupRestore(db, ghostChapter);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the restore to be blocked.');
    expect(result.error.code).toBe('backup.restore.blocked');
    await expectSeededDataIntact(db, seeded);
  });

  it('blocks progress and history when a crafted document omits the chapter section', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    const doc = await exportBackupDocumentV1(db, metadata);

    // v4 always carries `chapters`; without it the carried rows cannot resolve.
    const noChapters = structuredClone(doc) as unknown as MutableV4Doc;
    delete noChapters.chapters;

    const preview = await previewBackupRestore(db, noChapters);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.read_state_requires_chapters',
          severity: 'error',
        }),
        expect.objectContaining({ code: 'restore.history_requires_chapters', severity: 'error' }),
      ]),
    );

    const result = await applyBackupRestore(db, noChapters);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the restore to be blocked.');
    expect(result.error.code).toBe('backup.restore.blocked');
    await expectSeededDataIntact(db, seeded);
  });

  it('blocks progress attached to a sibling identity through another identity of the chapter', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    const doc = await exportBackupDocumentV1(db, metadata);

    // Every reference resolves on its own: the chapter and the sibling identity
    // exist, and the mapping belongs to the sibling. Only the chapter's own
    // manga identity proves the progress was reattached after an edit.
    const sibling = mutableDocWithSecondIdentity(doc);
    const second = sibling.mangaIdentities[1]!;
    const secondMappingId = second.providerMappings[0]!.id;
    sibling.chapterReadStates![0]!.mangaId = second.id;
    sibling.chapterReadStates![0]!.providerMappingId = secondMappingId;
    sibling.readingHistory![0]!.mangaId = second.id;
    sibling.readingHistory![0]!.providerMappingId = secondMappingId;

    const preview = await previewBackupRestore(db, sibling);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'restore.read_state_chapter_mismatch', severity: 'error' }),
        expect.objectContaining({ code: 'restore.history_chapter_mismatch', severity: 'error' }),
      ]),
    );

    const result = await applyBackupRestore(db, sibling);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the restore to be blocked.');
    expect(result.error.code).toBe('backup.restore.blocked');
    await expectSeededDataIntact(db, seeded);
  });

  it('blocks duplicate provider mapping ids across identities before writing', async () => {
    const { db } = await createSqlJsHarness();
    const seeded = await seedCoveredData(db);
    const doc = await exportBackupDocumentV1(db, metadata);

    // A duplicate mapping id is a primary-key clash, not an FK clash: it passes
    // validation and would only surface as a generic mid-transaction failure.
    const duplicateMapping = mutableDocWithSecondIdentity(doc);
    const sharedMappingId = duplicateMapping.mangaIdentities[0]!.providerMappings[0]!.id;
    duplicateMapping.mangaIdentities[1]!.providerMappings[0]!.id = sharedMappingId;
    duplicateMapping.mangaIdentities[1]!.defaultProviderMappingId = sharedMappingId;

    const preview = await previewBackupRestore(db, duplicateMapping);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'restore.duplicate_mapping_id', severity: 'error' }),
      ]),
    );

    const result = await applyBackupRestore(db, duplicateMapping);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the restore to be blocked.');
    expect(result.error.code).toBe('backup.restore.blocked');
    await expectSeededDataIntact(db, seeded);
  });
});

describe('backup restore and recipe review', () => {
  const metadata = { createdAt: new Date().toISOString(), appVersion: 'test' };

  function manifest(id: string, extras: Record<string, unknown> = {}) {
    return {
      id: toProviderId(id),
      name: id,
      version: '1.0.0',
      source: { url: 'https://example.test/manifest.json' },
      compatibility: { platforms: ['web', 'desktop'] as const },
      network: { domains: ['example.test'] },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http' as const],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      ...extras,
    };
  }

  it('Given a crafted backup carrying recipe fields, Then restore strips them and keeps a normal install', async () => {
    const { db } = await createSqlJsHarness();
    const now = new Date().toISOString();
    const crafted = manifest('crafted-recipe', {
      recipe: { schemaVersion: 1, id: 'crafted-recipe' },
      approvedForWeb: true,
      network: { domains: ['evil.example'] },
    });
    const normal = manifest('normal-provider');
    const doc = {
      schemaVersion: 4,
      metadata,
      library: [],
      mangaIdentities: [],
      installedExtensions: [
        {
          id: toExtensionInstallId('crafted-recipe'),
          manifest: crafted,
          sourceUrl: 'https://evil.example/recipe.json',
          installedVersion: '1.0.0',
          enabled: true,
          installedAt: now,
          state: 'installed',
          health: 'ok',
          warnings: [],
        },
        {
          id: toExtensionInstallId('normal-provider'),
          manifest: normal,
          sourceUrl: 'https://example.test/manifest.json',
          installedVersion: '1.0.0',
          enabled: true,
          installedAt: now,
          state: 'installed',
          health: 'ok',
          warnings: [],
        },
      ],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { themeId: 'default', dark: false },
    };

    const validated = validateBackupDocument(doc);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const craftedRef = validated.value.sourceReferences.find(
      (entry) => entry.providerId === 'crafted-recipe',
    );
    // Safe reference only: no recipe, approval, network policy or private locator.
    expect(craftedRef).toEqual({
      providerId: 'crafted-recipe',
      name: 'crafted-recipe',
      version: '1.0.0',
      hasRecipe: true,
    });
    expect(JSON.stringify(validated.value)).not.toContain('evil.example');

    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.recipe_not_restored',
          severity: 'info',
          details: { providerId: 'crafted-recipe' },
        }),
      ]),
    );

    const result = await applyBackupRestore(db, doc);
    expect(result.ok).toBe(true);

    // Restore never promotes source references into install rows or bindings.
    expect(await listInstalledExtensions(db)).toEqual([]);
  });

  it('Given unsigned and signed recipe references, Then preview lists only the unsigned one as a legacy unverified reference and restore installs, trusts and holds nothing', async () => {
    const { db } = await createSqlJsHarness();
    const now = new Date().toISOString();
    const row = (id: string, built: Record<string, unknown>) => ({
      id: toExtensionInstallId(id),
      manifest: built,
      sourceUrl: 'https://example.test/manifest.json',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: now,
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    const doc = {
      schemaVersion: 4,
      metadata,
      library: [],
      mangaIdentities: [],
      installedExtensions: [
        row('legacy-recipe', manifest('legacy-recipe', { recipe: { schemaVersion: 1 } })),
        row(
          'signed-recipe',
          manifest('signed-recipe', {
            recipe: { schemaVersion: 1 },
            source: { url: 'https://example.test/manifest.json', publisher: 'edge-publisher' },
            signature: 'sig',
          }),
        ),
        row('code-provider', manifest('code-provider')),
      ],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { themeId: 'default', dark: false },
    };

    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
    const legacy = preview.previewIssues.filter(
      (issue) => issue.code === 'restore.legacy_unverified_reference',
    );
    expect(legacy).toEqual([
      expect.objectContaining({ severity: 'info', details: { providerId: 'legacy-recipe' } }),
    ]);

    expect((await applyBackupRestore(db, doc)).ok).toBe(true);
    expect(await listInstalledExtensions(db)).toEqual([]);
    // No device-local decision, provenance or trust record is created by restore.
    expect(await getAppSetting(db, 'extensions.install.lifecycle')).toBeUndefined();
    expect(await getAppSetting(db, 'extensions.catalog.trust-state')).toBeUndefined();
  });
});

describe('backup v5 cross-version, whitelist and round-trip', () => {
  const metadata = { createdAt: '2026-12-14T00:00:00.000Z', appVersion: 'test' };

  function readFixture(name: string): Record<string, unknown> {
    return JSON.parse(
      readFileSync(new URL(`../../shared/src/__fixtures__/${name}`, import.meta.url), 'utf8'),
    ) as Record<string, unknown>;
  }

  it('restores a real pre-S8 v4 document, keeping und chapters reachable through S12 selection', async () => {
    const legacy = readFixture('backup-v4-pre-s8.json');
    const { db } = await createSqlJsHarness();

    const preview = await previewBackupRestore(db, legacy);
    expect(preview.backupOk).toBe(true);
    expect(preview.schemaVersion).toBe(4);
    expect(preview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);

    const restored = await applyBackupRestore(db, legacy);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;

    const chapter = await getChapter(db, 'chapter-legacy-1' as never);
    expect(chapter).toMatchObject({
      id: 'chapter-legacy-1',
      providerChapterId: 'remote-ch-1',
      language: 'und',
    });
    expect(chapter?.releaseId).toBeUndefined();

    // S12 reads chapters through the language-aware window: `und` stays a real
    // language, selected explicitly or visible through the unknown-language notice.
    const all = await listChapterWindow(db, { mangaId: 'manga-legacy' as never, limit: 10 });
    expect(all.map((row) => row.id)).toEqual(['chapter-legacy-1']);
    expect(all[0]?.language).toBe('und');
    const unknown = await listChapterWindow(db, {
      mangaId: 'manga-legacy' as never,
      limit: 10,
      languages: ['und'],
    });
    expect(unknown.map((row) => row.id)).toEqual(['chapter-legacy-1']);
    const english = await listChapterWindow(db, {
      mangaId: 'manga-legacy' as never,
      limit: 10,
      languages: ['en'],
    });
    expect(english).toEqual([]);
    // The restored pre-S8 app choice was `['en']`, a lossless legacy selection.
    expect((await getAppSettings(db)).contentLanguages).toEqual({ kind: 'only', tags: ['en'] });
    expect((await getAppSettings(db)).contentLanguages).not.toEqual({ kind: 'all' });

    // The safe reference replaced raw installed rows; nothing was installed.
    expect(restored.value.sourceReferences).toEqual([
      expect.objectContaining({
        providerId: 'mangadex',
        name: 'MangaDex',
        sourceUrl: 'https://mangadex.org',
      }),
    ]);
    expect(await listInstalledExtensions(db)).toEqual([]);
  });

  it('round-trips persisted fields byte-identically while dropping export-device source references', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(sourceDb, {
      canonicalTitle: 'Round Trip Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-round',
      providerMangaId: 'remote-round',
    });
    if (!created.ok) throw new Error(created.error.message);
    const { mangaId, mappingId } = created.value;
    const entry = await addLibraryEntry(sourceDb, { mangaId, status: 'reading' });
    if (!entry.ok) throw new Error(entry.error.message);
    const category = await createLibraryCategory(sourceDb, { name: 'Round Trip' });
    if (!category.ok) throw new Error(category.error.message);
    if (!(await setLibraryEntryCategories(sourceDb, entry.value, [category.value])).ok) {
      throw new Error('category assign failed');
    }

    for (const chapter of [
      {
        chapterId: 'rt-en' as never,
        providerChapterId: 'raw-en',
        releaseId: 'rel-en',
        language: 'en',
        index: 1,
        title: 'Chapter 1 (EN)',
      },
      {
        chapterId: 'rt-es' as never,
        providerChapterId: 'raw-es',
        releaseId: 'rel-es',
        language: 'es',
        index: 1,
        title: 'Capítulo 1',
      },
    ]) {
      const saved = await upsertChapterWithPages(sourceDb, {
        chapterId: chapter.chapterId,
        mangaId,
        providerMappingId: mappingId,
        providerId: toProviderId('prov-round'),
        providerChapterId: chapter.providerChapterId,
        releaseId: chapter.releaseId,
        language: chapter.language,
        title: chapter.title,
        index: chapter.index,
        pages: [],
      });
      if (!saved.ok) throw new Error(saved.error.message);
    }
    await upsertChapterReadState(sourceDb, {
      chapterId: 'rt-es' as never,
      mangaId,
      providerMappingId: mappingId,
      progress: { readPercent: 60, lastPageIndex: 2, completed: false },
    });
    await appendReadingHistory(sourceDb, {
      mangaId,
      chapterId: 'rt-en' as never,
      providerMappingId: mappingId,
    });
    await recordMigrationHistory(sourceDb, {
      mangaId,
      sourceProviderId: 'prov-old',
      sourceProviderMangaId: 'old-remote',
      targetProviderId: 'prov-round',
      targetProviderMangaId: 'remote-round',
      batchId: 'rt-batch',
    });
    await upsertAppSettings(sourceDb, {
      ...getDefaultAppSettings(),
      explicitContent: true,
      contentLanguages: { kind: 'only', tags: ['ja', 'pt-BR'] },
      locale: 'ja',
      reduceMotion: true,
      // Device-local settings stay local and are not part of the v5 document.
      dnsResolver: 'custom',
      dnsCustomUrl: 'https://resolver.example/dns-query',
      imageCacheLimitBytes: 900_000_000,
      lowMemoryMode: true,
    });
    await upsertProviderSettingsRecord(sourceDb, {
      providerId: 'prov-round',
      label: 'Round Provider',
      settings: {
        contentSelection: { kind: 'only', tags: ['ja', 'en'] },
        nsfwAllowed: false,
        rateLimitOverrideRpm: 42,
        token: 'CANARY_PROVIDER_TOKEN',
      },
    });
    const installed = await upsertInstalledExtension(sourceDb, {
      id: toExtensionInstallId('prov-round'),
      manifest: {
        id: toProviderId('prov-round'),
        name: 'Round Provider',
        version: '1.0.0',
        source: { url: 'https://example.org' },
        compatibility: { platforms: ['web', 'desktop'] },
        capabilities: { 'discovery.search': true },
        permissions: ['network.http'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
      },
      sourceUrl: 'https://example.org',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: metadata.createdAt,
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    expect(installed.ok).toBe(true);

    const doc1 = await exportBackupDocumentV1(sourceDb, metadata);
    expect(doc1.schemaVersion).toBe(5);
    expect(doc1.chapters?.map((chapter) => chapter.language)).toEqual(['en', 'es']);
    expect(doc1.chapters?.map((chapter) => [chapter.releaseId, chapter.providerChapterId])).toEqual(
      [
        ['rel-en', 'raw-en'],
        ['rel-es', 'raw-es'],
      ],
    );
    expect(doc1.providerSettings.providerSnapshots).toEqual([
      { providerId: 'prov-round', contentSelection: { kind: 'only', tags: ['ja', 'en'] } },
    ]);
    expect(JSON.stringify(doc1)).not.toContain('CANARY_PROVIDER_TOKEN');
    expect(JSON.stringify(doc1)).not.toContain('resolver.example');
    expect(doc1).not.toHaveProperty('installedExtensions');
    expect(doc1.sourceReferences).toEqual([
      {
        providerId: 'prov-round',
        name: 'Round Provider',
        version: '1.0.0',
        sourceUrl: 'https://example.org',
      },
    ]);

    const { db: targetDb } = await createSqlJsHarness();
    const preview = await previewBackupRestore(targetDb, doc1);
    expect(preview.backupOk).toBe(true);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.provider_not_installed',
          severity: 'info',
          details: { providerId: 'prov-round' },
        }),
      ]),
    );
    const restored = await applyBackupRestore(targetDb, doc1);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;

    const doc2 = await exportBackupDocumentV1(targetDb, metadata);
    // Source references are export-device annotations: preview shows them,
    // restore never persists them, and the next export on this device omits them.
    const { sourceReferences: refs1, ...persisted1 } = doc1;
    const { sourceReferences: refs2, ...persisted2 } = doc2;
    expect(refs1.length).toBeGreaterThan(0);
    expect(refs2).toEqual([]);
    expect(persisted2).toEqual(persisted1);
    expect(JSON.stringify(persisted2)).toBe(JSON.stringify(persisted1));
    expect(await listInstalledExtensions(targetDb)).toEqual([]);

    const targetChapter = await getChapter(targetDb, 'rt-es' as never);
    expect(targetChapter).toMatchObject({ language: 'es', releaseId: 'rel-es' });
    expect(targetChapter?.providerChapterId).toBe('raw-es');
    expect((await listChapterReadStates(targetDb))[0]?.progress.lastPageIndex).toBe(2);
    expect((await listLibraryEntries(targetDb))[0]?.categoryIds).toEqual([category.value]);
  });

  it('restores only host-allowlisted settings, reports refusals typed and never widens by manifest', async () => {
    const now = new Date().toISOString();
    const manifestWithWidening = {
      id: toProviderId('mangadex'),
      name: 'MangaDex',
      version: '0.1.1',
      source: { url: 'https://mangadex.org' },
      compatibility: { platforms: ['web', 'desktop'] as const },
      network: { domains: ['api.mangadex.org'] },
      capabilities: { 'discovery.search': true, 'metadata.languages': true },
      settingsSupport: {
        providerOptionKeys: ['token', 'contentSelection', 'rateLimitOverrideRpm'],
      },
      permissions: ['network.http' as const],
      languages: ['en', 'ja'],
      contentFlags: { nsfw: false, suggestive: true, violence: true },
    };
    const doc = {
      schemaVersion: 4,
      metadata,
      library: [],
      mangaIdentities: [],
      installedExtensions: [
        {
          id: toExtensionInstallId('mangadex'),
          manifest: manifestWithWidening,
          sourceUrl: 'https://mangadex.org',
          installedVersion: '0.1.1',
          enabled: true,
          installedAt: now,
          state: 'installed',
          health: 'ok',
          warnings: [],
        },
      ],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: {
        providerSnapshots: [
          {
            providerId: 'mangadex',
            label: 'MangaDex',
            settings: {
              contentSelection: { kind: 'only', tags: ['JA', 'en', 'ja'] },
              enabled: true,
              nsfwAllowed: true,
              includedTags: ['backup-tag'],
              excludedTags: ['excluded'],
              contentRatingFilters: ['explicit'],
              regionLocale: 'ja-JP',
              authStatePlaceholder: 'session',
              providerOptions: { token: 'CANARY_OPTION' },
              rateLimitOverrideRpm: 9999,
              defaultSort: 'latest',
              preferredLanguages: ['fr'],
              token: 'CANARY_TOKEN',
              health: 'broken',
              accessToken: 'CANARY_ACCESS',
            },
          },
        ],
      },
      themeSettings: { presetId: 'default', dark: false },
      themes: [],
      appSettings: {
        ...getDefaultAppSettings(),
        explicitContent: true,
        contentLanguages: { kind: 'all' },
        locale: 'ja',
        dnsResolver: 'custom' as const,
        dnsCustomUrl: 'https://secret.example/dns-query?token=CANARY_DNS',
        imageCacheLimitBytes: 900_000_000,
        lowMemoryMode: true,
        token: 'CANARY_APP',
      },
    };

    const validated = validateBackupDocument(doc);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.refusedSettings.map((entry) => entry.path)).toEqual(
      expect.arrayContaining([
        'appSettings.dnsResolver',
        'appSettings.dnsCustomUrl',
        'appSettings.imageCacheLimitBytes',
        'appSettings.lowMemoryMode',
        'appSettings.token',
        'providerSettings.providerSnapshots.0.settings.enabled',
        'providerSettings.providerSnapshots.0.settings.nsfwAllowed',
        'providerSettings.providerSnapshots.0.settings.rateLimitOverrideRpm',
        'providerSettings.providerSnapshots.0.settings.authStatePlaceholder',
        'providerSettings.providerSnapshots.0.settings.providerOptions',
        'providerSettings.providerSnapshots.0.settings.token',
        'providerSettings.providerSnapshots.0.settings.health',
      ]),
    );
    expect(validated.value.providerSettings.providerSnapshots).toEqual([
      { providerId: 'mangadex', contentSelection: { kind: 'only', tags: ['ja', 'en'] } },
    ]);
    expect(validated.value.sourceReferences).toEqual([
      {
        providerId: 'mangadex',
        name: 'MangaDex',
        version: '0.1.1',
        sourceUrl: 'https://mangadex.org',
      },
    ]);

    const { db } = await createSqlJsHarness();
    await upsertAppSettings(db, {
      ...getDefaultAppSettings(),
      explicitContent: false,
      contentLanguages: { kind: 'only', tags: ['en'] },
      locale: 'en',
      dnsResolver: 'quad9',
      dnsCustomUrl: '',
      imageCacheLimitBytes: 600_000_000,
      lowMemoryMode: true,
    });
    await upsertProviderSettingsRecord(db, {
      providerId: 'mangadex',
      label: 'Local label',
      settings: {
        nsfwAllowed: false,
        includedTags: ['local-tag'],
        rateLimitOverrideRpm: 30,
        token: 'LOCAL_TOKEN',
      },
    });

    const preview = await previewBackupRestore(db, doc);
    expect(preview.backupOk).toBe(true);
    expect(preview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);
    const refusalIssues = preview.previewIssues.filter(
      (issue) => issue.code === 'restore.setting_field_refused',
    );
    expect(refusalIssues.length).toBeGreaterThanOrEqual(10);
    expect(refusalIssues.every((issue) => issue.severity === 'warning')).toBe(true);
    expect(refusalIssues.map((issue) => issue.details?.['path'])).toEqual(
      expect.arrayContaining([
        'providerSettings.providerSnapshots.0.settings.token',
        'providerSettings.providerSnapshots.0.settings.rateLimitOverrideRpm',
        'appSettings.dnsCustomUrl',
      ]),
    );
    expect(JSON.stringify(preview)).not.toContain('CANARY');

    const restored = await applyBackupRestore(db, doc);
    expect(restored.ok).toBe(true);

    const settings = await getAppSettings(db);
    expect(settings).toMatchObject({
      explicitContent: true,
      contentLanguages: { kind: 'all' },
      locale: 'ja',
      // Local device-only settings were neither overwritten nor exported.
      dnsResolver: 'quad9',
      dnsCustomUrl: '',
      imageCacheLimitBytes: 600_000_000,
      lowMemoryMode: true,
    });
    expect(settings).not.toHaveProperty('token');

    const provider = await getProviderSettingsRecord(db, 'mangadex');
    expect(provider).toEqual({
      label: 'Local label',
      settings: {
        nsfwAllowed: false,
        includedTags: ['local-tag'],
        rateLimitOverrideRpm: 30,
        token: 'LOCAL_TOKEN',
        contentSelection: { kind: 'only', tags: ['ja', 'en'] },
      },
    });
    expect(JSON.stringify(provider)).not.toContain('CANARY');

    // Fresh target receives only the whitelisted selection, never other settings.
    const { db: freshDb } = await createSqlJsHarness();
    expect((await applyBackupRestore(freshDb, doc)).ok).toBe(true);
    expect(await getAppSettings(freshDb)).toEqual({
      ...getDefaultAppSettings(),
      explicitContent: true,
      contentLanguages: { kind: 'all' },
      locale: 'ja',
    });
    expect(await getProviderSettingsRecord(freshDb, 'mangadex')).toEqual({
      settings: { contentSelection: { kind: 'only', tags: ['ja', 'en'] } },
    });
    expect(JSON.stringify(await getProviderSettingsRecord(freshDb, 'mangadex'))).not.toContain(
      'CANARY',
    );
  });

  it('reports refused extra v5 snapshot settings typed without restoring them', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    await upsertProviderSettingsRecord(sourceDb, {
      providerId: 'prov-extra',
      settings: { contentSelection: { kind: 'all' } },
    });
    const doc = await exportBackupDocumentV1(sourceDb, metadata);
    const mutable = structuredClone(doc) as unknown as {
      providerSettings: { providerSnapshots: Record<string, unknown>[] };
    };
    mutable.providerSettings.providerSnapshots[0] = {
      ...mutable.providerSettings.providerSnapshots[0],
      settings: { token: 'CANARY_V5' },
      token: 'CANARY_FLAT',
    };
    const preview = await previewBackupRestore(
      await createSqlJsHarness().then((harness) => harness.db),
      mutable,
    );
    expect(preview.backupOk).toBe(true);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.setting_field_refused',
          severity: 'warning',
          details: expect.objectContaining({
            path: 'providerSettings.providerSnapshots.0.settings.token',
          }),
        }),
        expect.objectContaining({
          code: 'restore.setting_field_refused',
          severity: 'warning',
          details: expect.objectContaining({
            path: 'providerSettings.providerSnapshots.0.token',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(preview)).not.toContain('CANARY');

    const { db } = await createSqlJsHarness();
    expect((await applyBackupRestore(db, mutable)).ok).toBe(true);
    expect(await getProviderSettingsRecord(db, 'prov-extra')).toEqual({
      settings: { contentSelection: { kind: 'all' } },
    });
  });

  it('never writes credential canaries into the v5 backup document', async () => {
    const { db } = await createSqlJsHarness();
    const now = new Date().toISOString();
    writeAuthSession(db, {
      userId: '11111111-1111-4111-8111-111111111111',
      email: 'canary@example.test',
      accessToken: 'CANARY_ACCESS_TOKEN',
      refreshToken: 'CANARY_REFRESH_TOKEN',
      expiresAt: 1,
      uploadLocalData: true,
    });
    await db
      .insert(appSettings)
      .values({
        key: APP_SETTINGS_STORAGE_KEY,
        valueJson: {
          ...getDefaultAppSettings(),
          explicitContent: true,
          dnsResolver: 'custom',
          dnsCustomUrl: 'https://resolver.example/dns-query?token=CANARY_DNS',
          token: 'CANARY_APP_TOKEN',
        },
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          valueJson: {
            ...getDefaultAppSettings(),
            explicitContent: true,
            dnsResolver: 'custom',
            dnsCustomUrl: 'https://resolver.example/dns-query?token=CANARY_DNS',
            token: 'CANARY_APP_TOKEN',
          },
          updatedAt: now,
        },
      });
    await upsertProviderSettingsRecord(db, {
      providerId: 'prov-secret',
      label: 'CANARY_LABEL',
      settings: {
        contentSelection: { kind: 'only', tags: ['en'] },
        token: 'CANARY_PROVIDER_TOKEN',
        accessToken: 'CANARY_PROVIDER_ACCESS',
        apiKey: 'CANARY_PROVIDER_KEY',
        rateLimitOverrideRpm: 9999,
        providerOptions: { secret: 'CANARY_PROVIDER_OPTION' },
        enabled: true,
      },
    });
    const secretManifest = {
      id: toProviderId('prov-secret'),
      name: 'Secret Provider',
      version: '1.0.0',
      description: 'CANARY_DESCRIPTION',
      source: {
        url: 'https://example.test/CANARY_SOURCE_PATH',
        homepageUrl: 'https://example.test/home?token=CANARY_HOMEPAGE',
        manifestUrl: 'https://example.test/manifest.json?token=CANARY_MANIFEST_SOURCE',
      },
      compatibility: { platforms: ['web', 'desktop'] as const },
      network: { domains: ['example.test'] },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http' as const],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      recipe: { schemaVersion: 1, id: 'prov-secret', secret: 'CANARY_RECIPE' },
      approvedForWeb: true,
    };
    const installed = await upsertInstalledExtension(db, {
      id: toExtensionInstallId('prov-secret'),
      manifest: secretManifest,
      sourceUrl: 'https://example.test/install?token=CANARY_INSTALL_URL',
      manifestUrl: 'https://example.test/manifest.json?token=CANARY_MANIFEST_URL',
      registryUrl: 'https://registry.example.test/?token=CANARY_REGISTRY',
      checksum: 'CANARY_CHECKSUM',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: now,
      state: 'installed',
      health: 'broken',
      warnings: [{ code: 'warn', message: 'CANARY_WARNING' }],
    });
    expect(installed.ok).toBe(true);

    const doc = await exportBackupDocumentV1(db, metadata);
    const serialized = JSON.stringify(doc);
    expect(serialized).not.toContain('CANARY');
    expect(doc).not.toHaveProperty('installedExtensions');
    expect(doc.appSettings).toEqual({
      explicitContent: true,
      showProviderErrors: true,
      contentLanguages: { kind: 'all' },
      reduceMotion: false,
      reduceTransparency: false,
      suspendCharacterShortcuts: false,
      locale: 'system',
    });
    expect(doc.providerSettings).toEqual({
      providerSnapshots: [
        { providerId: 'prov-secret', contentSelection: { kind: 'only', tags: ['en'] } },
      ],
    });
    expect(doc.sourceReferences).toEqual([
      {
        providerId: 'prov-secret',
        name: 'Secret Provider',
        version: '1.0.0',
        hasRecipe: true,
      },
    ]);

    const { db: targetDb } = await createSqlJsHarness();
    const restored = await applyBackupRestore(targetDb, doc);
    expect(restored.ok).toBe(true);
    expect(JSON.stringify(await getAppSettings(targetDb))).not.toContain('CANARY');
    expect(JSON.stringify(await getProviderSettingsRecord(targetDb, 'prov-secret'))).not.toContain(
      'CANARY',
    );
    expect(await listInstalledExtensions(targetDb)).toEqual([]);
  });

  it('fails malformed v5 documents before any DB write and keeps local data intact', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(sourceDb, {
      canonicalTitle: 'Untouched',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-local',
      providerMangaId: 'remote-local',
    });
    if (!created.ok) throw new Error(created.error.message);
    const entry = await addLibraryEntry(sourceDb, {
      mangaId: created.value.mangaId,
      status: 'reading',
    });
    if (!entry.ok) throw new Error(entry.error.message);
    const chapter = await upsertChapterWithPages(sourceDb, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerId: 'prov-local',
      providerChapterId: 'raw-local',
      releaseId: 'rel-local',
      language: 'en',
      title: 'Local chapter',
      index: 1,
      pages: [],
    });
    if (!chapter.ok) throw new Error(chapter.error.message);
    const saved = {
      ...getDefaultAppSettings(),
      explicitContent: true,
      contentLanguages: { kind: 'only' as const, tags: ['en', 'ja'] },
      dnsCustomUrl: '',
    };
    await upsertAppSettings(sourceDb, saved);
    await upsertProviderSettingsRecord(sourceDb, {
      providerId: 'prov-local',
      settings: { contentSelection: { kind: 'only', tags: ['en'] }, token: 'LOCAL_TOKEN' },
    });

    const valid = await exportBackupDocumentV1(sourceDb, metadata);
    const malformed: Record<string, unknown>[] = [];
    const badLanguage = structuredClone(valid) as unknown as Record<string, unknown>;
    (badLanguage['chapters'] as Record<string, unknown>[])[0]!['language'] = 12;
    malformed.push(badLanguage);
    const badRelease = structuredClone(valid) as unknown as Record<string, unknown>;
    (badRelease['chapters'] as Record<string, unknown>[])[0]!['releaseId'] = 'x'.repeat(257);
    malformed.push(badRelease);
    const badSelection = structuredClone(valid) as unknown as Record<string, unknown>;
    badSelection['providerSettings'] = {
      providerSnapshots: [{ providerId: 'prov-local', contentSelection: { kind: 'mystery' } }],
    };
    malformed.push(badSelection);
    const missingReferences = structuredClone(valid) as unknown as Record<string, unknown>;
    delete missingReferences['sourceReferences'];
    malformed.push(missingReferences);

    for (const doc of malformed) {
      const preview = await previewBackupRestore(sourceDb, doc);
      expect(preview.backupOk).toBe(false);
      const result = await applyBackupRestore(sourceDb, doc);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.code).toBe('backup.invalid');
    }

    expect((await listLibraryEntries(sourceDb)).map((row) => row.id)).toEqual([entry.value]);
    expect((await getChapter(sourceDb, chapter.value))?.language).toBe('en');
    expect(await getAppSettings(sourceDb)).toEqual(saved);
    expect(await getProviderSettingsRecord(sourceDb, 'prov-local')).toEqual({
      settings: { contentSelection: { kind: 'only', tags: ['en'] }, token: 'LOCAL_TOKEN' },
    });
  });

  it('rejects non-origin-root v5 source locators typed before any DB write and accepts origin roots', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Locator Guard Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-f1',
      providerMangaId: 'remote-f1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const entry = await addLibraryEntry(db, {
      mangaId: created.value.mangaId,
      status: 'reading',
    });
    if (!entry.ok) throw new Error(entry.error.message);
    await upsertAppSettings(db, {
      ...getDefaultAppSettings(),
      explicitContent: true,
      contentLanguages: { kind: 'only', tags: ['en'] },
    });
    await upsertProviderSettingsRecord(db, {
      providerId: 'prov-f1',
      settings: { contentSelection: { kind: 'all' }, token: 'LOCAL_TOKEN' },
    });
    const valid = await exportBackupDocumentV1(db, metadata);
    const snapshot = (): string =>
      JSON.stringify(
        [
          'library_entries',
          'manga_identities',
          'manga_provider_mappings',
          'chapters',
          'chapter_read_state',
          'reading_history',
          'migration_history',
          'categories',
          'library_category_memberships',
          'app_settings',
          'provider_settings',
          'installed_extensions',
          'themes',
          'theme_preferences',
          'reader_preferences',
        ].map((table) => raw.exec(`SELECT * FROM ${table} ORDER BY rowid`)[0]?.values ?? []),
      );
    const before = snapshot();

    for (const sourceUrl of [
      'https://example.test/CANARY_DEEP/path',
      'https://example.test/path/',
      'https://example.test//double-slash-path',
      'https://example.test/%2Fencoded-path',
    ]) {
      const doc = structuredClone(valid) as unknown as Record<string, unknown>;
      doc['sourceReferences'] = [
        { providerId: 'prov-f1', name: 'F1 Provider', version: '1.0.0', sourceUrl },
      ];
      const validated = validateBackupDocument(doc);
      expect(validated.ok).toBe(false);
      if (validated.ok) continue;
      expect(validated.error.code).toBe('backup.invalid');
      expect(validated.issues.map((issue) => issue.path)).toContain('sourceReferences.0.sourceUrl');
      const preview = await previewBackupRestore(db, doc);
      expect(preview.backupOk).toBe(false);
      expect(preview.backupIssues.map((issue) => issue.path)).toContain(
        'sourceReferences.0.sourceUrl',
      );
      const result = await applyBackupRestore(db, doc);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.code).toBe('backup.invalid');
      expect(snapshot()).toBe(before);
    }

    for (const sourceUrl of ['https://example.test', 'https://example.test/']) {
      const doc = structuredClone(valid) as unknown as Record<string, unknown>;
      doc['sourceReferences'] = [
        { providerId: 'prov-f1', name: 'F1 Provider', version: '1.0.0', sourceUrl },
      ];
      const validated = validateBackupDocument(doc);
      expect(validated.ok).toBe(true);
      if (!validated.ok) continue;
      expect(validated.value.sourceReferences).toEqual([
        { providerId: 'prov-f1', name: 'F1 Provider', version: '1.0.0', sourceUrl },
      ]);
      const { db: targetDb } = await createSqlJsHarness();
      const preview = await previewBackupRestore(targetDb, doc);
      expect(preview.backupOk).toBe(true);
      expect(preview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);
      const restored = await applyBackupRestore(targetDb, doc);
      expect(restored.ok).toBe(true);
    }
  });
});
