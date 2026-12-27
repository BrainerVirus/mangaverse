/**
 * PostgREST transport for the client sync engine (#226/#459). It speaks only the three
 * merged RPCs and the RLS-scoped `sync.accounts` read, over an injected `fetch` and the
 * caller's access token. The same implementation runs in the web renderer and inside the
 * Electron data host; only the process holding the token differs.
 */
import type { SyncPushResult, SyncRpc } from '@app/shared';
import type { SyncPushOutcome, SyncTransport } from './types.js';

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
  /** The SQLSTATE or PostgREST code, when the answer had one. Never any other server text. */
  readonly code: string | undefined;

  constructor(path: string, status: number, detail: string, code?: string) {
    super(`sync request ${path} failed (${status}): ${detail}`);
    this.name = 'SyncRequestError';
    this.status = status;
    this.code = code;
  }
}

class SyncGenerationMismatch extends SyncRequestError {
  constructor(
    path: string,
    status: number,
    detail: string,
    readonly generation: number,
  ) {
    super(path, status, detail, 'SG001');
  }
}

/**
 * `sync.push` refused the whole batch for exceeding the aggregate 8 MiB cap (SQLSTATE
 * SG002). It is not a generation mismatch: the session stays signed in, no outbox row is
 * acknowledged, and there is no retry — the pass fails and the caller backs off quietly.
 */
export class SyncPushTooLargeError extends SyncRequestError {
  constructor(path: string, status: number, detail: string) {
    super(path, status, detail, 'SG002');
    this.name = 'SyncPushTooLargeError';
  }
}

/**
 * The account moved to the encrypted store, so legacy readable RPCs (`pull`/`push`)
 * refuse this client with SQLSTATE SG006.
 */
export class SyncUpdateNeededError extends SyncRequestError {
  constructor(path: string, status: number, detail: string) {
    super(path, status, detail, 'SG006');
    this.name = 'SyncUpdateNeededError';
  }
}

/**
 * The account reached its encrypted cloud storage limit (SQLSTATE SG009, #879).
 * Local reading and saving are unaffected; the session stays signed in, no outbox row
 * is acknowledged, and deletions or smaller replacements are still accepted.
 */
export class SyncStorageFullError extends SyncRequestError {
  readonly limitBytes: number | undefined;

  constructor(path: string, status: number, detail: string, limitBytes?: number) {
    super(path, status, detail, 'SG009');
    this.name = 'SyncStorageFullError';
    this.limitBytes = limitBytes;
  }
}

interface ErrorBody {
  readonly code: string;
  readonly details?: unknown;
}

async function readError(response: Response): Promise<ErrorBody | undefined> {
  // PostgREST exposes SQLSTATE as `code` and DETAIL as `details`.
  const error: unknown = await response.json().catch(() => null);
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    typeof error.code !== 'string' ||
    !/^[A-Z0-9]{5,8}$/.test(error.code)
  ) {
    return undefined;
  }
  return {
    code: error.code,
    ...('details' in error ? { details: error.details } : {}),
  };
}

function parseDetailInteger(error: ErrorBody | undefined): number | undefined {
  if (typeof error?.details !== 'string' || !/^\d+$/.test(error.details)) {
    return undefined;
  }
  const value = Number(error.details);
  return Number.isSafeInteger(value) ? value : undefined;
}

function pushGenerationMismatch(error: ErrorBody | undefined): number | undefined {
  return error?.code === 'SG001' ? parseDetailInteger(error) : undefined;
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
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    method,
    headers: makeHeaders(config, 'sync'),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const refusal = await readError(response);
    if (refusal?.code === 'SG002') {
      throw new SyncPushTooLargeError(path, response.status, 'Push exceeds 8 MiB.');
    }
    if (refusal?.code === 'SG006') {
      throw new SyncUpdateNeededError(
        path,
        response.status,
        'Update needed: this account is encrypted.',
      );
    }
    if (refusal?.code === 'SG009') {
      throw new SyncStorageFullError(
        path,
        response.status,
        'Account cloud storage is full.',
        parseDetailInteger(refusal),
      );
    }
    const generation = pushGenerationMismatch(refusal);
    const detail = 'Request refused.';
    if (generation !== undefined) {
      throw new SyncGenerationMismatch(path, response.status, detail, generation);
    }
    throw new SyncRequestError(path, response.status, detail, refusal?.code);
  }
  const text = await response.text();
  return (text.length === 0 ? null : JSON.parse(text)) as T;
}

/** Calls one function of the `sync` schema. */
export type CallSync = <Name extends keyof SyncRpc>(
  name: Name,
  args: SyncRpc[Name]['args'],
) => Promise<SyncRpc[Name]['returns']>;

export function createSyncCaller(config: SupabaseSyncConfig): CallSync {
  return (name, args) => request(config, 'POST', `/rpc/${String(name)}`, args);
}

/** Tells a refused generation, which stops the pass, from every other failed push. */
export function pushOutcome(pushed: Promise<SyncPushResult>): Promise<SyncPushOutcome> {
  return pushed.then(
    (result) => ({ kind: 'merged', result }),
    (error: unknown) => {
      if (error instanceof SyncGenerationMismatch) {
        return { kind: 'generation-mismatch', generation: error.generation };
      }
      throw error;
    },
  );
}

export async function readGeneration(config: SupabaseSyncConfig): Promise<number> {
  const path = '/accounts?select=generation';
  const rows = await request<{ generation: number }[]>(config, 'GET', path, undefined);
  const account = rows[0];
  if (account === undefined) {
    throw new SyncRequestError(path, 403, 'sync account unavailable');
  }
  return account.generation;
}

/**
 * The readable store: the server can read what this sends. Only for an account that has not
 * moved to the encrypted store (`sealed/sealed-transport.ts`) yet.
 */
export function createSupabaseSyncTransport(config: SupabaseSyncConfig): SyncTransport {
  const call = createSyncCaller(config);
  return {
    pull: ({ cursor, limit }) => call('pull', { p_cursor: cursor, p_limit: limit }),
    push: ({ records, generation }) =>
      pushOutcome(call('push', { p_records: records, p_generation: generation })),
    deleteMyData: () => call('delete_my_data', {}),
    readGeneration: () => readGeneration(config),
  };
}
