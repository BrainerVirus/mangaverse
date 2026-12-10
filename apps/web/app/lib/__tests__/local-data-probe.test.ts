import { afterEach, describe, expect, it, vi } from 'vitest';

/** Fresh module instance per load: the probe memoizes its single answer. */
async function loadProbe(): Promise<() => Promise<boolean>> {
  vi.resetModules();
  const module = await import('../local-data-probe.js');
  return module.localDataProbe;
}

afterEach(() => {
  delete (globalThis as { mangaverseDataHost?: unknown }).mangaverseDataHost;
  vi.resetModules();
});

describe('localDataProbe', () => {
  it('reports no local data when no snapshot exists and no native host is present', async () => {
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(false);
  });

  it('reports local data when the Electron native data host is present, even without a browser snapshot', async () => {
    // Electron keeps its SQLite file outside OPFS/IndexedDB, so the snapshot
    // checks alone always read "fresh profile" there and the onboarding gate
    // would redirect onboarded desktop users into setup. Unknown is not
    // fresh: the database itself decides once it opens.
    (globalThis as { mangaverseDataHost?: unknown }).mangaverseDataHost = {
      connect: async () => ({ ok: true }),
    };
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(true);
  });
});
