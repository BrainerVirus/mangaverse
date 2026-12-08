import { useSyncExternalStore } from 'react';

import type { NetworkCause } from '@app/shared';

/**
 * A provider the app last saw fail with a classified network cause. Copy comes
 * from the classifier, so a URL, token or provider text never reaches it.
 */
export interface ProviderUnreachable {
  readonly providerId: string;
  readonly cause: NetworkCause;
  /** The classified user copy, e.g. "Can't reach the source…". */
  readonly message: string;
  /** The redacted one-liner a Copy details control writes. */
  readonly details: string;
}

/** What a failure is allowed to carry into the store; never raw provider text. */
type ProviderFailureSignal = ProviderUnreachable;

const EMPTY: ReadonlyMap<string, ProviderUnreachable> = new Map();
const failures = new Map<string, ProviderUnreachable>();
const listeners = new Set<() => void>();
/** Replaced on every change so `useSyncExternalStore` sees a new snapshot. */
let snapshot: ReadonlyMap<string, ProviderUnreachable> = EMPTY;

function publish(): void {
  snapshot = new Map(failures);
  for (const listener of listeners) listener();
}

export function markProviderUnreachable(signal: ProviderFailureSignal): void {
  const previous = failures.get(signal.providerId);
  if (
    previous !== undefined &&
    previous.cause === signal.cause &&
    previous.message === signal.message &&
    previous.details === signal.details
  ) {
    return;
  }
  failures.set(signal.providerId, signal);
  publish();
}

/** A later successful call to the provider clears its badge. */
export function markProviderReachable(providerId: string): void {
  if (failures.delete(providerId)) publish();
}

export function getProviderUnreachable(providerId: string): ProviderUnreachable | undefined {
  return failures.get(providerId);
}

function getProviderUnreachableSnapshot(): ReadonlyMap<string, ProviderUnreachable> {
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useProviderUnreachableMap(): ReadonlyMap<string, ProviderUnreachable> {
  return useSyncExternalStore(subscribe, getProviderUnreachableSnapshot, () => EMPTY);
}

export function useProviderUnreachable(
  providerId: string | undefined,
): ProviderUnreachable | undefined {
  const map = useProviderUnreachableMap();
  return providerId === undefined ? undefined : map.get(providerId);
}

/** Test seam: clears every marked provider. */
export function resetProviderReachability(): void {
  if (failures.size === 0) return;
  failures.clear();
  publish();
}

/** One background toast per provider per window, not one per failed title. */
export const PROVIDER_FAILURE_TOAST_WINDOW_MS = 3 * 60 * 1000;
const lastToastedAt = new Map<string, number>();

/**
 * Returns true when the provider may toast at `now`, and records the moment.
 * The inline state is never throttled; only this background notification is.
 */
export function shouldToastProviderFailure(providerId: string, now: number = Date.now()): boolean {
  const previous = lastToastedAt.get(providerId);
  if (previous !== undefined && now - previous < PROVIDER_FAILURE_TOAST_WINDOW_MS) return false;
  lastToastedAt.set(providerId, now);
  return true;
}

/** Test seam: forgets every toast's window. */
export function resetProviderFailureToastThrottle(): void {
  lastToastedAt.clear();
}
