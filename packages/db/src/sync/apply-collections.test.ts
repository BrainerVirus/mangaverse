import { describe, expect, it } from 'vitest';
import {
  categoryMembershipKey,
  chapterReadStateKey,
  encodeHlc,
  providerMappingKey,
  toProviderMappingId,
  type SyncRecordRow,
  type SyncSettingFieldRow,
} from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { addLibraryEntry, createLibraryCategory } from '../repositories/library.js';
import { createMangaIdentityWithInitialMapping } from '../repositories/identities.js';
import { upsertChapterMetadata } from '../repositories/chapters.js';
import { changeReaderSettings, upsertProviderSettingsRecord } from '../repositories/settings.js';
import { applyPulledRecord, applyPulledSettingField } from './apply.js';
import { setSyncSession } from './local-state.js';
import type { SyncSession } from './types.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const NOW = Date.now();

let seq = 0;
let clock = 9_000_000;

function sessionOf(harness: SqlJsHarness): SyncSession {
  const session: SyncSession = { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 };
  setSyncSession(harness.db, session);
  return session;
}

function record(overrides: Partial<SyncRecordRow>): SyncRecordRow {
  seq += 1;
  clock += 1_000;
  return {
    collection: 'categories',
    record_key: 'key',
    hlc: encodeHlc(clock, 0),
    device_id: 'dev-x',
    deleted: false,
    deleted_at: null,
    payload: {},
    updated_at: new Date(clock).toISOString(),
    server_seq: seq,
    ...overrides,
  } as SyncRecordRow;
}

function count(harness: SqlJsHarness, sql: string): number {
  return Number(harness.raw.exec(sql)[0]?.values[0]?.[0] ?? 0);
}

function rows(harness: SqlJsHarness, sql: string): unknown[][] {
  return harness.raw.exec(sql)[0]?.values ?? [];
}

async function seedTitle(harness: SqlJsHarness, remote: string) {
  const created = await createMangaIdentityWithInitialMapping(harness.db, {
    canonicalTitle: 'Apply Title',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'mangadex',
    providerMangaId: remote,
  });
  expect(created.ok).toBe(true);
  if (!created.ok) throw new Error('seed failed');
  // Seeding through the repositories enqueues the identity/mapping as local edits.
  // These tests exercise pulled records, so drop that pending state: a pulled row
  // must not lose to the seed's own outbox entry.
  harness.raw.run('DELETE FROM sync_outbox');
  return created.value;
}

describe('apply themes', () => {
  it('upserts a custom theme by id and updates it in place', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const base = {
      collection: 'themes' as const,
      record_key: 'theme-custom',
      payload: {
        id: 'theme-custom',
        name: 'Custom',
        definition: { accent: 'red' },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    };
    expect(await applyPulledRecord(harness.db, session, record(base), NOW)).toBe(true);
    expect(rows(harness, "SELECT name FROM themes WHERE id = 'theme-custom'")).toEqual([
      ['Custom'],
    ]);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ ...base, payload: { ...base.payload, name: 'Renamed' } }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, "SELECT name FROM themes WHERE id = 'theme-custom'")).toEqual([
      ['Renamed'],
    ]);
    expect(count(harness, 'SELECT COUNT(*) FROM themes')).toBe(1);
  });

  it('acks a theme row without an id without writing one', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'themes', record_key: 'theme-x', payload: { name: 'No id' } }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM themes')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_acked')).toBe(1);
  });
});

describe('apply manga titles', () => {
  it('inserts each locale once and ignores a payload without a value', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId } = await seedTitle(harness, 'titles-1');
    const payload = { mangaId, locale: 'en', value: 'Alt Title' };

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'manga_titles', record_key: 't-1', payload }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'manga_titles', record_key: 't-1', payload }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_titles')).toBe(1);

    // A null locale is a row of its own, distinct from the empty-locale fallback.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_titles',
          record_key: 't-2',
          payload: { mangaId, value: 'Unlocalized' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_titles')).toBe(2);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_titles',
          record_key: 't-3',
          payload: { mangaId, locale: 'fr' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_titles')).toBe(2);
  });

  it('holds a title whose identity has not arrived yet', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'manga_titles',
        record_key: 't-1',
        payload: { mangaId: 'missing-manga', value: 'Orphan' },
      }),
      NOW,
    );
    expect(applied).toBe(false);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_titles')).toBe(0);
  });
});

