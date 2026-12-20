/**
 * Whether a sync pass has settled since this page loaded (or since the sign-in action's
 * pass), so the onboarding gate can wait for the remote completion pull before routing a
 * signed-in visitor into setup. Bounded by `waitForSyncPassSettled`'s timeout: sync is an
 * optional background copy, never a reason to block local use forever.
 */
type Listener = () => void;

const DEFAULT_WAIT_MS = 5_000;

let settledAt = 0;
const listeners = new Set<Listener>();

export function hasSyncPassSettled(): boolean {
  return settledAt > 0;
}

export function reportSyncPassSettled(at = Date.now()): void {
  settledAt = Math.max(settledAt, at);
  for (const listener of [...listeners]) listener();
}

export function subscribeSyncPassSettled(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Resolves once a sync pass has settled, or after the bounded wait when it cannot. */
export function waitForSyncPassSettled(timeoutMs = DEFAULT_WAIT_MS): Promise<void> {
  if (settledAt > 0) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const unsubscribe = subscribeSyncPassSettled(finish);
    const timer = setTimeout(finish, timeoutMs);
  });
}
