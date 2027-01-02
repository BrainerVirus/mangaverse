const FIRST_SYNC_PREFIX = 'mangaverse.first-sync-done.';
const SYNC_PROMPT_PREFIX = 'mangaverse.sync-prompt-seen.';

/**
 * Browser-local record of whether an account completed its first blocking sync on this device,
 * and whether the one-time sync configuration prompt has already been shown. Reads and writes
 * are wrapped in promises so restricted storage environments degrade quietly without throwing.
 */
export function readFirstSyncCompleted(accountId: string): Promise<boolean> {
  return Promise.resolve()
    .then(() => globalThis.localStorage?.getItem(`${FIRST_SYNC_PREFIX}${accountId}`) === '1')
    .catch(() => false);
}

export function writeFirstSyncCompleted(accountId: string): Promise<void> {
  return Promise.resolve()
    .then(() => {
      globalThis.localStorage?.setItem(`${FIRST_SYNC_PREFIX}${accountId}`, '1');
    })
    .catch(() => undefined);
}

export function readSyncPromptSeen(scope: string): Promise<boolean> {
  return Promise.resolve()
    .then(() => globalThis.localStorage?.getItem(`${SYNC_PROMPT_PREFIX}${scope}`) === '1')
    .catch(() => false);
}

export function writeSyncPromptSeen(scope: string): Promise<void> {
  return Promise.resolve()
    .then(() => {
      globalThis.localStorage?.setItem(`${SYNC_PROMPT_PREFIX}${scope}`, '1');
    })
    .catch(() => undefined);
}
