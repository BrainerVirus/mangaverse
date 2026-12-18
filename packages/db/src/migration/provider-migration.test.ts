import { describe, expect, it } from 'vitest';
import {
  addLibraryEntry,
  addProviderMapping,
  createMangaIdentityWithInitialMapping,
  findMigrationHistoryByProviders,
  getLibraryEntryForManga,
  getMangaIdentity,
  listMigratableLibraryEntries,
  listMigrationHistory,
  previewProviderMigration,
  applyProviderMigration,
  ensureReleaseBaseline,
  listReleaseBaselines,
  rollbackProviderMigration,
  setLibraryEntryActiveProviderMapping,
  setDefaultProviderMapping,
  verifyProviderMigration,
  upsertChapterMetadata,
  upsertChapterReadState,
  updateLibraryEntryReadingProgress,
  upsertDownload,
  removeDownload,
  getDownload,
} from '../index.js';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';

describe('provider migration', () => {
  it('lists library titles linked to a source provider', async () => {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Naruto',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'source-provider',
      providerMangaId: 'naruto-1',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });

    const entries = await listMigratableLibraryEntries(db, 'source-provider');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.canonicalTitle).toBe('Naruto');
    expect(entries[0]?.isDefaultProvider).toBe(true);
  });

  it('previews and applies a provider migration', async () => {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'One Piece',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'op-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const lib = await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    expect(lib.ok).toBe(true);
    if (!lib.ok) return;

    await setLibraryEntryActiveProviderMapping(db, lib.value, created.value.mappingId);

    const preview = await previewProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [
        {
          mangaId: created.value.mangaId,
          targetProviderMangaId: 'op-new',
        },
      ],
    });

    expect(preview.canApply).toBe(true);
    expect(preview.items[0]?.willAddMapping).toBe(true);
    expect(preview.items[0]?.willUpdateDefault).toBe(true);
    expect(preview.items[0]?.willUpdateActive).toBe(true);

    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [
        {
          mangaId: created.value.mangaId,
          targetProviderMangaId: 'op-new',
        },
      ],
    });

    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.value.applied).toHaveLength(1);

    const identity = await getMangaIdentity(db, created.value.mangaId);
    expect(identity?.providerMappings.some((m) => m.providerId === 'prov-new')).toBe(true);

    const history = await findMigrationHistoryByProviders(db, {
      sourceProviderId: 'prov-old',
      sourceProviderMangaId: 'op-old',
      targetProviderId: 'prov-new',
      targetProviderMangaId: 'op-new',
    });
    expect(history).toBeDefined();
  });

  it('blocks migration when target remote id belongs to another title', async () => {
    const { db } = await createSqlJsHarness();

    const source = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Title A',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'a-old',
    });
    const targetOwner = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Title B',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-new',
      providerMangaId: 'shared-remote',
    });
    expect(source.ok && targetOwner.ok).toBe(true);
    if (!source.ok || !targetOwner.ok) return;

    await addLibraryEntry(db, { mangaId: source.value.mangaId, status: 'reading' });

    const preview = await previewProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [
        {
          mangaId: source.value.mangaId,
          targetProviderMangaId: 'shared-remote',
        },
      ],
    });

    expect(preview.canApply).toBe(false);
    expect(preview.items[0]?.blocked).toBe(true);
  });

  it('lists only source-linked titles, sorted by title, with default and active flags', async () => {
    const { db, raw } = await createSqlJsHarness();
    const seed = async (title: string, remote: string, providerId: string) => {
      const created = await createMangaIdentityWithInitialMapping(db, {
        canonicalTitle: title,
        status: 'ongoing',
        contentRating: 'safe',
        providerId,
        providerMangaId: remote,
      });
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error('seed failed');
      const lib = await addLibraryEntry(db, {
        mangaId: created.value.mangaId,
        status: 'reading',
      });
      expect(lib.ok).toBe(true);
      if (!lib.ok) throw new Error('library seed failed');
      return { ...created.value, entryId: lib.value };
    };

    const beta = await seed('Beta', 'beta-old', 'prov-old');
    const alpha = await seed('Alpha', 'alpha-old', 'prov-old');
    await seed('Gamma', 'gamma-new', 'prov-new');
    // Alpha reads from a third provider by default and has no active mapping.
    const third = await addProviderMapping(db, {
      mangaId: alpha.mangaId,
      providerId: 'prov-third',
      providerMangaId: 'alpha-third',
    });
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    await setDefaultProviderMapping(db, alpha.mangaId, third.value);
    await setLibraryEntryActiveProviderMapping(db, beta.entryId, beta.mappingId);

    // A library row whose identity is gone is skipped, not crashed on.
    raw.run('PRAGMA foreign_keys = OFF');
    raw.run(
      "INSERT INTO library_entries (id, manga_id, favorite, status, unread_count) VALUES ('orphan-entry', 'ghost-manga', 0, 'reading', 0)",
    );
    raw.run('PRAGMA foreign_keys = ON');

    const entries = await listMigratableLibraryEntries(db, 'prov-old');
    expect(entries.map((entry) => entry.canonicalTitle)).toEqual(['Alpha', 'Beta']);
    expect(entries[0]).toMatchObject({ isDefaultProvider: false, isActiveProvider: false });
    expect(entries[1]).toMatchObject({ isDefaultProvider: true, isActiveProvider: true });
    expect(entries[1]?.sourceProviderMangaId).toBe('beta-old');
  });

  it('previews missing titles, missing source mappings, existing targets and source chapters', async () => {
    const { db, raw } = await createSqlJsHarness();
    const withChapters = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'With Chapters',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'chapters-old',
    });
    const targetOnly = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Target Only',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-new',
      providerMangaId: 'target-only-new',
    });
    const alreadyThere = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Already There',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'already-old',
    });
    expect(withChapters.ok && targetOnly.ok && alreadyThere.ok).toBe(true);
    if (!withChapters.ok || !targetOnly.ok || !alreadyThere.ok) return;
    raw.run(
      `INSERT INTO chapters (id, manga_id, provider_mapping_id, title, chapter_index)
       VALUES ('chapters-1', ?, ?, 'Chapter 1', 1)`,
      [withChapters.value.mangaId, withChapters.value.mappingId],
    );
    const existing = await addProviderMapping(db, {
      mangaId: alreadyThere.value.mangaId,
      providerId: 'prov-new',
      providerMangaId: 'already-new',
    });
    expect(existing.ok).toBe(true);

    const preview = await previewProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [
        { mangaId: withChapters.value.mangaId, targetProviderMangaId: 'chapters-new' },
        { mangaId: targetOnly.value.mangaId, targetProviderMangaId: 'target-only-new' },
        { mangaId: alreadyThere.value.mangaId, targetProviderMangaId: 'already-new' },
        {
          mangaId: 'missing-manga' as never,
          targetProviderMangaId: 'ghost-new',
          targetProviderTitle: 'Ghost Title',
        },
        { mangaId: 'missing-manga-2' as never, targetProviderMangaId: 'ghost-2-new' },
      ],
    });

    const [chapters, sourceMissing, already, ghost, ghostUntitled] = preview.items;
    expect(chapters?.issues.map((issue) => issue.code)).toEqual(['migration.source_chapters']);
    expect(chapters?.issues[0]?.severity).toBe('warning');
    expect(chapters?.blocked).toBe(false);
    expect(chapters?.willAddMapping).toBe(true);

    expect(sourceMissing?.issues.map((issue) => issue.code)).toContain(
      'migration.source_mapping_missing',
    );
    expect(sourceMissing?.blocked).toBe(true);

    expect(already?.issues.map((issue) => issue.code)).toEqual(['migration.target_exists']);
    expect(already?.issues[0]?.severity).toBe('info');
    expect(already?.willAddMapping).toBe(false);
    expect(already?.blocked).toBe(false);

    expect(ghost?.issues.map((issue) => issue.code)).toEqual(['migration.manga_missing']);
    expect(ghost?.canonicalTitle).toBe('Ghost Title');
    expect(ghost?.sourceProviderMangaId).toBe('');
    expect(ghost?.blocked).toBe(true);
    expect(ghostUntitled?.canonicalTitle).toBe('ghost-2-new');
  });

  it('blocks a same-provider preview and refuses a same-provider apply', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Same Provider',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'same-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const selections = [{ mangaId: created.value.mangaId, targetProviderMangaId: 'same-new' }];

    const preview = await previewProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-old',
      selections,
    });
    expect(preview.items[0]?.issues.map((issue) => issue.code)).toContain(
      'migration.same_provider',
    );
    expect(preview.items[0]?.blocked).toBe(true);
    expect(preview.items[0]?.willAddMapping).toBe(false);
    expect(preview.canApply).toBe(false);

    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-old',
      selections,
    });
    expect(applied.ok).toBe(false);
    if (applied.ok) return;
    expect(applied.error.code).toBe('migration.same_provider');
  });

  it('refuses to apply when every selection is blocked, and skips blocked ones in a mixed batch', async () => {
    const { db } = await createSqlJsHarness();
    const valid = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Valid',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'valid-old',
    });
    const blocked = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Blocked',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'blocked-old',
    });
    const owner = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Owner',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-new',
      providerMangaId: 'taken',
    });
    expect(valid.ok && blocked.ok && owner.ok).toBe(true);
    if (!valid.ok || !blocked.ok || !owner.ok) return;

    const nothing = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: blocked.value.mangaId, targetProviderMangaId: 'taken' }],
    });
    expect(nothing.ok).toBe(false);
    if (nothing.ok) return;
    expect(nothing.error.code).toBe('migration.nothing_to_apply');

    const mixed = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [
        { mangaId: blocked.value.mangaId, targetProviderMangaId: 'taken' },
        { mangaId: valid.value.mangaId, targetProviderMangaId: 'valid-new' },
      ],
    });
    expect(mixed.ok).toBe(true);
    if (!mixed.ok) return;
    expect(mixed.value.applied.map((item) => item.mangaId)).toEqual([valid.value.mangaId]);
    expect(mixed.value.skipped).toHaveLength(1);
    expect(mixed.value.skipped[0]?.mangaId).toBe(blocked.value.mangaId);
    expect(mixed.value.skipped[0]?.error).toContain('already linked to a different title');
  });
});