describe('apply tracking links', () => {
  it('inserts a link for a known identity and skips incomplete payloads', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId } = await seedTitle(harness, 'tracking-1');

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'tracking_links',
          record_key: 'link-1',
          payload: {
            mangaId,
            service: 'anilist',
            externalId: '42',
            externalUrl: 'https://example.test/42',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, 'SELECT service, external_id, external_url FROM tracking_links')).toEqual([
      ['anilist', '42', 'https://example.test/42'],
    ]);

    // Missing service/external id: applied (nothing sensible to hold for), no row.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'tracking_links',
          record_key: 'link-2',
          payload: { mangaId },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM tracking_links')).toBe(1);
  });

  it('holds a link whose identity has not arrived yet', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'tracking_links',
        record_key: 'link-1',
        payload: { mangaId: 'missing-manga', service: 'anilist', externalId: '42' },
      }),
      NOW,
    );
    expect(applied).toBe(false);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
  });
});

describe('apply chapter read state', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  const T1 = '2026-01-01T00:00:01.000Z';

  async function seedChapter(harness: SqlJsHarness) {
    const { mangaId, mappingId } = await seedTitle(harness, 'readstate-1');
    const chapter = await upsertChapterMetadata(harness.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'ch-1',
      title: 'Chapter 1',
      index: 1,
    });
    expect(chapter.ok).toBe(true);
    if (!chapter.ok) throw new Error('chapter seed failed');
    return { mangaId, chapterId: chapter.value.chapterId };
  }

  function readStateRecord(
    payload: Record<string, unknown>,
    recordKey = chapterReadStateKey('mangadex', 'readstate-1', 'ch-1'),
  ): SyncRecordRow {
    return record({
      collection: 'chapter_read_state',
      record_key: recordKey,
      payload,
    });
  }

  it('applies progress once the chapter exists and refuses to roll it back', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedChapter(harness);
    const base = {
      providerId: 'mangadex',
      providerMangaId: 'readstate-1',
      providerChapterId: 'ch-1',
      startedAt: T0,
    };

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        readStateRecord({
          ...base,
          readPercent: 70,
          lastPageIndex: 6,
          completed: true,
          updatedAt: T1,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(harness, 'SELECT read_percent, last_page_index, completed FROM chapter_read_state'),
    ).toEqual([[70, 6, 1]]);

    // An older event is acknowledged as seen but must not move progress backwards.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        readStateRecord({
          ...base,
          readPercent: 5,
          lastPageIndex: 0,
          completed: false,
          updatedAt: T0,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(harness, 'SELECT read_percent, last_page_index, completed FROM chapter_read_state'),
    ).toEqual([[70, 6, 1]]);

    // Same millisecond, further page: the ordering policy accepts it.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        readStateRecord({
          ...base,
          readPercent: 65,
          lastPageIndex: 8,
          completed: false,
          updatedAt: T1,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, 'SELECT read_percent, last_page_index FROM chapter_read_state')).toEqual([
      [65, 8],
    ]);
  });

  it('holds progress for a chapter, mapping or field that is not there yet', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedChapter(harness);
    const base = { readPercent: 10, lastPageIndex: 1, completed: false, updatedAt: T1 };

    // No provider chapter id in the payload.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        readStateRecord(
          { providerId: 'mangadex', providerMangaId: 'readstate-1', ...base },
          'held-no-chapter-id',
        ),
        NOW,
      ),
    ).toBe(false);
    // Unknown provider manga.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        readStateRecord(
          {
            providerId: 'mangadex',
            providerMangaId: 'unknown-remote',
            providerChapterId: 'ch-1',
            ...base,
          },
          'held-unknown-mapping',
        ),
        NOW,
      ),
    ).toBe(false);
    // Known mapping, unknown chapter.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        readStateRecord(
          {
            providerId: 'mangadex',
            providerMangaId: 'readstate-1',
            providerChapterId: 'ch-missing',
            ...base,
          },
          'held-unknown-chapter',
        ),
        NOW,
      ),
    ).toBe(false);

    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(3);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);
  });
});

