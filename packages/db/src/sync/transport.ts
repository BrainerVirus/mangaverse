/**
 * PostgREST transport for the client sync engine (#226/#459). It speaks only the three
 * merged RPCs and the RLS-scoped `sync.accounts` read, over an injected `fetch` and the
 * caller's access token. The same implementation runs in the web renderer and inside the
 * Electron data host; only the process holding the token differs.
 */
import type { SyncDeleteResult, SyncPullResult, SyncPushInput, SyncPushResult } from '@app/shared';
import type { SyncTransport } from './types.js';

export interface SupabaseSyncConfig {
  /** PostgREST base URL, e.g. `https://<ref>.supabase.co/rest/v1`. */
  readonly restUrl: string;
  readonly anonKey: string;
  readonly accessToken: string;
  /** Injectable for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
}

/** A failed PostgREST call, with the status the session layer needs to sign out on a 401. */
export class SyncRequestError extends Error {
  readonly status: number;

  constructor(path: string, status: number, detail: string) {
    super(`sync request ${path} failed (${status}): ${detail}`);
    this.name = 'SyncRequestError';
    this.status = status;
  }
}

function makeHeaders(config: SupabaseSyncConfig, profile: string): HeadersInit {
  return {
    apikey: config.anonKey,
    Authorization: `Bearer ${config.accessToken}`,
    'Content-Type': 'application/json',
    'Accept-Profile': profile,
    'Content-Profile': profile,
  };
}

async function request<T>(
  config: SupabaseSyncConfig,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
): Promise<T> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const response = await fetchImpl(`${config.restUrl}${path}`, {
    method,
    headers: makeHeaders(config, 'sync'),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new SyncRequestError(path, response.status, text);
  }
  return (text.length === 0 ? null : JSON.parse(text)) as T;
}

/** Builds the `SyncTransport` the engine expects, over PostgREST RPCs only. */
export function createSupabaseSyncTransport(config: SupabaseSyncConfig): SyncTransport {
  return {
    pull: ({ cursor, limit }) =>
      request<SyncPullResult>(config, 'POST', '/rpc/pull', {
        p_cursor: cursor,
        p_limit: limit,
      }),
    push: (records: SyncPushInput) =>
      request<SyncPushResult>(config, 'POST', '/rpc/push', { p_records: records }),
    deleteMyData: () => request<SyncDeleteResult>(config, 'POST', '/rpc/delete_my_data', {}),
    async readGeneration() {
      const rows = await request<{ generation: number }[]>(
        config,
        'GET',
        '/accounts?select=generation',
        undefined,
      );
      return rows[0]?.generation ?? 0;
    },
  };
}
