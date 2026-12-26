/**
 * Which source Discover opens first, and whether the one-time picker has already
 * been offered once two or more sources exist. Stored locally in `app_settings`:
 * an unmarked key stays on this device and is never synced.
 */
import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSetting, upsertAppSetting } from '@/data/settings-repository';

const DISCOVER_HOME_SOURCE_KEY = 'discover.homeSource';

export interface DiscoverHomeSourcePrefs {
  readonly homeProviderId: string | null;
  readonly promptSeen: boolean;
}

export const DEFAULT_DISCOVER_HOME_SOURCE_PREFS: DiscoverHomeSourcePrefs = {
  homeProviderId: null,
  promptSeen: false,
};

function parsePrefs(raw: unknown): DiscoverHomeSourcePrefs {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return DEFAULT_DISCOVER_HOME_SOURCE_PREFS;
  }
  const record = raw as Record<string, unknown>;
  return {
    homeProviderId:
      typeof record.homeProviderId === 'string' && record.homeProviderId.length > 0
        ? record.homeProviderId
        : null,
    promptSeen: record.promptSeen === true,
  };
}

export async function loadDiscoverHomeSourcePrefs(
  db: LocalDataHandle,
): Promise<DiscoverHomeSourcePrefs> {
  return parsePrefs(await getAppSetting(db, DISCOVER_HOME_SOURCE_KEY));
}

export async function saveDiscoverHomeSource(
  db: LocalDataHandle,
  homeProviderId: string,
): Promise<DiscoverHomeSourcePrefs> {
  const next: DiscoverHomeSourcePrefs = {
    homeProviderId,
    promptSeen: true,
  };
  await upsertAppSetting(db, DISCOVER_HOME_SOURCE_KEY, next);
  return next;
}

export async function dismissDiscoverHomeSourcePrompt(
  db: LocalDataHandle,
  currentHomeProviderId: string | null,
): Promise<DiscoverHomeSourcePrefs> {
  const current = await loadDiscoverHomeSourcePrefs(db);
  const next: DiscoverHomeSourcePrefs = {
    homeProviderId: current.homeProviderId ?? currentHomeProviderId,
    promptSeen: true,
  };
  await upsertAppSetting(db, DISCOVER_HOME_SOURCE_KEY, next);
  return next;
}

/**
 * Picks the home source among the enabled Discover providers: the saved choice
 * when still installed and enabled, otherwise the first provider.
 */
export function resolveHomeProviderId(
  providers: readonly { readonly providerId: string }[],
  savedHomeProviderId: string | null | undefined,
): string | null {
  if (providers.length === 0) return null;
  if (
    savedHomeProviderId != null &&
    providers.some((provider) => provider.providerId === savedHomeProviderId)
  ) {
    return savedHomeProviderId;
  }
  return providers[0]?.providerId ?? null;
}
