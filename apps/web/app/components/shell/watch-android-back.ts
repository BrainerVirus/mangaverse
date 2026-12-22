interface CloseWatcherLike extends EventTarget {
  destroy: () => void;
}

/**
 * Hands Android's next Back to `onBack`; the returned function stops watching.
 *
 * Android's Back closes the newest `CloseWatcher` and only reaches the history when there is none.
 * A watcher fires once, so a layer inside a sheet takes its own on top of the sheet's: its Back
 * leaves the sheet's watcher live for the next one. Android only, as in the UI SDK: elsewhere a
 * watcher answers Escape, which the sheet already handles.
 */
export function watchAndroidBack(onBack: () => void): () => void {
  const { CloseWatcher: Watcher } = globalThis as {
    CloseWatcher?: new () => CloseWatcherLike;
  };
  if (Watcher === undefined || !navigator.userAgent.includes('Android')) return () => {};
  const watcher = new Watcher();
  watcher.addEventListener('close', onBack);
  return () => watcher.destroy();
}
