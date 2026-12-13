/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
}));

vi.mock('../../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retry,
}));

vi.mock('../../sync/components/SyncSettingsSection.js', () => ({
  SyncSettingsSection: (props: { dbReady: boolean; surface?: string }) => (
    <output
      data-testid="sync-section"
      data-ready={String(props.dbReady)}
      data-surface={props.surface ?? ''}
    />
  ),
}));

import { LandingPage } from '../LandingPage.js';
import { safeInternalPath } from '../paths.js';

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
  const onboardingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/onboarding',
    component: () => <div>Onboarding stub</div>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, onboardingRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  return render(<RouterProvider router={router} />);
}

beforeEach(() => {
  mocks.db = { id: 'fake-db' };
  mocks.dbStatus = 'ready';
  mocks.retry.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LandingPage welcome view', () => {
  it('offers local reading and the invite sign-in path', async () => {
    renderLanding('/');

    expect(await screen.findByText('MangaVerse')).toBeVisible();
    expect(
      screen.getByText(
        'Read manga, comics and webtoons. Your library stays on this device unless you choose to sync it.',
      ),
    ).toBeVisible();
    // Proposal §3.5 Landing: the three value lines under the promise.
    expect(screen.getByText('Works offline')).toBeVisible();
    expect(screen.getByText('Private — reading needs no account')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Start reading locally' })).toHaveAttribute(
      'href',
      '/onboarding',
    );
    const signIn = screen.getByRole('link', { name: 'Sign in if invited' });
    expect(signIn.getAttribute('href')).toContain('signIn=true');
    expect(screen.queryByTestId('sync-section')).toBeNull();
  });

  it('clicking sign-in swaps the welcome actions for the sign-in form', async () => {
    renderLanding('/');

    fireEvent.click(await screen.findByRole('link', { name: 'Sign in if invited' }));

    expect(await screen.findByTestId('sync-section')).toHaveAttribute('data-ready', 'true');
    expect(screen.getByTestId('sync-section')).toHaveAttribute('data-surface', 'plain');
    expect(screen.queryByRole('link', { name: 'Sign in if invited' })).toBeNull();
  });
});

describe('LandingPage sign-in view', () => {
  it('keeps the redirect destination on the way back to welcome', async () => {
    renderLanding('/?signIn=true&redirect=/reader/abc');

    expect(await screen.findByTestId('sync-section')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Start reading locally' })).toHaveAttribute(
      'href',
      '/onboarding',
    );
    const back = screen.getByRole('link', { name: 'Back to welcome' });
    expect(back.getAttribute('href')).toContain('redirect=%2Freader%2Fabc');
    expect(back.getAttribute('href')).not.toContain('signIn');

    fireEvent.click(back);
    await waitFor(() => expect(screen.queryByTestId('sync-section')).toBeNull());
    expect(screen.getByRole('link', { name: 'Sign in if invited' })).toBeVisible();
    // The redirect survives the round trip to welcome and back into sign-in.
    const again = screen.getByRole('link', { name: 'Sign in if invited' });
    expect(again.getAttribute('href')).toContain('redirect=%2Freader%2Fabc');
  });

  it('while the database is still loading, the sign-in form learns it is not ready', async () => {
    mocks.dbStatus = 'loading';
    renderLanding('/?signIn=true');

    expect(await screen.findByTestId('sync-section')).toHaveAttribute('data-ready', 'false');
  });

  it('a failed database shows the retry message instead of the form', async () => {
    mocks.dbStatus = 'error';
    renderLanding('/?signIn=true');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t open your library to sign in.',
    );
    expect(screen.queryByTestId('sync-section')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.retry).toHaveBeenCalledTimes(1);
  });
});
