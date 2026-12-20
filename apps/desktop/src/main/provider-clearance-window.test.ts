import { describe, expect, it, vi } from 'vitest';
import type { ProviderClearanceRequirement } from '@app/shared';

import {
  createElectronClearanceSolver,
  createElectronClearanceWindowFactory,
  type ClearanceBrowserCookie,
  type ClearanceBrowserWindowCtor,
  type ClearanceBrowserWindowFactory,
  type ClearanceWebContents,
  type ClearanceWindowLike,
} from './provider-clearance-window.js';
import { createClearanceNavigationRegistry } from './window-security.js';

const CLEARANCE: ProviderClearanceRequirement = {
  kind: 'browser-session',
  challenge: {
    statuses: [403],
    bodyIncludesAny: ['Browser verification', 'Powered by POWBlock'],
  },
};

const REQUEST = {
  providerId: 'mangadex',
  url: 'https://api.mangadex.org/manga?limit=1',
  domains: ['api.mangadex.org', 'mangadex.org'],
  clearance: CLEARANCE,
};

function fakeWindow(
  options: {
    readonly body?: string;
    readonly url?: string;
    readonly cookies?: readonly ClearanceBrowserCookie[];
    readonly loadError?: Error;
  } = {},
) {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const handlers = {
    permissionRequest: undefined as unknown,
    permissionCheck: undefined as unknown,
    device: undefined as unknown,
    windowOpen: undefined as unknown,
  };
  const state = {
    url: options.url ?? REQUEST.url,
    body: options.body ?? 'normal page',
    cookies: options.cookies ?? [],
    destroyed: false,
    cleared: 0,
    windowOpenResult: undefined as unknown,
  };
  const session = {
    cookies: {
      get: vi.fn<() => Promise<readonly ClearanceBrowserCookie[]>>(async () => state.cookies),
    },
    clearStorageData: vi.fn<() => Promise<void>>(async () => {
      state.cleared += 1;
    }),
    setPermissionRequestHandler: vi.fn<(handler: unknown) => void>((handler) => {
      handlers.permissionRequest = handler;
    }),
    setPermissionCheckHandler: vi.fn<(handler: unknown) => void>((handler) => {
      handlers.permissionCheck = handler;
    }),
    setDevicePermissionHandler: vi.fn<(handler: unknown) => void>((handler) => {
      handlers.device = handler;
    }),
  };
  const contents: ClearanceWebContents = {
    on: vi.fn<(event: string, listener: (...args: unknown[]) => void) => undefined>(
      (event, listener) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
        return undefined;
      },
    ),
    session,
    getURL: () => state.url,
    getUserAgent: () => 'CapturedBrowser/1.0',
    loadURL: vi.fn<(url: string) => Promise<void>>(async (url) => {
      if (options.loadError !== undefined) throw options.loadError;
      state.url = url;
    }),
    executeJavaScript: vi.fn<() => Promise<unknown>>(async () => state.body),
    setWindowOpenHandler: vi.fn<(handler: unknown) => void>((handler) => {
      handlers.windowOpen = handler;
    }),
  };
  const window: ClearanceWindowLike = {
    webContents: contents,
    on: vi.fn<(event: 'closed', listener: () => void) => undefined>((event, listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return undefined;
    }),
    destroy: vi.fn<() => void>(() => {
      if (state.destroyed) return;
      state.destroyed = true;
      for (const listener of listeners.get('closed') ?? []) listener();
    }),
    isDestroyed: () => state.destroyed,
  };
  return { window, contents, session, state, handlers };
}

