import { err, type AppResult } from '@app/shared';
import { platformCancelled } from './errors.js';

/** The gateway's reviewed baseline for in-flight requests to one upstream host. */
const MAX_CONCURRENT_PER_HOST = 4;
/** A refusal that clears within this is waited out here; longer ones reach the caller. */
const MAX_HOLD_MS = 5_000;
const MAX_HOLDS_PER_REQUEST = 2;

interface HostLane {
  active: number;
  pausedUntil: number;
  readonly waiting: (() => void)[];
  timer: ReturnType<typeof setTimeout> | undefined;
}

export interface GatewayPacer {
  /** Runs one gateway API request in its upstream host's lane. */
  run<T>(
    targetUrl: string,
    send: () => Promise<AppResult<T>>,
    signal?: AbortSignal,
  ): Promise<AppResult<T>>;
}

function shortRefusalMs<T>(result: AppResult<T>): number | undefined {
  if (result.ok || result.error.details?.gatewayError !== 'rate_limited') return undefined;
  const wait = result.error.details.retryAfterMs;
  return typeof wait === 'number' && wait > 0 && wait <= MAX_HOLD_MS ? wait : undefined;
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function cancelledResult<T>(): AppResult<T> {
  return err(platformCancelled('The provider request was cancelled.'));
}

/**
 * Paces provider API requests to what the gateway accepts at once, and waits out a short
 * refusal with one shared pause per host. A page that opens with seven requests then loads a
 * little later instead of showing failures. Image bytes are paced by the cache's own scheduler.
 */
export function createGatewayPacer(): GatewayPacer {
  const lanes = new Map<string, HostLane>();

  const pump = (lane: HostLane): void => {
    const pause = lane.pausedUntil - Date.now();
    if (pause > 0) {
      lane.timer ??= setTimeout(() => {
        lane.timer = undefined;
        pump(lane);
      }, pause);
      return;
    }
    while (lane.active < MAX_CONCURRENT_PER_HOST) {
      const start = lane.waiting.shift();
      if (start === undefined) return;
      lane.active += 1;
      start();
    }
  };

  const acquireSlot = (lane: HostLane, signal: AbortSignal | undefined): Promise<boolean> => {
    if (signal?.aborted === true) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const start = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        resolve(true);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const index = lane.waiting.indexOf(start);
        if (index >= 0) lane.waiting.splice(index, 1);
        resolve(false);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      lane.waiting.push(start);
      pump(lane);
    });
  };

  return {
    async run(targetUrl, send, signal) {
      if (isAborted(signal)) return cancelledResult();
      const host = URL.parse(targetUrl)?.host ?? '';
      const lane = lanes.get(host) ?? {
        active: 0,
        pausedUntil: 0,
        waiting: [],
        timer: undefined,
      };
      lanes.set(host, lane);
      for (let holds = 0; ; holds += 1) {
        const acquired = await acquireSlot(lane, signal);
        if (!acquired) return cancelledResult();
        const attempt = async () => {
          const result = await send();
          const wait = shortRefusalMs(result);
          if (wait !== undefined) lane.pausedUntil = Math.max(lane.pausedUntil, Date.now() + wait);
          return { result, wait };
        };
        // A rejected send frees its slot too, or the requests queued behind it would never start.
        const { result, wait } = await attempt().finally(() => {
          lane.active -= 1;
          pump(lane);
        });
        if (isAborted(signal) || wait === undefined || holds >= MAX_HOLDS_PER_REQUEST) {
          return result;
        }
      }
    },
  };
}
