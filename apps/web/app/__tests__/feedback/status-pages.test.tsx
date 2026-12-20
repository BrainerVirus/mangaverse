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
import {
  InviteExpiredPage,
  NotFoundPage,
  RootErrorPage,
  RouteErrorPage,
} from '../../components/StatusPages.js';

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

  it('Given a chosen status style and animation, When the root fails outside every provider, Then the crash page wears them', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.documentElement.dataset.statusStyle = 'hanko-kun';
    document.documentElement.dataset.statusAnimation = 'stamp-impact';
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRootRoute({
      component: () => {
        throw new Error(SECRET);
      },
      errorComponent: RootErrorPage,
    });
    const router = createRouter({
      routeTree: root.addChildren([]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    await act(async () => {
      createRoot(host).render(<RouterProvider router={router as never} />);
      await router.load();
    });

    const art = document.querySelector('svg[data-slot="theme-pet"]');
    expect(art?.getAttribute('data-scene')).toBe('crash');
    expect(art?.getAttribute('data-art')).toBe('hanko-kun');
    expect(art?.getAttribute('data-anim')).toBe('stamp-impact');
    expect(art?.getAttribute('aria-label')).toBe('Hanko-kun, dizzy after a crash');
    delete document.documentElement.dataset.statusStyle;
    delete document.documentElement.dataset.statusAnimation;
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

  it('Given an unknown URL, Then the 404 is one h1 with focus, a labelled pet, a library search and both destinations', async () => {
    document.documentElement.dataset.pet = 'kon';
    await renderAt('/nowhere');

    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.activeElement).toBe(document.querySelector('h1'));
    const pet = document.querySelector('svg[data-slot="theme-pet"]');
    expect(pet).toHaveAttribute('data-pet', 'kon');
    expect(pet).toHaveAttribute('data-scene', 'notfound');
    expect(pet).toHaveAttribute('role', 'img');
    expect(pet?.getAttribute('aria-label')).toMatch(/404/);
    expect(document.querySelector('search form input[name="q"]')).not.toBeNull();
    expect(link('Go to Discover')?.getAttribute('href')).toBe('/discover');
    delete document.documentElement.dataset.pet;
  });

  it('Given a 404, When a title is searched, Then Search opens with that query', async () => {
    const { router } = await renderAt('/nowhere');
    const input = document.querySelector<HTMLInputElement>('search form input[name="q"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        input,
        ' berserk ',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.form!.requestSubmit();
    });
    await settle();
    expect(router.state.location.pathname).toBe('/search');
    expect(router.state.location.search).toMatchObject({ q: 'berserk' });
  });

  it('Given a route error, Then the page stays in the shell with a worried pet, a polite status and no alert role', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderAt('/crash');
    expect(document.querySelector('[data-testid="shell"]')).not.toBeNull();
    expect(document.querySelector('svg[data-slot="theme-pet"]')).toHaveAttribute(
      'data-scene',
      'error',
    );
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('output[data-slot="status-page-copy"] h1')?.textContent).toBe(
      'Something went wrong',
    );
    expect(document.activeElement).toBe(document.querySelector('h1'));
    consoleError.mockRestore();
  });

  it('Given the root crashed, Then the chromeless page is an alert with a dizzy pet, no shell and a hard-reload way out', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('location', {
      href: 'http://localhost/',
      pathname: '/library',
      reload: vi.fn<() => void>(),
    });
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRootRoute({
      component: () => {
        throw new Error(SECRET);
      },
      errorComponent: RootErrorPage,
    });
    const router = createRouter({
      routeTree: root.addChildren([]),
      history: createMemoryHistory({ initialEntries: ['/library'] }),
    });
    await act(async () => {
      createRoot(host).render(<RouterProvider router={router as never} />);
      await router.load();
    });
    const alert = document.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.querySelector('svg[data-slot="theme-pet"]')).toHaveAttribute(
      'data-scene',
      'crash',
    );
    expect(document.querySelector('[data-testid="shell"]')).toBeNull();
    // Technical details carry the error type and path, never the thrown text.
    expect(document.body.textContent).toContain('Technical details');
    expect(document.body.textContent).not.toContain('internal.db.handle');
    vi.unstubAllGlobals();
    consoleError.mockRestore();
  });
});

describe('expired invite page', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('Given an expired invite, Then a chromeless worried pet page offers sign-in or local entry', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRootRoute({ component: InviteExpiredPage });
    const router = createRouter({
      routeTree: root.addChildren([]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    await act(async () => {
      createRoot(host).render(<RouterProvider router={router as never} />);
      await router.load();
    });

    expect(document.querySelector('[data-testid="shell"]')).toBeNull();
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.activeElement).toBe(document.querySelector('h1'));
    expect(document.querySelector('h1')?.textContent).toBe('This invite link has expired');
    const pet = document.querySelector('svg[data-slot="theme-pet"]');
    expect(pet).toHaveAttribute('data-scene', 'invite');
    expect(pet).toHaveAttribute('role', 'img');
    expect(pet?.getAttribute('aria-label')).toMatch(/expired/);
    expect(document.querySelector('output[data-slot="status-page-copy"]')).not.toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(link('Email me a code')?.getAttribute('href')).toBe('/?signIn=true');
    expect(link('Use a different email')?.getAttribute('href')).toBe('/?signIn=true');
    expect(link('Continue without an account')?.getAttribute('href')).toBe('/onboarding');
  });
});
