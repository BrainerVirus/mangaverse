import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  clearAccountSyncData,
  clearAuthSession,
  countPendingOutbox,
  getOrCreateDeviceId,
  readAuthSession,
  readKnownAccount,
  writeAuthSession,
  writeKnownAccount,
} from './account.js';
import { enqueueRecordUpsert, setSyncSession } from './local-state.js';
import type { SyncAuthSession } from './auth.js';

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222';

const SESSION: SyncAuthSession = {
  userId: ACCOUNT_A,
  email: 'a@example.test',
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresAt: 1,
  uploadLocalData: true,
};

describe('auth session bookkeeping', () => {
  it('round-trips the token session and keeps it on sign-out clearing', async () => {
    const { db } = await createSqlJsHarness();
    writeAuthSession(db, SESSION);
    expect(readAuthSession(db)).toEqual(SESSION);

    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev', expectedGeneration: 0 });
    enqueueRecordUpsert(db, 'categories', 'cat-1', { id: 'cat-1', name: 'Reads' });

    clearAuthSession(db);

    expect(readAuthSession(db)).toBeUndefined();
    // Local data and the held outbox are untouched by signing out.
    expect(countPendingOutbox(db, ACCOUNT_A)).toBe(1);
  });

  it('keeps one device id across sign-out and returns the same value', async () => {
    const { db } = await createSqlJsHarness();
    const first = getOrCreateDeviceId(db);
    clearAuthSession(db);
    expect(getOrCreateDeviceId(db)).toBe(first);
    expect(getOrCreateDeviceId(db)).toBe(first);
  });

  it('remembers the last account across sign-out', async () => {
    const { db } = await createSqlJsHarness();
    writeKnownAccount(db, { accountId: ACCOUNT_A, email: 'a@example.test', deviceId: 'dev' });
    clearAuthSession(db);
    expect(readKnownAccount(db)?.email).toBe('a@example.test');
  });
});

describe('clearAccountSyncData', () => {
  it('removes only the named account rows', async () => {
    const { db } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev', expectedGeneration: 0 });
    enqueueRecordUpsert(db, 'categories', 'a-1', { id: 'a-1' });
    setSyncSession(db, { accountId: ACCOUNT_B, deviceId: 'dev', expectedGeneration: 0 });
    enqueueRecordUpsert(db, 'categories', 'b-1', { id: 'b-1' });
    enqueueRecordUpsert(db, 'categories', 'b-2', { id: 'b-2' });

    const cleared = clearAccountSyncData(db, ACCOUNT_A);

    expect(cleared.outbox).toBe(1);
    expect(countPendingOutbox(db, ACCOUNT_A)).toBe(0);
    expect(countPendingOutbox(db, ACCOUNT_B)).toBe(2);
  });
});
