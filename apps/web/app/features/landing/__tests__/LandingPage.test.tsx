/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';

const mocks = vi.hoisted(() => ({
  db: { id: 'fake-db' } as unknown,
  dbStatus: 'ready' as string,
  retry: vi.fn<() => void>(),
  config: null as unknown,
  gateRequired: false,
}));

vi.mock('../../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retry,
}));

vi.mock('../../sync/config.js', () => ({
  readSyncConfig: () => mocks.config,
}));

vi.mock('../../../lib/account-gate.js', () => ({
  accountGateRequired: () => mocks.gateRequired,
}));

vi.mock('../../sync/components/SignInGate.js', () => ({
  SignInGate: (props: {
    dbReady: boolean;
    dbFailed?: boolean;
    autoFocusEmail?: boolean;
    onRetryDb?: () => void;
  }) => (
    <div
      data-testid="sign-in-gate"
      data-ready={String(props.dbReady)}
      data-failed={String(props.dbFailed ?? false)}
      data-autofocus={String(props.autoFocusEmail ?? false)}
    >
      {props.dbFailed ? (
        <>
          <p role="alert">Couldn’t open your library to sign in.</p>
          <button type="button" onClick={props.onRetryDb}>
            Try again
          </button>
        </>
      ) : props.dbReady ? (
        <div>Gate form stub</div>
      ) : (
        <output>Opening sign-in…</output>
      )}
    </div>
  ),
}));

import { LandingPage } from '../LandingPage.js';
import { safeInternalPath } from '../paths.js';

const CONFIG = { url: 'https://sync.example', anonKey: 'anon-key' };

function renderLanding(initialEntry: string) {
  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    validateSearch: (search: Record<string, unknown>) => {
      const next: { signIn?: true; redirect?: string } = {};
      if (search.signIn === true) next.signIn = true;
      const destination = safeInternalPath(
        typeof search.redirect === 'string' ? search.redirect : undefined,
      );
      if (destination !== null) next.redirect = destination;
      return next;
    },
    component: LandingPage,
  });
  const libraryRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/library',
    component: () => <div>Library stub</div>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, libraryRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  return render(<RouterProvider router={router} />);
}

