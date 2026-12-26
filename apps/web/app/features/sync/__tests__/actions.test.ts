/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clear: vi.fn<() => Promise<void>>(),
  runSyncPass: vi.fn<(db: unknown, config: unknown, now?: number) => Promise<unknown>>(),
  restoreSyncAfterGenerationStop: vi.fn<(db: unknown, config: unknown) => Promise<unknown>>(),
  isLocalSyncHandle: vi.fn<(db: unknown) => boolean>(() => false),
  listSyncSessions: vi.fn<(db: unknown, config: unknown) => Promise<unknown>>(),
  resetGatewayAccessToken: vi.fn<() => void>(),
  notifySyncSessionChanged: vi.fn<(signedIn: boolean, passCompleted?: boolean) => void>(),
}));

vi.mock('@/data/sync-repository', () => ({
  beginSyncSignIn: vi.fn<() => void>(),
  completeSyncSignIn: vi.fn<() => void>(),
  deleteSyncData: vi.fn<() => void>(),
  fetchSourceCatalog: vi.fn<() => void>(),
  isLocalSyncHandle: mocks.isLocalSyncHandle,
  listSyncSessions: mocks.listSyncSessions,
  readSyncGatewayAccess: vi.fn<() => void>(),
  removeLocalSyncDataProcedure: mocks.clear,
  renameSyncSession: vi.fn<() => void>(),
  requestSyncSignInCode: vi.fn<() => void>(),
  restoreSyncAfterGenerationStop: mocks.restoreSyncAfterGenerationStop,
  revokeSyncSessionByRef: vi.fn<() => void>(),
  runSyncPass: mocks.runSyncPass,
  signOutSyncProcedure: mocks.clear,
}));

vi.mock('@/lib/gateway-routing', () => ({
  resetGatewayAccessToken: mocks.resetGatewayAccessToken,
}));

vi.mock('@/lib/sync-session-signal', () => ({
  notifySyncSessionChanged: mocks.notifySyncSessionChanged,
}));

import {
  removeLocalSyncData,
  runSyncNow,
  settleRefusedSession,
  signOut,
  uploadAfterGenerationStop,
} from '../actions.js';

const DB = { handle: 'db' } as never;
const CONFIG = { url: 'https://sync.test', anonKey: 'anon' } as never;

beforeEach(() => {
  mocks.runSyncPass.mockReset();
  mocks.restoreSyncAfterGenerationStop.mockReset();
  mocks.resetGatewayAccessToken.mockReset();
  mocks.notifySyncSessionChanged.mockReset();
});

describe('sync actions and a session that ends', () => {
  it.each([signOut, removeLocalSyncData])(
    '%s reports failed key removal while closing access immediately',
    async (action) => {
      mocks.clear.mockRejectedValueOnce(new Error('key removal failed'));
      const result = action(DB);
      expect(mocks.resetGatewayAccessToken).toHaveBeenCalledOnce();
      expect(mocks.notifySyncSessionChanged).toHaveBeenCalledWith(false);
      await expect(result).rejects.toThrow('key removal failed');
    },
  );

  it('Given a pass that finds the session gone, When it settles, Then the gateway token is dropped and the device is told to close', async () => {
    const outcome = {
      kind: 'signed-out',
      reason: 'session-expired',
      message: 'Your sync session expired. Sign in again.',
    };
    mocks.runSyncPass.mockResolvedValue(outcome);

    await expect(runSyncNow(DB, CONFIG)).resolves.toBe(outcome);
    expect(mocks.resetGatewayAccessToken).toHaveBeenCalledTimes(1);
    // Other tabs must not keep serving private routes until their own pass.
    expect(mocks.notifySyncSessionChanged).toHaveBeenCalledWith(false);
  });

  it('Given a pass that fails transiently, Then the session is kept and nothing is announced', async () => {
    mocks.runSyncPass.mockResolvedValue({ kind: 'failed', message: 'Offline.' });

    await runSyncNow(DB, CONFIG);
    expect(mocks.resetGatewayAccessToken).not.toHaveBeenCalled();
    expect(mocks.notifySyncSessionChanged).not.toHaveBeenCalled();
  });

  it('Given a healthy pass, Then no session announcement is made', async () => {
    mocks.runSyncPass.mockResolvedValue({ kind: 'synced', pushed: 0, pulled: 0, pending: 0 });

    await runSyncNow(DB, CONFIG);
    expect(mocks.notifySyncSessionChanged).not.toHaveBeenCalled();
  });

  it('Given a refused session, Then it is checked first and the pass after it announces the end', async () => {
    mocks.listSyncSessions.mockResolvedValue({ kind: 'error', message: 'Revoked.' });
    mocks.runSyncPass.mockImplementation(async () => {
      expect(mocks.listSyncSessions).toHaveBeenCalledOnce();
      return { kind: 'signed-out', message: 'Sign in first.' };
    });

    await settleRefusedSession(DB, CONFIG);
    expect(mocks.notifySyncSessionChanged).toHaveBeenCalledWith(false);
  });

  it('Given the recovery upload finds the session expired, Then it closes the same way', async () => {
    mocks.restoreSyncAfterGenerationStop.mockResolvedValue({
      kind: 'signed-out',
      reason: 'session-expired',
      message: 'Your sync session expired. Sign in again.',
    });

    await uploadAfterGenerationStop(DB, CONFIG);
    expect(mocks.resetGatewayAccessToken).toHaveBeenCalledTimes(1);
    expect(mocks.notifySyncSessionChanged).toHaveBeenCalledWith(false);
  });
});
