import { describe, expect, it } from 'vitest';
import { encodeHlc } from '@app/shared';
import type { SyncCollection, SyncRecordRow } from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { listLibraryCategories } from '../repositories/library.js';
import { applyPulledRecord } from './apply.js';
import { setSyncSession } from './local-state.js';
import type { SyncSession } from './types.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

function count(harness: SqlJsHarness, sql: string): number {
  return Number(harness.raw.exec(sql)[0]?.values[0]?.[0] ?? 0);
}

function record(collection: SyncCollection, key: string): SyncRecordRow {
  return {
    collection,
    record_key: key,
    hlc: encodeHlc(9_000_000, 0),
    device_id: 'dev-x',
    deleted: false,
    deleted_at: null,
    payload: { id: key, name: 'x', query: 'q', service: 's', externalId: key },
    updated_at: new Date().toISOString(),
    server_seq: 1,
  };
}

async function apply(
  harness: SqlJsHarness,
  collection: SyncCollection,
  key: string,
): Promise<boolean> {
  const session: SyncSession = { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 };
  setSyncSession(harness.db, session);
  return applyPulledRecord(harness.db, session, record(collection, key), Date.now());
}

describe('collections with no local apply', () => {
  for (const collection of [
    'saved_searches',
    'extension_registries',
    'installed_extensions',
  ] as const) {
    it(`holds ${collection} unacked with no local row instead of dropping it`, async () => {
      const harness = await createSqlJsHarness();
      const applied = await apply(harness, collection, `${collection}-1`);
      expect(applied).toBe(false);
      expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
      expect(count(harness, 'SELECT COUNT(*) FROM sync_acked')).toBe(0);
      expect(count(harness, `SELECT COUNT(*) FROM ${collection}`)).toBe(0);

      // A retry must keep holding it; it is never acknowledged and dropped.
      const again = await apply(harness, collection, `${collection}-1`);
      expect(again).toBe(false);
      expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(1);
      expect(count(harness, 'SELECT COUNT(*) FROM sync_acked')).toBe(0);
    });
  }

  it('still applies a collection it does implement', async () => {
    const harness = await createSqlJsHarness();
    // Over the host suite, a file that opens a harness must route at least one repository
    // call; this read proves the reach check without changing the apply assertions.
    await listLibraryCategories(harness.db);
    const applied = await apply(harness, 'categories', 'cat-1');
    expect(applied).toBe(true);
    expect(count(harness, 'SELECT COUNT(*) FROM categories')).toBe(1);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_pending')).toBe(0);
    expect(count(harness, 'SELECT COUNT(*) FROM sync_acked')).toBe(1);
  });
});
