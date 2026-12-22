import { describe, expect, it } from 'vitest';
import {
  APP_SETTINGS_STORAGE_KEY,
  getDefaultAppSettings,
  getDefaultReaderSettings,
  validateBackupDocument,
  type BackupDocumentV5,
} from '@app/shared';
import {
  applyBackupRestore,
  exportBackupDocumentV1,
  createLibraryView,
  ensureReleaseBaseline,
  listLibraryViews,
  listReleaseBaselines,
  listReleaseEvents,
  markReleaseEventsSeen,
  previewBackupRestore,
  recordReleaseEvents,
} from '../index.js';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';

const METADATA = { createdAt: '2026-12-15T00:00:00.000Z', appVersion: 'test' };

function seedRichSource(raw: SqlJsHarness['raw']): void {
  raw.run(`
    INSERT INTO manga_identities
      (id, canonical_title, status, content_rating, language, description, cover_image_url,
       merged, merged_from_ids_json, user_overrides_json, default_provider_mapping_id,
       preferred_chapter_source_id, chapter_selection_json, created_at, updated_at)
    VALUES
      ('m-rich', 'Rich Title', 'ongoing', 'safe', 'ja', 'Rich description', 'https://covers/rich.jpg',
       1, '["m-old"]', '{"title":"Custom"}', 'map-rich', 'map-rich', '{"kind":"only","tags":["en"]}',
       '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z');
    INSERT INTO manga_provider_mappings
      (id, manga_id, provider_id, provider_manga_id, provider_title, provider_url, last_synced_at)
    VALUES
      ('map-rich', 'm-rich', 'alpha', 'a-1', 'Alpha Rich', 'https://alpha/1', '2026-01-03T00:00:00.000Z');
    INSERT INTO manga_titles (id, manga_id, value, locale)
    VALUES ('title-1', 'm-rich', 'Alt Rich', 'en'), ('title-2', 'm-rich', 'Plain Alt', NULL);
    INSERT INTO manga_people (id, manga_id, name, kind, role)
    VALUES
      ('author-1', 'm-rich', 'Author Rich', 'author', 'Story'),
      ('artist-1', 'm-rich', 'Artist Rich', 'artist', 'Art');
    INSERT INTO manga_tags (id, label, namespace)
    VALUES ('tag-ns', 'Action', 'genre'), ('tag-plain', 'Plain', NULL);
    INSERT INTO manga_tag_memberships (manga_id, tag_id)
    VALUES ('m-rich', 'tag-ns'), ('m-rich', 'tag-plain');
    INSERT INTO tracking_links (id, manga_id, service, external_id, external_url, last_synced_at)
    VALUES ('track-1', 'm-rich', 'anilist', '101', 'https://anilist/101', '2026-01-04T00:00:00.000Z');
    INSERT INTO categories (id, name, color, pinned, sort_index, created_at, updated_at)
    VALUES ('cat-1', 'Fantasy', '#ff00aa', 1, 2, '2026-01-05T00:00:00.000Z', '2026-01-06T00:00:00.000Z');
    INSERT INTO library_entries
      (id, manga_id, favorite, status, unread_count, last_read_chapter_id,
       active_provider_mapping_id, progress_percent, notes, added_at, updated_at)
    VALUES
      ('lib-1', 'm-rich', 1, 'reading', 1, 'ch-rich', 'map-rich', 42.5, 'My notes',
       '2026-01-07T00:00:00.000Z', '2026-01-08T00:00:00.000Z');
    INSERT INTO library_category_memberships (library_entry_id, category_id)
    VALUES ('lib-1', 'cat-1');
    INSERT INTO chapters
      (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, release_id,
       language, title, chapter_index, volume, published_at, created_at, updated_at)
    VALUES
      ('ch-rich', 'm-rich', 'map-rich', 'alpha', 'raw-1', 'rel-1', 'ja', 'Chapter Rich', 1,
       '2', '2026-01-09T00:00:00.000Z', '2026-01-10T00:00:00.000Z', '2026-01-11T00:00:00.000Z');
    INSERT INTO chapter_read_state
      (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed,
       started_at, updated_at)
    VALUES ('ch-rich', 'm-rich', 'map-rich', 50, 3, 0, '2026-01-12T00:00:00.000Z',
      '2026-01-13T00:00:00.000Z');
    INSERT INTO reading_history (id, manga_id, chapter_id, read_at, provider_mapping_id)
    VALUES ('hist-1', 'm-rich', 'ch-rich', '2026-01-14T00:00:00.000Z', 'map-rich');
    INSERT INTO migration_history
      (id, source_provider_id, source_provider_manga_id, target_provider_id, target_provider_manga_id,
       manga_id, completed_at, notes, batch_id, previous_default_mapping_id, previous_active_mapping_id)
    VALUES ('mig-1', 'old', 'old-1', 'alpha', 'a-1', 'm-rich', '2026-01-15T00:00:00.000Z',
      'migrated', 'batch-1', 'map-rich', 'map-rich');
    INSERT INTO provider_settings (provider_id, label, settings_json, updated_at)
    VALUES ('alpha', 'Alpha', '{"contentSelection":{"kind":"only","tags":["ja"]}}', '2026-01-01');
  `);
}

