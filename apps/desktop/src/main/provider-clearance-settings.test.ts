import { describe, expect, it, vi } from 'vitest';
import { PLATFORM_IPC } from '@app/platform';
import { createAppError, err, ok } from '@app/shared';

import { registerClearanceHelperIpc } from './provider-clearance-helper-ipc.js';
import {
  CLEARANCE_HELPER_STORAGE_KEY,
  createProviderClearanceSettings,
  type ClearanceHelperStore,
  type ProviderClearanceSettingsController,
} from './provider-clearance-settings.js';
import type { ProviderClearanceSolver } from './provider-clearance-window.js';

const BROWSER_RESULT = {
  ok: true as const,
  cookies: [
    {
      name: 'browser-cookie',
      value: 'browser',
      domain: 'mangadex.org',
      hostOnly: false,
      path: '/',
      secure: true,
    },
  ],
  userAgent: 'BrowserUA/1',
};
const HELPER_RESULT = {
  ok: true as const,
  cookies: [
    {
      name: 'helper-cookie',
      value: 'helper',
      domain: 'mangadex.org',
      hostOnly: false,
      path: '/',
      secure: true,
    },
  ],
  userAgent: 'HelperUA/1',
};

function solverReturning(result: unknown) {
  return {
    solve: vi.fn<ProviderClearanceSolver['solve']>(async () => result as never),
  };
}

function memoryStore(initial: Record<string, string> = {}): ClearanceHelperStore & {
  entries(): Map<string, string>;
} {
  const entries = new Map(Object.entries(initial));
  return {
    get: async (key) => ok(entries.get(key)),
    set: async (key, value) => {
      entries.set(key, value);
      return ok(undefined);
    },
    delete: async (key) => {
      entries.delete(key);
      return ok(undefined);
    },
    entries: () => entries,
  };
}

const REQUEST = {
  providerId: 'mangadex',
  url: 'https://api.mangadex.org/manga?limit=1',
  domains: ['api.mangadex.org', 'mangadex.org'],
  clearance: {
    kind: 'browser-session' as const,
    challenge: { statuses: [403], bodyIncludesAny: ['Browser verification'] },
  },
};

describe('createProviderClearanceSettings', () => {
  it('defaults to the embedded browser solver and ignores/denies helper URLs until applied', async () => {
    const browser = solverReturning(BROWSER_RESULT);
    const createHelperSolver = vi.fn<(url: string) => ProviderClearanceSolver>(() =>
      solverReturning(HELPER_RESULT),
    );
    const store = memoryStore();
    const controller = createProviderClearanceSettings({
      browserSolver: browser,
      store,
      createHelperSolver,
    });

    expect(controller.helperConfigured()).toBe(false);
    await expect(controller.solver().solve(REQUEST)).resolves.toEqual(BROWSER_RESULT);
    expect(createHelperSolver).not.toHaveBeenCalled();

    const invalid = await controller.apply({ clearanceHelperUrl: 'http://192.168.1.5:8191' });
    expect(invalid.ok).toBe(false);
    if (invalid.ok) throw new Error('expected invalid URL failure');
    expect(JSON.stringify(invalid)).not.toContain('192.168.1.5');
    expect(controller.helperConfigured()).toBe(false);
    expect(store.entries().size).toBe(0);
  });

  it('prefers a configured helper, persists it, never falls back on helper failure, and restores the browser on disable', async () => {
    const browser = solverReturning(BROWSER_RESULT);
    const helper = solverReturning(HELPER_RESULT);
    const createHelperSolver = vi.fn<(url: string) => ProviderClearanceSolver>(() => helper);
    const store = memoryStore();
    const controller = createProviderClearanceSettings({
      browserSolver: browser,
      store,
      createHelperSolver,
    });

    const applied = await controller.apply({
      clearanceHelperUrl: 'http://127.0.0.1:8191/helper/',
    });
    expect(applied.ok).toBe(true);
    expect(createHelperSolver).toHaveBeenCalledWith('http://127.0.0.1:8191/helper');
    expect(controller.helperConfigured()).toBe(true);
    expect(store.entries().get(CLEARANCE_HELPER_STORAGE_KEY)).toBe('http://127.0.0.1:8191/helper');
    await expect(controller.solver().solve(REQUEST)).resolves.toEqual(HELPER_RESULT);
    expect(helper.solve).toHaveBeenCalledTimes(1);
    expect(browser.solve).not.toHaveBeenCalled();

    // A failing helper returns failure to the caller; no browser retry happens.
    const failing = solverReturning({ ok: false, reason: 'failed' });
    const failingController = createProviderClearanceSettings({
      browserSolver: browser,
      createHelperSolver: () => failing,
    });
    await expect(
      failingController.apply({ clearanceHelperUrl: 'http://127.0.0.1:8191' }),
    ).resolves.toMatchObject({ ok: true });
    await expect(failingController.solver().solve(REQUEST)).resolves.toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(failing.solve).toHaveBeenCalledTimes(1);
    expect(browser.solve).not.toHaveBeenCalled();

    const disabled = await controller.apply({ clearanceHelperUrl: '' });
    expect(disabled.ok).toBe(true);
    expect(controller.helperConfigured()).toBe(false);
    expect(store.entries().has(CLEARANCE_HELPER_STORAGE_KEY)).toBe(false);
    await expect(controller.solver().solve(REQUEST)).resolves.toEqual(BROWSER_RESULT);
    expect(browser.solve).toHaveBeenCalledTimes(1);
  });

  it('persists across controller recreation from the sealed store and falls back on invalid or unavailable stored values', async () => {
    const store = memoryStore({ [CLEARANCE_HELPER_STORAGE_KEY]: 'https://helper.example/base' });
    const helperFactory = vi.fn<(url: string) => ProviderClearanceSolver>((url) => {
      expect(url).toBe('https://helper.example/base');
      return solverReturning(HELPER_RESULT);
    });
    const browser = solverReturning(BROWSER_RESULT);
    const restored = createProviderClearanceSettings({
      browserSolver: browser,
      store,
      createHelperSolver: helperFactory,
    });
    await restored.initialize();
    expect(restored.helperConfigured()).toBe(true);
    await expect(restored.solver().solve(REQUEST)).resolves.toEqual(HELPER_RESULT);
    expect(helperFactory).toHaveBeenCalledWith('https://helper.example/base');

    const invalidController = createProviderClearanceSettings({
      browserSolver: browser,
      store: memoryStore({ [CLEARANCE_HELPER_STORAGE_KEY]: 'http://helper.example' }),
      createHelperSolver: helperFactory,
    });
    await invalidController.initialize();
    expect(invalidController.helperConfigured()).toBe(false);
    await expect(invalidController.solver().solve(REQUEST)).resolves.toEqual(BROWSER_RESULT);

    const unavailableStore: ClearanceHelperStore = {
      get: async () =>
        err(createAppError({ code: 'platform.unavailable', message: 'no keychain' })),
      set: async () => ok(undefined),
      delete: async () => ok(undefined),
    };
    const fallback = createProviderClearanceSettings({
      browserSolver: browser,
      store: unavailableStore,
      createHelperSolver: helperFactory,
    });
    await expect(fallback.initialize()).resolves.toBeUndefined();
    expect(fallback.helperConfigured()).toBe(false);
  });
});

