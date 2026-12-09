/**
 * PostgREST transport for the client sync engine (#226/#459). It speaks only the three
 * merged RPCs and the RLS-scoped `sync.accounts` read, over an injected `fetch` and the
 * caller's access token. The same implementation runs in the web renderer and inside the
 * Electron data host; only the process holding the token differs.
 */
import type { SyncDeleteResult, SyncPullResult, SyncPushResult, SyncRpc } from '@app/shared';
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

class SyncGenerationMismatch extends SyncRequestError {
  constructor(
    path: string,
    status: number,
    detail: string,
    readonly generation: number,
  ) {
    super(path, status, detail);
  }
}

async function pushGenerationMismatch(response: Response): Promise<number | undefined> {
  // PostgREST exposes SQLSTATE as `code` and DETAIL as `details`.
  const error: unknown = await response.json().catch(() => null);
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    error.code !== 'SG001' ||
    !('details' in error) ||
    typeof error.details !== 'string' ||
    !/^\d+$/.test(error.details)
  ) {
    return undefined;
  }
  const generation = Number(error.details);
  return Number.isSafeInteger(generation) ? generation : undefined;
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
  if (!response.ok) {
    const generation =
      path === '/rpc/push' && response.status === 400
        ? await pushGenerationMismatch(response.clone())
        : undefined;
    const detail = await response.text();
    if (generation !== undefined) {
      throw new SyncGenerationMismatch(path, response.status, detail, generation);
    }
    throw new SyncRequestError(path, response.status, detail);
  }
  const text = await response.text();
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
    push({ records, generation }) {
      const args: SyncRpc['push']['args'] = { p_records: records, p_generation: generation };
      return request<SyncPushResult>(config, 'POST', '/rpc/push', args).then(
        (result) => ({ kind: 'merged', result }),
        (error: unknown) => {
          if (error instanceof SyncGenerationMismatch) {
            return { kind: 'generation-mismatch', generation: error.generation };
          }
          throw error;
        },
      );
    },
    deleteMyData: () => request<SyncDeleteResult>(config, 'POST', '/rpc/delete_my_data', {}),
    async readGeneration() {
      const path = '/accounts?select=generation';
      const rows = await request<{ generation: number }[]>(config, 'GET', path, undefined);
      const account = rows[0];
      if (account === undefined) {
        throw new SyncRequestError(path, 403, 'sync account unavailable');
      }
      return account.generation;
    },
  };
}
