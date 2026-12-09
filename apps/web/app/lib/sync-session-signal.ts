/**
 * A tiny signal between the sync account actions and the scheduler (FU4/#506).
 *
 * The scheduler owns a timer; signing out or switching accounts must stop it rather than
 * leave a timer running against a session that no longer exists. The action layer knows
 * when the session changed, the scheduler knows how to stop, and this module is the seam
 * so neither imports the other (which would close a cycle through `features/sync`).
 */

export interface SyncSessionSignal {
  readonly signedIn: boolean;
}

export type SyncSessionListener = (signal: SyncSessionSignal) => void;

const listeners = new Set<SyncSessionListener>();

/** Subscribes to session changes; returns the unsubscribe. */
export function subscribeSyncSessionChanged(listener: SyncSessionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Announces a completed sign-in or a sign-out/account removal. */
export function notifySyncSessionChanged(signedIn: boolean): void {
  for (const listener of [...listeners]) listener({ signedIn });
}
