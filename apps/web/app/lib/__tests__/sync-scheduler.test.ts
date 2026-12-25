/**
 * @vitest-environment jsdom
 */
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type SessionListener = (signal: { signedIn: boolean; passCompleted: boolean }) => void;

const CONFIG = { serverUrl: 'https://sync.example' } as never;
const GATEWAY = { url: 'https://gateway.example' } as never;
const ACCESS = { token: 'gateway-token' } as never;

const mocks = vi.hoisted(() => ({
  readSyncConfig: vi.fn<() => unknown>(),
  readGatewayAccess: vi.fn<(...args: never[]) => unknown>(),
  runSyncNow: vi.fn<(...args: never[]) => Promise<{ kind: string; retryAfterMs?: number }>>(),
  loadSyncOverview: vi.fn<(...args: never[]) => Promise<unknown>>(),
  changeListener: undefined as ((event: unknown) => void) | undefined,
  unsubscribeChanges: vi.fn<() => void>(),
  hasDesktopBridge: vi.fn<() => boolean>(),
  readGatewayConfig: vi.fn<() => unknown>(),
  connectGatewayAccess: vi.fn<(access: (() => unknown) | undefined) => void>(),
  refreshCatalog: vi.fn<(...args: never[]) => Promise<void>>(),
  subscribe: vi.fn<(listener: SessionListener) => () => void>(),
  sessionListener: undefined as SessionListener | undefined,
  unsubscribeSession: vi.fn<() => void>(),
}));

vi.mock('@/features/sync', () => ({
  readSyncConfig: mocks.readSyncConfig,
  readGatewayAccess: mocks.readGatewayAccess,
  runSyncNow: mocks.runSyncNow,
  loadSyncOverview: mocks.loadSyncOverview,
  syncQueryKeys: { all: ['sync'] },
}));

vi.mock('@/features/diagnostics/create-app-platform-adapter', () => ({
  hasDesktopBridge: mocks.hasDesktopBridge,
}));

vi.mock('../gateway-routing.js', () => ({
  connectGatewayAccess: mocks.connectGatewayAccess,
  readGatewayConfig: mocks.readGatewayConfig,
}));

vi.mock('../local-db.js', () => ({
  subscribeToLocalChanges: (listener: (event: unknown) => void) => {
    mocks.changeListener = listener;
    return mocks.unsubscribeChanges;
  },
}));

vi.mock('../sync-session-signal.js', () => ({
  subscribeSyncSessionChanged: mocks.subscribe,
}));

vi.mock('../source-catalog-refresh.js', () => ({
  refreshSourceCatalogInBackground: mocks.refreshCatalog,
}));

import { readGatewayAccessFor, startSyncScheduler } from '../sync-scheduler.js';
import { SYNC_INTERVAL_MS } from '../sync-scheduler-core.js';

const db = { handle: 'fake-db' } as never;

function overview(hasUnsentEdits: boolean, generationStopped = false) {
  return { generationStopped, hasUnsentEdits };
}