describe('apply library category memberships', () => {
  it('links a library entry to a category and holds orphan memberships', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId } = await seedTitle(harness, 'membership-1');
    await addLibraryEntry(harness.db, { mangaId, status: 'reading' });
    const category = await createLibraryCategory(harness.db, { name: 'Members' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'library_category_memberships',
          record_key: categoryMembershipKey(mangaId, category.value),
          payload: { mangaId, categoryId: category.value },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM library_category_memberships')).toBe(1);

    // Identity exists but has no library entry on this device yet.
    const other = await seedTitle(harness, 'membership-2');
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'library_category_memberships',
          record_key: categoryMembershipKey(other.mangaId, category.value),
          payload: { mangaId: other.mangaId, categoryId: category.value },
        }),
        NOW,
      ),
    ).toBe(false);

    // Missing category id is held too.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'library_category_memberships',
          record_key: 'broken',
          payload: { mangaId },
        }),
        NOW,
      ),
    ).toBe(false);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(2);
  });
});

describe('apply provider setting fields', () => {
  const providerField = (
    value: unknown,
    ms: number,
    field = 'contentSelection',
    recordKey = 'mangadex',
  ): SyncSettingFieldRow =>
    ({
      collection: 'provider_settings',
      record_key: recordKey,
      field,
      hlc: encodeHlc(ms, 0),
      device_id: 'dev-x',
      value,
      updated_at: new Date(ms).toISOString(),
      server_seq: 1,
    }) as SyncSettingFieldRow;

  function storedSettings(harness: Awaited<ReturnType<typeof createSqlJsHarness>>, id: string) {
    return JSON.parse(
      String(
        rows(
          harness,
          `SELECT settings_json FROM provider_settings WHERE provider_id = '${id}'`,
        )[0]![0],
      ),
    );
  }

  it('merges a pulled field into the stored settings and ignores a stale one', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await upsertProviderSettingsRecord(harness.db, {
      providerId: 'mangadex',
      label: 'My MangaDex',
      settings: { existing: 1 },
    });

    applyPulledSettingField(
      harness.db,
      session,
      providerField({ kind: 'only', tags: ['EN', 'ja'] }, 9_100_000),
      NOW,
    );
    expect(
      rows(harness, "SELECT label FROM provider_settings WHERE provider_id = 'mangadex'"),
    ).toEqual([['My MangaDex']]);
    expect(storedSettings(harness, 'mangadex')).toEqual({
      existing: 1,
      contentSelection: { kind: 'only', tags: ['en', 'ja'] },
    });

    // A stale field loses against the recorded setting state and changes nothing.
    applyPulledSettingField(
      harness.db,
      session,
      providerField({ kind: 'only', tags: ['fr'] }, 9_000_000),
      NOW,
    );
    expect(storedSettings(harness, 'mangadex')).toEqual({
      existing: 1,
      contentSelection: { kind: 'only', tags: ['en', 'ja'] },
    });
  });

  it('creates the provider row when a field arrives before local settings', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    applyPulledSettingField(
      harness.db,
      session,
      providerField({ kind: 'inherit' }, 9_100_000, 'contentSelection', 'new-provider'),
      NOW,
    );
    expect(storedSettings(harness, 'new-provider')).toEqual({
      contentSelection: { kind: 'inherit' },
    });
  });

  it('drops a manifest-declared or legacy key but acknowledges it once', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    applyPulledSettingField(
      harness.db,
      session,
      providerField(['en'], 9_100_000, 'preferredLanguages'),
      NOW,
    );
    expect(
      rows(harness, "SELECT COUNT(*) FROM provider_settings WHERE provider_id = 'mangadex'"),
    ).toEqual([[0]]);
    // Acknowledged: the row is not replayed on a later pull.
    applyPulledSettingField(
      harness.db,
      session,
      providerField(['en'], 9_000_000, 'preferredLanguages'),
      NOW,
    );
    expect(
      rows(
        harness,
        "SELECT field FROM sync_setting_state WHERE collection = 'provider_settings' AND record_key = 'mangadex'",
      ),
    ).toEqual([['preferredLanguages']]);
  });

  it('records but never merges a selection shape this build cannot read', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    applyPulledSettingField(
      harness.db,
      session,
      providerField({ kind: 'bounded', tags: ['en'] }, 9_100_000),
      NOW,
    );
    expect(
      rows(harness, "SELECT COUNT(*) FROM provider_settings WHERE provider_id = 'mangadex'"),
    ).toEqual([[0]]);
    expect(rows(harness, 'SELECT COUNT(*) FROM sync_setting_state')).toEqual([[1]]);
  });
});

