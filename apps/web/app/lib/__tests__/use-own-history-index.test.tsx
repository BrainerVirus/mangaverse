/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOwnHistoryIndex } from '../use-own-history-index.js';

afterEach(cleanup);

/** A library that reports each mount, beside a title page whose loader the test holds. */
async function openLibrary() {
  const mounted = vi.fn<() => void>();
  // One stable callback, so React calls it for a new node only, never for a re-render.
  const onNode = (node: HTMLElement | null) => {
    if (node !== null) mounted();
  };
  function Page() {
    return <p ref={onNode}>Library page</p>;
  }
  const root = createRootRoute({ component: Outlet });
  const library = createRoute({
    getParentRoute: () => root,
    path: '/library',
    component: function Library() {
      return <Page key={useOwnHistoryIndex('/library')} />;
    },
  });
  const title = createRoute({
    getParentRoute: () => root,
    path: '/manga',
    loader: () => new Promise<void>(() => {}),
    pendingMs: 60_000,
    component: () => <p>Title page</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([library, title]),
    history: createMemoryHistory({ initialEntries: ['/library'] }),
  });
  render(<RouterProvider router={router as never} />);
  await screen.findByText('Library page');
  return { router, mounted };
}

describe('useOwnHistoryIndex', () => {
  it('Given a title is still loading, When the URL has already moved on, Then the page being left never remounts, nor on a quick Back', async () => {
    const { router, mounted } = await openLibrary();
    expect(mounted).toHaveBeenCalledTimes(1);

    await act(async () => {
      void router.navigate({ to: '/manga' });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(router.state.location.pathname).toBe('/manga');
    expect(screen.getByText('Library page')).toBeInTheDocument();
    expect(mounted).toHaveBeenCalledTimes(1);

    await act(async () => {
      router.history.back();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(router.state.location.pathname).toBe('/library');
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('Given the page is open, When a fresh entry of the same page opens, Then it re-seeds; replacing the entry does not', async () => {
    const { router, mounted } = await openLibrary();

    await act(() =>
      router.navigate({ to: '/library', search: { q: 'a' } as never, replace: true }),
    );
    expect(mounted).toHaveBeenCalledTimes(1);

    await act(() => router.navigate({ to: '/library', search: {} as never }));
    expect(mounted).toHaveBeenCalledTimes(2);
  });
});
