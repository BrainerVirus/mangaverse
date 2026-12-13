import { useSyncExternalStore } from 'react';
import { detectApplePlatform } from '../lib/keyboard-shortcut.js';

const noSubscription = (): (() => void) => () => {};
const readClient = (): boolean => detectApplePlatform(globalThis.navigator);
// The server cannot know the platform: it renders the Windows/Linux label, and React swaps in
// the client's answer right after hydration without reporting a mismatch.
const readServer = (): boolean => false;

/** Whether `mod` means Command (Apple platforms) rather than Control. */
export function useApplePlatform(): boolean {
  return useSyncExternalStore(noSubscription, readClient, readServer);
}
