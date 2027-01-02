import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface MockRouter {
  readonly preloadRoute?: (options: { readonly to: string }) => Promise<void>;
}

const routerMock = vi.hoisted(() => ({
  current: {} as MockRouter,
}));

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => routerMock.current,
}));

import { RoutePreloader } from '../RoutePreloader.js';

describe('RoutePreloader', () => {
  afterEach(() => {
    vi.useRealTimers();
    routerMock.current = {};
  });

  it('skips idle preloading without throwing when router.preloadRoute is absent', async () => {
    vi.useFakeTimers();
    routerMock.current = {};

    const { unmount } = render(<RoutePreloader />);
    await expect(vi.advanceTimersByTimeAsync(5_000)).resolves.toBeDefined();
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
