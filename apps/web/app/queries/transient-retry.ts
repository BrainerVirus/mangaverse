import { describeProviderFailure, type ProviderFailure } from '../lib/provider-failure.js';

/** Silent retries inside one load, while the placeholder is still on screen. */
const MAX_RETRIES = 2;
const RETRY_BASE_MS = 1_000;
/** A longer wait than this leaves the load and is picked up by the slower recovery below. */
const MAX_RETRY_WAIT_MS = 10_000;
const RECOVERY_BASE_MS = 15_000;
const RECOVERY_MAX_MS = 120_000;
/** Failed loads after which only Retry, or the next visit, asks again. */
const MAX_FAILED_LOADS = 5;

/** Causes that usually clear on their own; DNS, TLS and blocked networks need the user. */
const TRANSIENT_CAUSES: ReadonlySet<string> = new Set(['timeout', 'reset', 'server']);

/** A failure worth waiting out quietly rather than showing as an error. */
export function isTransientFailure(
  failure: Pick<ProviderFailure, 'kind' | 'networkCause'>,
): boolean {
  if (failure.kind === 'rate-limited') return true;
  return (
    failure.kind === 'provider-unavailable' &&
    failure.networkCause !== undefined &&
    TRANSIENT_CAUSES.has(failure.networkCause)
  );
}

export function retryTransient(failureCount: number, error: Error): boolean {
  if (failureCount >= MAX_RETRIES) return false;
  const failure = describeProviderFailure(error);
  return isTransientFailure(failure) && (failure.retryAfterMs ?? 0) <= MAX_RETRY_WAIT_MS;
}

/** Never before the server's horizon; the jitter keeps sibling sections from returning together. */
export function transientRetryDelay(failureIndex: number, error: Error): number {
  const wait = Math.max(
    describeProviderFailure(error).retryAfterMs ?? 0,
    RETRY_BASE_MS * 3 ** failureIndex,
  );
  return wait + Math.random() * 500;
}

/** Quiet, bounded reloads of a query that has nothing to show after a transient failure. */
export function transientRecoveryInterval(query: {
  readonly state: {
    readonly status: string;
    readonly data: unknown;
    readonly error: unknown;
    readonly errorUpdateCount: number;
  };
}): number | false {
  const { status, data, error, errorUpdateCount } = query.state;
  if (status !== 'error' || data !== undefined || errorUpdateCount >= MAX_FAILED_LOADS) {
    return false;
  }
  const failure = describeProviderFailure(error);
  if (!isTransientFailure(failure)) return false;
  const backoff = Math.min(RECOVERY_MAX_MS, RECOVERY_BASE_MS * 2 ** (errorUpdateCount - 1));
  return Math.max(backoff, (failure.retryAfterMs ?? 0) + 1_000);
}

/**
 * Re-checks an empty query that stopped on a transient failure as soon as the
 * connection or window comes back, even when `staleTime` is `Infinity`.
 */
export function transientRecoveryOnResume(query: {
  readonly state: {
    readonly status: string;
    readonly data: unknown;
    readonly error: unknown;
  };
}): 'always' | false {
  const { status, data, error } = query.state;
  if (status !== 'error' || data !== undefined) return false;
  return isTransientFailure(describeProviderFailure(error)) ? 'always' : false;
}
