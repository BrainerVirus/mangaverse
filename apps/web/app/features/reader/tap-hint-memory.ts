import type { TapZoneHintMemory } from '@app/reader/react';

const KEY = 'mangaverse.reader.tap-hint';

/** The layouts explained since the page loaded: enough on its own where storage is blocked. */
let seen: Set<string> | undefined;

function storage(): Storage | undefined {
  // Reading `localStorage` throws where the browser blocks it; its descriptor does not.
  return typeof window === 'undefined' || !navigator.cookieEnabled
    ? undefined
    : window.localStorage;
}

function load(): Set<string> {
  seen ??= new Set((storage()?.getItem(KEY) ?? '').split(' ').filter((key) => key !== ''));
  return seen;
}

/** Remembers on this device which tap layouts the reader has drawn once. */
export const readerTapHintMemory: TapZoneHintMemory = {
  isSeen: (key) => load().has(key),
  markSeen: (key) => {
    const keys = load();
    if (keys.has(key)) return;
    keys.add(key);
    // A full store only means the hint may show again after a reload.
    void Promise.resolve()
      .then(() => storage()?.setItem(KEY, [...keys].join(' ')))
      .catch(() => undefined);
  },
};
