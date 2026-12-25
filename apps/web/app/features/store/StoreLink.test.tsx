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

const mocks = vi.hoisted(() => ({ store: {} as Partial<Store> }));
vi.mock('./use-store.js', () => ({ useStore: () => mocks.store }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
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

  it('asks a signed-out reader to sign in, but opens what they have', () => {
    open(kumo.bundleUrl, { state: 'signed-out', sources: [] });
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible();
    cleanup();
    open(kumo.bundleUrl, { state: 'signed-out' });
    expect(screen.getByText(/goes to/)).toBeVisible();
  });
});
