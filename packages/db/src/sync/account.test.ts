import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { exportBackupDocumentV1 } from '../backup/export.js';
import {
  clearAccountSyncData,
  clearAuthSession,
  countPendingOutbox,
  getOrCreateDeviceId,
  initializeAuth,
  persistSession,
  type AuthSessionStore,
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
  it.each(['desktop', 'browser', 'locked'] as const)(
    'migrates a legacy %s session once without copying it to snapshots',
    async (mode) => {
      const { db, raw } = await createSqlJsHarness();
      const saved = new Map<string, string>();
      const store: AuthSessionStore = {
        kind: mode === 'browser' ? 'browser' : 'desktop',
        read: async (_, id) => saved.get(id) ?? null,
        save: async (_, id, value) => {
          if (mode === 'locked') return false;
          saved.set(id, value);
          return true;
        },
        clear: async () => {},
      };
      setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev', expectedGeneration: 0 });
      raw.run('PRAGMA secure_delete=ON');
      raw.run("INSERT INTO sync_state(key,value_json) VALUES('auth',?)", [
        JSON.stringify({ ...SESSION, refreshToken: 'old-secret-123' }),
      ]);
      await initializeAuth(db, store);
      expect(raw.exec("SELECT key FROM sync_state WHERE key='auth'")).toEqual([]);
      expect(new TextDecoder().decode(raw.export()).includes('old-secret-123')).toBe(false);
      expect(saved.size).toBe(mode === 'desktop' ? 1 : 0);
      expect(readAuthSession(db) !== undefined).toBe(mode === 'desktop');
      if (mode !== 'desktop') return;
      expect([...saved.values()]).toEqual(['old-secret-123']);
      await persistSession(db, { ...SESSION, refreshToken: 'rotated-secret-456' }, 1);
      await initializeAuth(db, store);
      expect(readAuthSession(db)).toMatchObject({
        accessToken: '',
        refreshToken: '',
        userId: ACCOUNT_A,
      });
      expect([...saved.values()]).toEqual(['rotated-secret-456']);
    },
  );
  it('given an active session, when SQLite is exported, then neither credential is present', async () => {
    const { db, raw } = await createSqlJsHarness();
    writeAuthSession(db, {
      ...SESSION,
      accessToken: 'access-private-123',
      refreshToken: 'refresh-private-456',
    });
    expect(new TextDecoder().decode(raw.export())).not.toMatch(
      /access-private-123|refresh-private-456/,
    );
    const backup = await exportBackupDocumentV1(db, {
      createdAt: new Date(0).toISOString(),
      appVersion: 'test',
    });
    expect(JSON.stringify(backup)).not.toMatch(/access-private-123|refresh-private-456/);
  });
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