describe('createElectronClearanceSolver', () => {
  it('captures only allowed-domain cookies and browser UA, transparently closes and clears the temp session', async () => {
    const fake = fakeWindow({
      body: 'challenge solved',
      url: REQUEST.url,
      cookies: [
        {
          name: 'clearance',
          value: 'ok',
          domain: '.mangadex.org',
          hostOnly: false,
          path: '/',
          secure: true,
          expirationDate: 2_000_000_000,
        },
        {
          name: 'foreign',
          value: 'no',
          domain: '.evil.example',
          hostOnly: false,
          path: '/',
          secure: true,
        },
      ],
    });
    const created: { title: string; partition: string; providerId: string }[] = [];
    const windows: ClearanceBrowserWindowFactory = {
      create: (options) => {
        created.push(options);
        return fake.window;
      },
    };
    const navigation = createClearanceNavigationRegistry();
    const solver = createElectronClearanceSolver({
      windows,
      navigation,
      timeoutMs: 200,
      pollIntervalMs: 1,
      settleGraceMs: 2,
      now: () => Date.now(),
    });

    const result = await solver.solve(REQUEST);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected clearance success');
    expect(result.cookies).toEqual([
      {
        name: 'clearance',
        value: 'ok',
        domain: 'mangadex.org',
        hostOnly: false,
        path: '/',
        secure: true,
        expiresAt: 2_000_000_000_000,
      },
    ]);
    expect(result.userAgent).toBe('CapturedBrowser/1.0');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ title: 'Verify mangadex', providerId: 'mangadex' });
    expect(created[0]?.partition.startsWith('mv-clearance-')).toBe(true);
    expect(created[0]?.partition.startsWith('persist:')).toBe(false);
    expect(fake.state.destroyed).toBe(true);
    expect(fake.session.clearStorageData).toHaveBeenCalledTimes(1);
    expect(fake.handlers.windowOpen).toBeTypeOf('function');
    expect(
      (fake.handlers.windowOpen as (details: { url: string }) => { action: string })({
        url: 'https://evil.example/',
      }).action,
    ).toBe('deny');
    const requestHandler = fake.handlers.permissionRequest as (
      contents: unknown,
      permission: string,
      callback: (granted: boolean) => void,
      details: unknown,
    ) => void;
    const callback = vi.fn<(granted: boolean) => void>();
    requestHandler(null, 'media', callback, {});
    expect(callback).toHaveBeenCalledWith(false);
    expect((fake.handlers.permissionCheck as () => boolean)()).toBe(false);
    expect((fake.handlers.device as () => boolean)()).toBe(false);
    expect(navigation.policyFor(fake.contents as never)).toBeUndefined();
  });

  it('waits while the page still shows a challenge, then times out and cleans up', async () => {
    const fake = fakeWindow({
      body: 'Browser verification in progress',
      cookies: [
        { name: 'clearance', value: 'ok', domain: 'mangadex.org', path: '/', secure: true },
      ],
    });
    const navigation = createClearanceNavigationRegistry();
    const solver = createElectronClearanceSolver({
      windows: { create: () => fake.window },
      navigation,
      timeoutMs: 25,
      pollIntervalMs: 2,
      settleGraceMs: 5,
      now: () => Date.now(),
    });

    const result = await solver.solve(REQUEST);

    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(fake.state.destroyed).toBe(true);
    expect(fake.session.clearStorageData).toHaveBeenCalledTimes(1);
    expect(navigation.policyFor(fake.contents as never)).toBeUndefined();
  });

  it('returns cancelled when the window is closed and failed when loading fails', async () => {
    const closed = fakeWindow();
    const closedSolver = createElectronClearanceSolver({
      windows: { create: () => closed.window },
      navigation: createClearanceNavigationRegistry(),
      timeoutMs: 1_000,
      pollIntervalMs: 2,
      settleGraceMs: 2,
      now: () => Date.now(),
    });
    const pending = closedSolver.solve(REQUEST);
    await Promise.resolve();
    closed.window.destroy();
    await expect(pending).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(closed.session.clearStorageData).toHaveBeenCalledTimes(1);

    const failed = fakeWindow({ loadError: new Error('navigation refused') });
    const failedSolver = createElectronClearanceSolver({
      windows: { create: () => failed.window },
      navigation: createClearanceNavigationRegistry(),
      timeoutMs: 1_000,
      pollIntervalMs: 2,
      settleGraceMs: 2,
      now: () => Date.now(),
    });
    await expect(failedSolver.solve(REQUEST)).resolves.toEqual({ ok: false, reason: 'failed' });
    expect(failed.state.destroyed).toBe(true);
  });
});

describe('createElectronClearanceWindowFactory', () => {
  it('constructs a sandboxed context-isolated window without preload or persistent partition', () => {
    let seenOptions: Record<string, unknown> | undefined;
    const setMenuBarVisibility = vi.fn<(visible: boolean) => void>();
    class FakeBrowserWindow {
      readonly webContents = {};
      constructor(options: Record<string, unknown>) {
        seenOptions = options;
      }
      setMenuBarVisibility(visible: boolean): void {
        setMenuBarVisibility(visible);
      }
    }
    const factory = createElectronClearanceWindowFactory(
      FakeBrowserWindow as unknown as ClearanceBrowserWindowCtor,
    );
    const window = factory.create({
      title: 'Verify MangaDex',
      partition: 'mv-clearance-test',
      providerId: 'mangadex',
    });
    expect(window).toBeDefined();
    expect(seenOptions).toMatchObject({
      title: 'Verify MangaDex',
      show: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        partition: 'mv-clearance-test',
        devTools: false,
      },
    });
    expect(seenOptions?.webPreferences).not.toHaveProperty('preload');
    expect(setMenuBarVisibility).toHaveBeenCalledWith(false);
  });
});
