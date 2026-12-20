import { clearanceHelperSettingsSchema, err, ok, type AppResult } from '@app/shared';
import { platformInvalidUrl } from '@app/platform';

import { createClearanceHelperSolver } from './provider-clearance-helper.js';
import type { ProviderClearanceSolver } from './provider-clearance-window.js';

export const CLEARANCE_HELPER_STORAGE_KEY = 'provider.clearance-helper.url';

/** Minimal sealed store shape (matches `createSecureStorageModel`). */
export interface ClearanceHelperStore {
  get(key: string): Promise<AppResult<string | undefined>>;
  set(key: string, value: string): Promise<AppResult<void>>;
  delete(key: string): Promise<AppResult<void>>;
}

export interface ProviderClearanceSettingsController {
  /** Loads the last sealed helper URL (invalid/unavailable store falls back to browser). */
  initialize(): Promise<void>;
  /** Validates and applies the setting immediately, then persists it when a store exists. */
  apply(settings: unknown): Promise<AppResult<void>>;
  /** Stable delegating solver; helper is used only while explicitly configured. */
  solver(): ProviderClearanceSolver;
  helperConfigured(): boolean;
}

export interface ProviderClearanceSettingsOptions {
  readonly browserSolver: ProviderClearanceSolver;
  readonly store?: ClearanceHelperStore;
  readonly fetchImpl?: typeof fetch;
  readonly createHelperSolver?: (baseUrl: string) => ProviderClearanceSolver;
}

function delegate(active: () => ProviderClearanceSolver): ProviderClearanceSolver {
  return {
    solve(request) {
      return active().solve(request);
    },
  };
}

/**
 * Main-owned selection between the default embedded browser solver and an optional
 * user-configured desktop helper. A helper failure never falls back to the browser
 * within the same solve attempt; disabling/clearing the URL restores the browser
 * solver for subsequent requests. The persisted store is the sealed userData model.
 */
export function createProviderClearanceSettings(
  options: ProviderClearanceSettingsOptions,
): ProviderClearanceSettingsController {
  let active = options.browserSolver;
  let configured = false;
  const makeHelper =
    options.createHelperSolver ??
    ((baseUrl: string) =>
      createClearanceHelperSolver({
        baseUrl,
        ...(options.fetchImpl !== undefined
          ? { fetchImpl: options.fetchImpl }
          : { fetchImpl: globalThis.fetch.bind(globalThis) }),
      }));

  const select = (url: string): void => {
    if (url === '') {
      active = options.browserSolver;
      configured = false;
      return;
    }
    active = makeHelper(url);
    configured = true;
  };

  return {
    async initialize() {
      if (options.store === undefined) return;
      const stored = await options.store.get(CLEARANCE_HELPER_STORAGE_KEY).catch(() => undefined);
      if (stored?.ok !== true || typeof stored.value !== 'string' || stored.value === '') return;
      const parsed = clearanceHelperSettingsSchema.safeParse({ clearanceHelperUrl: stored.value });
      if (!parsed.success || parsed.data.clearanceHelperUrl === '') return;
      select(parsed.data.clearanceHelperUrl);
    },

    async apply(settings) {
      const parsed = clearanceHelperSettingsSchema.safeParse(settings);
      if (!parsed.success || typeof settings !== 'object' || settings === null) {
        return err(platformInvalidUrl('Clearance helper setting is invalid.'));
      }
      const url = parsed.data.clearanceHelperUrl;
      select(url);
      if (options.store === undefined) return ok(undefined);
      return url === ''
        ? options.store.delete(CLEARANCE_HELPER_STORAGE_KEY)
        : options.store.set(CLEARANCE_HELPER_STORAGE_KEY, url);
    },

    solver() {
      return delegate(() => active);
    },

    helperConfigured() {
      return configured;
    },
  };
}