describe('provider migration rollback', () => {
  async function migrateOneTitle() {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Berserk',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'berserk-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error('identity was not created');

    const lib = await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    expect(lib.ok).toBe(true);
    if (!lib.ok) throw new Error('library entry was not created');
    await setLibraryEntryActiveProviderMapping(db, lib.value, created.value.mappingId);

    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'berserk-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error('migration did not apply');

    return {
      db,
      mangaId: created.value.mangaId,
      libraryEntryId: lib.value,
      batchId: applied.value.batchId,
    };
  }

  it('invalidates release baselines for the title when rolling back', async () => {
    const { db, mangaId, batchId } = await migrateOneTitle();
    const identity = await getMangaIdentity(db, mangaId);
    const target = identity?.providerMappings.find((m) => m.providerId === 'prov-new');
    if (target === undefined) throw new Error('target mapping missing');
    expect(
      await ensureReleaseBaseline(db, {
        mangaId,
        providerMappingId: target.id,
        baselinedAt: '2026-12-16T10:00:00.000Z',
      }),
    ).toMatchObject({ ok: true, value: { created: true } });
    expect(await listReleaseBaselines(db)).toHaveLength(1);

    const rolledBack = await rollbackProviderMigration(db, { batchId });
    expect(rolledBack.ok).toBe(true);
    expect(await listReleaseBaselines(db)).toEqual([]);
  });

  it('restores the default and active mapping of the last batch', async () => {
    const { db, mangaId, libraryEntryId, batchId } = await migrateOneTitle();

    const rolledBack = await rollbackProviderMigration(db, { batchId });

    expect(rolledBack.ok).toBe(true);
    if (!rolledBack.ok) return;
    expect(rolledBack.value.restored).toHaveLength(1);
    expect(rolledBack.value.alreadyRestored).toHaveLength(0);

    const identity = await getMangaIdentity(db, mangaId);
    const source = identity?.providerMappings.find((m) => m.providerId === 'prov-old');
    expect(identity?.defaultProviderMappingId).toBe(source?.id);
    // The added target mapping stays; undo never deletes mapping state.
    expect(identity?.providerMappings.some((m) => m.providerId === 'prov-new')).toBe(true);

    const { getLibraryEntry } = await import('../index.js');
    const entry = await getLibraryEntry(db, libraryEntryId);
    expect(entry?.activeProviderMappingId).toBe(source?.id);
  });

  it('restores the active mapping when the default already belonged to a third provider', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Vinland Saga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'vinland-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const lib = await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    expect(lib.ok).toBe(true);
    if (!lib.ok) return;
    await setLibraryEntryActiveProviderMapping(db, lib.value, created.value.mappingId);

    const third = await addProviderMapping(db, {
      mangaId: created.value.mangaId,
      providerId: 'prov-third',
      providerMangaId: 'vinland-third',
    });
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    await setDefaultProviderMapping(db, created.value.mangaId, third.value);

    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'vinland-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const rolledBack = await rollbackProviderMigration(db, { batchId: applied.value.batchId });
    expect(rolledBack.ok).toBe(true);
    if (!rolledBack.ok) return;
    expect(rolledBack.value.restored).toHaveLength(1);

    const identity = await getMangaIdentity(db, created.value.mangaId);
    const source = identity?.providerMappings.find((m) => m.providerId === 'prov-old');
    const entry = await getLibraryEntryForManga(db, created.value.mangaId);
    expect(identity?.defaultProviderMappingId).toBe(third.value);
    expect(entry?.activeProviderMappingId).toBe(source?.id);
  });

  it('restores the default when the title had no active mapping', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Vagabond',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'vagabond-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'planned' });

    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'vagabond-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const rolledBack = await rollbackProviderMigration(db, { batchId: applied.value.batchId });
    expect(rolledBack.ok).toBe(true);

    const identity = await getMangaIdentity(db, created.value.mangaId);
    const source = identity?.providerMappings.find((m) => m.providerId === 'prov-old');
    expect(identity?.defaultProviderMappingId).toBe(source?.id);
  });

  it('treats a batch that only gained a mapping as already restored', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'No-op Migration',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'noop-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const lib = await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    expect(lib.ok).toBe(true);
    if (!lib.ok) return;

    const target = await addProviderMapping(db, {
      mangaId: created.value.mangaId,
      providerId: 'prov-new',
      providerMangaId: 'noop-new',
    });
    expect(target.ok).toBe(true);
    if (!target.ok) return;
    await setDefaultProviderMapping(db, created.value.mangaId, target.value);
    await setLibraryEntryActiveProviderMapping(db, lib.value, target.value);

    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'noop-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const rolledBack = await rollbackProviderMigration(db, { batchId: applied.value.batchId });
    expect(rolledBack.ok).toBe(true);
    if (!rolledBack.ok) return;
    expect(rolledBack.value.restored).toHaveLength(0);
    expect(rolledBack.value.alreadyRestored).toHaveLength(1);
  });

  it('is idempotent when the same batch is undone twice', async () => {
    const { db, mangaId, batchId } = await migrateOneTitle();

    const first = await rollbackProviderMigration(db, { batchId });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.restored).toHaveLength(1);

    const second = await rollbackProviderMigration(db, { batchId });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.restored).toHaveLength(0);
    expect(second.value.alreadyRestored).toHaveLength(1);

    const identity = await getMangaIdentity(db, mangaId);
    const source = identity?.providerMappings.find((m) => m.providerId === 'prov-old');
    expect(identity?.defaultProviderMappingId).toBe(source?.id);
  });

  it('skips titles whose default provider changed after the migration', async () => {
    const { db, mangaId, batchId } = await migrateOneTitle();

    const third = await addProviderMapping(db, {
      mangaId,
      providerId: 'prov-third',
      providerMangaId: 'berserk-third',
    });
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    const changed = await setDefaultProviderMapping(db, mangaId, third.value);
    expect(changed.ok).toBe(true);

    const rolledBack = await rollbackProviderMigration(db, { batchId });

    expect(rolledBack.ok).toBe(false);
    if (rolledBack.ok) return;
    expect(rolledBack.error.message).toContain('default provider changed');
  });

  it('skips titles whose active provider changed after the migration', async () => {
    const { db, mangaId, libraryEntryId, batchId } = await migrateOneTitle();

    const third = await addProviderMapping(db, {
      mangaId,
      providerId: 'prov-third',
      providerMangaId: 'berserk-third',
    });
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    const changed = await setLibraryEntryActiveProviderMapping(db, libraryEntryId, third.value);
    expect(changed.ok).toBe(true);

    const rolledBack = await rollbackProviderMigration(db, { batchId });

    expect(rolledBack.ok).toBe(false);
    if (rolledBack.ok) return;
    expect(rolledBack.error.message).toContain('active provider changed');
  });

  it('reports a batch without migration history instead of replacing state', async () => {
    const { db } = await createSqlJsHarness();

    const rolledBack = await rollbackProviderMigration(db, { batchId: 'missing-batch' });

    expect(rolledBack.ok).toBe(false);
    if (rolledBack.ok) return;
    expect(rolledBack.error.message).toContain('migration history');
  });

  it('lists the latest migrations first with a readable title', async () => {
    const { db } = await migrateOneTitle();
    const history = await listMigrationHistory(db);
    expect(history).toHaveLength(1);
    expect(history[0]?.targetProviderId).toBe('prov-new');
    expect(history[0]?.mangaId).toBeTypeOf('string');
    expect(history[0]?.canonicalTitle).toBe('Berserk');
    expect(history[0]?.batchId).toBeTypeOf('string');
  });

  it('reports the batch unavailable when the target mapping was removed after migrating', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Vanishing Target',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'vanish-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'vanish-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    raw.run("DELETE FROM manga_provider_mappings WHERE provider_id = 'prov-new'");
    const rolledBack = await rollbackProviderMigration(db, { batchId: applied.value.batchId });
    expect(rolledBack.ok).toBe(false);
    if (rolledBack.ok) return;
    expect(rolledBack.error.code).toBe('migration.rollback_unavailable');
    expect(rolledBack.error.message).toContain('target mapping no longer exists');
  });

  it('reports the batch unavailable when the history records no previous default and the source is gone', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Forgotten Default',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'forgotten-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'forgotten-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    raw.run("DELETE FROM manga_provider_mappings WHERE provider_id = 'prov-old'");
    raw.run('UPDATE migration_history SET previous_default_mapping_id = NULL');
    const rolledBack = await rollbackProviderMigration(db, { batchId: applied.value.batchId });
    expect(rolledBack.ok).toBe(false);
    if (rolledBack.ok) return;
    expect(rolledBack.error.message).toContain('does not record the previous default');
  });

  it('reports the batch unavailable when the migrated title itself was deleted', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Deleted Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'deleted-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const applied = await applyProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'deleted-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    // With keys off, deleting the identity leaves its history row orphaned, which is
    // exactly the state a partially-pruned database can be in.
    raw.run('PRAGMA foreign_keys = OFF');
    raw.run('DELETE FROM manga_identities WHERE id = ?', [created.value.mangaId]);
    raw.run('PRAGMA foreign_keys = ON');

    const rolledBack = await rollbackProviderMigration(db, { batchId: applied.value.batchId });
    expect(rolledBack.ok).toBe(false);
    if (rolledBack.ok) return;
    expect(rolledBack.error.message).toContain('Manga identity was not found');
  });
});

