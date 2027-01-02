import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface MockRouter {
  readonly preloadRoute?: (options: { readonly to: string }) => Promise<void>;
}

const routerMock = vi.hoisted(() => ({
  current: {} as MockRouter,
}));

const swMock = vi.hoisted(() => ({
  state: 'idle' as 'idle' | 'waiting' | 'applying',
  listeners: new Set<() => void>(),
}));

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => routerMock.current,
}));

vi.mock('../../../lib/service-worker.js', () => ({
  getUpdateState: () => swMock.state,
  subscribeToUpdateState: (listener: () => void) => {
    swMock.listeners.add(listener);
    return () => swMock.listeners.delete(listener);
  },
}));

import { RoutePreloader } from '../RoutePreloader.js';

describe('RoutePreloader', () => {
  afterEach(() => {
    vi.useRealTimers();
    routerMock.current = {};
    swMock.state = 'idle';
    swMock.listeners.clear();
  });

  it('skips idle preloading without throwing when router.preloadRoute is absent', async () => {
    vi.useFakeTimers();
    routerMock.current = {};

    const { unmount } = render(<RoutePreloader />);
    await expect(vi.advanceTimersByTimeAsync(5_000)).resolves.toBeDefined();
    unmount();
  });

  it('skips idle preloading while a service worker update is waiting or applying', async () => {
    vi.useFakeTimers();
    const preloadRoute = vi.fn<(options: { readonly to: string }) => Promise<void>>(
      async () => undefined,
    );
    routerMock.current = { preloadRoute };
    swMock.state = 'waiting';

    const { unmount } = render(<RoutePreloader />);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(preloadRoute).not.toHaveBeenCalled();
    unmount();
  });

  it('warms primary routes during idle time when router.preloadRoute is provided', async () => {
    vi.useFakeTimers();
    const preloadRoute = vi.fn<(options: { readonly to: string }) => Promise<void>>(
      async () => undefined,
    );
    routerMock.current = { preloadRoute };

    const { unmount } = render(<RoutePreloader />);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(preloadRoute).toHaveBeenCalledWith({ to: '/discover' });
    expect(preloadRoute).toHaveBeenCalledWith({ to: '/library' });
    unmount();
  });
});
