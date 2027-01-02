// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act, type ReactNode } from 'react';
import type { CoverCacheContextValue } from './CoverCacheProvider.js';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  resolveOutcome: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  requestMaintenance: vi.fn<(...args: unknown[]) => void>(),
}));

vi.mock('../cover-cache-store.js', () => ({
  resolveCoverObjectUrl: mocks.resolve,
  resolveCoverObjectUrlOutcome: mocks.resolveOutcome,
}));
vi.mock('../cache-maintenance.js', () => ({
  requestCacheMaintenance: mocks.requestMaintenance,
}));

import {
  clearCoverMemoryCache,
  COVER_MEMORY_CACHE_LIMIT,
  COVER_MEMORY_LOW_MEMORY_LIMIT,
  coverMemoryKey,
  evictCoverMemoryByPrefix,
  retainCoverMemoryUrl,
} from '../cover-memory-cache.js';
import { CoverCacheProvider } from './CoverCacheProvider.js';
import { useCoverObjectUrl } from './use-cover-object-url.js';

const GENERIC_COVER_FAILURE = { code: 'unknown', message: 'The cover could not be loaded.' };
mocks.resolveOutcome.mockImplementation(async (...args) => {
  const result = await mocks.resolve(...args);
  if (result === undefined) return { kind: 'failed', failure: GENERIC_COVER_FAILURE };
  if (typeof result === 'object' && result !== null && 'kind' in result) return result;
  return { kind: 'resolved', result };
});

function createAdapter() {
  const revoked: string[] = [];
  return {
    revoked,
    adapter: {
      blobStorage: {
        revokeObjectUrl: async (url: string) => {
          revoked.push(url);
          return { ok: true, value: undefined };
        },
      },
    } as unknown as CoverCacheContextValue['adapter'],
  };
}

function Probe({
  providerId = 'prov',
  mangaId = 'manga',
  remoteUrl = 'https://example.test/cover.jpg',
  userProvided = false,
  enabled = true,
  priority,
  retryOnRateLimit,
}: {
  readonly providerId?: string;
  readonly mangaId?: string;
  readonly remoteUrl?: string;
  readonly userProvided?: boolean;
  readonly enabled?: boolean;
  readonly priority?: 'foreground' | 'background';
  readonly retryOnRateLimit?: boolean;
}) {
  const { failed, recovered, src, cacheReady } = useCoverObjectUrl({
    providerId,
    mangaId,
    remoteUrl,
    userProvided,
    enabled,
    ...(priority !== undefined ? { priority } : {}),
    ...(retryOnRateLimit !== undefined ? { retryOnRateLimit } : {}),
  });
  return (
    <div>
      <output data-testid="ready">{String(cacheReady)}</output>
      <output data-testid="failed">{String(failed)}</output>
      <output data-testid="recovered">{String(recovered)}</output>
      <output data-testid="src">{src ?? ''}</output>
    </div>
  );
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function mount(node: ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = async (next: ReactNode) => {
    await act(async () => {
      root.render(next);
      await Promise.resolve();
    });
    await flush();
  };
  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  };
  return {
    container,
    render,
    mountInitial: () => render(node),
    unmount,
  };
}

