import { describe, expect, it } from 'vitest';
import {
  categoryMembershipKey,
  chapterReadStateKey,
  encodeHlc,
  mangaTitleKey,
  providerMappingKey,
  toProviderMappingId,
  trackingLinkKey,
  type SyncRecordRow,
  type SyncSettingFieldRow,
} from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { addLibraryEntry, createLibraryCategory } from '../repositories/library.js';
import { createMangaIdentityWithInitialMapping } from '../repositories/identities.js';
import { upsertChapterMetadata } from '../repositories/chapters.js';
import { changeReaderSettings, upsertProviderSettingsRecord } from '../repositories/settings.js';
import { applyPulledRecord, applyPulledSettingField, drainPending } from './apply.js';
import { enqueueAppSettingField, setSyncSession } from './local-state.js';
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

  it('deletes read state from the record key when the server tombstone payload is null', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId, mappingId } = await seedTitle(harness, 'delete-4');
    const chapter = await upsertChapterMetadata(harness.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'raw-keep',
      releaseId: 'rel-keep',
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

    // The server strips payloads from tombstones; the key's stable release id is
    // enough to find and delete the local chapter's read state.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'delete-4', 'rel-keep'),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);
  });

  it('deletes read state for a legacy raw-id tombstone without a payload', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId, mappingId } = await seedTitle(harness, 'delete-5');
    const chapter = await upsertChapterMetadata(harness.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'raw-legacy',
      releaseId: 'rel-legacy',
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
          record_key: chapterReadStateKey('mangadex', 'delete-5', 'raw-legacy'),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);
  });
});

