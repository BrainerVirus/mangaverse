import { describe, expect, it } from 'vitest';
import { encodeHlc, providerMappingKey } from '@app/shared';
import type { SyncRecordRow } from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { createMangaIdentityWithInitialMapping } from '../repositories/identities.js';
import { applyPulledRecord } from './apply.js';
import { setSyncSession } from './local-state.js';
import type { SyncSession } from './types.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

function sessionOf(harness: SqlJsHarness): SyncSession {
  const session: SyncSession = { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 };
  setSyncSession(harness.db, session);
  return session;
}

function count(harness: SqlJsHarness, sql: string): number {
  return Number(harness.raw.exec(sql)[0]?.values[0]?.[0] ?? 0);
}

function record(overrides: Partial<SyncRecordRow>): SyncRecordRow {
  return {
    collection: 'categories',
    record_key: 'key',
    hlc: encodeHlc(9_000_000, 0),
    device_id: 'dev-x',
    deleted: false,
    deleted_at: null,
    payload: {},
    updated_at: new Date().toISOString(),
    server_seq: 1,
    ...overrides,
  } as SyncRecordRow;
}

describe('apply does not re-enqueue', () => {
  it('leaves the outbox unchanged when it applies a pulled record', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);
    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'categories',
        record_key: 'cat-1',
        payload: { id: 'cat-1', name: 'Pulled Category' },
      }),
      Date.now(),
    );
    expect(applied).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM categories')).toBe(1);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_outbox')).toBe(0);
  });

  it('enqueues only the sanctioned merge correction when an identity merges', async () => {
    const harness = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(harness.db, {
      canonicalTitle: 'Winner',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: 'tie',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const loserId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    harness.raw.run(
      `INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id, created_at, updated_at)
       VALUES (?, 'Loser', 'ongoing', 'safe', 0, 'none', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      [loserId],
    );
    const session = sessionOf(harness);
    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'manga_provider_mappings',
        record_key: providerMappingKey('mangadex', 'tie'),
        hlc: encodeHlc(9_000_000, 1),
        payload: {
          id: 'mapping-x',
          mangaId: loserId,
          providerId: 'mangadex',
          providerMangaId: 'tie',
        },
      }),
      Date.now(),
    );
    expect(applied).toBe(true);
    // Applying the mapping itself never enqueues; only `propagateMerge` does, and only
    // for the winner's identity/mapping and the loser's tombstone.
    const rows =
      harness.raw.exec('SELECT collection, op, record_key FROM sync_outbox')[0]?.values ?? [];
    expect(rows.length).toBeGreaterThan(0);
    const sanctioned = new Set([
      'manga_identities',
      'manga_provider_mappings',
      'library_entries',
      'library_category_memberships',
    ]);
    for (const row of rows) expect(sanctioned.has(String(row[0]))).toBe(true);
    const loserTombstone = rows.some(
      (row) =>
        String(row[0]) === 'manga_identities' &&
        String(row[1]) === 'delete' &&
        String(row[2]) === loserId,
    );
    expect(loserTombstone).toBe(true);
  });
});

describe('apply theme preferences', () => {
  it('gives a pulled theme row without a preset the default theme', async () => {
    const harness = await createSqlJsHarness();
    const session = sessionOf(harness);

    const applied = await applyPulledRecord(
      harness.db,
      session,
      record({
        collection: 'theme_preferences',
        record_key: 'global',
        payload: { id: 'global', dark: true },
      }),
      Date.now(),
    );

    expect(applied).toBe(true);
    expect(harness.raw.exec('SELECT preset_id, dark FROM theme_preferences')[0]?.values).toEqual([
      ['hanko-pop', 1],
    ]);
  });
});
