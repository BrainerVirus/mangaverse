/**
 * Sync configuration (#227). Public build-time values only: the Supabase project URL and
 * the anon (publishable) key. RLS is the boundary, never the key. When either value is
 * absent the app keeps working offline and the Sync section says sync is not configured.
 */
export interface SyncConfig {
  /** Project base URL, e.g. `https://<ref>.supabase.co`. No trailing slash. */
  readonly url: string;
  readonly anonKey: string;
  /** Injectable for tests; the app uses the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Injectable clock for tests. */
  readonly now?: () => number;
}

export interface SyncConfigEnv {
  readonly SUPABASE_URL?: string | undefined;
  readonly SUPABASE_ANON_KEY?: string | undefined;
}

const HTTP_URL = /^https?:\/\/[^\s/]+(\/[^\s]*)?$/i;

/**
 * Builds the config from an env map, or `null` when either value is missing or the URL is
 * not http(s). Kept pure so the absence path is unit-testable without a build.
 */
export function resolveSyncConfig(env: SyncConfigEnv): SyncConfig | null {
  const url = env.SUPABASE_URL?.trim() ?? '';
  const anonKey = env.SUPABASE_ANON_KEY?.trim() ?? '';
  if (url.length === 0 || anonKey.length === 0) return null;
  if (!HTTP_URL.test(url)) return null;
  return { url: url.replace(/\/+$/, ''), anonKey };
}

/** The config this build was compiled with; `null` means sync is not configured. */
export function readSyncConfig(): SyncConfig | null {
  return resolveSyncConfig(import.meta.env as SyncConfigEnv);
}