beforeEach(() => {
  mocks.db = { id: 'fake-db' };
  mocks.dbStatus = 'ready';
  mocks.retry.mockReset();
  mocks.config = CONFIG;
  mocks.gateRequired = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LandingPage local-first build', () => {
  it('offers the hero promise, local reading and the invite sign-in path in one action card', async () => {
    renderLanding('/');

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Your manga shelf, everywhere you read.',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'A calm, local-first reader for manga, comics and webtoons. Sign in to sync, or just start reading.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Invite-only preview')).toBeVisible();
    expect(screen.getByText('Local-first')).toBeInTheDocument();
    expect(screen.getByText('Optional sync')).toBeInTheDocument();
    expect(screen.getByText('Private')).toBeInTheDocument();
    const start = screen.getByRole('link', { name: 'Start reading locally' });
    expect(start).toHaveAttribute('href', '/library');
    // Welcome panel actions are a full-width stack of the same lg button shape.
    expect(start).toHaveClass('w-full', 'min-h-11');
    const signIn = screen.getByRole('link', { name: 'Sign in if invited' });
    expect(signIn.getAttribute('href')).toContain('signIn=true');
    expect(signIn).toHaveClass('w-full', 'min-h-11');
    expect(document.querySelectorAll('[data-landing-panel]')).toHaveLength(1);
    expect(screen.queryByTestId('sign-in-gate')).toBeNull();
  });

  it('keeps the one action Card and the hero in place when sign-in opens, and preserves the redirect', async () => {
    renderLanding('/?redirect=/reader/abc');

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Your manga shelf, everywhere you read.',
    });
    const panel = document.querySelector('[data-landing-panel]');
    expect(panel).not.toBeNull();

    const signIn = screen.getByRole('link', { name: 'Sign in if invited' });
    expect(signIn.getAttribute('href')).toContain('redirect=%2Freader%2Fabc');
    fireEvent.click(signIn);

    expect(await screen.findByTestId('sign-in-gate')).toHaveAttribute('data-ready', 'true');
    expect(screen.getByTestId('sign-in-gate')).toHaveAttribute('data-autofocus', 'true');
    // Same Card element and same hero heading across the state change.
    expect(document.querySelector('[data-landing-panel]')).toBe(panel);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
    ).toBe(heading);
    expect(screen.queryByRole('link', { name: 'Sign in if invited' })).toBeNull();
    const continueLocal = screen.getByRole('link', { name: 'Continue without an account' });
    expect(continueLocal).toHaveAttribute('href', '/library');
    expect(continueLocal).toHaveClass('w-full');
    const back = screen.getByRole('link', { name: 'Back to welcome' });
    expect(back.getAttribute('href')).toContain('redirect=%2Freader%2Fabc');
    expect(back.getAttribute('href')).not.toContain('signIn');

    fireEvent.click(back);
    await waitFor(() => expect(screen.queryByTestId('sign-in-gate')).toBeNull());
    expect(screen.getByRole('link', { name: 'Sign in if invited' }).getAttribute('href')).toContain(
      'redirect=%2Freader%2Fabc',
    );
  });

  it('explains an unconfigured sync build and offers only local reading, never a dead sign-in', async () => {
    mocks.config = null;
    renderLanding('/?signIn=true');

    expect(await screen.findByText(/Sync isn’t configured in this build/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Start reading locally' })).toHaveAttribute(
      'href',
      '/library',
    );
    expect(screen.queryByRole('link', { name: 'Sign in if invited' })).toBeNull();
    expect(screen.queryByTestId('sign-in-gate')).toBeNull();
    expect(screen.queryByText('Invite-only preview')).toBeNull();
  });

  it('keeps the redirect destination on the way back to welcome', async () => {
    renderLanding('/?signIn=true&redirect=/reader/abc');

    expect(await screen.findByTestId('sign-in-gate')).toBeVisible();
    const continueLocal = screen.getByRole('link', { name: 'Continue without an account' });
    expect(continueLocal).toHaveAttribute('href', '/library');
    expect(continueLocal).toHaveClass('w-full');
    const back = screen.getByRole('link', { name: 'Back to welcome' });
    expect(back.getAttribute('href')).toContain('redirect=%2Freader%2Fabc');
    expect(back.getAttribute('href')).not.toContain('signIn');

    fireEvent.click(back);
    await waitFor(() => expect(screen.queryByTestId('sign-in-gate')).toBeNull());
    expect(screen.getByRole('link', { name: 'Sign in if invited' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign in if invited' }).getAttribute('href')).toContain(
      'redirect=%2Freader%2Fabc',
    );
  });
});

describe('LandingPage hosted account gate', () => {
  beforeEach(() => {
    mocks.gateRequired = true;
  });

  it('opens straight into the focused sign-in gate with online copy and no local-only prompts', async () => {
    renderLanding('/?redirect=/settings/app');

    expect(await screen.findByTestId('sign-in-gate')).toHaveAttribute('data-ready', 'true');
    expect(screen.getByTestId('sign-in-gate')).toHaveAttribute('data-autofocus', 'false');
    expect(screen.queryByRole('link', { name: 'Start reading locally' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Sign in if invited' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Continue without an account' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Back to welcome' })).toBeNull();
    expect(screen.queryByText('Local-first')).toBeNull();
    expect(screen.queryByText('Optional sync')).toBeNull();
    expect(screen.queryByText(/works offline/i)).toBeNull();
    expect(screen.getByText('Synced library')).toBeInTheDocument();
  });

  it('while the database is loading, shows the skeleton status and never the Sync panel text', async () => {
    mocks.dbStatus = 'loading';
    renderLanding('/?signIn=true');

    expect(await screen.findByTestId('sign-in-gate')).toHaveAttribute('data-ready', 'false');
    expect(screen.getByText('Opening sign-in…')).toBeInTheDocument();
    expect(screen.queryByText(/Sync status loads with your library/)).toBeNull();
    expect(screen.queryByText(/Sync isn’t configured/)).toBeNull();
  });

  it('a failed database shows the retry message instead of the form', async () => {
    mocks.dbStatus = 'error';
    renderLanding('/?signIn=true');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t open your library to sign in.',
    );
    expect(screen.getByTestId('sign-in-gate')).toHaveAttribute('data-failed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.retry).toHaveBeenCalledTimes(1);
  });
});

describe('LandingPage after a sign-in on it', () => {
  it('stays whole when the address moves on to the next page', async () => {
    mocks.gateRequired = true;
    // The gate draws the landing outside the routes, as here.
    const rootRoute = createRootRoute({ component: LandingPage });
    const routes = ['/', '/discover'].map((path) =>
      createRoute({ getParentRoute: () => rootRoute, path }),
    );
    const router = createRouter({
      routeTree: rootRoute.addChildren(routes),
      history: createMemoryHistory({ initialEntries: ['/?redirect=/discover'] }),
    });
    render(<RouterProvider router={router} />);
    const gate = await screen.findByTestId('sign-in-gate');

    await act(() => router.navigate({ to: '/discover' }));

    expect(router.state.location.pathname).toBe('/discover');
    expect(screen.getByTestId('sign-in-gate')).toBe(gate);
    expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
