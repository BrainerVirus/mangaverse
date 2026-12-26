/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type * as RouterModule from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocaleScope } from '@/i18n/LocaleScope.js';

import { build, listing } from './model/store-fixtures.js';
import type { Store } from './use-store.js';

const mocks = vi.hoisted(() => ({
  store: {} as Partial<Store>,
  navigate: vi.fn<() => void>(),
}));
vi.mock('./use-store.js', () => ({ useStore: () => mocks.store }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  useNavigate: () => mocks.navigate,
  Navigate: ({ to, search }: { to: string; search: object }) => (
    <p>{`goes to ${to} ${JSON.stringify(search)}`}</p>
  ),
  Link: ({ children }: { children: string }) => <a href="/extensions">{children}</a>,
}));

import { StoreLink } from './StoreLink.js';

const kumo = listing('kumo');
function open(recipeUrl: string, store: Partial<Store> = {}) {
  mocks.store = {
    state: 'open',
    unreadable: false,
    catalog: { sources: [kumo] } as unknown as NonNullable<Store['catalog']>,
    installed: [],
    sources: build({ listings: [kumo] }),
    canSignIn: true,
    ...store,
  };
  return render(
    <LocaleScope>
      <StoreLink recipeUrl={recipeUrl} />
    </LocaleScope>,
  );
}

afterEach(cleanup);

describe('StoreLink', () => {
  it('opens the details of a source the store has', () => {
    open(kumo.bundleUrl);
    expect(screen.getByText('goes to /extensions {"source":"kumo"}')).toBeVisible();
  });

  it('explains a source the store does not have, and leads to the store', () => {
    open('https://elsewhere.example/recipe.json');
    expect(screen.getByRole('heading', { name: 'This source is not in the store' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open the store' })).toBeVisible();
    expect(screen.queryByText(/goes to/)).toBeNull();
  });

  it('decides nothing while the store loads', () => {
    open(kumo.bundleUrl, { state: 'loading' });
    expect(screen.getByTestId('store-link-loading')).toBeInTheDocument();
    expect(screen.queryByText(/goes to|not in the store/)).toBeNull();
  });

  it('asks a signed-out reader to sign in with an h1, but opens what they have', () => {
    open(kumo.bundleUrl, { state: 'signed-out', sources: [] });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Sign in with your account' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible();
    cleanup();
    open(kumo.bundleUrl, { state: 'signed-out' });
    expect(screen.getByText(/goes to/)).toBeVisible();
  });

  it('uses an h1 for offline and failed store states', () => {
    open(kumo.bundleUrl, { state: 'offline', sources: [] });
    expect(screen.getByRole('heading', { level: 1, name: 'You are offline' })).toBeVisible();
    cleanup();
    open(kumo.bundleUrl, { state: 'failed', sources: [], retryFirst: () => undefined });
    expect(screen.getByRole('heading', { level: 1, name: 'The store did not open' })).toBeVisible();
  });

  it('shows the unreadable error instead of falling through when local storage failed', () => {
    open(kumo.bundleUrl, { state: 'loading', unreadable: true });
    expect(screen.getByText('The store could not be read')).toBeVisible();
    expect(
      screen.getByText('The saved data on this device did not open. Reload the app to try again.'),
    ).toBeVisible();
    expect(screen.queryByText(/goes to|not in the store/)).toBeNull();
  });

  it('asks for an app update when the store is too new and the linked source is unknown', () => {
    open(kumo.bundleUrl, { state: 'needs-app-update', catalog: null, sources: [] });
    expect(
      screen.getByRole('heading', { level: 1, name: 'The store needs a newer MangaVerse' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Update the app' })).toBeVisible();
    expect(screen.queryByText(/not in the store/)).toBeNull();
    cleanup();
    // An earlier cached catalog that still knows the source opens it directly.
    open(kumo.bundleUrl, { state: 'needs-app-update' });
    expect(screen.getByText('goes to /extensions {"source":"kumo"}')).toBeVisible();
  });
});