function toLegacyDocument(doc: BackupDocumentV5, version: 1 | 2 | 3 | 4): Record<string, unknown> {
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

describe('backup restore apply optional fields', () => {
  it('Given a backup with a malformed title language, When validated, Then it is refused; without one it restores', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    const edited = (chapterSelection: unknown) => {
      const copy = structuredClone(doc) as unknown as {
        mangaIdentities: { chapterSelection?: unknown }[];
      };
      if (chapterSelection === undefined) delete copy.mangaIdentities[0]!.chapterSelection;
      else copy.mangaIdentities[0]!.chapterSelection = chapterSelection;
      return copy;
    };
    expect(validateBackupDocument(edited({ kind: 'only', tags: [] })).ok).toBe(false);
    expect(validateBackupDocument(edited({ kind: 'only', tags: ['not a tag'] })).ok).toBe(false);

    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, edited(undefined));
    expect(restored.ok).toBe(true);
    expect(
      target.raw.exec('SELECT chapter_selection_json FROM manga_identities')[0]?.values,
    ).toEqual([[null]]);
  });

  it('round-trips every optional identity, library, category, chapter and progress field', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);

    // One tag arrives without an id from an older writer; restore assigns a fresh id.
    const withoutTagId = structuredClone(doc) as unknown as {
      mangaIdentities: { tags: { id?: string }[] }[];
    };
    delete withoutTagId.mangaIdentities[0]!.tags[0]!.id;
    expect(validateBackupDocument(withoutTagId).ok).toBe(true);

    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, withoutTagId);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);
    expect(restored.value.mangaIdentities[0]).toMatchObject({
      language: 'ja',
      description: 'Rich description',
      coverImageUrl: 'https://covers/rich.jpg',
      preferredChapterSourceId: 'map-rich',
      chapterSelection: { kind: 'only', tags: ['en'] },
      userOverrides: { title: 'Custom' },
      mergedFromIds: ['m-old'],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });

    const identityTable = target.raw.exec(
      "SELECT language, description, cover_image_url, preferred_chapter_source_id FROM manga_identities WHERE id = 'm-rich'",
    );
    expect(identityTable[0]?.values[0]).toEqual([
      'ja',
      'Rich description',
      'https://covers/rich.jpg',
      'map-rich',
    ]);
    expect(
      target.raw.exec(
        "SELECT provider_title, provider_url, last_synced_at FROM manga_provider_mappings WHERE id = 'map-rich'",
      )[0]?.values[0],
    ).toEqual(['Alpha Rich', 'https://alpha/1', '2026-01-03T00:00:00.000Z']);
    expect(
      target.raw.exec(
        "SELECT count(*) FROM manga_titles WHERE manga_id = 'm-rich' AND locale = 'en'",
      )[0]?.values[0]?.[0],
    ).toBe(1);
    expect(
      target.raw.exec(
        "SELECT name, role, kind FROM manga_people WHERE manga_id = 'm-rich' ORDER BY kind, name",
      )[0]?.values,
    ).toEqual([
      ['Artist Rich', 'Art', 'artist'],
      ['Author Rich', 'Story', 'author'],
    ]);
    expect(
      target.raw.exec(
        "SELECT label, namespace FROM manga_tags WHERE label IN ('Action', 'Plain') ORDER BY label",
      )[0]?.values,
    ).toEqual([
      ['Action', 'genre'],
      ['Plain', null],
    ]);
    expect(
      target.raw.exec(
        "SELECT external_url, last_synced_at FROM tracking_links WHERE service = 'anilist'",
      )[0]?.values[0],
    ).toEqual(['https://anilist/101', '2026-01-04T00:00:00.000Z']);
    expect(
      target.raw.exec(
        "SELECT sort_index, created_at, updated_at FROM categories WHERE id = 'cat-1'",
      )[0]?.values[0],
    ).toEqual([2, '2026-01-05T00:00:00.000Z', '2026-01-06T00:00:00.000Z']);
    expect(
      target.raw.exec(
        "SELECT added_at, updated_at, notes FROM library_entries WHERE id = 'lib-1'",
      )[0]?.values[0],
    ).toEqual(['2026-01-07T00:00:00.000Z', '2026-01-08T00:00:00.000Z', 'My notes']);
    expect(
      target.raw.exec(
        "SELECT provider_id, provider_chapter_id, release_id, volume, published_at, created_at, updated_at FROM chapters WHERE id = 'ch-rich'",
      )[0]?.values[0],
    ).toEqual([
      'alpha',
      'raw-1',
      'rel-1',
      '2',
      '2026-01-09T00:00:00.000Z',
      '2026-01-10T00:00:00.000Z',
      '2026-01-11T00:00:00.000Z',
    ]);
    expect(
      target.raw.exec(
        "SELECT provider_mapping_id, started_at, updated_at FROM chapter_read_state WHERE chapter_id = 'ch-rich'",
      )[0]?.values[0],
    ).toEqual(['map-rich', '2026-01-12T00:00:00.000Z', '2026-01-13T00:00:00.000Z']);
    expect(
      target.raw.exec("SELECT provider_mapping_id FROM reading_history WHERE id = 'hist-1'")[0]
        ?.values[0],
    ).toEqual(['map-rich']);
    expect(
      target.raw.exec(
        "SELECT notes, batch_id, previous_default_mapping_id, previous_active_mapping_id FROM migration_history WHERE id = 'mig-1'",
      )[0]?.values[0],
    ).toEqual(['migrated', 'batch-1', 'map-rich', 'map-rich']);
  });

  it('restores a minimal document where optional backup sections are absent', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    // Strip the optional spread fields from the document to exercise absent arms.
    const minimal = structuredClone(doc) as unknown as Record<string, unknown>;
    delete minimal['appSettings'];
    delete minimal['categories'];
    delete minimal['chapters'];
    delete minimal['chapterReadStates'];
    delete minimal['readingHistory'];
    delete minimal['migrationHistory'];
    const identities = minimal['mangaIdentities'] as Record<string, unknown>[];
    for (const identity of identities) {
      for (const key of [
        'language',
        'description',
        'coverImageUrl',
        'preferredChapterSourceId',
        'userOverrides',
        'mergedFromIds',
        'createdAt',
        'updatedAt',
        'trackingLinks',
      ]) {
        delete identity[key];
      }
      for (const mapping of identity['providerMappings'] as Record<string, unknown>[]) {
        delete mapping['providerTitle'];
        delete mapping['providerUrl'];
        delete mapping['lastSyncedAt'];
      }
      for (const title of identity['alternativeTitles'] as Record<string, unknown>[]) {
        delete title['locale'];
      }
      for (const person of [
        ...(identity['authors'] as Record<string, unknown>[]),
        ...(identity['artists'] as Record<string, unknown>[]),
      ]) {
        delete person['role'];
      }
      for (const tag of identity['tags'] as Record<string, unknown>[]) {
        delete tag['namespace'];
      }
    }
    const library = minimal['library'] as Record<string, unknown>[];
    for (const entry of library) {
      delete entry['addedAt'];
      delete entry['updatedAt'];
      delete entry['lastReadChapterId'];
    }
    expect(validateBackupDocument(minimal).ok).toBe(true);

    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, minimal);
    expect(restored.ok).toBe(true);
  });

  it('keeps rich local legacy chapters and skips legacy history for a dropped identity', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const exported = await exportBackupDocumentV1(source.db, METADATA);
    const legacy = toLegacyDocument(exported, 3);
    delete legacy['categories'];
    delete legacy['chapters'];
    delete legacy['chapterReadStates'];
    delete legacy['readingHistory'];
    delete legacy['migrationHistory'];

    const target = await createSqlJsHarness();
    target.raw.run(`
      INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
      VALUES
        ('m-rich', 'Local Rich', 'ongoing', 'safe', 0, 'map-rich'),
        ('m-dropped', 'Dropped', 'ongoing', 'safe', 0, 'map-dropped'),
        ('m-other', 'Other', 'ongoing', 'safe', 0, 'map-other');
      INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
      VALUES ('map-rich', 'm-rich', 'alpha', 'a-1'), ('map-dropped', 'm-dropped', 'beta', 'b-1'),
             ('map-other', 'm-other', 'gamma', 'c-1');
      INSERT INTO chapters
        (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, release_id,
         language, title, chapter_index, volume, published_at, created_at, updated_at)
      VALUES
        ('ch-full', 'm-rich', 'map-rich', 'alpha', 'raw-full', 'rel-full', 'ja', 'Full', 1,
         '3', '2026-02-01T00:00:00.000Z', '2026-02-02T00:00:00.000Z', '2026-02-03T00:00:00.000Z'),
        ('ch-empty', 'm-rich', 'map-rich', '', '', '', '', 'Empty', 2,
         '', '', '', '');
      INSERT INTO chapter_read_state
        (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed,
         started_at, updated_at)
      VALUES
        ('ch-full', 'm-rich', 'map-rich', 75, 4, 1, '2026-02-04T00:00:00.000Z',
         '2026-02-05T00:00:00.000Z'),
        ('ch-stale', 'm-other', NULL, 10, 0, 0, NULL, NULL);
      INSERT INTO reading_history (id, manga_id, chapter_id, read_at, provider_mapping_id)
      VALUES ('hist-full', 'm-rich', 'ch-full', '2026-02-06T00:00:00.000Z', 'map-rich'),
             ('hist-stale', 'm-dropped', 'ch-dropped', '2026-02-07T00:00:00.000Z', NULL);
      INSERT INTO migration_history
        (id, source_provider_id, source_provider_manga_id, target_provider_id,
         target_provider_manga_id, manga_id, completed_at)
      VALUES ('mig-keep', 'a', '1', 'b', '2', 'm-rich', '2026-02-08T00:00:00.000Z'),
             ('mig-drop', 'a', '1', 'c', '3', 'm-dropped', '2026-02-09T00:00:00.000Z');
    `);

    expect(validateBackupDocument(legacy).ok).toBe(true);
    const restored = await applyBackupRestore(target.db, legacy);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);

    const chapters = target.raw.exec(
      'SELECT id, provider_id, provider_chapter_id, release_id, volume, published_at, created_at, updated_at FROM chapters ORDER BY id',
    )[0]?.values;
    expect(chapters).toEqual([
      ['ch-empty', null, null, null, null, null, null, null],
      [
        'ch-full',
        'alpha',
        'raw-full',
        'rel-full',
        '3',
        '2026-02-01T00:00:00.000Z',
        '2026-02-02T00:00:00.000Z',
        '2026-02-03T00:00:00.000Z',
      ],
    ]);
    expect(
      target.raw.exec(
        'SELECT chapter_id, provider_mapping_id, started_at, updated_at FROM chapter_read_state ORDER BY chapter_id',
      )[0]?.values,
    ).toEqual([['ch-full', 'map-rich', '2026-02-04T00:00:00.000Z', '2026-02-05T00:00:00.000Z']]);
    expect(
      target.raw.exec('SELECT id, provider_mapping_id FROM reading_history ORDER BY id')[0]?.values,
    ).toEqual([['hist-full', 'map-rich']]);
    expect(target.raw.exec('SELECT id FROM migration_history ORDER BY id')[0]?.values).toEqual([
      ['mig-keep'],
    ]);

    // Ids that are no longer present are skipped as legacy chapters.
    expect(
      target.raw.exec("SELECT id FROM chapters WHERE id IN ('ch-stale', 'ch-dropped')")[0]
        ?.values ?? [],
    ).toEqual([]);
  });

  it('validates input and reports blocked preview issues without touching data', async () => {
    const { db, raw } = await createSqlJsHarness();
    raw.run(`
      INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
      VALUES ('keep-manga', 'Keep me', 'ongoing', 'safe', 0, '');
      INSERT INTO categories (id, name, pinned) VALUES ('keep-cat', 'Keep', 0);
      INSERT INTO library_entries (id, manga_id, favorite, status, unread_count)
      VALUES ('keep-entry', 'keep-manga', 0, 'reading', 0);
      INSERT INTO reader_preferences (id, settings_json, updated_at)
      VALUES ('global', '{"fitMode":"height"}', '2026-01-01T00:00:00.000Z');
      INSERT INTO app_settings (key, value_json, updated_at)
      VALUES ('global', '{"explicitContent":true}', '2026-01-01T00:00:00.000Z');
    `);
    const snapshot = (): unknown[][][] =>
      [
        'SELECT id, canonical_title FROM manga_identities ORDER BY id',
        'SELECT id, name FROM categories ORDER BY id',
        'SELECT id, manga_id, status FROM library_entries ORDER BY id',
        'SELECT id, settings_json, updated_at FROM reader_preferences ORDER BY id',
        'SELECT key, value_json, updated_at FROM app_settings ORDER BY key',
      ].map((sql) => raw.exec(sql)[0]?.values ?? []);
    const before = snapshot();
    expect(before[0]).toEqual([['keep-manga', 'Keep me']]);
    expect(before[1]).toEqual([['keep-cat', 'Keep']]);
    expect(before[2]).toEqual([['keep-entry', 'keep-manga', 'reading']]);
    expect(before[3]?.[0]?.[0]).toBe('global');
    expect(before[4]?.[0]?.[0]).toBe('global');

    expect(await applyBackupRestore(db, { schemaVersion: 99 })).toMatchObject({
      ok: false,
      error: { code: 'backup.invalid' },
    });
    expect(snapshot()).toEqual(before);

    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    const blocked = structuredClone(doc) as unknown as {
      library: { categoryIds: string[] }[];
    };
    blocked.library[0]!.categoryIds.push('missing-category');
    expect(await applyBackupRestore(db, blocked)).toMatchObject({
      ok: false,
      error: { code: 'backup.restore.blocked' },
    });
    expect(snapshot()).toEqual(before);
  });

  it('keeps existing local app settings and provider settings when restoring absent or partial sections', async () => {
    const { db, raw } = await createSqlJsHarness();
    raw.run("INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, '2026-01-01')", [
      APP_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...getDefaultAppSettings(), locale: 'en' }),
    ]);
    raw.run(
      "INSERT INTO provider_settings (provider_id, label, settings_json, updated_at) VALUES ('alpha', 'Local Alpha', ?, '2026-01-01')",
      [JSON.stringify({ contentSelection: { kind: 'inherit' }, token: 'LOCAL' })],
    );
    const doc = await exportBackupDocumentV1(db, METADATA);
    const withProvider = structuredClone(doc) as unknown as {
      providerSettings: { providerSnapshots: { providerId: string; contentSelection: unknown }[] };
      appSettings?: Record<string, unknown>;
    };
    withProvider.providerSettings.providerSnapshots.push({
      providerId: 'alpha',
      contentSelection: { kind: 'only', tags: ['ja'] },
    });
    delete withProvider.appSettings;
    const restored = await applyBackupRestore(db, withProvider);
    expect(restored.ok).toBe(true);
    expect(
      raw.exec("SELECT settings_json FROM provider_settings WHERE provider_id = 'alpha'")[0]
        ?.values[0]?.[0],
    ).toBe(JSON.stringify({ contentSelection: { kind: 'only', tags: ['ja'] }, token: 'LOCAL' }));
  });

  it('never exports or overwrites the device-only reading recap opt-in', async () => {
    const source = await createSqlJsHarness();
    source.raw.run(
      "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, '2026-01-01')",
      [
        APP_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          ...getDefaultAppSettings(),
          readingRecapEnabled: true,
          explicitContent: true,
        }),
      ],
    );
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    expect(doc.appSettings).not.toHaveProperty('readingRecapEnabled');
    expect(doc.appSettings?.explicitContent).toBe(true);

    const target = await createSqlJsHarness();
    target.raw.run(
      "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, '2026-01-01')",
      [
        APP_SETTINGS_STORAGE_KEY,
        JSON.stringify({ ...getDefaultAppSettings(), readingRecapEnabled: true }),
      ],
    );
    expect((await applyBackupRestore(target.db, doc)).ok).toBe(true);

    const restored = target.raw.exec("SELECT value_json FROM app_settings WHERE key = 'global'")[0]
      ?.values[0]?.[0];
    expect(JSON.parse(String(restored))).toMatchObject({
      readingRecapEnabled: true,
      explicitContent: true,
    });
  });
});

