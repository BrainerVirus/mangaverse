import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { exportBackupDocumentV1 } from '../backup/export.js';
import {
  clearAccountSyncData,
  clearAuthSession,
  countPendingOutbox,
  forgetSession,
  getOrCreateDeviceId,
  initializeAuth,
  persistSession,
  type AuthSessionStore,
  readAuthSession,
  readKnownAccount,
  readSessionLabel,
  writeAuthSession,
  writeKnownAccount,
  writeSessionLabel,
} from './account.js';
import {
  enqueueRecordUpsert,
  getSyncSession,
  readSyncState,
  setSyncSession,
  clearSyncSession,
  writeSyncState,
} from './local-state.js';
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

  it('keeps sealed and lastKeyNo when clearing sync bookkeeping for an encrypted account', async () => {
    const { db } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev', expectedGeneration: 1 });
    enqueueRecordUpsert(db, 'categories', 'a-1', { id: 'a-1' });
    writeSyncState(db, ACCOUNT_A, {
      cursor: 42,
      generation: 3,
      lastSyncedAt: '2026-12-25T00:00:00.000Z',
      sealed: true,
      lastKeyNo: 2,
      cursorOf: 'key 2, reader 1',
      deviceNames: { dev: { label: 'Laptop', platform: 'macos' } },
    });

    clearAccountSyncData(db, ACCOUNT_A);

    expect(countPendingOutbox(db, ACCOUNT_A)).toBe(0);
    const state = readSyncState(db, ACCOUNT_A);
    expect(state.sealed).toBe(true);
    expect(state.lastKeyNo).toBe(2);
    expect(state.cursor).toBe(0);
    expect(state.generation).toBe(0);
    expect(state.lastSyncedAt).toBeNull();
    expect(state.cursorOf).toBeUndefined();
    expect(state.deviceNames).toBeUndefined();
  });

  it('keeps downgrade watermarks separate from state writes and never lowers them', async () => {
    const { db, raw } = await createSqlJsHarness();
    const { nextHlc } = await import('./local-state.js');
    writeSyncState(db, ACCOUNT_A, { sealed: true, lastKeyNo: 3 }, 1_000);
    nextHlc(db, ACCOUNT_A, 2_000);
    writeSyncState(db, ACCOUNT_A, { sealed: false, lastKeyNo: 1 }, 3_000);

    const state = readSyncState(db, ACCOUNT_A);
    expect(state.sealed).toBe(true);
    expect(state.lastKeyNo).toBe(3);

    const sealRow = raw.exec(`SELECT value_json FROM sync_state WHERE key = 'seal:${ACCOUNT_A}'`)[0]
      ?.values[0]?.[0];
    expect(JSON.parse(String(sealRow))).toEqual({ sealed: true, lastKeyNo: 3 });
  });
});

function storeFor(
  kind: 'browser' | 'desktop',
  overrides: Partial<AuthSessionStore> = {},
): {
  store: AuthSessionStore;
  saved: Array<[string, string, string]>;
  cleared: Array<[string, string]>;
} {
  const saved: Array<[string, string, string]> = [];
  const cleared: Array<[string, string]> = [];
  const store: AuthSessionStore = {
    kind,
    read: async () => null,
    save: async (subject, id, refresh) => {
      saved.push([subject, id, refresh]);
      return true;
    },
    clear: async (subject, id) => {
      cleared.push([subject, id]);
    },
    ...overrides,
  };
  return { store, saved, cleared };
}

describe('initializeAuth active-session recovery', () => {
  const ACTIVE = 'active-auth-v2';

  function insertActive(
    raw: Awaited<ReturnType<typeof createSqlJsHarness>>['raw'],
    metadata: Record<string, unknown>,
  ) {
    raw.run("INSERT INTO sync_state(key, value_json, updated_at) VALUES (?, ?, '2026-01-01')", [
      ACTIVE,
      JSON.stringify(metadata),
    ]);
  }

  it('clears a sync session whose account does not match the active metadata', async () => {
    const { db, raw } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT_B, deviceId: 'dev', expectedGeneration: 0 });
    insertActive(raw, {
      userId: ACCOUNT_A,
      email: 'a@example.test',
      uploadLocalData: true,
      id: 'slot-1',
    });
    await initializeAuth(db, storeFor('browser').store);
    expect(getSyncSession(db)).toBeUndefined();
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('does nothing when there is no session subject to clear', async () => {
    const { db } = await createSqlJsHarness();
    await initializeAuth(db, storeFor('browser').store);
    expect(getSyncSession(db)).toBeUndefined();
  });

  it('clears the active metadata when the store has no refresh token', async () => {
    const { db, raw } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev', expectedGeneration: 0 });
    insertActive(raw, {
      userId: ACCOUNT_A,
      email: 'a@example.test',
      uploadLocalData: true,
      id: 'slot-1',
    });
    await initializeAuth(db, storeFor('browser', { read: async () => null }).store);
    expect(getSyncSession(db)).toBeUndefined();
    expect(readAuthSession(db)).toBeUndefined();
    expect(raw.exec("SELECT key FROM sync_state WHERE key='active-auth-v2'")).toEqual([]);
  });

  it('restores a slot-bound session from the store without tokens in SQLite', async () => {
    const { db, raw } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev', expectedGeneration: 0 });
    insertActive(raw, {
      userId: ACCOUNT_A,
      email: 'a@example.test',
      uploadLocalData: false,
      id: 'slot-1',
    });
    const { store } = storeFor('browser', { read: async () => 'refresh-1' });
    await initializeAuth(db, store);
    expect(readAuthSession(db)).toMatchObject({
      userId: ACCOUNT_A,
      email: 'a@example.test',
      uploadLocalData: false,
      slot: 'slot-1',
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
    });
  });
});

