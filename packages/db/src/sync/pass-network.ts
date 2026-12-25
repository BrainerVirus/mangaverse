/** How a sync pass uses the network: off the database queue, with a deadline, when welcome. */
import type { AppDrizzleDb } from '../adapter.js';
import type { OffQueue } from '../host/serial-queue.js';
import type { SyncServiceConfig } from './gateway-access.js';

/** For one request, its answer included. A window gives up on its data host after 30 s. */
const REQUEST_TIMEOUT_MS = 20_000;
/** A longer `Retry-After` is not believed: sync would look broken until the app restarts. */
const MAX_RETRY_AFTER_MS = 60 * 60_000;

/** Rejects once the deadline passes, whether or not `run` heeds the signal. */
export function withDeadline<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const late = new Promise<never>((_resolve, reject) => {
    const giveUp = () => reject(new Error('The account service took too long.'));
    if (signal.aborted) giveUp();
    else signal.addEventListener('abort', giveUp, { once: true });
  });
  return Promise.race([late, run(signal)]);
}

/**
 * When each database may ask again, after a server said to wait. Kept beside the database, not
 * in a window, so every tab and every trigger respects it.
 */
const pausedUntil = new WeakMap<AppDrizzleDb, number>();

/** How much longer the server asked to be left alone, or `undefined` when it did not. */
export function retryAfterMs(db: AppDrizzleDb): number | undefined {
  const left = (pausedUntil.get(db) ?? 0) - Date.now();
  return left > 0 ? left : undefined;
}

function readRetryAfter(response: Response): number | undefined {
  if (response.status !== 429 && response.status !== 503) return undefined;
  const value = response.headers.get('Retry-After')?.trim() ?? '';
  // Seconds or an HTTP date.
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : undefined;
}

const NO_BODY: ReadonlySet<number> = new Set([204, 205, 304]);

/** The service with a `fetch` for one pass; the answer is read to its end off the queue. */
export function passNetwork(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  offQueue: OffQueue,
): SyncServiceConfig {
  const request = service.fetchImpl ?? fetch;
  return {
    ...service,
    fetchImpl: (url, init) =>
      offQueue(() =>
        withDeadline(async (signal) => {
          const response = await request(url, { ...init, signal });
          const pause = readRetryAfter(response);
          if (pause !== undefined) pausedUntil.set(db, Date.now() + pause);
          const body = NO_BODY.has(response.status) ? null : await response.arrayBuffer();
          const { status, statusText, headers } = response;
          return new Response(body, { status, statusText, headers });
        }),
      ),
  };
}