describe('apply mapping edges', () => {
  it('holds a mapping without an identity and acks one without a provider key', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId } = await seedTitle(harness, 'mapping-edge');

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_provider_mappings',
          record_key: providerMappingKey('mangadex', 'mapping-edge'),
          payload: { providerId: 'mangadex', providerMangaId: 'mapping-edge' },
        }),
        NOW,
      ),
    ).toBe(false);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_provider_mappings',
          record_key: providerMappingKey('mangadex', 'mapping-edge'),
          payload: { mangaId },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_provider_mappings')).toBe(1);
  });

  it('acks a non-deleted record with no payload instead of holding it', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'categories', record_key: 'cat-null', payload: null }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM categories')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_acked WHERE deleted = 0')).toBe(1);
  });
});

describe('apply deletes per collection', () => {
  it('deletes categories, reader and theme preferences, themes, and identities', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const category = await createLibraryCategory(harness.db, { name: 'To delete' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;
    await changeReaderSettings(harness.db, { scope: 'global', patch: { fitMode: 'width' } });
    harness.raw.run(
      `INSERT INTO themes (id, name, definition_json, created_at, updated_at)
       VALUES ('theme-del', 'Delete me', '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    const { mangaId } = await seedTitle(harness, 'delete-1');
    // Seeded rows arrived as local edits; a pulled tombstone must be free to delete them.
    harness.raw.run('DELETE FROM sync_outbox');

    const deletes: readonly (readonly [string, string])[] = [
      ['categories', category.value],
      ['reader_preferences', 'global'],
      ['themes', 'theme-del'],
      ['manga_identities', mangaId],
    ];
    for (const [collection, recordKey] of deletes) {
      expect(
        await applyPulledRecord(
          harness.db,
          session,
          record({
            collection: collection as SyncRecordRow['collection'],
            record_key: recordKey,
            deleted: true,
            deleted_at: new Date().toISOString(),
            payload: null,
          }),
          NOW,
        ),
      ).toBe(true);
    }
    expect(count(harness, 'SELECT COUNT(*) FROM categories')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM reader_preferences')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM themes')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_identities')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_acked WHERE deleted = 1')).toBe(4);
  });

  it('deletes library entries, mappings and memberships by their composite keys', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId } = await seedTitle(harness, 'delete-2');
    await addLibraryEntry(harness.db, { mangaId, status: 'reading' });
    const category = await createLibraryCategory(harness.db, { name: 'Delete membership' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;
    const entry = rows(harness, 'SELECT id FROM library_entries')[0]![0] as string;
    harness.raw.run(
      'INSERT INTO library_category_memberships (library_entry_id, category_id) VALUES (?, ?)',
      [entry, category.value],
    );
    harness.raw.run('DELETE FROM sync_outbox');

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'library_category_memberships',
          record_key: categoryMembershipKey(mangaId, category.value),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM library_category_memberships')).toBe(0);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'library_entries',
          record_key: mangaId,
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM library_entries')).toBe(0);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_provider_mappings',
          record_key: providerMappingKey('mangadex', 'delete-2'),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_provider_mappings')).toBe(0);
  });

  it('deletes chapter read state by provider chapter id from the tombstone payload', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId, mappingId } = await seedTitle(harness, 'delete-3');
    const chapter = await upsertChapterMetadata(harness.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'ch-del',
      title: 'Chapter',
      index: 1,
    });
    expect(chapter.ok).toBe(true);
    if (!chapter.ok) return;
    harness.raw.run(
      `INSERT INTO chapter_read_state (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed, updated_at)
       VALUES (?, ?, ?, 50, 5, 0, '2026-01-01T00:00:00.000Z')`,
      [chapter.value.chapterId, mangaId, mappingId],
    );

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'delete-3', 'ch-del'),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: { providerChapterId: 'ch-del' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);
  });

  it('leaves read state alone when a tombstone carries no provider chapter id', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId, mappingId } = await seedTitle(harness, 'delete-4');
    const chapter = await upsertChapterMetadata(harness.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'ch-keep',
      title: 'Chapter',
      index: 1,
    });
    expect(chapter.ok).toBe(true);
    if (!chapter.ok) return;
    harness.raw.run(
      `INSERT INTO chapter_read_state (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed, updated_at)
       VALUES (?, ?, ?, 50, 5, 0, '2026-01-01T00:00:00.000Z')`,
      [chapter.value.chapterId, mangaId, mappingId],
    );

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'delete-4', 'ch-keep'),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(1);
  });
});

describe('apply app setting fields', () => {
  const appField = (field: string, value: unknown, ms: number): SyncSettingFieldRow =>
    ({
      collection: 'app_settings',
      record_key: '',
      field,
      hlc: encodeHlc(ms, 0),
      device_id: 'dev-x',
      value,
      updated_at: new Date(ms).toISOString(),
      server_seq: 1,
    }) as SyncSettingFieldRow;

  function storedAppSettings(harness: Awaited<ReturnType<typeof createSqlJsHarness>>) {
    const value = rows(harness, "SELECT value_json FROM app_settings WHERE key = 'global'")[0]?.[0];
    return value === undefined ? undefined : JSON.parse(String(value));
  }

  it('merges the whole atomic content selection as one field', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);

    applyPulledSettingField(
      harness.db,
      session,
      appField('contentLanguages', { kind: 'only', tags: ['JA', 'en', 'ja'] }, 9_100_000),
      NOW,
    );

    expect(storedAppSettings(harness)?.contentLanguages).toEqual({
      kind: 'only',
      tags: ['ja', 'en'],
    });
    // Only the selection field was written; the rest of the blob is defaults.
    expect(storedAppSettings(harness)?.preferredLanguages).toBeUndefined();
  });

  it('drops the retired legacy array and keeps the atomic value', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);

    applyPulledSettingField(
      harness.db,
      session,
      appField('contentLanguages', { kind: 'all' }, 9_100_000),
      NOW,
    );
    applyPulledSettingField(
      harness.db,
      session,
      appField('preferredLanguages', ['en'], 9_200_000),
      NOW,
    );

    expect(storedAppSettings(harness)?.contentLanguages).toEqual({ kind: 'all' });
    expect(storedAppSettings(harness)?.preferredLanguages).toBeUndefined();
  });

  it('holds a malformed selection instead of writing a blob every read loses', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);

    applyPulledSettingField(
      harness.db,
      session,
      appField('contentLanguages', { kind: 'only', tags: [] }, 9_100_000),
      NOW,
    );

    expect(storedAppSettings(harness)).toBeUndefined();
    // Seen and recorded, so the field does not replay and the HLC stays comparable.
    expect(rows(harness, 'SELECT COUNT(*) FROM sync_setting_state')).toEqual([[1]]);
  });
});