describe('provider migration continuity preflight', () => {
  it('reports retained downloads and compares the last-read chapter where comparable', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'One Piece',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'op-old',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const lib = await addLibraryEntry(db, {
      mangaId: created.value.mangaId,
      status: 'reading',
    });
    expect(lib.ok).toBe(true);
    if (!lib.ok) return;
    await setLibraryEntryActiveProviderMapping(db, lib.value, created.value.mappingId);

    const source1 = await upsertChapterMetadata(db, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerChapterId: 'op-old-1',
      title: 'Chapter 1',
      index: 1,
    });
    const source2 = await upsertChapterMetadata(db, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerChapterId: 'op-old-2',
      title: 'Chapter 2',
      index: 2,
    });
    expect(source1.ok && source2.ok).toBe(true);
    if (!source1.ok || !source2.ok) return;
    const read = await upsertChapterReadState(db, {
      chapterId: source2.value.chapterId,
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      progress: {
        readPercent: 64,
        lastPageIndex: 8,
        completed: false,
        updatedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    expect(read.ok).toBe(true);
    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: source2.value.chapterId,
      progressPercent: 64,
      updatedAt: '2026-12-10T10:00:01.000Z',
    });
    const downloaded = await upsertDownload(db, {
      chapterId: source2.value.chapterId,
      mangaId: created.value.mangaId,
      providerId: 'prov-old',
      status: 'complete',
      pageCount: 20,
      completedPages: 20,
    });
    expect(downloaded.status).toBe('complete');
    await upsertDownload(db, {
      chapterId: source1.value.chapterId,
      mangaId: created.value.mangaId,
      providerId: 'prov-old',
      status: 'failed',
      pageCount: 18,
      completedPages: 4,
    });

    const target = await addProviderMapping(db, {
      mangaId: created.value.mangaId,
      providerId: 'prov-new',
      providerMangaId: 'op-new',
    });
    expect(target.ok).toBe(true);
    if (!target.ok) return;
    const target2 = await upsertChapterMetadata(db, {
      mangaId: created.value.mangaId,
      providerMappingId: target.value,
      providerChapterId: 'op-new-2',
      title: 'Chapter 2',
      index: 2,
    });
    expect(target2.ok).toBe(true);
    if (!target2.ok) return;

    const preview = await previewProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'op-new' }],
    });
    expect(preview.downloadPolicy).toBe('keep_on_source');
    const item = preview.items[0];
    expect(item).toMatchObject({
      sourceChapterCount: 2,
      targetChapterCount: 1,
      willAddMapping: false,
      willUpdateDefault: true,
      willUpdateActive: true,
      libraryEntryPresent: true,
      libraryLastReadChapterId: source2.value.chapterId,
    });
    expect(item?.downloads).toEqual({
      policy: 'keep_on_source',
      totalCount: 2,
      offlineCount: 1,
      pendingCount: 0,
      failedCount: 1,
      chapterIds: [source1.value.chapterId, source2.value.chapterId],
    });
    expect(item?.lastRead).toMatchObject({
      status: 'comparable',
      source: { chapterId: source2.value.chapterId, index: 2, readPercent: 64, completed: false },
      target: { chapterId: target2.value.chapterId, index: 2, readPercent: null, completed: false },
      sourceChapterCount: 2,
      targetChapterCount: 1,
      sourceReadStateCount: 1,
      transfersReadState: false,
    });
  });

  it('reports no progress, no target chapters and a missing target chapter honestly', async () => {
    const { db } = await createSqlJsHarness();
    const seed = async (remote: string, title: string) => {
      const created = await createMangaIdentityWithInitialMapping(db, {
        canonicalTitle: title,
        status: 'ongoing',
        contentRating: 'safe',
        providerId: 'prov-old',
        providerMangaId: remote,
      });
      if (!created.ok) throw new Error('identity seed failed');
      const lib = await addLibraryEntry(db, {
        mangaId: created.value.mangaId,
        status: 'reading',
      });
      if (!lib.ok) throw new Error('library seed failed');
      return { ...created.value, entryId: lib.value };
    };

    const unread = await seed('unread-old', 'Unread');
    const noTarget = await seed('no-target-old', 'No Target');
    const missingChapter = await seed('missing-old', 'Missing Chapter');
    const comparable = await seed('comparable-old', 'Comparable');

    const noTargetChapter = await upsertChapterMetadata(db, {
      mangaId: noTarget.mangaId,
      providerMappingId: noTarget.mappingId,
      providerChapterId: 'no-target-old-12',
      title: 'Chapter 12',
      index: 12,
    });
    if (!noTargetChapter.ok) throw new Error('chapter seed failed');
    await upsertChapterReadState(db, {
      chapterId: noTargetChapter.value.chapterId,
      mangaId: noTarget.mangaId,
      providerMappingId: noTarget.mappingId,
      progress: {
        readPercent: 30,
        lastPageIndex: 4,
        completed: false,
        updatedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId: noTarget.mangaId,
      chapterId: noTargetChapter.value.chapterId,
      progressPercent: 30,
      updatedAt: '2026-12-10T10:00:01.000Z',
    });

    const missingSource = await upsertChapterMetadata(db, {
      mangaId: missingChapter.mangaId,
      providerMappingId: missingChapter.mappingId,
      providerChapterId: 'missing-old-12',
      title: 'Chapter 12',
      index: 12,
    });
    if (!missingSource.ok) throw new Error('chapter seed failed');
    await upsertChapterReadState(db, {
      chapterId: missingSource.value.chapterId,
      mangaId: missingChapter.mangaId,
      providerMappingId: missingChapter.mappingId,
      progress: {
        readPercent: 55,
        lastPageIndex: 6,
        completed: false,
        updatedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId: missingChapter.mangaId,
      chapterId: missingSource.value.chapterId,
      progressPercent: 55,
      updatedAt: '2026-12-10T10:00:01.000Z',
    });
    const targetMapping = await addProviderMapping(db, {
      mangaId: missingChapter.mangaId,
      providerId: 'prov-new',
      providerMangaId: 'missing-new',
    });
    if (!targetMapping.ok) throw new Error('target mapping seed failed');
    const target5 = await upsertChapterMetadata(db, {
      mangaId: missingChapter.mangaId,
      providerMappingId: targetMapping.value,
      providerChapterId: 'missing-new-5',
      title: 'Chapter 5',
      index: 5,
    });
    if (!target5.ok) throw new Error('target chapter seed failed');

    const comparableSource = await upsertChapterMetadata(db, {
      mangaId: comparable.mangaId,
      providerMappingId: comparable.mappingId,
      providerChapterId: 'comparable-old-3',
      title: 'Chapter 3',
      index: 3,
    });
    if (!comparableSource.ok) throw new Error('chapter seed failed');
    await upsertChapterReadState(db, {
      chapterId: comparableSource.value.chapterId,
      mangaId: comparable.mangaId,
      providerMappingId: comparable.mappingId,
      progress: {
        readPercent: 100,
        lastPageIndex: 9,
        completed: true,
        updatedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId: comparable.mangaId,
      chapterId: comparableSource.value.chapterId,
      progressPercent: 100,
      updatedAt: '2026-12-10T10:00:01.000Z',
    });
    const comparableTarget = await addProviderMapping(db, {
      mangaId: comparable.mangaId,
      providerId: 'prov-new',
      providerMangaId: 'comparable-new',
    });
    if (!comparableTarget.ok) throw new Error('target mapping seed failed');
    const target3 = await upsertChapterMetadata(db, {
      mangaId: comparable.mangaId,
      providerMappingId: comparableTarget.value,
      providerChapterId: 'comparable-new-3',
      title: 'Chapter 3',
      index: 3,
    });
    if (!target3.ok) throw new Error('target chapter seed failed');

    const preview = await previewProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [
        { mangaId: unread.mangaId, targetProviderMangaId: 'unread-new' },
        { mangaId: noTarget.mangaId, targetProviderMangaId: 'no-target-new' },
        { mangaId: missingChapter.mangaId, targetProviderMangaId: 'missing-new' },
        { mangaId: comparable.mangaId, targetProviderMangaId: 'comparable-new' },
      ],
    });
    const [unreadItem, noTargetItem, missingItem, comparableItem] = preview.items;
    expect(unreadItem?.lastRead).toMatchObject({
      status: 'no_source_progress',
      source: null,
      target: null,
    });
    expect(noTargetItem?.lastRead).toMatchObject({
      status: 'target_no_chapters',
      source: { index: 12, readPercent: 30 },
      target: null,
      targetChapterCount: 0,
    });
    expect(missingItem?.lastRead).toMatchObject({
      status: 'target_missing_chapter',
      source: { index: 12, readPercent: 55 },
      target: null,
      targetChapterCount: 1,
    });
    expect(comparableItem?.lastRead).toMatchObject({
      status: 'comparable',
      source: { index: 3, readPercent: 100, completed: true },
      target: { index: 3 },
    });
  });
});