function stubVisibility(state: string) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.readSyncConfig.mockReset().mockReturnValue(CONFIG);
  mocks.readGatewayAccess.mockReset().mockReturnValue(ACCESS);
  mocks.runSyncNow.mockReset().mockResolvedValue({ kind: 'synced' });
  mocks.refreshCatalog.mockReset().mockResolvedValue(undefined);
  mocks.hasDesktopBridge.mockReset().mockReturnValue(false);
  mocks.readGatewayConfig.mockReset().mockReturnValue(null);
  mocks.connectGatewayAccess.mockReset();
  mocks.unsubscribeSession.mockReset();
  mocks.unsubscribeChanges.mockReset();
  mocks.changeListener = undefined;
  mocks.loadSyncOverview.mockReset().mockResolvedValue(overview(false));
  mocks.sessionListener = undefined;
  mocks.subscribe.mockReset().mockImplementation((listener: SessionListener) => {
    mocks.sessionListener = listener;
    return mocks.unsubscribeSession;
  });
  stubVisibility('visible');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('startSyncScheduler', () => {
  it('Given no sync configuration, When starting, Then the disposer is a no-op and nothing runs', async () => {
    mocks.readSyncConfig.mockReturnValue(null);
    const client = new QueryClient();

    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 2);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(mocks.runSyncNow).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
    expect(() => dispose()).not.toThrow();
  });

  it('Given a config, When starting, Then a pass runs immediately and sync queries invalidate', async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);

    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.runSyncNow).toHaveBeenCalledWith(db, CONFIG);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['sync'] });
    expect(mocks.subscribe).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('Given a completed first pass, When the window comes online, Then a coalesced pass runs', async () => {
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);

    // Inside the post-pass cooldown the trigger is covered by the pass just run.
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(11_000);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(999);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('Given visibility toggling, When the document becomes visible, Then a pass runs; hidden does nothing', async () => {
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(16_000);
    stubVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);

    stubVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('Given disposal, When events fire later, Then listeners are removed and no pass runs', async () => {
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);
    dispose();

    expect(mocks.unsubscribeSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(16_000);
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 2);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
  });

  it('Given the session signs out, When the signal arrives, Then the scheduler pauses until sign-in', async () => {
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);

    mocks.sessionListener?.({ signedIn: false, passCompleted: false });
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 2);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);

    mocks.sessionListener?.({ signedIn: true, passCompleted: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('Given sign-in announces its own completed pass, Then resume waits a full cadence', async () => {
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    mocks.sessionListener?.({ signedIn: false, passCompleted: false });
    mocks.sessionListener?.({ signedIn: true, passCompleted: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS - 1);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('Given a pass rejects, Then queries are not invalidated and the retry follows the backoff', async () => {
    mocks.runSyncNow
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({ kind: 'synced' });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    expect(invalidate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['sync'] });
    dispose();
  });

  it('Given a pass outcome kind, Then that kind drives the cadence (signed-out parks the scheduler)', async () => {
    mocks.runSyncNow.mockResolvedValue({ kind: 'signed-out' });
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 3);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    dispose();
  });
});

describe('edits', () => {
  const WRITE = { kind: 'resync' };

  async function started() {
    const dispose = startSyncScheduler(db, new QueryClient());
    await vi.advanceTimersByTimeAsync(6_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    return dispose;
  }

  it('Given an edit waiting to be sent, Then a pass runs about two seconds later', async () => {
    const dispose = await started();
    mocks.loadSyncOverview.mockResolvedValue(overview(true));
    mocks.changeListener?.(WRITE);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
    expect(mocks.unsubscribeChanges).toHaveBeenCalledTimes(1);
  });

  it('Given the server names a time to come back, Then no pass runs before it', async () => {
    mocks.runSyncNow.mockResolvedValue({ kind: 'failed', retryAfterMs: 90_000 });
    const dispose = await started();
    // Starting took six of the ninety seconds.
    await vi.advanceTimersByTimeAsync(83_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('Given a pass writes its own bookkeeping, Then that write starts no other pass', async () => {
    const dispose = await started();
    mocks.loadSyncOverview.mockResolvedValue(overview(true));
    mocks.runSyncNow.mockImplementation(async () => {
      mocks.loadSyncOverview.mockResolvedValue(overview(false));
      mocks.changeListener?.(WRITE);
      return { kind: 'synced' };
    });
    mocks.changeListener?.(WRITE);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
  });

  it.each([
    ['nothing is waiting', overview(false)],
    ['sync waits for the person to choose', overview(true, true)],
  ])('Given %s, Then a local write runs no pass', async (_case, answer) => {
    const dispose = await started();
    mocks.loadSyncOverview.mockResolvedValue(answer);
    mocks.changeListener?.(WRITE);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('Given the overview cannot be read, Then the write is left to the next pass', async () => {
    const dispose = await started();
    mocks.loadSyncOverview.mockRejectedValue(new Error('closed'));
    mocks.changeListener?.(WRITE);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('Given the desktop names the changed tables, Then only a queued change is looked at', async () => {
    const dispose = await started();
    const change = (table: string, op: string) => ({
      kind: 'changes',
      changes: [{ table, key: 'k', op }],
    });
    mocks.changeListener?.(change('chapters', 'insert'));
    mocks.changeListener?.(change('sync_outbox', 'delete'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.loadSyncOverview).not.toHaveBeenCalled();

    mocks.changeListener?.(change('sync_outbox', 'update'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(mocks.loadSyncOverview).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('Given the window gets the focus back, Then a pass pulls what changed elsewhere', async () => {
    const dispose = await started();
    await vi.advanceTimersByTimeAsync(16_000);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    dispose();
  });
});

describe('source catalogue', () => {
  it('Given a pass that found a session, Then the catalogue is checked without holding the pass', async () => {
    mocks.refreshCatalog.mockReturnValue(new Promise(() => {}));
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.refreshCatalog).toHaveBeenCalledWith(db, client);

    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(2);
    expect(mocks.refreshCatalog).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('Given a signed-out device, Then the catalogue is not asked for', async () => {
    mocks.runSyncNow.mockResolvedValue({ kind: 'signed-out' });
    const dispose = startSyncScheduler(db, new QueryClient());
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.refreshCatalog).not.toHaveBeenCalled();
    dispose();
  });

  it('Given a sign-in that ran its own pass, Then the catalogue is asked for at once', async () => {
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);
    mocks.sessionListener?.({ signedIn: false, passCompleted: false });
    mocks.sessionListener?.({ signedIn: true, passCompleted: false });
    expect(mocks.refreshCatalog).toHaveBeenCalledTimes(1);
    mocks.sessionListener?.({ signedIn: true, passCompleted: true });
    expect(mocks.refreshCatalog).toHaveBeenLastCalledWith(db, client, { force: true });
    dispose();
  });
});

describe('gateway wiring', () => {
  it('Given a web gateway config and no desktop bridge, When starting, Then gateway access is connected for this db', async () => {
    mocks.readGatewayConfig.mockReturnValue(GATEWAY);
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);

    expect(mocks.connectGatewayAccess).toHaveBeenCalledTimes(1);
    const reader = mocks.connectGatewayAccess.mock.calls[0]?.[0];
    expect(reader).toBeTypeOf('function');
    expect(reader?.()).toBe(ACCESS);
    expect(mocks.readGatewayAccess).toHaveBeenCalledWith(db, CONFIG);

    dispose();
    expect(mocks.connectGatewayAccess).toHaveBeenLastCalledWith(undefined);
  });

  it('Given the desktop bridge, When starting, Then no gateway access is connected even with a config', async () => {
    mocks.hasDesktopBridge.mockReturnValue(true);
    mocks.readGatewayConfig.mockReturnValue(GATEWAY);
    const client = new QueryClient();

    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.connectGatewayAccess).not.toHaveBeenCalled();
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    dispose();
    expect(mocks.connectGatewayAccess).not.toHaveBeenCalled();
  });

  it('readGatewayAccessFor delegates to the sync feature reader for the given handle', () => {
    expect(readGatewayAccessFor(db, CONFIG)).toBe(ACCESS);
    expect(mocks.readGatewayAccess).toHaveBeenCalledWith(db, CONFIG);
  });
});

describe('web locks', () => {
  it('Given navigator.locks, When a pass runs, Then it holds the shared sync-pass lock', async () => {
    const request = vi.fn<
      (
        _name: string,
        _options: unknown,
        callback: (lock: unknown) => Promise<unknown>,
      ) => Promise<unknown>
    >(async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<unknown>) =>
      callback({ name: 'held' }),
    );
    Object.defineProperty(window.navigator, 'locks', {
      configurable: true,
      value: { request },
    });
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    expect(request).toHaveBeenCalledWith(
      'mangaverse.sync-pass',
      { mode: 'exclusive', ifAvailable: true },
      expect.any(Function),
    );
    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('Given a locks object without a request function, When starting, Then passes run without locks', async () => {
    Object.defineProperty(window.navigator, 'locks', {
      configurable: true,
      value: { request: 'not-a-function' },
    });
    const client = new QueryClient();
    const dispose = startSyncScheduler(db, client);
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.runSyncNow).toHaveBeenCalledTimes(1);
    dispose();
  });
});