describe('backup restore apply reader settings round-trip', () => {
  it('restores the seeded reader settings when the backup carries defaults', async () => {
    const source = await createSqlJsHarness();
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    expect(doc.readerSettings).toEqual(getDefaultReaderSettings());
    const target = await createSqlJsHarness();
    target.raw.run(
      "INSERT INTO reader_preferences (id, settings_json, updated_at) VALUES ('global', ?, '2026-01-01T00:00:00.000Z')",
      [JSON.stringify({ ...getDefaultReaderSettings(), fitMode: 'height' })],
    );

    expect((await applyBackupRestore(target.db, doc)).ok).toBe(true);

    const stored = target.raw.exec(
      "SELECT settings_json, updated_at FROM reader_preferences WHERE id = 'global'",
    )[0]?.values[0];
    expect(JSON.parse(String(stored?.[0]))).toEqual(getDefaultReaderSettings());
    expect(stored?.[1]).not.toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('saved library views backup round-trip (owner decision O8d)', () => {
  it('exports saved views, restores identical rows into a fresh profile and keeps them through preview', async () => {
    const source = await createSqlJsHarness();
    const created = await createLibraryView(source.db, {
      name: 'Reading favorites',
      filter: {
        query: 'kur',
        categoryIds: ['cat-1' as never],
        statuses: ['reading'],
        favoritesOnly: true,
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const trimmed = await createLibraryView(source.db, {
      name: 'Completed',
      filter: { statuses: ['completed'] },
    });
    expect(trimmed.ok).toBe(true);

    const sourceRows = await listLibraryViews(source.db);
    expect(sourceRows.map((view) => view.name)).toEqual(['Reading favorites', 'Completed']);

    const doc = await exportBackupDocumentV1(source.db, METADATA);
    expect(doc.schemaVersion).toBe(5);
    expect(doc.savedViews).toEqual(sourceRows);

    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, doc);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);

    const restoredRows = await listLibraryViews(target.db);
    expect(restoredRows).toEqual(sourceRows);
    expect(restored.value.savedViews).toEqual(sourceRows);
  });

  it('restores an older backup without savedViews cleanly, leaving zero views on a fresh profile', async () => {
    const source = await createSqlJsHarness();
    await createLibraryView(source.db, { name: 'Reading', filter: { statuses: ['reading'] } });
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    const legacy = structuredClone(doc) as unknown as Record<string, unknown>;
    delete legacy['savedViews'];

    // Same document as an old v5 export: validates and restores onto a fresh profile.
    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, legacy);
    expect(restored.ok).toBe(true);
    expect(await listLibraryViews(target.db)).toEqual([]);

    // And as a frozen v4-style legacy document (no v5-only fields).
    const v4 = toLegacyDocument(doc, 4);
    delete v4['savedViews'];
    const legacyTarget = await createSqlJsHarness();
    const restoredV4 = await applyBackupRestore(legacyTarget.db, v4);
    expect(restoredV4.ok).toBe(true);
    expect(await listLibraryViews(legacyTarget.db)).toEqual([]);
  });

  it('replaces local saved views when the backup carries the section and keeps them when it is absent', async () => {
    const source = await createSqlJsHarness();
    await createLibraryView(source.db, { name: 'From backup', filter: { favoritesOnly: true } });
    const doc = await exportBackupDocumentV1(source.db, METADATA);

    const target = await createSqlJsHarness();
    await createLibraryView(target.db, { name: 'Local only', filter: { statuses: ['reading'] } });

    // A new backup (section present, even empty) replaces the local views.
    const empty = structuredClone(doc) as unknown as Record<string, unknown>;
    empty['savedViews'] = [];
    expect((await applyBackupRestore(target.db, empty)).ok).toBe(true);
    expect(await listLibraryViews(target.db)).toEqual([]);

    // An older backup without the section keeps whatever is local.
    await createLibraryView(target.db, { name: 'Kept local', filter: { favoritesOnly: true } });
    const legacy = structuredClone(doc) as unknown as Record<string, unknown>;
    delete legacy['savedViews'];
    expect((await applyBackupRestore(target.db, legacy)).ok).toBe(true);
    expect((await listLibraryViews(target.db)).map((view) => view.name)).toEqual(['Kept local']);
  });

  it('rejects a malformed saved-view predicate on import with a typed error and changes nothing', async () => {
    const source = await createSqlJsHarness();
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    const malformed = structuredClone(doc) as unknown as {
      savedViews: Record<string, unknown>[];
    };
    malformed.savedViews.push({
      id: 'bad-view',
      name: 'Bad',
      filter: { sort: 'title' },
      position: 0,
    });
    const validation = validateBackupDocument(malformed);
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.error.code).toBe('backup.invalid');
    expect(validation.issues.map((issue) => issue.path)).toContain('savedViews.0.filter');

    const target = await createSqlJsHarness();
    await createLibraryView(target.db, { name: 'Existing', filter: { statuses: ['reading'] } });
    const before = await listLibraryViews(target.db);
    expect(await applyBackupRestore(target.db, malformed)).toMatchObject({
      ok: false,
      error: { code: 'backup.invalid' },
    });
    expect(await listLibraryViews(target.db)).toEqual(before);
  });

  it('round-trips smart shelves, accepts legacy filter backups and rejects malformed predicates', async () => {
    const source = await createSqlJsHarness();
    const created = await createLibraryView(source.db, {
      name: 'Unread favorites',
      predicate: {
        version: 2,
        match: 'all',
        rules: [
          { field: 'favorite', op: 'is', value: true },
          { field: 'unreadCount', op: 'gte', value: 1 },
          { field: 'category', op: 'not_in', values: ['cat-drop' as never] },
          { field: 'progress', op: 'lte', value: 50 },
        ],
      },
    });
    expect(created.ok).toBe(true);
    const sourceRows = await listLibraryViews(source.db);
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    expect(doc.savedViews).toEqual(sourceRows);
    expect(doc.savedViews?.[0]?.predicate.rules).toHaveLength(4);

    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, doc);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);
    expect(await listLibraryViews(target.db)).toEqual(sourceRows);
    expect(restored.value.savedViews).toEqual(sourceRows);

    // A legacy v5 backup carrying the old bare filter normalizes into the canonical v2 predicate.
    const legacy = structuredClone(doc) as unknown as {
      savedViews: Record<string, unknown>[];
    };
    legacy.savedViews = [
      {
        id: 'legacy-view',
        name: 'Legacy backup shelf',
        filter: { query: '  Kuro ', favoritesOnly: true },
        position: 0,
      },
    ];
    const legacyTarget = await createSqlJsHarness();
    const legacyRestored = await applyBackupRestore(legacyTarget.db, legacy);
    expect(legacyRestored.ok).toBe(true);
    if (!legacyRestored.ok) throw new Error(legacyRestored.error.message);
    expect((await listLibraryViews(legacyTarget.db))[0]).toMatchObject({
      name: 'Legacy backup shelf',
      predicate: {
        version: 2,
        match: 'all',
        rules: [
          { field: 'favorite', op: 'is', value: true },
          { field: 'query', op: 'contains', value: 'Kuro' },
        ],
      },
    });

    const malformed = structuredClone(doc) as unknown as {
      savedViews: Record<string, unknown>[];
      schemaVersion: number;
    };
    malformed.savedViews = [
      {
        id: 'bad-smart-view',
        name: 'Bad smart shelf',
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'unreadCount', op: 'gt', value: 1 }],
        },
        position: 0,
      },
    ];
    const validation = validateBackupDocument(malformed);
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.issues.map((issue) => issue.path)).toContain('savedViews.0.predicate');
    const untouched = await createSqlJsHarness();
    await createLibraryView(untouched.db, { name: 'Local shelf', filter: { query: 'x' } });
    const before = await listLibraryViews(untouched.db);
    expect(await applyBackupRestore(untouched.db, malformed)).toMatchObject({
      ok: false,
      error: { code: 'backup.invalid' },
    });
    expect(await listLibraryViews(untouched.db)).toEqual(before);
  });
});