describe('provider migration verification', () => {
  async function seedMigratedTitle() {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Fullmetal Alchemist',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'prov-old',
      providerMangaId: 'fma-old',
    });
    if (!created.ok) throw new Error('identity seed failed');
    const lib = await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    if (!lib.ok) throw new Error('library seed failed');
    await setLibraryEntryActiveProviderMapping(db, lib.value, created.value.mappingId);

    const source1 = await upsertChapterMetadata(db, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerChapterId: 'fma-old-1',
      title: 'Chapter 1',
      index: 1,
    });
    const source2 = await upsertChapterMetadata(db, {
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerChapterId: 'fma-old-2',
      title: 'Chapter 2',
      index: 2,
    });
    if (!source1.ok || !source2.ok) throw new Error('chapter seed failed');
    await upsertChapterReadState(db, {
      chapterId: source2.value.chapterId,
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      progress: {
        readPercent: 42,
        lastPageIndex: 5,
        completed: false,
        updatedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId: created.value.mangaId,
      chapterId: source2.value.chapterId,
      progressPercent: 42,
      updatedAt: '2026-12-10T10:00:01.000Z',
    });
    await upsertDownload(db, {
      chapterId: source2.value.chapterId,
      mangaId: created.value.mangaId,
      providerId: 'prov-old',
      status: 'complete',
      pageCount: 20,
      completedPages: 20,
    });

    const preview = await previewProviderMigration(db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: created.value.mangaId, targetProviderMangaId: 'fma-new' }],
    });
    const item = preview.items[0];
    if (item === undefined) throw new Error('preview missing');
    const expectation = {
      mangaId: created.value.mangaId,
      libraryEntryExpected: item.libraryEntryPresent,
      sourceChapterCount: item.sourceChapterCount,
      targetChapterCount: item.targetChapterCount,
      downloadCount: item.downloads.totalCount,
      offlineDownloadCount: item.downloads.offlineCount,
      downloadChapterIds: item.downloads.chapterIds,
      sourceReadStateCount: item.lastRead.sourceReadStateCount,
      lastReadStatus: item.lastRead.status,
      lastReadChapterId: item.libraryLastReadChapterId ?? null,
      ...(item.lastRead.source === null
        ? {}
        : {
            lastReadSourceChapterId: item.lastRead.source.chapterId,
            lastReadSourceReadPercent: item.lastRead.source.readPercent,
            lastReadSourceCompleted: item.lastRead.source.completed,
          }),
      ...(item.lastRead.target === null
        ? {}
        : {
            lastReadTargetChapterId: item.lastRead.target.chapterId,
            lastReadTargetReadPercent: item.lastRead.target.readPercent,
            lastReadTargetCompleted: item.lastRead.target.completed,
          }),
    };

    return {
      db,
      raw,
      mangaId: created.value.mangaId,
      mappingId: created.value.mappingId,
      entryId: lib.value,
      sourceChapterIds: [source1.value.chapterId, source2.value.chapterId],
      lastReadChapterId: source2.value.chapterId,
      expectation,
      item,
    };
  }

  it('verifies the applied batch against the local database and retains downloads on the old source', async () => {
    const seeded = await seedMigratedTitle();
    const applied = await applyProviderMigration(seeded.db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: seeded.mangaId, targetProviderMangaId: 'fma-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const verified = await verifyProviderMigration(seeded.db, {
      batchId: applied.value.batchId,
      expectations: [seeded.expectation],
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value).toMatchObject({
      batchId: applied.value.batchId,
      mode: 'applied',
      status: 'passed',
      passedCount: 1,
      warningCount: 0,
      failedCount: 0,
    });
    const item = verified.value.items[0];
    expect(item).toMatchObject({
      status: 'passed',
      canonicalTitle: 'Fullmetal Alchemist',
      sourceMappingPresent: true,
      targetMappingPresent: true,
      defaultPointerOk: true,
      activePointerOk: true,
      libraryEntryExpected: true,
      libraryEntryPresent: true,
      sourceChapterCount: 2,
      targetChapterCount: 0,
      chaptersPreserved: true,
      readStateStatus: 'preserved',
      lastReadChanged: false,
      sourceReadStateCount: 1,
      downloadCount: 1,
      offlineDownloadCount: 1,
      orphanDownloadCount: 0,
      downloadsStatus: 'retained',
      continueResolves: true,
      lastReadChapterId: seeded.lastReadChapterId,
    });
    expect(item?.lastReadChapterIndex).toBe(2);
    expect(item?.lastReadPercent).toBe(42);

    // The old mapping, chapters, read state and download row are all still there.
    expect(await getDownload(seeded.db, seeded.lastReadChapterId)).toMatchObject({
      status: 'complete',
    });
    expect(await getLibraryEntryForManga(seeded.db, seeded.mangaId)).toMatchObject({
      lastReadChapterId: seeded.lastReadChapterId,
    });
    // Rolling back and verifying again reports the restored state and keeps the target mapping.
    const rolledBack = await rollbackProviderMigration(seeded.db, {
      batchId: applied.value.batchId,
    });
    expect(rolledBack.ok).toBe(true);
    const rollbackVerified = await verifyProviderMigration(seeded.db, {
      batchId: applied.value.batchId,
      mode: 'rolled_back',
      expectations: [seeded.expectation],
    });
    expect(rollbackVerified.ok).toBe(true);
    if (!rollbackVerified.ok) return;
    expect(rollbackVerified.value).toMatchObject({
      mode: 'rolled_back',
      status: 'passed',
      passedCount: 1,
    });
    expect(rollbackVerified.value.items[0]).toMatchObject({
      targetMappingPresent: true,
      defaultPointerOk: true,
      activePointerOk: true,
      downloadsStatus: 'retained',
    });
    // History stays; a second undo is idempotent without losing state.
    const secondUndo = await rollbackProviderMigration(seeded.db, {
      batchId: applied.value.batchId,
    });
    expect(secondUndo.ok).toBe(true);
    if (!secondUndo.ok) return;
    expect(secondUndo.value.alreadyRestored).toHaveLength(1);
    expect(await getDownload(seeded.db, seeded.lastReadChapterId)).toMatchObject({
      status: 'complete',
    });
  });

  it('reports failures when pointers, read state or downloads do not match preflight', async () => {
    const seeded = await seedMigratedTitle();
    const identity = await getMangaIdentity(seeded.db, seeded.mangaId);
    const source = identity?.providerMappings.find((m) => m.providerId === 'prov-old');
    const applied = await applyProviderMigration(seeded.db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: seeded.mangaId, targetProviderMangaId: 'fma-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok || source === undefined) return;

    await setDefaultProviderMapping(seeded.db, seeded.mangaId, source.id);
    await removeDownload(seeded.db, seeded.lastReadChapterId);
    seeded.raw.run('DELETE FROM chapter_read_state WHERE chapter_id = ?', [
      seeded.lastReadChapterId,
    ]);

    const verified = await verifyProviderMigration(seeded.db, {
      batchId: applied.value.batchId,
      expectations: [seeded.expectation],
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value.status).toBe('failed');
    expect(verified.value.failedCount).toBe(1);
    expect(verified.value.items[0]).toMatchObject({
      status: 'failed',
      defaultPointerOk: false,
      activePointerOk: true,
      readStateStatus: 'lost',
      downloadsStatus: 'lost',
      downloadCount: 0,
    });
  });

  it('reports warnings when post-migration state changes without loss', async () => {
    const seeded = await seedMigratedTitle();
    const applied = await applyProviderMigration(seeded.db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: seeded.mangaId, targetProviderMangaId: 'fma-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    await upsertDownload(seeded.db, {
      chapterId: seeded.sourceChapterIds[0]!,
      mangaId: seeded.mangaId,
      providerId: 'prov-old',
      status: 'queued',
      pageCount: 10,
      completedPages: 0,
    });
    await updateLibraryEntryReadingProgress(seeded.db, {
      mangaId: seeded.mangaId,
      chapterId: seeded.sourceChapterIds[0]!,
      progressPercent: 10,
      updatedAt: '2030-01-01T10:00:00.000Z',
    });

    const verified = await verifyProviderMigration(seeded.db, {
      batchId: applied.value.batchId,
      expectations: [seeded.expectation],
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value).toMatchObject({ status: 'warning', warningCount: 1 });
    expect(verified.value.items[0]).toMatchObject({
      status: 'warning',
      lastReadChanged: true,
      readStateStatus: 'changed',
      downloadsStatus: 'changed',
    });
  });

  it('detects orphaned downloads and refuses a batch with no history', async () => {
    const seeded = await seedMigratedTitle();
    const applied = await applyProviderMigration(seeded.db, {
      sourceProviderId: 'prov-old',
      targetProviderId: 'prov-new',
      selections: [{ mangaId: seeded.mangaId, targetProviderMangaId: 'fma-new' }],
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    seeded.raw.run('PRAGMA foreign_keys = OFF');
    seeded.raw.run('DELETE FROM chapters WHERE id = ?', [seeded.lastReadChapterId]);
    seeded.raw.run('PRAGMA foreign_keys = ON');

    const orphaned = await verifyProviderMigration(seeded.db, {
      batchId: applied.value.batchId,
      expectations: [seeded.expectation],
    });
    expect(orphaned.ok).toBe(true);
    if (!orphaned.ok) return;
    expect(orphaned.value.status).toBe('failed');
    expect(orphaned.value.items[0]).toMatchObject({
      chaptersPreserved: false,
      orphanDownloadCount: 1,
      downloadsStatus: 'lost',
    });

    const missing = await verifyProviderMigration(seeded.db, { batchId: 'no-such-batch' });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error.code).toBe('migration.verify_history_missing');
  });
});
