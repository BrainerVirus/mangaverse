import { afterEach, describe, expect, it, vi } from 'vitest';

/** Fresh module instance per load: the probe memoizes its single answer. */
async function loadProbe(): Promise<() => Promise<boolean>> {
  vi.resetModules();
  const module = await import('../local-data-probe.js');
  return module.localDataProbe;
}

afterEach(() => {
  delete (globalThis as { mangaverseDataHost?: unknown }).mangaverseDataHost;
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** navigator.storage whose OPFS root holds exactly `present` snapshot files. */
function stubOpfs(present: readonly string[]) {
  const getFileHandle = vi.fn<(name: string) => Promise<unknown>>(async (name: string) => {
    if (!present.includes(name)) throw new DOMException('missing', 'NotFoundError');
    return { name };
  });
  const getDirectory = vi.fn<() => Promise<unknown>>(async () => ({ getFileHandle }));
  vi.stubGlobal('navigator', { storage: { getDirectory } });
  return { getDirectory, getFileHandle };
}

function stubIndexedDbDatabases(databases: () => Promise<{ name?: string }[]>) {
  vi.stubGlobal('indexedDB', { databases });
}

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

  it('reports local data when only the second OPFS snapshot slot exists', async () => {
    stubOpfs(['mangaverse.sqlite.1']);
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(true);
  });

  it('reports local data from the IndexedDB listing when OPFS has no snapshot', async () => {
    stubOpfs([]);
    stubIndexedDbDatabases(async () => [{ name: 'unrelated' }, { name: 'mangaverse-local-db' }]);
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(true);
  });

  it('reports no local data when OPFS is empty and IndexedDB holds only other databases', async () => {
    stubOpfs([]);
    stubIndexedDbDatabases(async () => [{ name: 'unrelated' }, {}]);
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(false);
  });

  it('falls through to IndexedDB when the OPFS directory cannot be read', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn<() => Promise<unknown>>(async () => {
          throw new Error('opfs unavailable');
        }),
      },
    });
    stubIndexedDbDatabases(async () => [{ name: 'mangaverse-local-db' }]);
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(true);
  });

  it('reports no local data when the IndexedDB listing itself fails', async () => {
    stubOpfs([]);
    stubIndexedDbDatabases(async () => {
      throw new Error('listing unavailable');
    });
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(false);
  });

  it('reports no local data outside a window, even with a native host present', async () => {
    (globalThis as { mangaverseDataHost?: unknown }).mangaverseDataHost = {
      connect: async () => ({ ok: true }),
    };
    vi.stubGlobal('window', undefined);
    const probe = await loadProbe();

    await expect(probe()).resolves.toBe(false);
  });

  it('memoizes: repeated calls share one probe and one storage read', async () => {
    const { getDirectory } = stubOpfs(['mangaverse.sqlite.0']);
    const probe = await loadProbe();

    const first = probe();
    const second = probe();
    expect(second).toBe(first);
    await expect(first).resolves.toBe(true);
    await expect(probe()).resolves.toBe(true);
    expect(getDirectory).toHaveBeenCalledTimes(1);
  });
});