describe('release radar events backup round-trip (W4.4 B1)', () => {
  it('exports events, counts them in preview, and restores identical rows into a fresh profile', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const recorded = await recordReleaseEvents(source.db, {
      mangaId: 'm-rich',
      chapterIds: ['ch-rich'],
      providerId: 'alpha',
      detectedAt: '2026-12-10T00:00:00.000Z',
    });
    expect(recorded).toEqual({ ok: true, value: { recorded: 1 } });
    const event = (await listReleaseEvents(source.db))[0];
    if (event === undefined) throw new Error('missing event');
    expect(
      await markReleaseEventsSeen(source.db, {
        eventIds: [event.id],
        seenAt: '2026-12-11T00:00:00.000Z',
      }),
    ).toEqual({ ok: true, value: { updated: 1 } });
    const sourceRows = await listReleaseEvents(source.db);

    const doc = await exportBackupDocumentV1(source.db, METADATA);
    expect(doc.releaseEvents).toEqual(sourceRows);
    expect(doc.releaseEvents?.[0]).toMatchObject({
      mangaId: 'm-rich',
      chapterId: 'ch-rich',
      providerId: 'alpha',
      detectedAt: '2026-12-10T00:00:00.000Z',
      seenAt: '2026-12-11T00:00:00.000Z',
    });

    const preview = await previewBackupRestore(source.db, doc);
    expect(preview.counts.releaseEvents).toBe(1);
    expect(preview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);

    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, doc);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);
    expect(await listReleaseEvents(target.db)).toEqual(sourceRows);
    expect(restored.value.releaseEvents).toEqual(sourceRows);
  });

  it('keeps local events when an older backup omits releaseEvents, and replaces them when present', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);

    const target = await createSqlJsHarness();
    seedRichSource(target.raw);
    const local = await recordReleaseEvents(target.db, {
      mangaId: 'm-rich',
      chapterIds: ['ch-rich'],
      detectedAt: '2026-12-12T00:00:00.000Z',
    });
    expect(local).toEqual({ ok: true, value: { recorded: 1 } });
    expect(await listReleaseEvents(target.db)).toHaveLength(1);

    // Legacy v5 without the section validates and keeps the local event for the surviving chapter.
    const legacy = structuredClone(doc) as unknown as Record<string, unknown>;
    delete legacy['releaseEvents'];
    expect(validateBackupDocument(legacy).ok).toBe(true);
    const kept = await applyBackupRestore(target.db, legacy);
    expect(kept.ok).toBe(true);
    const keptRows = await listReleaseEvents(target.db);
    expect(keptRows).toHaveLength(1);
    expect(keptRows[0]).toMatchObject({
      mangaId: 'm-rich',
      chapterId: 'ch-rich',
      detectedAt: '2026-12-12T00:00:00.000Z',
    });

    // Frozen v4 backups also omit the section and keep the surviving local event.
    const v4 = toLegacyDocument(doc, 4);
    delete v4['releaseEvents'];
    expect((await applyBackupRestore(target.db, v4)).ok).toBe(true);
    expect(await listReleaseEvents(target.db)).toHaveLength(1);

    // A present, empty section replaces local events with none.
    const empty = structuredClone(doc) as unknown as Record<string, unknown>;
    empty['releaseEvents'] = [];
    expect((await applyBackupRestore(target.db, empty)).ok).toBe(true);
    expect(await listReleaseEvents(target.db)).toEqual([]);

    // A present section replaces local events with the backup copy.
    await recordReleaseEvents(target.db, {
      mangaId: 'm-rich',
      chapterIds: ['ch-rich'],
      detectedAt: '2026-12-13T00:00:00.000Z',
    });
    const backupEvent = {
      id: 'event-from-backup',
      mangaId: 'm-rich',
      chapterId: 'ch-rich',
      providerId: 'alpha',
      detectedAt: '2026-12-09T00:00:00.000Z',
    };
    const withEvent = structuredClone(doc) as unknown as Record<string, unknown>;
    withEvent['releaseEvents'] = [backupEvent];
    expect((await applyBackupRestore(target.db, withEvent)).ok).toBe(true);
    expect(await listReleaseEvents(target.db)).toEqual([backupEvent]);
  });

  it('rejects malformed release events on import with typed errors and changes nothing', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);

    const badDate = structuredClone(doc) as unknown as {
      releaseEvents: Record<string, unknown>[];
    };
    badDate.releaseEvents = [
      {
        id: 'event-1',
        mangaId: 'm-rich',
        chapterId: 'ch-rich',
        detectedAt: 'not-a-date',
      },
    ];
    const badDateResult = validateBackupDocument(badDate);
    expect(badDateResult.ok).toBe(false);
    if (badDateResult.ok) return;
    expect(badDateResult.error.code).toBe('backup.invalid');
    expect(badDateResult.issues.map((issue) => issue.path)).toContain('releaseEvents.0.detectedAt');

    const duplicateChapter = structuredClone(doc) as unknown as {
      releaseEvents: Record<string, unknown>[];
    };
    duplicateChapter.releaseEvents = [
      {
        id: 'event-1',
        mangaId: 'm-rich',
        chapterId: 'ch-rich',
        detectedAt: '2026-12-10T00:00:00.000Z',
      },
      {
        id: 'event-2',
        mangaId: 'm-rich',
        chapterId: 'ch-rich',
        detectedAt: '2026-12-11T00:00:00.000Z',
      },
    ];
    const duplicateResult = validateBackupDocument(duplicateChapter);
    expect(duplicateResult.ok).toBe(false);
    if (duplicateResult.ok || duplicateResult.error === undefined) return;
    expect(duplicateResult.issues.map((issue) => issue.path)).toContain(
      'releaseEvents.1.chapterId',
    );

    const badId = structuredClone(doc) as unknown as {
      releaseEvents: Record<string, unknown>[];
    };
    badId.releaseEvents = [
      {
        id: '',
        mangaId: 'm-rich',
        chapterId: 'ch-rich',
        detectedAt: '2026-12-10T00:00:00.000Z',
      },
    ];
    const badIdResult = validateBackupDocument(badId);
    expect(badIdResult.ok).toBe(false);
    if (badIdResult.ok) return;
    expect(badIdResult.issues.map((issue) => issue.path)).toContain('releaseEvents.0.id');

    const target = await createSqlJsHarness();
    seedRichSource(target.raw);
    await recordReleaseEvents(target.db, {
      mangaId: 'm-rich',
      chapterIds: ['ch-rich'],
      detectedAt: '2026-12-12T00:00:00.000Z',
    });
    const before = await listReleaseEvents(target.db);
    for (const malformed of [badDate, duplicateChapter, badId]) {
      expect(await applyBackupRestore(target.db, malformed)).toMatchObject({
        ok: false,
        error: { code: 'backup.invalid' },
      });
    }
    expect(await listReleaseEvents(target.db)).toEqual(before);
  });

  it('blocks release events whose chapter or identity is missing and warns on destructive replacement', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);

    const missingChapter = structuredClone(doc) as unknown as {
      releaseEvents: Record<string, unknown>[];
    };
    missingChapter.releaseEvents = [
      {
        id: 'event-missing',
        mangaId: 'm-rich',
        chapterId: 'ch-missing',
        detectedAt: '2026-12-10T00:00:00.000Z',
      },
    ];
    const preview = await previewBackupRestore(source.db, missingChapter);
    expect(preview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.release_event_chapter_missing',
          severity: 'error',
        }),
      ]),
    );
    expect(await applyBackupRestore(source.db, missingChapter)).toMatchObject({
      ok: false,
      error: { code: 'backup.restore.blocked' },
    });

    // Destructive preview notice when the local inbox has more events than the backup.
    const target = await createSqlJsHarness();
    seedRichSource(target.raw);
    await recordReleaseEvents(target.db, {
      mangaId: 'm-rich',
      chapterIds: ['ch-rich'],
      detectedAt: '2026-12-12T00:00:00.000Z',
    });
    const empty = structuredClone(doc) as unknown as Record<string, unknown>;
    empty['releaseEvents'] = [];
    const destructive = await previewBackupRestore(target.db, empty);
    expect(destructive.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.destructive.release_events_replaced',
          severity: 'info',
          details: { localCount: 1, backupCount: 0 },
        }),
      ]),
    );
  });

  it('exports release baselines, normalizes offset instants and restores identical rows', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const ensured = await ensureReleaseBaseline(source.db, {
      mangaId: 'm-rich',
      providerMappingId: 'map-rich',
      baselinedAt: '2026-12-16T12:00:00+02:00',
    });
    expect(ensured).toEqual({
      ok: true,
      value: {
        created: true,
        baseline: {
          mangaId: 'm-rich',
          providerMappingId: 'map-rich',
          baselinedAt: '2026-12-16T10:00:00.000Z',
        },
      },
    });
    const sourceRows = await listReleaseBaselines(source.db);

    const doc = await exportBackupDocumentV1(source.db, METADATA);
    expect(doc.releaseBaselines).toEqual(sourceRows);
    const preview = await previewBackupRestore(source.db, doc);
    expect(preview.counts.releaseBaselines).toBe(1);
    expect(preview.previewIssues.filter((issue) => issue.severity === 'error')).toEqual([]);

    const target = await createSqlJsHarness();
    const restored = await applyBackupRestore(target.db, doc);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error.message);
    expect(await listReleaseBaselines(target.db)).toEqual(sourceRows);
    expect(restored.value.releaseBaselines).toEqual(sourceRows);

    // A backup payload with offset instants validates into canonical UTC and
    // imports the UTC spelling, never the raw offset text.
    const offsetDoc = structuredClone(doc) as unknown as Record<string, unknown>;
    offsetDoc['releaseEvents'] = [
      {
        id: 'event-offset',
        mangaId: 'm-rich',
        chapterId: 'ch-rich',
        detectedAt: '2026-12-10T12:00:00+02:00',
      },
    ];
    offsetDoc['releaseBaselines'] = [
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-10T12:00:00+02:00',
      },
    ];
    const validation = validateBackupDocument(offsetDoc);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.releaseEvents?.[0]?.detectedAt).toBe('2026-12-10T10:00:00.000Z');
    expect(validation.value.releaseBaselines?.[0]?.baselinedAt).toBe('2026-12-10T10:00:00.000Z');
    const offsetTarget = await createSqlJsHarness();
    seedRichSource(offsetTarget.raw);
    expect((await applyBackupRestore(offsetTarget.db, offsetDoc)).ok).toBe(true);
    expect(await listReleaseEvents(offsetTarget.db)).toEqual([
      {
        id: 'event-offset',
        mangaId: 'm-rich',
        chapterId: 'ch-rich',
        detectedAt: '2026-12-10T10:00:00.000Z',
      },
    ]);
    expect(await listReleaseBaselines(offsetTarget.db)).toEqual([
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-10T10:00:00.000Z',
      },
    ]);
  });

  it('keeps local baselines when a backup omits the section and replaces them when present', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);
    expect(doc.releaseBaselines).toEqual([]);

    const target = await createSqlJsHarness();
    seedRichSource(target.raw);
    await ensureReleaseBaseline(target.db, {
      mangaId: 'm-rich',
      providerMappingId: 'map-rich',
      baselinedAt: '2026-12-12T00:00:00.000Z',
    });
    expect(await listReleaseBaselines(target.db)).toHaveLength(1);

    // Legacy v5 without the section keeps local baselines for surviving mappings.
    const legacy = structuredClone(doc) as unknown as Record<string, unknown>;
    delete legacy['releaseBaselines'];
    expect(validateBackupDocument(legacy).ok).toBe(true);
    expect((await applyBackupRestore(target.db, legacy)).ok).toBe(true);
    expect(await listReleaseBaselines(target.db)).toEqual([
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-12T00:00:00.000Z',
      },
    ]);

    // A legacy v4 backup also keeps the surviving local baseline.
    const v4 = toLegacyDocument(doc, 4);
    delete v4['releaseBaselines'];
    expect((await applyBackupRestore(target.db, v4)).ok).toBe(true);
    expect(await listReleaseBaselines(target.db)).toHaveLength(1);

    // A present empty section replaces local baselines with none.
    const empty = structuredClone(doc) as unknown as Record<string, unknown>;
    empty['releaseBaselines'] = [];
    expect((await applyBackupRestore(target.db, empty)).ok).toBe(true);
    expect(await listReleaseBaselines(target.db)).toEqual([]);

    // A present section replaces local baselines with the backup copy.
    await ensureReleaseBaseline(target.db, {
      mangaId: 'm-rich',
      providerMappingId: 'map-rich',
      baselinedAt: '2026-12-13T00:00:00.000Z',
    });
    const withBaseline = structuredClone(doc) as unknown as Record<string, unknown>;
    withBaseline['releaseBaselines'] = [
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-09T00:00:00.000Z',
      },
    ];
    expect((await applyBackupRestore(target.db, withBaseline)).ok).toBe(true);
    expect(await listReleaseBaselines(target.db)).toEqual([
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-09T00:00:00.000Z',
      },
    ]);
  });

  it('rejects malformed or dangling release baselines and warns on destructive replacement', async () => {
    const source = await createSqlJsHarness();
    seedRichSource(source.raw);
    const doc = await exportBackupDocumentV1(source.db, METADATA);

    const badInstant = structuredClone(doc) as unknown as {
      releaseBaselines: Record<string, unknown>[];
    };
    badInstant.releaseBaselines = [
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: 'not-a-date',
      },
    ];
    const badInstantResult = validateBackupDocument(badInstant);
    expect(badInstantResult.ok).toBe(false);
    if (badInstantResult.ok) return;
    expect(badInstantResult.issues.map((issue) => issue.path)).toContain(
      'releaseBaselines.0.baselinedAt',
    );

    const duplicate = structuredClone(doc) as unknown as {
      releaseBaselines: Record<string, unknown>[];
    };
    duplicate.releaseBaselines = [
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-10T00:00:00.000Z',
      },
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-11T00:00:00.000Z',
      },
    ];
    const duplicateResult = validateBackupDocument(duplicate);
    expect(duplicateResult.ok).toBe(false);
    if (duplicateResult.ok) return;
    expect(duplicateResult.issues.map((issue) => issue.path)).toContain(
      'releaseBaselines.1.providerMappingId',
    );

    const missingIdentity = structuredClone(doc) as unknown as {
      releaseBaselines: Record<string, unknown>[];
    };
    missingIdentity.releaseBaselines = [
      {
        mangaId: 'm-missing',
        providerMappingId: 'map-rich',
        baselinedAt: '2026-12-10T00:00:00.000Z',
      },
    ];
    const identityPreview = await previewBackupRestore(source.db, missingIdentity);
    expect(identityPreview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.release_baseline_missing_identity',
          severity: 'error',
        }),
      ]),
    );

    const missingMapping = structuredClone(doc) as unknown as {
      releaseBaselines: Record<string, unknown>[];
    };
    missingMapping.releaseBaselines = [
      {
        mangaId: 'm-rich',
        providerMappingId: 'map-missing',
        baselinedAt: '2026-12-10T00:00:00.000Z',
      },
    ];
    const mappingPreview = await previewBackupRestore(source.db, missingMapping);
    expect(mappingPreview.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.release_baseline_mapping_missing',
          severity: 'error',
        }),
      ]),
    );

    const target = await createSqlJsHarness();
    seedRichSource(target.raw);
    await ensureReleaseBaseline(target.db, {
      mangaId: 'm-rich',
      providerMappingId: 'map-rich',
      baselinedAt: '2026-12-12T00:00:00.000Z',
    });
    const before = await listReleaseBaselines(target.db);
    for (const malformed of [badInstant, duplicate, missingIdentity, missingMapping]) {
      expect(await applyBackupRestore(target.db, malformed)).toMatchObject({
        ok: false,
        error: { code: expect.stringMatching(/^backup\./) },
      });
    }
    expect(await listReleaseBaselines(target.db)).toEqual(before);

    const empty = structuredClone(doc) as unknown as Record<string, unknown>;
    empty['releaseBaselines'] = [];
    const destructive = await previewBackupRestore(target.db, empty);
    expect(destructive.previewIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'restore.destructive.release_baselines_replaced',
          severity: 'info',
          details: { localCount: 1, backupCount: 0 },
        }),
      ]),
    );
  });
});
