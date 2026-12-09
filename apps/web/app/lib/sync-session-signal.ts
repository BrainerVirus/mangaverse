/**
 * A tiny signal between the sync account actions and the scheduler (FU4/#506).
 *
 * The scheduler owns a timer; signing out or switching accounts must stop it rather than
 * leave a timer running against a session that no longer exists. The action layer knows
 * when the session changed, the scheduler knows how to stop, and this module is the seam
 * so neither imports the other (which would close a cycle through `features/sync`).
 *
 * The signal also crosses tabs: the session lives beside the database in the data host,
 * so a sign-out in one tab must pause the others instead of letting their periodic pass
 * discover it one interval later. `BroadcastChannel` is the carrier where it exists; a
 * tab without it still reacts to its own actions.
 */

interface SyncSessionSignal {
  readonly signedIn: boolean;
}

type SyncSessionListener = (signal: SyncSessionSignal) => void;

const CHANNEL_NAME = 'mangaverse.sync-session';

const listeners = new Set<SyncSessionListener>();
let channel: BroadcastChannel | null | undefined;

function emit(signedIn: boolean): void {
  for (const listener of [...listeners]) listener({ signedIn });
}

/** Opens the cross-tab channel on first use; `null` outside a browser. */
function channelFor(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel =
    typeof window !== 'undefined' && typeof BroadcastChannel === 'function'
      ? new BroadcastChannel(CHANNEL_NAME)
      : null;
  if (channel !== null) {
    channel.onmessage = (event: MessageEvent) => {
      const data: unknown = event.data;
      if (data === null || typeof data !== 'object') return;
      const signedIn = Reflect.get(data, 'signedIn');
      if (typeof signedIn === 'boolean') emit(signedIn);
    };
  }
  return channel;
}

/** Subscribes to session changes (this tab and another tab's broadcast). */
export function subscribeSyncSessionChanged(listener: SyncSessionListener): () => void {
  listeners.add(listener);
  channelFor();
  return () => {
    listeners.delete(listener);
  };
}

/** Announces a completed sign-in or a sign-out/account removal. */
export function notifySyncSessionChanged(signedIn: boolean): void {
  emit(signedIn);
  channelFor()?.postMessage({ signedIn });
}
