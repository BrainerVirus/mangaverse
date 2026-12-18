import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { NotFoundPage, RootErrorPage, RouteErrorPage } from '../../components/StatusPages.js';

const link = (name: string) =>
  [...document.querySelectorAll('a')].find((anchor) => anchor.textContent === name);

const SECRET = 'TypeError: internal.db.handle is not a function';

const crashState = { broken: true };

async function renderAt(path: string) {
  const onCatch = vi.fn<(error: Error) => void>();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRootRoute({
    component: () => (
      <div>
        <nav data-testid="shell">shell nav</nav>
        <Outlet />
      </div>
    ),
  });
  const crash = createRoute({
    getParentRoute: () => root,
    path: '/crash',
    component: () => {
      if (crashState.broken) throw new Error(SECRET);
      return <p>crash page recovered</p>;
    },
  });
  const library = createRoute({
    getParentRoute: () => root,
    path: '/library',
    component: () => <p>library page</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([crash, library]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultErrorComponent: RouteErrorPage,
    defaultNotFoundComponent: NotFoundPage,
    defaultOnCatch: onCatch,
  });
  await act(async () => {
    createRoot(host).render(<RouterProvider router={router as never} />);
    await router.load();
  });
  return { onCatch, router };
}

const button = (name: string) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === name);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe('status pages', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    crashState.broken = true;
  });

  it('Given a route crashed, When Back to library is used, Then the shell stays and the library renders', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderAt('/crash');
    expect(document.querySelector('[data-testid="shell"]')).not.toBeNull();

    await act(async () => {
      link('Back to library')?.click();
    });
    await settle();

    expect(document.body.textContent).toContain('library page');
    expect(document.body.textContent).not.toContain('Something went wrong');
    expect(document.querySelector('[data-testid="shell"]')).not.toBeNull();
    consoleError.mockRestore();
  });

  it('Given a route crashed and its cause cleared, When Retry is pressed, Then the page renders again', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderAt('/crash');
    crashState.broken = false;

    await act(async () => {
      button('Retry')?.click();
    });
    await settle();

    expect(document.body.textContent).toContain('crash page recovered');
    expect(document.body.textContent).not.toContain('Something went wrong');
    consoleError.mockRestore();
  });

  it('Given the root itself failed, When Retry or Back to library is used, Then a fresh document loads', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.fn<() => void>();
    vi.stubGlobal('location', { href: 'http://localhost/library', pathname: '/library', reload });
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRootRoute({
      component: () => {
        throw new Error(SECRET);
      },
      errorComponent: RootErrorPage,
    });
    const library = createRoute({
      getParentRoute: () => root,
      path: '/library',
      component: () => <p>library page</p>,
    });
    const router = createRouter({
      routeTree: root.addChildren([library]),
      history: createMemoryHistory({ initialEntries: ['/library'] }),
      defaultErrorComponent: RouteErrorPage,
    });
    await act(async () => {
      createRoot(host).render(<RouterProvider router={router as never} />);
      await router.load();
    });

    expect(document.body.textContent).toContain('Something went wrong');
    expect(document.body.textContent).not.toContain('internal.db.handle');
    await act(async () => {
      button('Retry')?.click();
    });
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    consoleError.mockRestore();
  });

  it('Given a route throws internal text, When it renders, Then recovery shows and the text is hidden', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { onCatch } = await renderAt('/crash');

    expect(document.body.textContent).toContain('Something went wrong');
    expect(document.body.textContent).toContain('Retry');
    expect(link('Back to library')?.getAttribute('href')).toBe('/library');
    expect(document.body.textContent).not.toContain('internal.db.handle');
    expect(onCatch).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('Given an unknown URL, When it loads, Then a 404 offers a way back to the library', async () => {
    await renderAt('/nowhere/at/all');

    expect(document.querySelector('h1')?.textContent).toBe('Page not found');
    expect(link('Back to library')?.getAttribute('href')).toBe('/library');
  });
});
