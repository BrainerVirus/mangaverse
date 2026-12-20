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
}: {
  readonly providerId?: string;
  readonly mangaId?: string;
  readonly remoteUrl?: string;
  readonly userProvided?: boolean;
  readonly enabled?: boolean;
}) {
  const { failed, src, cacheReady } = useCoverObjectUrl({
    providerId,
    mangaId,
    remoteUrl,
    userProvided,
    enabled,
  });
  return (
    <div>
      <output data-testid="ready">{String(cacheReady)}</output>
      <output data-testid="failed">{String(failed)}</output>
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

  it('Given a cached cover, When it resolves, Then the URL is shown without maintenance and revoked on unmount', async () => {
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
    expect(revoked).toEqual(['blob:cover-1']);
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
      db,
      adapter,
      providerId: 'prov',
      mangaId: 'manga',
      remoteUrl: 'https://custom.example/a.jpg',
      userProvided: true,
    });
    await view.unmount();
  });

  it('Given a resolved cover, When the cache context changes, Then the old URL is revoked and the cover resolves again', async () => {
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

    expect(first.revoked).toEqual(['blob:first']);
    expect(view.container.querySelector('[data-testid="src"]')?.textContent).toBe('blob:second');
    await view.unmount();
    expect(second.revoked).toEqual(['blob:second']);
  });
});
