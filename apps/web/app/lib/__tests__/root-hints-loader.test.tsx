import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';

// What the static shells' SPA fallback handed back for `/_serverFn/*`: the server-fn client
// returns a raw `Response` for a 200 text/html answer.
const mocks = vi.hoisted(() => ({
  readOnboardingCookieServer: vi.fn<() => Promise<unknown>>(
    async () => new Response('<!doctype html>'),
  ),
  readLocaleServer: vi.fn<() => Promise<unknown>>(async () => new Response('<!doctype html>')),
  log: vi.fn<(error: unknown, source: string) => void>(),
}));

vi.mock('../onboarding-cookie-fn.js', () => mocks);
vi.mock('../app-feedback.js', () => ({ feedback: { log: mocks.log } }));

import { loadRootHints } from '../root-hints-loader.js';
import { normalizeRootHints, readClientRootHints } from '../root-hints.js';
import { cookieLocale } from '../../i18n/locale.js';
import { RootErrorPage, RouteErrorPage } from '../../components/StatusPages.js';

function clearCookies() {
  for (const name of ['mangaverse_onboarding', 'mv-locale']) {
    document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
}

beforeEach(() => {
  clearCookies();
  mocks.readOnboardingCookieServer.mockClear();
  mocks.readLocaleServer.mockClear();
  mocks.log.mockClear();
});

afterEach(() => {
  clearCookies();
  document.body.innerHTML = '';
});

describe('readClientRootHints', () => {
  it('reads the same cookies the server functions read', () => {
    expect(readClientRootHints('a=1; mangaverse_onboarding=done; mv-locale=pt-br')).toEqual([
      'done',
      'pt-BR',
    ]);
    expect(readClientRootHints('mangaverse_onboarding=setup')).toEqual(['setup', 'system']);
    expect(readClientRootHints('')).toEqual([null, 'system']);
    expect(readClientRootHints('mangaverse_onboarding=nope; mv-locale=xx')).toEqual([null, 'en']);
  });
});

describe('normalizeRootHints', () => {
  it('replaces any malformed loader data with first-visit hints', () => {
    const html = new Response('<!doctype html>');
    expect(normalizeRootHints([html, html])).toEqual([null, 'system']);
    expect(normalizeRootHints(undefined)).toEqual([null, 'system']);
    expect(normalizeRootHints(['done', 42])).toEqual([null, 'system']);
    expect(normalizeRootHints(['done', 'es'])).toEqual(['done', 'es']);
  });

  it('cookieLocale never throws on a non-string', () => {
    expect(cookieLocale(new Response('x') as never)).toBe('en');
  });
});

describe('loadRootHints in the browser', () => {
  it('Given a static shell, When the root reloads, Then it reads cookies and never calls /_serverFn', async () => {
    document.cookie = 'mangaverse_onboarding=done; Path=/';
    document.cookie = 'mv-locale=es; Path=/';

    await expect(loadRootHints()).resolves.toEqual(['done', 'es']);
    expect(mocks.readOnboardingCookieServer).not.toHaveBeenCalled();
    expect(mocks.readLocaleServer).not.toHaveBeenCalled();
    expect(mocks.log).not.toHaveBeenCalled();
  });
});

/**
 * The owner's crash: on the served static shell a second click on Discover is a same-location
 * navigation, which reruns the root loader. The root document then read the locale hint with
 * `cookieLocale(...)` and threw, and the root error page stayed on every later route.
 */
async function renderShell() {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRootRoute({
    loader: loadRootHints,
    component: function Shell() {
      const [onboarding, locale] = normalizeRootHints(root.useLoaderData());
      return (
        <div>
          <nav>
            <Link to="/discover">Discover</Link>
            <Link to="/library">Library</Link>
          </nav>
          <p data-testid="hints">{`${String(onboarding)}:${cookieLocale(locale)}`}</p>
          <Outlet />
        </div>
      );
    },
    errorComponent: RootErrorPage,
  });
  const discover = createRoute({
    getParentRoute: () => root,
    path: '/discover',
    component: () => <h1>Discover page</h1>,
  });
  const library = createRoute({
    getParentRoute: () => root,
    path: '/library',
    component: () => <h1>Library page</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([discover, library]),
    history: createMemoryHistory({ initialEntries: ['/library'] }),
    defaultErrorComponent: RouteErrorPage,
  });
  await act(async () => {
    createRoot(host).render(<RouterProvider router={router as never} />);
    await router.load();
  });
  return router;
}

const click = async (name: string) => {
  const anchor = [...document.querySelectorAll('a')].find((node) => node.textContent === name);
  if (anchor === undefined) throw new Error(`no link ${name}`);
  await act(async () => {
    anchor.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

describe('same-location navigation on a static shell', () => {
  it('Given Discover is open, When Discover is clicked again, Then the shell keeps rendering', async () => {
    document.cookie = 'mv-locale=es; Path=/';
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderShell();

    for (let index = 0; index < 4; index += 1) await click('Discover');

    expect(document.body.textContent).toContain('Discover page');
    expect(document.body.textContent).not.toContain('Something went wrong');
    expect(document.querySelector('[data-testid="hints"]')?.textContent).toBe('null:es');
    expect(mocks.readLocaleServer).not.toHaveBeenCalled();

    await click('Library');
    expect(document.body.textContent).toContain('Library page');
    consoleError.mockRestore();
  });
});
