// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act, type ReactNode } from 'react';
import type { CoverCacheContextValue } from './CoverCacheProvider.js';

const mocks = vi.hoisted(() => ({
  acquire: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  resolve: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  release: vi.fn<() => Promise<void>>(async () => {}),
  acquireOutcome: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  resolveOutcome: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock('../page-object-url-registry.js', () => ({
  acquirePageObjectUrl: mocks.acquire,
  acquirePageObjectUrlOutcome: mocks.acquireOutcome,
  releasePageObjectUrl: mocks.release,
}));
vi.mock('../page-cache-store.js', () => ({
  resolvePageObjectUrl: mocks.resolve,
  resolvePageObjectUrlOutcome: mocks.resolveOutcome,
}));

import { usePageObjectUrl } from './use-page-object-url.js';

const GENERIC_FAILURE = { code: 'unknown', message: 'The page could not be loaded.' };
mocks.acquireOutcome.mockImplementation(async (...args) => {
  const result = await mocks.acquire(...args);
  if (result === undefined) return { kind: 'failed', failure: GENERIC_FAILURE };
  if (typeof result === 'object' && result !== null && 'kind' in result) return result;
  return { kind: 'resolved', result };
});
mocks.resolveOutcome.mockImplementation(async (...args) => {
  const result = await mocks.resolve(...args);
  if (result === undefined) return { kind: 'failed', failure: GENERIC_FAILURE };
  if (typeof result === 'object' && result !== null && 'kind' in result) return result;
  return { kind: 'resolved', result };
});

const context = {
  db: {},
  adapter: {
    blobStorage: {
      revokeObjectUrl: async () => ({ ok: true, value: undefined }),
    },
  },
} as unknown as CoverCacheContextValue;

function Probe({
  cachedOnly,
  remoteUrl = 'https://example.test/page-1.jpg',
}: {
  readonly cachedOnly?: boolean;
  readonly remoteUrl?: string;
}) {
  const { failed, src, retry } = usePageObjectUrl({
    context,
    providerId: 'prov',
    mangaId: 'manga',
    chapterId: 'chapter',
    pageIndex: 0,
    remoteUrl,
    retention: 'read',
    cachedOnly,
  });
  return (
    <div>
      <output data-testid="failed">{String(failed)}</output>
      <output data-testid="src">{src ?? ''}</output>
      <button type="button" onClick={retry}>
        Retry
      </button>
    </div>
  );
}

describe('usePageObjectUrl failure memory', () => {
  it('Given a page failed, When its box remounts, Then the alert returns and nothing refetches until Retry', async () => {
    mocks.acquire.mockResolvedValue(undefined);
    mocks.resolve.mockResolvedValue({
      objectUrl: 'blob:page-1',
      fromCache: false,
      byteSize: 1,
    });

    const firstContainer = document.createElement('div');
    document.body.appendChild(firstContainer);
    const firstRoot = createRoot(firstContainer);
    await act(async () => {
      firstRoot.render(<Probe />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(firstContainer.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(mocks.acquire).toHaveBeenCalledTimes(1);
    await act(async () => {
      firstRoot.unmount();
    });

    // A page that scrolled out of view remounts with its failure alert, not a silent
    // re-fetch. This is the Worker-host regression: the remount used to refetch.
    const secondContainer = document.createElement('div');
    document.body.appendChild(secondContainer);
    const secondRoot = createRoot(secondContainer);
    await act(async () => {
      secondRoot.render(<Probe />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(secondContainer.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(mocks.acquire).toHaveBeenCalledTimes(1);

    await act(async () => {
      (secondContainer.querySelector('button') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(secondContainer.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(secondContainer.querySelector('[data-testid="src"]')?.textContent).toBe('blob:page-1');
    expect(mocks.resolve).toHaveBeenCalledTimes(1);

    await act(async () => {
      secondRoot.unmount();
    });
  });
});

function createHookContext() {
  const revoked: string[] = [];
  return {
    revoked,
    context: {
      db: {},
      adapter: {
        blobStorage: {
          revokeObjectUrl: async (url: string) => {
            revoked.push(url);
            return { ok: true, value: undefined };
          },
        },
      },
    } as unknown as CoverCacheContextValue,
  };
}

function PageProbe({
  context,
  remoteUrl = 'https://example.test/page-1.jpg',
  pageIndex = 0,
  maxDisplayEdge,
  onMetric,
}: {
  readonly context: CoverCacheContextValue | null;
  readonly remoteUrl?: string;
  readonly pageIndex?: number;
  readonly maxDisplayEdge?: number;
  readonly onMetric?: (metric: unknown) => void;
}) {
  const { failed, src, retry, reportLoaded, reportFailed } = usePageObjectUrl({
    context,
    providerId: 'prov',
    mangaId: 'manga',
    chapterId: 'chapter',
    pageIndex,
    remoteUrl,
    retention: 'read',
    maxDisplayEdge,
    onMetric,
  });
  return (
    <div>
      <output data-testid="failed">{String(failed)}</output>
      <output data-testid="src">{src ?? ''}</output>
      <button type="button" data-action="retry" onClick={retry}>
        Retry
      </button>
      <button type="button" data-action="loaded" onClick={reportLoaded}>
        Loaded
      </button>
      <button type="button" data-action="failed" onClick={reportFailed}>
        Failed
      </button>
    </div>
  );
}

function mountPage(node: ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = async (next: ReactNode) => {
    await act(async () => {
      root.render(next);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  const click = async (action: string) => {
    await act(async () => {
      (container.querySelector(`[data-action="${action}"]`) as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  };
  return { container, render, click, unmount, mountInitial: () => render(node) };
}

async function withNavigatorOnline(value: boolean, run: () => Promise<void>): Promise<void> {
  const own = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');
  Object.defineProperty(globalThis.navigator, 'onLine', {
    configurable: true,
    value,
  });
  try {
    await run();
  } finally {
    if (own === undefined) Reflect.deleteProperty(globalThis.navigator, 'onLine');
    else Object.defineProperty(globalThis.navigator, 'onLine', own);
  }
}

describe('usePageObjectUrl lifecycle and failures', () => {
  beforeEach(() => {
    mocks.acquire.mockReset();
    mocks.resolve.mockReset();
    mocks.release.mockReset();
    mocks.release.mockResolvedValue(undefined);
  });

  it('Given a shared page resolves, When reportLoaded runs twice, Then one metric is emitted and unmount releases the shared reference', async () => {
    const result = { objectUrl: 'blob:shared', fromCache: true, byteSize: 12 };
    mocks.acquire.mockResolvedValue(result);
    const onMetric = vi.fn<(metric: unknown) => void>();
    const { context, revoked } = createHookContext();

    const view = mountPage(
      <PageProbe
        context={context}
        onMetric={onMetric}
        remoteUrl="https://example.test/shared.jpg"
      />,
    );
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:shared');
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');

    await view.click('loaded');
    await view.click('loaded');
    expect(onMetric).toHaveBeenCalledTimes(1);
    expect(onMetric).toHaveBeenCalledWith({
      status: 'loaded',
      durationMs: expect.any(Number),
      fromCache: true,
      byteSize: 12,
    });
    const firstMetric = onMetric.mock.calls[0]?.[0] as { durationMs: number };
    expect(firstMetric.durationMs).toBeGreaterThanOrEqual(0);

    await view.unmount();
    expect(mocks.release).toHaveBeenCalledTimes(1);
    expect(mocks.release).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'prov', pageIndex: 0 }),
    );
    expect(revoked).toEqual([]);
  });

  it('Given a decoded image fails, When reportFailed runs, Then the failure metric is emitted once and remembered across remounts', async () => {
    mocks.acquire.mockResolvedValue({ objectUrl: 'blob:decoded', fromCache: false, byteSize: 7 });
    const onMetric = vi.fn<(metric: unknown) => void>();
    const { context } = createHookContext();

    const view = mountPage(
      <PageProbe
        context={context}
        onMetric={onMetric}
        remoteUrl="https://example.test/report-failed.jpg"
      />,
    );
    await view.mountInitial();
    await view.click('failed');
    await view.click('failed');

    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(onMetric).toHaveBeenCalledTimes(1);
    expect(onMetric).toHaveBeenCalledWith({
      status: 'failed',
      durationMs: expect.any(Number),
      fromCache: false,
      byteSize: 0,
    });
    await view.unmount();
    expect(mocks.release).toHaveBeenCalledTimes(1);

    const second = mountPage(
      <PageProbe
        context={context}
        onMetric={onMetric}
        remoteUrl="https://example.test/report-failed.jpg"
      />,
    );
    await second.mountInitial();
    expect(second.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(mocks.acquire).toHaveBeenCalledTimes(1);
    await second.unmount();
  });

  it('Given a lookup rejects, When the page settles, Then the failure is reported, remembered, and not retried on remount', async () => {
    mocks.acquire.mockRejectedValue(new Error('worker failed'));
    const onMetric = vi.fn<(metric: unknown) => void>();
    const { context } = createHookContext();

    const view = mountPage(
      <PageProbe
        context={context}
        onMetric={onMetric}
        remoteUrl="https://example.test/reject.jpg"
      />,
    );
    await view.mountInitial();

    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(onMetric).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    await view.unmount();

    const second = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/reject.jpg" />,
    );
    await second.mountInitial();
    expect(second.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(mocks.acquire).toHaveBeenCalledTimes(1);
    await second.unmount();
  });

  it('Given a page failed, When the browser comes online while mounted, Then it forgets the failure and resolves a fresh URL', async () => {
    mocks.acquire.mockResolvedValueOnce(undefined);
    mocks.resolve.mockResolvedValue({ objectUrl: 'blob:recovered', fromCache: false, byteSize: 9 });
    const { context, revoked } = createHookContext();

    const view = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/online.jpg" />,
    );
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');

    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    await view.render(<PageProbe context={context} remoteUrl="https://example.test/online.jpg" />);

    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:recovered');
    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    expect(mocks.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ pageIndex: 0, refresh: true }),
    );
    await view.unmount();
    expect(revoked).toEqual(['blob:recovered']);
  });

  it('Given a healthy page, When an online event fires, Then it does not refetch or revoke the URL', async () => {
    mocks.acquire.mockResolvedValue({ objectUrl: 'blob:ok', fromCache: true, byteSize: 4 });
    const { context, revoked } = createHookContext();

    const view = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/healthy-online.jpg" />,
    );
    await view.mountInitial();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });

    expect(mocks.acquire).toHaveBeenCalledTimes(1);
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:ok');
    await view.unmount();
    expect(revoked).toEqual([]);
  });

  it('Given a retry whose private URL arrives after unmount, When it settles, Then the fresh URL is revoked instead of leaked', async () => {
    mocks.acquire.mockResolvedValueOnce(undefined);
    let release!: (value: unknown) => void;
    mocks.resolve.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { context, revoked } = createHookContext();

    const view = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/late-retry.jpg" />,
    );
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    await view.click('retry');
    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    await view.unmount();

    await act(async () => {
      release({ objectUrl: 'blob:late-retry', fromCache: false, byteSize: 2 });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(revoked).toContain('blob:late-retry');
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it('Given a page failed while offline, When Retry is pressed, Then it uses the registry cache path instead of a network refresh', async () => {
    await withNavigatorOnline(false, async () => {
      mocks.acquire.mockResolvedValueOnce(undefined);
      mocks.acquire.mockResolvedValueOnce({
        objectUrl: 'blob:offline',
        fromCache: true,
        byteSize: 3,
      });
      const { context } = createHookContext();

      const view = mountPage(
        <PageProbe context={context} remoteUrl="https://example.test/offline.jpg" />,
      );
      await view.mountInitial();
      await view.click('retry');

      expect(mocks.resolve).not.toHaveBeenCalled();
      expect(mocks.acquire).toHaveBeenCalledTimes(2);
      expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
      expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:offline');
      await view.unmount();
      expect(mocks.release).toHaveBeenCalledTimes(1);
    });
  });

  it('Given a shared page still resolving, When the page unmounts before it settles, Then the registry reference is released', async () => {
    let releaseLookup!: (value: unknown) => void;
    mocks.acquire.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseLookup = resolve;
        }),
    );
    const { context, revoked } = createHookContext();

    const view = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/late-shared.jpg" />,
    );
    await view.mountInitial();
    await view.unmount();
    await act(async () => {
      releaseLookup({ objectUrl: 'blob:late-shared', fromCache: true, byteSize: 3 });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.release).toHaveBeenCalledTimes(1);
    expect(mocks.release).toHaveBeenCalledWith(
      expect.objectContaining({ remoteUrl: 'https://example.test/late-shared.jpg' }),
    );
    expect(revoked).toEqual([]);
  });

  it('Given a cancelled lookup rejects after unmount, When the page remounts, Then no failure was remembered', async () => {
    let rejectLookup!: (error: Error) => void;
    mocks.acquire.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectLookup = reject;
        }),
    );
    mocks.acquire.mockResolvedValueOnce({
      objectUrl: 'blob:second',
      fromCache: true,
      byteSize: 1,
    });
    const { context } = createHookContext();

    const first = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/cancelled.jpg" />,
    );
    await first.mountInitial();
    await first.unmount();
    await act(async () => {
      rejectLookup(new Error('late rejection'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const second = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/cancelled.jpg" />,
    );
    await second.mountInitial();
    expect(second.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(second.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:second');
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
    await second.unmount();
  });

  it('Given a failed source, When the page switches to another source, Then the new source resolves and returning hits the remembered failure', async () => {
    mocks.acquire.mockImplementation(async (input) => {
      const value = input as { remoteUrl?: string };
      if (value.remoteUrl === 'https://example.test/a.jpg') return undefined;
      return { objectUrl: 'blob:b', fromCache: true, byteSize: 5 };
    });
    const { context } = createHookContext();

    const view = mountPage(<PageProbe context={context} remoteUrl="https://example.test/a.jpg" />);
    await view.mountInitial();
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');

    await view.render(<PageProbe context={context} remoteUrl="https://example.test/b.jpg" />);
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:b');
    expect(mocks.acquire).toHaveBeenCalledTimes(2);

    await view.render(<PageProbe context={context} remoteUrl="https://example.test/a.jpg" />);
    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
    await view.unmount();
  });

  it('Given no cache context, When mounted, Then it stays idle and retry does not acquire anything', async () => {
    const view = mountPage(<PageProbe context={null} />);
    await view.mountInitial();
    await view.click('retry');

    expect(view.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('');
    expect(mocks.acquire).not.toHaveBeenCalled();
    expect(mocks.resolve).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('Given 257 distinct page failures, When the oldest page mounts again, Then its forgotten failure allows a fresh acquire', async () => {
    mocks.acquire.mockResolvedValue(undefined);
    const { context } = createHookContext();

    const view = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/bound.jpg" pageIndex={0} />,
    );
    await view.mountInitial();
    for (let pageIndex = 1; pageIndex < 257; pageIndex += 1) {
      await view.render(
        <PageProbe
          context={context}
          remoteUrl="https://example.test/bound.jpg"
          pageIndex={pageIndex}
        />,
      );
    }
    expect(mocks.acquire).toHaveBeenCalledTimes(257);
    await view.unmount();

    mocks.acquire.mockClear();
    const newest = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/bound.jpg" pageIndex={256} />,
    );
    await newest.mountInitial();
    expect(newest.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    expect(mocks.acquire).not.toHaveBeenCalled();
    await newest.unmount();

    const oldest = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/bound.jpg" pageIndex={0} />,
    );
    await oldest.mountInitial();
    expect(mocks.acquire).toHaveBeenCalledTimes(1);
    await oldest.unmount();
  });

  it('Given a transient rate-limited page failure, When unmounting and remounting, Then it is not pinned in failedPages and recovers automatically', async () => {
    mocks.acquire.mockResolvedValueOnce({
      kind: 'failed',
      failure: {
        code: 'network',
        message: 'Rate limited',
        rateLimited: true,
        retryAfterMs: 2_000,
      },
    });
    mocks.acquire.mockResolvedValueOnce({
      objectUrl: 'blob:recovered-page',
      fromCache: false,
      byteSize: 64,
    });
    const { context } = createHookContext();

    const first = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/rate-limited.jpg" />,
    );
    await first.mountInitial();
    expect(first.container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
    await first.unmount();

    const second = mountPage(
      <PageProbe context={context} remoteUrl="https://example.test/rate-limited.jpg" />,
    );
    await second.mountInitial();
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
    expect(second.container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(second.container.querySelector('[data-testid="src"]')?.textContent).toBe(
      'blob:recovered-page',
    );
    await second.unmount();
  });
});

describe('usePageObjectUrl cached only', () => {
  it('Given a failed page, When its host works again, Then the page comes back without Retry', async () => {
    vi.useFakeTimers();
    mocks.acquire.mockReset();
    mocks.release.mockClear();
    mocks.acquire.mockResolvedValueOnce({
      kind: 'failed',
      failure: { code: 'network', message: 'The connection was reset.' },
    });
    mocks.acquire.mockResolvedValue({ objectUrl: 'blob:back', fromCache: false, byteSize: 1 });
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<Probe remoteUrl="https://back.test/page.jpg" />));
    expect(container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');

    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(container.querySelector('[data-testid="failed"]')?.textContent).toBe('false');
    expect(container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:back');

    await act(async () => root.unmount());
    expect(mocks.release).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it.each([
    ['at once', 0],
    ['after one more try', 1],
  ])(
    'Given a page the shop no longer has, told %s, Then it is not asked for again',
    async (_, before) => {
      vi.useFakeTimers();
      mocks.acquire.mockReset();
      const failed = (failure: object) => ({
        kind: 'failed',
        failure: { code: 'network', message: 'no', ...failure },
      });
      if (before > 0) mocks.acquire.mockResolvedValueOnce(failed({}));
      mocks.acquire.mockResolvedValue(failed({ gone: true }));
      const container = document.createElement('div');
      const root = createRoot(container);
      await act(async () =>
        root.render(<Probe remoteUrl={`https://gone${before}.test/page.jpg`} />),
      );
      await act(async () => vi.advanceTimersByTimeAsync(60 * 60_000));
      expect(mocks.acquire).toHaveBeenCalledTimes(before + 1);
      // Retry stays there for a reader who wants to look again.
      expect(container.querySelector('[data-testid="failed"]')?.textContent).toBe('true');
      // Nor when it scrolls out of view and back.
      await act(async () => root.render(null));
      await act(async () =>
        root.render(<Probe remoteUrl={`https://gone${before}.test/page.jpg`} />),
      );
      await act(async () => vi.advanceTimersByTimeAsync(60 * 60_000));
      expect(mocks.acquire).toHaveBeenCalledTimes(before + 1);
      await act(async () => root.unmount());
      vi.useRealTimers();
    },
  );

  it('Given a page that is not on this device, Then it stays empty, never fetches, and a full load still can', async () => {
    mocks.acquire.mockReset();
    mocks.resolve.mockReset();
    mocks.acquire.mockResolvedValue({ kind: 'miss' });
    const container = document.createElement('div');
    const root = createRoot(container);
    const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent;
    await act(async () => root.render(<Probe cachedOnly />));
    expect(mocks.acquire).toHaveBeenLastCalledWith(expect.anything(), { cachedOnly: true });
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect([text('failed'), text('src')]).toEqual(['false', '']);

    mocks.acquire.mockResolvedValue({ objectUrl: 'blob:full', fromCache: false, byteSize: 1 });
    await act(async () => root.render(<Probe />));
    expect(mocks.acquire).toHaveBeenLastCalledWith(expect.anything(), { cachedOnly: false });
    expect([text('failed'), text('src')]).toEqual(['false', 'blob:full']);
    await act(async () => root.unmount());
  });
});