describe('useCoverObjectUrl', () => {
  it('Given no cache context, When mounted, Then it reports not ready and never resolves', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    const view = mount(<Probe />);
    await view.mountInitial();

    expect(view.container.querySelector('[data-testid="ready"]')?.textContent).toBe('false');
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('');
    expect(mocks.resolve).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('Given a disabled cover, When it becomes enabled, Then the resolve waits for the flag and then runs', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    mocks.resolve.mockResolvedValue({ objectUrl: 'blob:gated', fromCache: true });
    const { adapter } = createAdapter();
    const db = { id: 'db' } as never;
    const tree = (enabled: boolean) => (
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe enabled={enabled} />
      </CoverCacheProvider>
    );

    const view = mount(tree(false));
    await view.mountInitial();
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('');

    await view.render(tree(true));
    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:gated');
    await view.unmount();
  });

  it('Given a cached cover, When it resolves and remounts, Then the URL stays live in the LRU cache for 0ms synchronous reuse without refetching', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    mocks.resolve.mockResolvedValue({ objectUrl: 'blob:cover-1', fromCache: true });
    const { adapter, revoked } = createAdapter();
    const db = { id: 'db' } as never;

    const view = mount(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );
    await view.mountInitial();

    expect(view.container.querySelector('[data-testid="ready"]')?.textContent).toBe('true');
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:cover-1');
    expect(mocks.resolve).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
      db,
      adapter,
      providerId: 'prov',
      mangaId: 'manga',
      remoteUrl: 'https://example.test/cover.jpg',
    });
    // The provider's own mount request is the only maintenance request: a cache
    // hit must not schedule another sweep.
    expect(mocks.requestMaintenance).toHaveBeenCalledTimes(1);

    await view.unmount();
    // Kept alive in the bounded LRU cache so returning renders in 0ms.
    expect(revoked).toEqual([]);

    // Remounting renders synchronously from memory on the very first commit
    // without calling resolveCoverObjectUrlOutcome again.
    mocks.resolve.mockClear();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
          <Probe />
        </CoverCacheProvider>,
      );
    });
    expect(container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:cover-1');
    expect(mocks.resolve).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
  });

  it('Given more than 250 distinct covers, When new covers resolve, Then the least-recently-used URL is evicted and revoked', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    mocks.resolve.mockImplementation(async (input: unknown) => {
      const { mangaId } = input as { mangaId: string };
      return { objectUrl: `blob:${mangaId}`, fromCache: true };
    });
    const { adapter, revoked } = createAdapter();
    const db = { id: 'db' } as never;

    const view = mount(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe mangaId="m-0" remoteUrl="https://example.test/0.jpg" />
      </CoverCacheProvider>,
    );
    await view.mountInitial();

    for (let index = 1; index < COVER_MEMORY_CACHE_LIMIT; index += 1) {
      await view.render(
        <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
          <Probe mangaId={`m-${index}`} remoteUrl={`https://example.test/${index}.jpg`} />
        </CoverCacheProvider>,
      );
    }
    expect(revoked).toEqual([]);

    // Touch m-0 so m-1 becomes the oldest entry in the bounded LRU.
    await view.render(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe mangaId="m-0" remoteUrl="https://example.test/0.jpg" />
      </CoverCacheProvider>,
    );
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:m-0');

    // Resolving one cover past the cap evicts and revokes m-1 (not m-0).
    await view.render(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe
          mangaId={`m-${COVER_MEMORY_CACHE_LIMIT}`}
          remoteUrl={`https://example.test/${COVER_MEMORY_CACHE_LIMIT}.jpg`}
        />
      </CoverCacheProvider>,
    );
    expect(revoked).toEqual(['blob:m-1']);
    await view.unmount();
  });

  it('Given a fetched cover, When it resolves, Then a maintenance pass is requested with the cache limit', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    let release!: (value: unknown) => void;
    mocks.resolve.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { adapter } = createAdapter();
    const db = { id: 'db' } as never;

    const view = mount(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('');
    mocks.requestMaintenance.mockClear();

    await act(async () => {
      release({ objectUrl: 'blob:fresh', fromCache: false });
      await Promise.resolve();
    });
    await flush();

    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:fresh');
    expect(mocks.requestMaintenance).toHaveBeenCalledWith({ db, adapter, limitBytes: 4096 });
    await view.unmount();
  });

  it('Given a failed cover, When the source changes, Then the failure clears and the new source resolves', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    mocks.resolve.mockResolvedValueOnce(undefined);
    mocks.resolve.mockResolvedValueOnce({ objectUrl: 'blob:next', fromCache: true });
    const { adapter } = createAdapter();
    const db = { id: 'db' } as never;
    const tree = (remoteUrl: string) => (
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe remoteUrl={remoteUrl} />
      </CoverCacheProvider>
    );

    const view = mount(tree('https://example.test/broken.jpg'));
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('');

    await view.render(tree('https://example.test/fixed.jpg'));
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:next');
    await view.unmount();
  });

  it('Given a cover still resolving, When the component unmounts before it settles, Then maintenance is not requested', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    let release!: (value: unknown) => void;
    mocks.resolve.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { adapter } = createAdapter();
    const db = { id: 'db' } as never;

    const view = mount(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    mocks.requestMaintenance.mockClear();
    await view.unmount();

    await act(async () => {
      release({ objectUrl: 'blob:late', fromCache: false });
      await Promise.resolve();
    });
    await flush();
    expect(mocks.requestMaintenance).not.toHaveBeenCalled();
  });

  it('Given a user-provided cover, When it resolves, Then the resolver is told it bypasses the provider allowlist', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    mocks.resolve.mockResolvedValue({ objectUrl: 'blob:custom', fromCache: true });
    const { adapter } = createAdapter();
    const db = { id: 'db' } as never;

    const view = mount(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
        <Probe remoteUrl="https://custom.example/a.jpg" userProvided />
      </CoverCacheProvider>,
    );
    await view.mountInitial();

    expect(mocks.resolve).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
      db,
      adapter,
      providerId: 'prov',
      mangaId: 'manga',
      remoteUrl: 'https://custom.example/a.jpg',
      userProvided: true,
    });
    await view.unmount();
  });

  it('Given a resolved cover, When the cache context changes to a new adapter, Then the cover resolves against the new adapter without reusing the old adapter cache', async () => {
    mocks.resolve.mockReset();
    mocks.requestMaintenance.mockReset();
    mocks.resolve.mockResolvedValueOnce({ objectUrl: 'blob:first', fromCache: true });
    mocks.resolve.mockResolvedValueOnce({ objectUrl: 'blob:second', fromCache: true });
    const first = createAdapter();
    const second = createAdapter();
    const db = { id: 'db' } as never;

    const view = mount(
      <CoverCacheProvider db={db} adapter={first.adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:first');

    await view.render(
      <CoverCacheProvider db={db} adapter={second.adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );

    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:second');
    await view.unmount();
  });

  it('Given a cover that failed, When its host works again, Then it loads by itself and stays failed until then', async () => {
    vi.useFakeTimers();
    mocks.resolve.mockReset();
    mocks.resolve.mockResolvedValue(undefined);
    const { adapter } = createAdapter();
    const view = mount(
      <CoverCacheProvider db={{ id: 'db' } as never} adapter={adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );
    const text = (id: string) => view.container.querySelector(`[data-testid="${id}"]`)?.textContent;
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    await view.mountInitial();
    await wait(2_000);
    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    expect(text('failed')).toBe('true');

    mocks.resolve.mockResolvedValue({ objectUrl: 'blob:back', fromCache: false });
    await wait(8_000);
    expect(text('src')).toBe('blob:back');
    expect(text('failed')).toBe('false');
    expect(text('recovered')).toBe('true');
    await view.unmount();
    vi.useRealTimers();
  });

  it('Given a lookup that throws, Then the cover counts as failed instead of waiting for ever', async () => {
    mocks.resolve.mockReset();
    mocks.resolve.mockRejectedValue(new Error('database closed'));
    const { adapter } = createAdapter();
    const view = mount(
      <CoverCacheProvider db={{ id: 'db' } as never} adapter={adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    await view.unmount();
  });

  it.each([
    ['an image format this device cannot show', { code: 'unsupported-format', message: 'no' }],
    ['a cover the shop no longer has', { code: 'network', message: 'HTTP 404', gone: true }],
  ])('Given %s, Then it is never fetched again', async (_, failure) => {
    vi.useFakeTimers();
    mocks.resolve.mockReset();
    mocks.resolve.mockResolvedValue({ kind: 'failed', failure });
    const { adapter } = createAdapter();
    const view = mount(
      <CoverCacheProvider db={{ id: 'db' } as never} adapter={adapter} cacheLimitBytes={4096}>
        <Probe />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    await act(() => vi.advanceTimersByTimeAsync(60 * 60_000));
    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    await view.unmount();
    vi.useRealTimers();
  });

  it('Given a cover that failed and then turns out to be gone, Then it is not asked for again', async () => {
    vi.useFakeTimers();
    mocks.resolve.mockReset();
    mocks.resolve
      .mockResolvedValueOnce({ kind: 'failed', failure: { code: 'network', message: 'offline' } })
      .mockResolvedValue({
        kind: 'failed',
        failure: { code: 'network', message: 'HTTP 404', gone: true },
      });
    const { adapter } = createAdapter();
    const view = mount(
      <CoverCacheProvider db={{ id: 'db' } as never} adapter={adapter} cacheLimitBytes={4096}>
        <Probe remoteUrl="https://gone.test/cover.jpg" />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    await act(() => vi.advanceTimersByTimeAsync(60 * 60_000));
    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    await view.unmount();
    vi.useRealTimers();
  });

  it('Given covers that turn out to be gone, Then the shop counts as back and the others follow at once', async () => {
    vi.useFakeTimers();
    mocks.resolve.mockReset();
    // The first check asks three; all three are gone.
    const covers = [1, 2, 3, 4, 5].map((n) => `https://answers.test/${n}.jpg`);
    const asked = new Map<string, number>();
    mocks.resolve.mockImplementation(async (input) => {
      const { remoteUrl } = input as { remoteUrl: string };
      const times = (asked.get(remoteUrl) ?? 0) + 1;
      asked.set(remoteUrl, times);
      const gone = times > 1 && covers.indexOf(remoteUrl) < 3;
      const failure = { code: 'network', message: 'no', ...(gone ? { gone } : {}) };
      return { kind: 'failed', failure };
    });
    const { adapter } = createAdapter();
    const view = mount(
      <CoverCacheProvider db={{ id: 'db' } as never} adapter={adapter} cacheLimitBytes={4096}>
        {covers.map((url) => (
          <Probe key={url} mangaId={url} remoteUrl={url} />
        ))}
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    await act(() => vi.advanceTimersByTimeAsync(2_500));
    expect(covers.map((url) => asked.get(url))).toEqual([2, 2, 2, 2, 2]);
    await view.unmount();
    vi.useRealTimers();
  });

  it('Given a cover that fails on network and then hits storage-full during retry, Then it leaves the retry list', async () => {
    vi.useFakeTimers();
    mocks.resolve.mockReset();
    mocks.resolve
      .mockResolvedValueOnce({ kind: 'failed', failure: { code: 'network', message: 'offline' } })
      .mockResolvedValue({
        kind: 'failed',
        failure: { code: 'storage-full', message: 'This device is out of storage.' },
      });
    const { adapter } = createAdapter();
    const view = mount(
      <CoverCacheProvider db={{ id: 'db' } as never} adapter={adapter} cacheLimitBytes={4096}>
        <Probe remoteUrl="https://storage-full.test/cover.jpg" />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    // Once storage-full occurred on retry, no further recovery checks run for this cover.
    await act(() => vi.advanceTimersByTimeAsync(60 * 60_000));
    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    await view.unmount();
    vi.useRealTimers();
  });

  const db = { id: 'db' } as never;
  const wrap = (adapter: CoverCacheContextValue['adapter'], node: ReactNode) => (
    <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096}>
      {node}
    </CoverCacheProvider>
  );
  const sources = (view: { container: HTMLElement }) =>
    [...view.container.querySelectorAll('[data-testid="src"]')].map((node) => node.textContent);

  it('Given two covers missing together, When each creates a URL, Then both share the first and only the duplicate is revoked', async () => {
    mocks.resolve.mockReset();
    const releases: ((value: unknown) => void)[] = [];
    mocks.resolve.mockImplementation(() => new Promise((resolve) => releases.push(resolve)));
    const { adapter, revoked } = createAdapter();
    const view = mount(
      wrap(
        adapter,
        <>
          <Probe />
          <Probe />
        </>,
      ),
    );
    await view.mountInitial();

    for (const [index, release] of releases.entries()) {
      release({ objectUrl: `blob:${index}`, fromCache: true });
      await flush();
    }

    expect(sources(view)).toEqual(['blob:0', 'blob:0']);
    expect(revoked).toEqual(['blob:1']);
    await view.unmount();
  });

  it('Given a mounted memory hit, When the LRU overflows, Then its URL survives until it unmounts', async () => {
    mocks.resolve.mockReset();
    mocks.resolve.mockImplementation(async (input: unknown) => ({
      objectUrl: `blob:${(input as { mangaId: string }).mangaId}`,
      fromCache: true,
    }));
    const { adapter, revoked } = createAdapter();
    const warm = mount(wrap(adapter, <Probe mangaId="x" />));
    await warm.mountInitial();
    await warm.unmount();
    const card = mount(wrap(adapter, <Probe mangaId="x" />));
    await card.mountInitial();

    const other = mount(wrap(adapter, <Probe mangaId="o-0" />));
    await other.mountInitial();
    for (let index = 1; index <= COVER_MEMORY_CACHE_LIMIT; index += 1) {
      await other.render(wrap(adapter, <Probe mangaId={`o-${index}`} />));
    }
    await card.render(wrap(adapter, <Probe mangaId="x" />));

    expect(sources(card)).toEqual(['blob:x']);
    expect(revoked).not.toContain('blob:x');

    // Released, it is an ordinary entry again and ages out.
    await card.unmount();
    for (
      let index = COVER_MEMORY_CACHE_LIMIT + 1;
      index <= COVER_MEMORY_CACHE_LIMIT * 2;
      index += 1
    ) {
      await other.render(wrap(adapter, <Probe mangaId={`o-${index}`} />));
    }
    expect(revoked).toContain('blob:x');
    await other.unmount();
  });

  it('Given a page:// cover, When the source goes A, B, A, Then A resolves again instead of hitting memory and never revokes page:// URLs', async () => {
    mocks.resolve.mockReset();
    mocks.resolve.mockResolvedValue({ objectUrl: 'page://store/key', fromCache: true });
    const { adapter, revoked } = createAdapter();

    for (const remoteUrl of ['A', 'B', 'A']) {
      const view = mount(wrap(adapter, <Probe remoteUrl={remoteUrl} />));
      await view.mountInitial();
      expect(sources(view)).toEqual(['page://store/key']);
      await view.unmount();
    }

    evictCoverMemoryByPrefix(adapter, new Set(['prov\u0000manga\u0000']));
    clearCoverMemoryCache(adapter);
    expect(mocks.resolve).toHaveBeenCalledTimes(3);
    expect(revoked).toEqual([]);
  });

  it('Given a full cache of mounted covers, When one of two covers sharing a fetch unmounts first, Then the other keeps a live URL', async () => {
    mocks.resolve.mockReset();
    let release!: (value: unknown) => void;
    const shared = new Promise((resolve) => {
      release = resolve;
    });
    mocks.resolve.mockImplementation((input: unknown) => {
      const { mangaId } = input as { mangaId: string };
      return mangaId === 'shared'
        ? shared
        : Promise.resolve({ objectUrl: `blob:${mangaId}`, fromCache: true });
    });
    const { adapter, revoked } = createAdapter();
    const active = mount(
      wrap(
        adapter,
        Array.from({ length: COVER_MEMORY_CACHE_LIMIT }, (_, index) => (
          <Probe key={index} mangaId={`a-${index}`} />
        )),
      ),
    );
    await active.mountInitial();
    const first = mount(wrap(adapter, <Probe mangaId="shared" />));
    await first.mountInitial();
    const second = mount(wrap(adapter, <Probe mangaId="shared" />));
    await second.mountInitial();
    await first.unmount();

    await act(async () => {
      release({ objectUrl: 'blob:shared', fromCache: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    expect(sources(second)).toEqual(['blob:shared']);
    expect(revoked).not.toContain('blob:shared');
    await second.unmount();
    await active.unmount();
  });

  it('Given a full cache, When consumer 1 of a coalesced blob unmounts and another cover settles in the same microtask turn before consumer 2 retains, Then consumer 2 still receives an unrevoked blob URL', async () => {
    mocks.resolve.mockReset();
    const sharedReleases: ((value: unknown) => void)[] = [];
    let releaseOther!: (value: unknown) => void;
    mocks.resolve.mockImplementation((input: unknown) => {
      const { mangaId } = input as { mangaId: string };
      if (mangaId === 'shared-race') {
        return new Promise((resolve) => sharedReleases.push(resolve));
      }
      if (mangaId === 'other-race') {
        return new Promise((resolve) => {
          releaseOther = resolve;
        });
      }
      return Promise.resolve({ objectUrl: `blob:${mangaId}`, fromCache: true });
    });
    const { adapter, revoked } = createAdapter();
    const active = mount(
      wrap(
        adapter,
        Array.from({ length: COVER_MEMORY_CACHE_LIMIT }, (_, index) => (
          <Probe key={index} mangaId={`full-${index}`} />
        )),
      ),
    );
    await active.mountInitial();

    const first = mount(wrap(adapter, <Probe mangaId="shared-race" />));
    await first.mountInitial();
    const other = mount(wrap(adapter, <Probe mangaId="other-race" />));
    await other.mountInitial();
    const second = mount(wrap(adapter, <Probe mangaId="shared-race" />));
    await second.mountInitial();
    await first.unmount();

    // Settle consumer 1, then another cover (which triggers trimCoverMemory), then consumer 2
    // all in the same microtask turn with the shared coalesced URL.
    await act(async () => {
      sharedReleases[0]?.({ objectUrl: 'blob:shared-race', fromCache: true });
      releaseOther({ objectUrl: 'blob:other-race', fromCache: true });
      sharedReleases[1]?.({ objectUrl: 'blob:shared-race', fromCache: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    expect(sources(second)).toEqual(['blob:shared-race']);
    expect(revoked).not.toContain('blob:shared-race');

    await second.unmount();
    await other.unmount();
    await active.unmount();
  });

  it('Given a coalesced blob detached by prefix eviction in the same microtask turn before consumer 2 retains, When the deferred release runs, Then consumer 2 keeps the unrevoked blob URL', async () => {
    mocks.resolve.mockReset();
    const sharedReleases: ((value: unknown) => void)[] = [];
    mocks.resolve.mockImplementation((input: unknown) => {
      const { mangaId } = input as { mangaId: string };
      if (mangaId === 'evict-race') {
        return new Promise((resolve) => sharedReleases.push(resolve));
      }
      return Promise.resolve({ objectUrl: `blob:${mangaId}`, fromCache: true });
    });
    const { adapter, revoked } = createAdapter();

    const first = mount(wrap(adapter, <Probe mangaId="evict-race" />));
    await first.mountInitial();
    const second = mount(wrap(adapter, <Probe mangaId="evict-race" />));
    await second.mountInitial();
    await first.unmount();

    await act(async () => {
      sharedReleases[0]?.({ objectUrl: 'blob:evict-race', fromCache: true });
      await Promise.resolve();
      await Promise.resolve();
      // Eviction detaches consumer 1's deferred entry before consumer 2 retains the same URL.
      evictCoverMemoryByPrefix(adapter, new Set(['prov\u0000evict-race\u0000']));
      sharedReleases[1]?.({ objectUrl: 'blob:evict-race', fromCache: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    expect(sources(second)).toEqual(['blob:evict-race']);
    expect(revoked).not.toContain('blob:evict-race');
    await second.unmount();
  });

  it('Given priority=background and retryOnRateLimit=false, When a 429 occurs, Then it forwards the options and does not schedule host recovery', async () => {
    vi.useFakeTimers();
    mocks.resolve.mockReset();
    mocks.resolveOutcome.mockClear();
    mocks.resolve.mockResolvedValue({
      kind: 'failed',
      failure: {
        code: 'network',
        message: 'Rate limited',
        rateLimited: true,
        retryAfterMs: 1_000,
      },
    });
    const { adapter } = createAdapter();
    try {
      const view = mount(
        wrap(
          adapter,
          <Probe
            mangaId="hero::large"
            remoteUrl="https://uploads.mangadex.org/covers/hero.512.jpg"
            priority="background"
            retryOnRateLimit={false}
          />,
        ),
      );
      await view.mountInitial();

      expect(mocks.resolveOutcome).toHaveBeenCalledTimes(1);
      expect(mocks.resolveOutcome.mock.calls[0]?.[0]).toMatchObject({
        priority: 'background',
        retryOnRateLimit: false,
      });

      // Even well past the recovery window and Retry-After horizon, no retry is scheduled.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(mocks.resolveOutcome).toHaveBeenCalledTimes(1);
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Given clearCoverMemoryCache runs, Then unreferenced URLs revoke immediately and mounted URLs revoke on unmount without stale reuse', async () => {
    mocks.resolve.mockReset();
    let seq = 0;
    mocks.resolve.mockImplementation(async (input: unknown) => {
      const { mangaId } = input as { mangaId: string };
      return { objectUrl: `blob:${mangaId}-${seq++}`, fromCache: true };
    });
    const { adapter, revoked } = createAdapter();

    const idle = mount(wrap(adapter, <Probe mangaId="idle" />));
    await idle.mountInitial();
    await idle.unmount();

    const live = mount(wrap(adapter, <Probe mangaId="live" />));
    await live.mountInitial();
    expect(sources(live)).toEqual(['blob:live-1']);

    clearCoverMemoryCache(adapter);
    // Unreferenced cover revokes right away; mounted cover stays valid until unmount.
    expect(revoked).toEqual(['blob:idle-0']);

    // A fresh mount for the cleared cover resolves anew instead of reusing the detached URL.
    mocks.resolve.mockClear();
    const fresh = mount(wrap(adapter, <Probe mangaId="live" />));
    await fresh.mountInitial();
    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    expect(sources(fresh)).toEqual(['blob:live-2']);

    await live.unmount();
    expect(revoked).toEqual(['blob:idle-0', 'blob:live-1']);
    await fresh.unmount();
  });

  it('Given lowMemoryMode turns on, Then excess unreferenced cover URLs trim down to the low-memory cap', async () => {
    mocks.resolve.mockReset();
    mocks.resolve.mockImplementation(async (input: unknown) => {
      const { mangaId } = input as { mangaId: string };
      return { objectUrl: `blob:${mangaId}`, fromCache: true };
    });
    const { adapter, revoked } = createAdapter();

    const total = COVER_MEMORY_LOW_MEMORY_LIMIT + 10;
    const view = mount(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096} lowMemoryMode={false}>
        <Probe mangaId="lm-0" remoteUrl="https://example.test/lm-0.jpg" />
      </CoverCacheProvider>,
    );
    await view.mountInitial();
    for (let index = 1; index < total; index += 1) {
      await view.render(
        <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096} lowMemoryMode={false}>
          <Probe mangaId={`lm-${index}`} remoteUrl={`https://example.test/lm-${index}.jpg`} />
        </CoverCacheProvider>,
      );
    }
    expect(revoked).toEqual([]);

    await view.render(
      <CoverCacheProvider db={db} adapter={adapter} cacheLimitBytes={4096} lowMemoryMode>
        <Probe mangaId={`lm-${total - 1}`} remoteUrl={`https://example.test/lm-${total - 1}.jpg`} />
      </CoverCacheProvider>,
    );
    expect(revoked).toHaveLength(10);
    expect(revoked).not.toContain(`blob:lm-${total - 1}`);
    await view.unmount();
  });

  it('Given a sibling populates the memory cache between render and effect, Then the card still resolves instead of staying on a placeholder', async () => {
    mocks.resolve.mockReset();
    const { adapter } = createAdapter();
    const key = coverMemoryKey('prov', 'race-manga', 'https://example.test/race.jpg');

    function PopulateAfterProbeRender() {
      // Runs during commit/render after <Probe> already read memorySrc === undefined,
      // mirroring a sibling card resolving into the memory cache before <Probe>'s effect runs.
      retainCoverMemoryUrl(adapter, key, 'blob:race-cover');
      return null;
    }

    const view = mount(
      wrap(
        adapter,
        <>
          <Probe mangaId="race-manga" remoteUrl="https://example.test/race.jpg" />
          <PopulateAfterProbeRender />
        </>,
      ),
    );
    await view.mountInitial();

    expect(sources(view)).toEqual(['blob:race-cover']);
    expect(mocks.resolve).not.toHaveBeenCalled();
    await view.unmount();
  });
});