describe('apply chapter read state by release identity (S16)', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  const T1 = '2026-01-01T00:00:01.000Z';
  const T2 = '2026-01-01T00:00:02.000Z';
  const T3 = '2026-01-01T00:00:03.000Z';
  const REMOTE = 'readstate-rel';

  async function seedDivergedChapter(harness: SqlJsHarness) {
    const { mangaId, mappingId } = await seedTitle(harness, REMOTE);
    const chapter = await upsertChapterMetadata(harness.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'raw-b',
      releaseId: 'rel-1',
      title: 'Chapter 1',
      index: 1,
    });
    expect(chapter.ok).toBe(true);
    if (!chapter.ok) throw new Error('chapter seed failed');
    return { mangaId, mappingId, chapterId: chapter.value.chapterId };
  }

  const progress = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'mangadex',
    providerMangaId: REMOTE,
    providerChapterId: 'raw-a',
    releaseId: 'rel-1',
    readPercent: 25,
    lastPageIndex: 2,
    completed: false,
    startedAt: T0,
    updatedAt: T1,
    ...overrides,
  });

  it('matches by release id when the raw provider chapter id diverges both ways', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedDivergedChapter(harness);

    // New writer: release-keyed row carrying both ids.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
          hlc: encodeHlc(9_001_000, 0),
          payload: progress(),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[25]]);

    // S8/S8s2 writer: release-keyed row whose payload only carries the raw id.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
          hlc: encodeHlc(9_002_000, 0),
          payload: progress({
            providerChapterId: 'raw-a',
            releaseId: undefined,
            readPercent: 70,
            lastPageIndex: 7,
            updatedAt: T2,
          }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, 'SELECT read_percent, last_page_index FROM chapter_read_state')).toEqual([
      [70, 7],
    ]);

    // Pre-S8 writer: legacy raw-id key and payload with no releaseId.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'raw-b'),
          hlc: encodeHlc(9_003_000, 0),
          payload: progress({
            providerChapterId: 'raw-b',
            releaseId: undefined,
            readPercent: 85,
            lastPageIndex: 9,
            updatedAt: T3,
          }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(harness, 'SELECT read_percent, last_page_index, completed FROM chapter_read_state'),
    ).toEqual([[85, 9, 0]]);
    // Aliases converge on one local chapter and one read-state row; no duplicate rows.
    expect(count(harness, 'SELECT COUNT(*) FROM chapters')).toBe(1);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(1);
  });

  it('holds a record whose explicit release conflicts with the matched raw chapter', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedDivergedChapter(harness);

    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'chapter_read_state',
        record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-other'),
        hlc: encodeHlc(9_100_000, 0),
        payload: progress({ releaseId: 'rel-other', providerChapterId: 'raw-b' }),
      }),
      NOW,
    );
    expect(applied).toBe(false);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
  });

  it('holds an old raw-id record whose raw id diverges and cannot be attached', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedDivergedChapter(harness);

    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'chapter_read_state',
        record_key: chapterReadStateKey('mangadex', REMOTE, 'raw-unknown'),
        hlc: encodeHlc(9_100_000, 0),
        payload: progress({ releaseId: undefined, providerChapterId: 'raw-unknown' }),
      }),
      NOW,
    );
    expect(applied).toBe(false);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
  });

  it('drains a held pre-upgrade row once apply matches by release id', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedDivergedChapter(harness);
    harness.raw.run(
      `INSERT INTO sync_pending
        (account_id, collection, record_key, hlc, device_id, deleted, payload_json, server_seq, created_at)
       VALUES (?, 'chapter_read_state', ?, ?, 'dev-old', 0, ?, 5, ?)`,
      [
        ACCOUNT,
        chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
        encodeHlc(9_100_000, 0),
        JSON.stringify(progress({ releaseId: undefined, providerChapterId: 'raw-a' })),
        T0,
      ],
    );

    expect(await drainPending(harness.db, session, NOW)).toBe(0);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[25]]);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(0);
  });

  it('blocks a stale replica replay after a tombstone at another chapter key alias', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedDivergedChapter(harness);

    // Initial progress via the canonical release key.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
          hlc: encodeHlc(9_100_000, 0),
          payload: progress({ readPercent: 40, updatedAt: T1 }),
        }),
        NOW,
      ),
    ).toBe(true);
    // Newer tombstone at the canonical key; server sends null payload.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
          hlc: encodeHlc(9_200_000, 0),
          deleted: true,
          deleted_at: T2,
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);

    // Stale replica writes the same chapter under the legacy raw-id key with an
    // older HLC but a newer progress timestamp: the canonical tombstone must win.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'raw-b'),
          hlc: encodeHlc(9_150_000, 0),
          payload: progress({
            providerChapterId: 'raw-b',
            releaseId: undefined,
            readPercent: 90,
            lastPageIndex: 12,
            updatedAt: T3,
          }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);

    // The reverse direction: a tombstone under the legacy raw key blocks a stale
    // canonical release-key replay too.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'raw-b'),
          hlc: encodeHlc(9_400_000, 0),
          deleted: true,
          deleted_at: T2,
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
          hlc: encodeHlc(9_350_000, 0),
          payload: progress({ readPercent: 15, updatedAt: T2 }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(0);

    // A genuinely newer edit (higher HLC under either key) is a restore, not stale.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'raw-b'),
          hlc: encodeHlc(9_500_000, 0),
          payload: progress({
            providerChapterId: 'raw-b',
            releaseId: undefined,
            readPercent: 95,
            lastPageIndex: 14,
            updatedAt: T3,
          }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[95]]);
  });

  it('holds the S8-era key-release vs raw-match retarget scenario without overwriting progress', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedDivergedChapter(harness);

    // Local truth: release rel-1 / raw-b has progress 10.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
          hlc: encodeHlc(9_000_000, 0),
          payload: progress({ readPercent: 10, lastPageIndex: 1, updatedAt: T1 }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[10]]);

    // Verifier scenario: key third component R2 (as release claim), payload raw-b
    // with NO payload releaseId. The raw id matches local raw-b, but key R2 is
    // neither the local release rel-1 nor the local raw raw-b: held, never attached.
    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'chapter_read_state',
        record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-2'),
        hlc: encodeHlc(9_100_000, 0),
        payload: progress({
          providerChapterId: 'raw-b',
          releaseId: undefined,
          readPercent: 77,
          lastPageIndex: 7,
          updatedAt: T2,
        }),
      }),
      NOW,
    );
    expect(applied).toBe(false);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[10]]);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_acked')).toBe(1);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_outbox')).toBe(0);
  });

  it('holds a key-release claim that resolves to another chapter than the raw claim', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId, mappingId } = await seedTitle(harness, REMOTE);
    for (const [releaseId, raw, index] of [
      ['rel-1', 'raw-b', 1],
      ['rel-2', 'raw-c', 2],
    ] as const) {
      const chapter = await upsertChapterMetadata(harness.db, {
        mangaId,
        providerMappingId: toProviderMappingId(mappingId),
        providerId: 'mangadex',
        providerChapterId: raw,
        releaseId,
        title: `Chapter ${index}`,
        index,
      });
      expect(chapter.ok).toBe(true);
    }
    harness.raw.run(
      `INSERT INTO chapter_read_state (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed, updated_at)
       SELECT id, manga_id, provider_mapping_id, 10, 1, 0, ? FROM chapters WHERE release_id = 'rel-1'`,
      [T1],
    );

    // key rel-2 resolves to chapter rel-2; payload raw-b resolves to chapter rel-1.
    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'chapter_read_state',
        record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-2'),
        hlc: encodeHlc(9_100_000, 0),
        payload: progress({
          providerChapterId: 'raw-b',
          releaseId: undefined,
          readPercent: 77,
          lastPageIndex: 7,
          updatedAt: T2,
        }),
      }),
      NOW,
    );
    expect(applied).toBe(false);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[10]]);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
  });

  it('holds payload-vs-key release conflicts and X1-era stale raw keys', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await seedDivergedChapter(harness);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-1'),
          hlc: encodeHlc(9_000_000, 0),
          payload: progress({ readPercent: 10, updatedAt: T1 }),
        }),
        NOW,
      ),
    ).toBe(true);

    // New payload release rel-1 with a key third component rel-2: inconsistent.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'rel-2'),
          hlc: encodeHlc(9_100_000, 0),
          payload: progress({ releaseId: 'rel-1', readPercent: 60, updatedAt: T2 }),
        }),
        NOW,
      ),
    ).toBe(false);

    // A legacy raw key from before the raw id changed X1 -> raw-b matches neither
    // the current release rel-1 nor the current raw-b: held, not guessed.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', REMOTE, 'X1'),
          hlc: encodeHlc(9_200_000, 0),
          payload: progress({
            providerChapterId: 'X1',
            releaseId: undefined,
            readPercent: 70,
            updatedAt: T2,
          }),
        }),
        NOW,
      ),
    ).toBe(false);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[10]]);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(2);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_outbox')).toBe(0);
  });

  it('pins equal-HLC alias conflicts to the S6 (hlc, device_id) total order', async () => {
    const LOW = '00000000-0000-4000-8000-000000000000';
    const HIGH = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const TIE = encodeHlc(9_300_000, 0);
    const canonicalKey = chapterReadStateKey('mangadex', REMOTE, 'rel-1');
    const rawKey = chapterReadStateKey('mangadex', REMOTE, 'raw-b');

    // Low device first, high device later with the same HLC: high wins.
    const lowThenHigh = await createSqlJsHarness();
    const lowThenHighSession = sessionOf(lowThenHigh);
    await seedDivergedChapter(lowThenHigh);
    expect(
      await applyPulledRecord(
        lowThenHigh.db,
        lowThenHighSession,
        record({
          collection: 'chapter_read_state',
          record_key: canonicalKey,
          hlc: TIE,
          device_id: LOW,
          payload: progress({ readPercent: 40, lastPageIndex: 4, updatedAt: T1 }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        lowThenHigh.db,
        lowThenHighSession,
        record({
          collection: 'chapter_read_state',
          record_key: rawKey,
          hlc: TIE,
          device_id: HIGH,
          payload: progress({
            providerChapterId: 'raw-b',
            releaseId: undefined,
            readPercent: 80,
            lastPageIndex: 8,
            updatedAt: T1,
          }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(lowThenHigh, 'SELECT read_percent, last_page_index FROM chapter_read_state'),
    ).toEqual([[80, 8]]);
    expect(count(lowThenHigh, 'SELECT COUNT(*) FROM sync_pending')).toBe(0);
    expect(count(lowThenHigh, 'SELECT COUNT(*) FROM sync_acked')).toBe(2);

    // High device first, low device later with the same HLC: low skips (the newer
    // timestamp would otherwise pass progress ordering, proving the HLC gate).
    const highThenLow = await createSqlJsHarness();
    const highThenLowSession = sessionOf(highThenLow);
    await seedDivergedChapter(highThenLow);
    expect(
      await applyPulledRecord(
        highThenLow.db,
        highThenLowSession,
        record({
          collection: 'chapter_read_state',
          record_key: canonicalKey,
          hlc: TIE,
          device_id: HIGH,
          payload: progress({ readPercent: 80, lastPageIndex: 8, updatedAt: T1 }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        highThenLow.db,
        highThenLowSession,
        record({
          collection: 'chapter_read_state',
          record_key: rawKey,
          hlc: TIE,
          device_id: LOW,
          payload: progress({
            providerChapterId: 'raw-b',
            releaseId: undefined,
            readPercent: 20,
            lastPageIndex: 2,
            updatedAt: T2,
          }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(highThenLow, 'SELECT read_percent FROM chapter_read_state')).toEqual([[80]]);
    expect(count(highThenLow, 'SELECT COUNT(*) FROM sync_pending')).toBe(0);
    // The losing alias was skipped by the HLC gate, so it was not acknowledged.
    expect(count(highThenLow, 'SELECT COUNT(*) FROM sync_acked')).toBe(1);

    // Same device, same HLC on another alias: first value wins.
    const sameDevice = await createSqlJsHarness();
    const sameDeviceSession = sessionOf(sameDevice);
    await seedDivergedChapter(sameDevice);
    expect(
      await applyPulledRecord(
        sameDevice.db,
        sameDeviceSession,
        record({
          collection: 'chapter_read_state',
          record_key: canonicalKey,
          hlc: TIE,
          device_id: 'dev-same',
          payload: progress({ readPercent: 40, lastPageIndex: 4, updatedAt: T1 }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        sameDevice.db,
        sameDeviceSession,
        record({
          collection: 'chapter_read_state',
          record_key: rawKey,
          hlc: TIE,
          device_id: 'dev-same',
          payload: progress({
            providerChapterId: 'raw-b',
            releaseId: undefined,
            readPercent: 90,
            lastPageIndex: 12,
            updatedAt: T2,
          }),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(sameDevice, 'SELECT read_percent FROM chapter_read_state')).toEqual([[40]]);
    expect(count(sameDevice, 'SELECT COUNT(*) FROM sync_pending')).toBe(0);
    expect(count(sameDevice, 'SELECT COUNT(*) FROM sync_acked')).toBe(1);
  });

  it('reads a legacy pre-S8 record keyed by the backfilled release id', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId, mappingId } = await seedTitle(harness, 'legacy-remote');
    const chapter = await upsertChapterMetadata(harness.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'legacy-ch-1',
      title: 'Chapter 1',
      index: 1,
    });
    expect(chapter.ok).toBe(true);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'legacy-remote', 'legacy-ch-1'),
          hlc: encodeHlc(9_100_000, 0),
          payload: {
            providerId: 'mangadex',
            providerMangaId: 'legacy-remote',
            providerChapterId: 'legacy-ch-1',
            readPercent: 55,
            lastPageIndex: 5,
            completed: false,
            updatedAt: T1,
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(rows(harness, 'SELECT read_percent FROM chapter_read_state')).toEqual([[55]]);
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

describe('apply setting field tombstones and validation', () => {
  const appField = (field: string, value: unknown, ms: number): SyncSettingFieldRow =>
    ({
      collection: 'app_settings',
      record_key: 'global',
      field,
      hlc: encodeHlc(ms, 0),
      device_id: 'dev-x',
      value,
      updated_at: new Date(ms).toISOString(),
      server_seq: 1,
    }) as SyncSettingFieldRow;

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

  function storedAppSettings(harness: SqlJsHarness): Record<string, unknown> | undefined {
    const value = rows(harness, "SELECT value_json FROM app_settings WHERE key = 'global'")[0]?.[0];
    return value === undefined ? undefined : (JSON.parse(String(value)) as Record<string, unknown>);
  }

  it('resets a deleted app field to its default without poisoning the rest of the blob', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    applyPulledSettingField(harness.db, session, appField('explicitContent', true, 9_100_000), NOW);
    applyPulledSettingField(harness.db, session, appField('locale', 'pt-BR', 9_100_000), NOW);
    const before = storedAppSettings(harness);
    expect(before).toMatchObject({ explicitContent: true, locale: 'pt-BR' });

    // Null is the writer's field tombstone: reset that key, keep its neighbours.
    applyPulledSettingField(harness.db, session, appField('explicitContent', null, 9_200_000), NOW);
    const after = storedAppSettings(harness);
    expect(after).toMatchObject({ explicitContent: false, locale: 'pt-BR' });
    expect(after).toBeDefined();
    // The stored blob still validates as a whole (no defaults fallback poison).
    const { getAppSettings } = await import('../repositories/settings.js');
    expect(await getAppSettings(harness.db)).toMatchObject({
      explicitContent: false,
      locale: 'pt-BR',
    });

    // A stale non-null field after the tombstone is ignored by setting-state HLC.
    applyPulledSettingField(harness.db, session, appField('explicitContent', true, 9_150_000), NOW);
    expect(storedAppSettings(harness)?.explicitContent).toBe(false);
  });

  it('resets a tombstoned content selection and refuses a malformed scalar as seen', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    applyPulledSettingField(
      harness.db,
      session,
      appField('contentLanguages', { kind: 'only', tags: ['ja'] }, 9_100_000),
      NOW,
    );
    expect(storedAppSettings(harness)?.contentLanguages).toEqual({ kind: 'only', tags: ['ja'] });

    applyPulledSettingField(
      harness.db,
      session,
      appField('explicitContent', 'not-bool', 9_200_000),
      NOW,
    );
    expect(storedAppSettings(harness)?.explicitContent).toBe(false);
    expect(rows(harness, 'SELECT COUNT(*) FROM sync_setting_state')).toEqual([[2]]);

    applyPulledSettingField(
      harness.db,
      session,
      appField('contentLanguages', null, 9_300_000),
      NOW,
    );
    expect(storedAppSettings(harness)?.contentLanguages).toEqual({ kind: 'all' });
    expect(storedAppSettings(harness)?.preferredLanguages).toBeUndefined();
  });

  it('drops a tombstoned provider selection in place while preserving local keys', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    await upsertProviderSettingsRecord(harness.db, {
      providerId: 'mangadex',
      label: 'My MangaDex',
      settings: { contentSelection: { kind: 'only', tags: ['ja'] }, enabled: true },
    });
    harness.raw.run('DELETE FROM sync_outbox');

    applyPulledSettingField(harness.db, session, providerField(null, 9_200_000), NOW);
    expect(
      rows(
        harness,
        "SELECT label, settings_json FROM provider_settings WHERE provider_id = 'mangadex'",
      ),
    ).toEqual([['My MangaDex', JSON.stringify({ enabled: true })]]);

    // A stale older value cannot restore the removed selection.
    applyPulledSettingField(harness.db, session, providerField({ kind: 'all' }, 9_100_000), NOW);
    expect(
      rows(harness, "SELECT settings_json FROM provider_settings WHERE provider_id = 'mangadex'"),
    ).toEqual([[JSON.stringify({ enabled: true })]]);

    // Removing a field that never existed locally writes no provider row.
    applyPulledSettingField(
      harness.db,
      session,
      providerField(null, 9_200_000, 'contentSelection', 'absent-provider'),
      NOW,
    );
    expect(
      rows(harness, "SELECT COUNT(*) FROM provider_settings WHERE provider_id = 'absent-provider'"),
    ).toEqual([[0]]);
  });
});

describe('apply full-record defaults and validation edges', () => {
  it('applies minimal identities, categories, library entries and preferences without optional fields', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);

    // Identity without id is acknowledged without writing.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'manga_identities', record_key: 'no-id', payload: {} }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM manga_identities')).toBe(0);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'manga_identities', record_key: 'm-min', payload: { id: 'm-min' } }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT canonical_title, status, content_rating, default_provider_mapping_id, user_overrides_json FROM manga_identities WHERE id = 'm-min'",
      ),
    ).toEqual([['', 'unknown', 'unknown', '', null]]);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_identities',
          record_key: 'm-min',
          payload: {
            id: 'm-min',
            canonicalTitle: 'Named',
            status: 'ongoing',
            contentRating: 'safe',
            defaultProviderMappingId: 'map-min',
            mergedFromIds: ['old'],
            userOverrides: { title: 'Custom' },
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT canonical_title, user_overrides_json, merged_from_ids_json FROM manga_identities WHERE id = 'm-min'",
      ),
    ).toEqual([['Named', JSON.stringify({ title: 'Custom' }), JSON.stringify(['old'])]]);

    // The title's chapter languages arrive with the identity; a device on an older version sends
    // no key and must not clear them, while an explicit null does.
    const identityWith = (extra: Record<string, unknown>) =>
      applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_identities',
          record_key: 'm-min',
          payload: { id: 'm-min', canonicalTitle: 'Named', ...extra },
        }),
        NOW,
      );
    const storedLanguages = () =>
      rows(harness, "SELECT chapter_selection_json FROM manga_identities WHERE id = 'm-min'");
    const english = { kind: 'only', tags: ['en'] };
    await identityWith({ chapterSelection: english });
    expect(storedLanguages()).toEqual([[JSON.stringify(english)]]);
    await identityWith({});
    expect(storedLanguages()).toEqual([[JSON.stringify(english)]]);
    await identityWith({ chapterSelection: null });
    expect(storedLanguages()).toEqual([[null]]);

    // Category without id writes nothing; id-only uses defaults.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'categories', record_key: 'no-id', payload: {} }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'categories', record_key: 'cat-min', payload: { id: 'cat-min' } }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT name, color, pinned, sort_index, created_at, updated_at FROM categories WHERE id = 'cat-min'",
      ),
    ).toEqual([['', null, 0, null, null, null]]);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'categories',
          record_key: 'cat-min',
          payload: {
            id: 'cat-min',
            name: 'Full',
            color: '#ff00aa',
            pinned: true,
            sortIndex: 4,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT name, color, pinned, sort_index, created_at, updated_at FROM categories WHERE id = 'cat-min'",
      ),
    ).toEqual([['Full', '#ff00aa', 1, 4, null, '2026-01-02T00:00:00.000Z']]);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'categories',
          record_key: 'cat-full',
          payload: {
            id: 'cat-full',
            name: 'Fresh',
            color: '#00ffaa',
            pinned: false,
            sortIndex: 1,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT name, color, pinned, sort_index, created_at, updated_at FROM categories WHERE id = 'cat-full'",
      ),
    ).toEqual([['Fresh', '#00ffaa', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z']]);

    // Library entry without mangaId holds; minimal payload uses defaults, full updates.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'library_entries', record_key: 'missing', payload: {} }),
        NOW,
      ),
    ).toBe(false);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'library_entries',
          record_key: 'm-min',
          payload: { mangaId: 'm-min' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT favorite, status, unread_count, progress_percent, last_read_chapter_id FROM library_entries WHERE manga_id = 'm-min'",
      ),
    ).toEqual([[0, 'reading', 0, null, null]]);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'library_entries',
          record_key: 'm-min',
          payload: {
            mangaId: 'm-min',
            favorite: true,
            status: 'completed',
            unreadCount: 3,
            progressPercent: 90,
            lastReadChapterId: 'ch',
            activeProviderMappingId: 'map-min',
            notes: 'note',
            addedAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT favorite, status, unread_count, progress_percent, last_read_chapter_id, active_provider_mapping_id, notes FROM library_entries WHERE manga_id = 'm-min'",
      ),
    ).toEqual([[1, 'completed', 3, 90, 'ch', 'map-min', 'note']]);

    // Reader and theme preference defaults and updates.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'reader_preferences', record_key: 'global', payload: {} }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'reader_preferences',
          record_key: 'global',
          payload: { id: 'global' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(harness, "SELECT settings_json, updated_at FROM reader_preferences WHERE id = 'global'"),
    ).toEqual([['{}', null]]);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'reader_preferences',
          record_key: 'global',
          payload: {
            id: 'global',
            settings: { fitMode: 'width' },
            updatedAt: '2026-01-03T00:00:00.000Z',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(harness, "SELECT settings_json, updated_at FROM reader_preferences WHERE id = 'global'"),
    ).toEqual([[JSON.stringify({ fitMode: 'width' }), '2026-01-03T00:00:00.000Z']]);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'theme_preferences', record_key: 'global', payload: {} }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'theme_preferences',
          record_key: 'global',
          payload: { id: 'global' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT preset_id, dark, updated_at FROM theme_preferences WHERE id = 'global'",
      ),
    ).toEqual([['hanko-pop', 0, null]]);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'theme_preferences',
          record_key: 'global',
          payload: {
            id: 'global',
            presetId: 'high-contrast',
            dark: true,
            updatedAt: '2026-01-04T00:00:00.000Z',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT preset_id, dark, updated_at FROM theme_preferences WHERE id = 'global'",
      ),
    ).toEqual([['high-contrast', 1, '2026-01-04T00:00:00.000Z']]);

    // Appearance and the pet override travel with the row; unknown values store as null.
    for (const [payload, expected] of [
      [{ appearance: 'system', pet: 'kon' }, ['system', 'kon']],
      [{ appearance: 'sepia', pet: 'dragon' }, [null, 'auto']],
    ] as const) {
      expect(
        await applyPulledRecord(
          harness.db,
          session,
          record({
            collection: 'theme_preferences',
            record_key: 'global',
            payload: { id: 'global', presetId: 'gekiga', dark: false, ...payload },
          }),
          NOW,
        ),
      ).toBe(true);
      expect(
        rows(harness, "SELECT appearance, pet FROM theme_preferences WHERE id = 'global'"),
      ).toEqual([expected]);
    }

    // The status style and animation travel with the row; unknown values store as null.
    for (const [payload, expected] of [
      [{ statusStyle: 'hanko-kun', statusAnimation: 'panel-slide' }, ['hanko-kun', 'panel-slide']],
      [{ statusStyle: 'retro', statusAnimation: 'wobble' }, [null, null]],
      [{}, [null, null]],
    ] as const) {
      expect(
        await applyPulledRecord(
          harness.db,
          session,
          record({
            collection: 'theme_preferences',
            record_key: 'global',
            payload: { id: 'global', presetId: 'gekiga', dark: false, ...payload },
          }),
          NOW,
        ),
      ).toBe(true);
      expect(
        rows(
          harness,
          "SELECT status_style, status_animation FROM theme_preferences WHERE id = 'global'",
        ),
      ).toEqual([expected]);
    }

    // Theme defaults: id-only takes fallback name/definition/timestamps; createdAt feeds updatedAt.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({ collection: 'themes', record_key: 'theme-none', payload: {} }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'themes',
          record_key: 'theme-min',
          payload: { id: 'theme-min' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'themes',
          record_key: 'theme-created',
          payload: { id: 'theme-created', createdAt: '2026-01-05T00:00:00.000Z' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        'SELECT id, name, definition_json, created_at, updated_at FROM themes ORDER BY id',
      ),
    ).toMatchObject([
      ['theme-created', '', '{}', '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00.000Z'],
      ['theme-min', '', '{}', expect.any(String), expect.any(String)],
    ]);
  });

  it('inserts a pulled mapping without an id and updates tracking links in place', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId } = await seedTitle(harness, 'mapping-no-id');

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_provider_mappings',
          record_key: providerMappingKey('mangadex', 'mapped-new'),
          payload: { mangaId, providerId: 'mangadex', providerMangaId: 'mapped-new' },
        }),
        NOW,
      ),
    ).toBe(true);
    const inserted = rows(
      harness,
      "SELECT id, manga_id, provider_id, provider_manga_id FROM manga_provider_mappings WHERE provider_manga_id = 'mapped-new'",
    )[0];
    expect(inserted?.[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(inserted?.slice(1)).toEqual([mangaId, 'mangadex', 'mapped-new']);

    const link = {
      collection: 'tracking_links' as const,
      payload: {
        mangaId,
        service: 'anilist',
        externalId: '1',
        externalUrl: 'https://anilist/1',
      },
    };
    expect(
      await applyPulledRecord(harness.db, session, record({ ...link, record_key: 'l-1' }), NOW),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          ...link,
          record_key: 'l-1',
          payload: { ...link.payload, externalId: '2', externalUrl: 'https://anilist/2' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT external_id, external_url FROM tracking_links WHERE service = 'anilist'",
      ),
    ).toEqual([['2', 'https://anilist/2']]);
    // Re-applying the same external id leaves the row untouched but acknowledged.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          ...link,
          record_key: 'l-1',
          payload: { ...link.payload, externalId: '2', externalUrl: 'https://changed/2' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT external_id, external_url FROM tracking_links WHERE service = 'anilist'",
      ),
    ).toEqual([['2', 'https://anilist/2']]);
  });

  it('defaults missing chapter read-state fields and supports raw-only and release-only chapters', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId, mappingId } = await seedTitle(harness, 'read-defaults');
    harness.raw.run(
      `INSERT INTO chapters (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, release_id, language, title, chapter_index)
       VALUES ('ch-raw', ?, ?, 'mangadex', 'raw-only', NULL, 'und', 'Raw only', 1),
              ('ch-rel', ?, ?, 'mangadex', NULL, 'rel-only', 'und', 'Release only', 2)`,
      [mangaId, mappingId, mangaId, mappingId],
    );

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'read-defaults', 'raw-only'),
          payload: {
            providerId: 'mangadex',
            providerMangaId: 'read-defaults',
            providerChapterId: 'raw-only',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT read_percent, last_page_index, completed, updated_at FROM chapter_read_state WHERE chapter_id = 'ch-raw'",
      ),
    ).toEqual([[0, 0, 0, expect.any(String)]]);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'read-defaults', 'rel-only'),
          payload: {
            providerId: 'mangadex',
            providerMangaId: 'read-defaults',
            releaseId: 'rel-only',
            readPercent: 55,
            lastPageIndex: 2,
            completed: false,
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT read_percent, last_page_index FROM chapter_read_state WHERE chapter_id = 'ch-rel'",
      ),
    ).toEqual([[55, 2]]);

    // Non-deleted chapter read state with no payload is acknowledged without a write.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'read-defaults', 'rel-only'),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      count(
        harness,
        "SELECT COUNT(*) FROM sync_acked WHERE collection = 'chapter_read_state' AND deleted = 0",
      ),
    ).toBeGreaterThanOrEqual(2);

    // Tombstone whose target no longer exists is still acknowledged harmlessly.
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'chapter_read_state',
          record_key: chapterReadStateKey('mangadex', 'gone', 'rel'),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it('deletes manga titles, tracking links and theme preferences, skipping malformed keys', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const { mangaId } = await seedTitle(harness, 'delete-more');
    for (const payload of [
      { mangaId, locale: 'en', value: 'Alt' },
      { mangaId, value: 'Plain' },
    ]) {
      expect(
        await applyPulledRecord(
          harness.db,
          session,
          record({ collection: 'manga_titles', record_key: `t-${payload.value}`, payload }),
          NOW,
        ),
      ).toBe(true);
    }
    for (const recordKey of [
      mangaTitleKey(mangaId, 'en', 'Alt'),
      mangaTitleKey(mangaId, '', 'Plain'),
    ]) {
      expect(
        await applyPulledRecord(
          harness.db,
          session,
          record({
            collection: 'manga_titles',
            record_key: recordKey,
            deleted: true,
            deleted_at: new Date().toISOString(),
            payload: null,
          }),
          NOW,
        ),
      ).toBe(true);
    }
    expect(count(harness, 'SELECT COUNT(*) FROM manga_titles')).toBe(0);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'tracking_links',
          record_key: 'l-del',
          payload: { mangaId, service: 'mal', externalId: '9' },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'tracking_links',
          record_key: trackingLinkKey(mangaId, 'mal'),
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM tracking_links')).toBe(0);

    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'theme_preferences',
          record_key: 'global',
          payload: { id: 'global', presetId: 'p', dark: false },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'theme_preferences',
          record_key: 'global',
          deleted: true,
          deleted_at: new Date().toISOString(),
          payload: null,
        }),
        NOW,
      ),
    ).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM theme_preferences')).toBe(0);

    // Malformed composite keys are acknowledged without throwing or deleting.
    for (const collection of [
      'manga_provider_mappings',
      'manga_titles',
      'library_category_memberships',
      'tracking_links',
    ] as const) {
      expect(
        await applyPulledRecord(
          harness.db,
          session,
          record({
            collection,
            record_key: 'malformed-key',
            deleted: true,
            deleted_at: new Date().toISOString(),
            payload: null,
          }),
          NOW,
        ),
      ).toBe(true);
    }
  });

  it('ignores a setting field shadowed by a newer pending local edit', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    enqueueAppSettingField(harness.db, 'explicitContent', true, 9_500_000);
    applyPulledSettingField(
      harness.db,
      session,
      {
        collection: 'app_settings',
        record_key: 'global',
        field: 'explicitContent',
        hlc: encodeHlc(9_000_000, 0),
        device_id: 'dev-x',
        value: false,
        updated_at: new Date(9_000_000).toISOString(),
        server_seq: 1,
      } as SyncSettingFieldRow,
      NOW,
    );
    expect(count(harness, 'SELECT COUNT(*) FROM app_settings')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_setting_state')).toBe(0);

    // A newer remote value than the pending local edit applies.
    applyPulledSettingField(
      harness.db,
      session,
      {
        collection: 'app_settings',
        record_key: 'global',
        field: 'explicitContent',
        hlc: encodeHlc(9_600_000, 0),
        device_id: 'dev-x',
        value: false,
        updated_at: new Date(9_600_000).toISOString(),
        server_seq: 2,
      } as SyncSettingFieldRow,
      NOW,
    );
    expect(
      rows(
        harness,
        "SELECT json_extract(value_json, '$.explicitContent') FROM app_settings WHERE key = 'global'",
      ),
    ).toEqual([[0]]);
  });
});

