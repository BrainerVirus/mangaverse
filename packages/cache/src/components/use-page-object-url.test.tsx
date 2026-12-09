// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import type { CoverCacheContextValue } from './CoverCacheProvider.js';

const mocks = vi.hoisted(() => ({
  acquire: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  resolve: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  release: vi.fn<() => Promise<void>>(async () => {}),
}));

vi.mock('../page-object-url-registry.js', () => ({
  acquirePageObjectUrl: mocks.acquire,
  releasePageObjectUrl: mocks.release,
}));
vi.mock('../page-cache-store.js', () => ({
  resolvePageObjectUrl: mocks.resolve,
}));

import { usePageObjectUrl } from './use-page-object-url.js';

const context = {
  db: {},
  adapter: {
    blobStorage: {
      revokeObjectUrl: async () => ({ ok: true, value: undefined }),
    },
  },
} as unknown as CoverCacheContextValue;

function Probe() {
  const { failed, src, retry } = usePageObjectUrl({
    context,
    providerId: 'prov',
    mangaId: 'manga',
    chapterId: 'chapter',
    pageIndex: 0,
    remoteUrl: 'https://example.test/page-1.jpg',
    retention: 'read',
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
