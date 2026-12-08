import { useSyncExternalStore } from 'react';

/**
 * The one provider-failure Details view. It opens only from a toast's Details
 * action, never automatically, and carries only classified copy and the
 * redacted summary.
 */
export interface ProviderFailureDetails {
  readonly providerName: string;
  /** The classified cause copy. */
  readonly message: string;
  /** The redacted one-liner a Copy control writes. */
  readonly details: string;
}

let current: ProviderFailureDetails | null = null;
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) listener();
}

export function openProviderFailureDetails(next: ProviderFailureDetails): void {
  current = next;
  publish();
}

export function closeProviderFailureDetails(): void {
  if (current === null) return;
  current = null;
  publish();
}

export function getProviderFailureDetailsSnapshot(): ProviderFailureDetails | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useProviderFailureDetails(): ProviderFailureDetails | null {
  return useSyncExternalStore(subscribe, getProviderFailureDetailsSnapshot, () => null);
}