describe('registerClearanceHelperIpc', () => {
  function setup(controller: ProviderClearanceSettingsController, trusted = true) {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    registerClearanceHelperIpc({
      ipcMain: {
        handle: (channel, handler) => {
          handlers.set(channel, handler as never);
        },
      } as never,
      isTrustedFrame: (() => trusted) as never,
      controller,
    });
    return handlers.get(PLATFORM_IPC.CLEARANCE_HELPER_SET)!;
  }

  it('requires a trusted frame, validates the payload, and never leaks helper URLs in errors', async () => {
    const apply = vi.fn<(settings: unknown) => Promise<AppResult<void>>>(async (settings) => {
      if (
        typeof settings === 'object' &&
        settings !== null &&
        (settings as { clearanceHelperUrl?: unknown }).clearanceHelperUrl ===
          'https://helper.example'
      ) {
        return ok(undefined);
      }
      return err(
        createAppError({ code: 'platform.invalid-url', message: 'invalid helper setting' }),
      );
    });
    const controller: ProviderClearanceSettingsController = {
      initialize: vi.fn<() => Promise<void>>(async () => undefined),
      apply,
      solver: () => solverReturning(BROWSER_RESULT),
      helperConfigured: () => false,
    };

    const untrusted = setup(controller, false);
    const denied = (await untrusted(
      { senderFrame: {} },
      { clearanceHelperUrl: 'https://helper.example' },
    )) as {
      ok: boolean;
    };
    expect(denied.ok).toBe(false);
    expect(apply).not.toHaveBeenCalled();

    const trusted = setup(controller);
    const malformed = (await trusted(
      { senderFrame: {} },
      { clearanceHelperUrl: 'http://192.168.1.9:8191', extra: 'secret' },
    )) as { ok: boolean; error?: { message?: string } };
    expect(malformed.ok).toBe(false);
    expect(JSON.stringify(malformed)).not.toContain('192.168.1.9');
    expect(apply).not.toHaveBeenCalled();

    const valid = (await trusted(
      { senderFrame: {} },
      { clearanceHelperUrl: 'https://helper.example' },
    )) as { ok: boolean };
    expect(valid.ok).toBe(true);
    expect(apply).toHaveBeenCalledWith({ clearanceHelperUrl: 'https://helper.example' });
  });
});