describe('persistSession edges', () => {
  it('returns false for a browser session with no slot', async () => {
    const { db } = await createSqlJsHarness();
    const { store } = storeFor('browser');
    await initializeAuth(db, store);
    expect(await persistSession(db, SESSION, 1, true)).toBe(false);
  });

  it('keeps the desktop slot and skips the vault save when the token is already blank', async () => {
    const { db } = await createSqlJsHarness();
    const { store, saved } = storeFor('desktop');
    await initializeAuth(db, store);
    expect(await persistSession(db, SESSION, 1, true)).toBe(true);
    expect(saved).toHaveLength(1);
    expect(await persistSession(db, { ...SESSION, refreshToken: '' }, 2)).toBe(true);
    expect(saved).toHaveLength(1);
    expect(readAuthSession(db)).toMatchObject({ userId: ACCOUNT_A, refreshToken: '' });
  });

  it('returns false and leaves no live session when a browser store refuses to save', async () => {
    const { db } = await createSqlJsHarness();
    const { store, saved } = storeFor('browser', { save: async () => false });
    await initializeAuth(db, store);
    const session = { ...SESSION, slot: 'slot-1' };
    expect(await persistSession(db, session, 1, true)).toBe(false);
    expect(saved).toEqual([]);
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('clears the previous slot when a desktop save fails without changing the live session', async () => {
    const { db } = await createSqlJsHarness();
    let fail = false;
    const { store, saved, cleared } = storeFor('desktop', {
      save: async (...args) => {
        saved.push(args);
        return !fail;
      },
    });
    await initializeAuth(db, store);
    await persistSession(db, SESSION, 1, true);
    const firstId = saved[0]?.[1];
    fail = true;
    const session = { ...SESSION, refreshToken: 'refresh-2' };
    expect(await persistSession(db, session, 2)).toBe(true);
    expect(cleared).toEqual([[ACCOUNT_A, firstId]]);
    expect(readAuthSession(db)?.refreshToken).toBe('refresh-2');
  });

  it('clears the replaced slot when a browser session rotates its id', async () => {
    const { db } = await createSqlJsHarness();
    const { store, cleared } = storeFor('browser');
    await initializeAuth(db, store);
    await persistSession(db, { ...SESSION, slot: 'slot-1' }, 1, true);
    expect(readAuthSession(db)).toMatchObject({ slot: 'slot-1' });
    await persistSession(db, { ...SESSION, slot: 'slot-2', email: 'new@example.test' }, 2, true);
    expect(cleared).toEqual([[ACCOUNT_A, 'slot-1']]);
    expect(readAuthSession(db)).toMatchObject({ slot: 'slot-2', email: 'new@example.test' });
  });

  it('returns false when the live session is replaced during the store save', async () => {
    const { db } = await createSqlJsHarness();
    const { store } = storeFor('desktop', {
      save: async () => {
        writeAuthSession(db, { ...SESSION, userId: ACCOUNT_B }, 1);
        return true;
      },
    });
    await initializeAuth(db, store);
    expect(await persistSession(db, SESSION, 1, true)).toBe(false);
    expect(readAuthSession(db)).toMatchObject({ userId: ACCOUNT_B });
  });

  it('forgets the active slot and revokes the token on forgetSession', async () => {
    const { db } = await createSqlJsHarness();
    const revoke = vi.fn<(session: SyncAuthSession) => Promise<void>>(async () => {});
    const { store, cleared } = storeFor('desktop', { revoke });
    await initializeAuth(db, store);
    writeAuthSession(db, SESSION, 1);
    await persistSession(db, SESSION, 1, true);
    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev', expectedGeneration: 0 });

    await forgetSession(db);

    expect(readAuthSession(db)).toBeUndefined();
    expect(getSyncSession(db)).toBeUndefined();
    expect(cleared).toHaveLength(1);
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('hides a slot-bound session whose store marks the slot invalid', async () => {
    const { db } = await createSqlJsHarness();
    const { store } = storeFor('browser', { valid: () => false });
    await initializeAuth(db, store);
    writeAuthSession(db, { ...SESSION, slot: 'slot-1' }, 1);
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('ignores an empty label, writes a label with the default clock, and falls back to the session device id', async () => {
    const { db, raw } = await createSqlJsHarness();
    expect(readSessionLabel(db)).toBeUndefined();
    raw.run("INSERT INTO sync_state(key, value_json, updated_at) VALUES (?, ?, '2026-01-01')", [
      'session-device-label',
      JSON.stringify('   '),
    ]);
    expect(readSessionLabel(db)).toBe('   ');
    raw.run("UPDATE sync_state SET value_json = ? WHERE key = 'session-device-label'", [
      JSON.stringify(''),
    ]);
    expect(readSessionLabel(db)).toBeUndefined();
    writeSessionLabel(db, 'Desk');
    expect(readSessionLabel(db)).toBe('Desk');

    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'session-device', expectedGeneration: 0 });
    expect(getOrCreateDeviceId(db)).toBe('session-device');
    clearSyncSession(db);
    const fresh = await createSqlJsHarness();
    setSyncSession(fresh.db, { accountId: ACCOUNT_A, deviceId: '', expectedGeneration: 0 });
    expect(getOrCreateDeviceId(fresh.db)).toMatch(/^[0-9a-f-]{36}$/);
  });
});