describe('apply mapping collision merge', () => {
  function seedPair(ids: { localId: string; incomingId: string }) {
    return createSqlJsHarness().then((harness) => {
      harness.raw.run(
        `INSERT INTO manga_identities
          (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
         VALUES (?, 'Local', 'ongoing', 'safe', 0, 'local-map')`,
        [ids.localId],
      );
      harness.raw.run(
        `INSERT INTO manga_identities
          (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
         VALUES (?, 'Incoming', 'ongoing', 'safe', 0, 'incoming-map')`,
        [ids.incomingId],
      );
      harness.raw.run(
        `INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
         VALUES ('local-map', ?, 'mangadex', 'collide')`,
        [ids.localId],
      );
      harness.raw.run(
        `INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
         VALUES ('incoming-map', ?, 'mangadex', 'incoming-only')`,
        [ids.incomingId],
      );
      return { harness, session: sessionOf(harness) };
    });
  }

  it('merges the incoming identity into the lower local identity, reassigning the mapping first', async () => {
    const { harness, session } = await seedPair({ localId: 'a-local', incomingId: 'z-incoming' });
    harness.raw.run('DELETE FROM sync_outbox');
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_provider_mappings',
          record_key: providerMappingKey('mangadex', 'collide'),
          payload: {
            mangaId: 'z-incoming',
            providerId: 'mangadex',
            providerMangaId: 'collide',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT manga_id FROM manga_provider_mappings WHERE provider_id = 'mangadex' AND provider_manga_id = 'collide'",
      ),
    ).toEqual([['a-local']]);
    expect(count(harness, "SELECT COUNT(*) FROM manga_identities WHERE id = 'z-incoming'")).toBe(0);
    expect(rows(harness, "SELECT merged FROM manga_identities WHERE id = 'a-local'")).toEqual([
      [1],
    ]);
    // The merge correction is enqueued for other devices.
    expect(
      count(harness, "SELECT COUNT(*) FROM sync_outbox WHERE collection = 'manga_identities'"),
    ).toBeGreaterThan(0);
  });

  it('merges the local identity into the lower incoming identity with its library entry and membership', async () => {
    const { harness, session } = await seedPair({ localId: 'z-local', incomingId: 'a-incoming' });
    harness.raw.run(`
      INSERT INTO categories (id, name) VALUES ('cat-1', 'Category');
      INSERT INTO library_entries (id, manga_id, status) VALUES ('entry-local', 'z-local', 'reading');
      INSERT INTO library_category_memberships (library_entry_id, category_id)
      VALUES ('entry-local', 'cat-1');
      DELETE FROM sync_outbox;
    `);
    expect(
      await applyPulledRecord(
        harness.db,
        session,
        record({
          collection: 'manga_provider_mappings',
          record_key: providerMappingKey('mangadex', 'collide'),
          payload: {
            mangaId: 'a-incoming',
            providerId: 'mangadex',
            providerMangaId: 'collide',
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      rows(
        harness,
        "SELECT manga_id FROM manga_provider_mappings WHERE provider_manga_id = 'collide'",
      ),
    ).toEqual([['a-incoming']]);
    expect(count(harness, "SELECT COUNT(*) FROM manga_identities WHERE id = 'z-local'")).toBe(0);
    expect(rows(harness, "SELECT manga_id FROM library_entries WHERE id = 'entry-local'")).toEqual([
      ['a-incoming'],
    ]);
    // The loser membership tombstone and winner rows travel in the outbox.
    expect(
      count(
        harness,
        "SELECT COUNT(*) FROM sync_outbox WHERE collection = 'library_category_memberships'",
      ),
    ).toBeGreaterThanOrEqual(2);
  });
});
