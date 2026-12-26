/**
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@app/shared';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn<(...args: never[]) => Promise<unknown>>(),
  prepareFromUrl: vi.fn<(...args: never[]) => Promise<unknown>>(),
  confirm: vi.fn<(...args: never[]) => Promise<unknown>>(),
  trust: vi.fn<(...args: never[]) => Promise<unknown>>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  createUserInitiatedFetch: vi.fn<() => typeof fetch>(),
  refreshRecipeProviderBindings: vi.fn<(...args: never[]) => Promise<void>>(),
  syncAllowlist: vi.fn<(...args: never[]) => Promise<unknown>>(),
  userFetch: vi.fn<typeof fetch>(),
}));

vi.mock('@app/extensions', () => ({
  confirmRecipeInstall: mocks.confirm,
  prepareRecipeInstall: mocks.prepare,
  prepareRecipeInstallFromUrl: mocks.prepareFromUrl,
  trustCustomPublisherKey: mocks.trust,
  extensionsQueryKeys: { all: ['extensions'] },
}));

vi.mock('@/features/search', () => ({
  discoverQueryKeys: { providers: () => ['discover', 'providers'] },
  searchQueryKeys: { providers: () => ['search', 'providers'] },
}));

vi.mock('../local-db.js', () => ({ flushLocalDb: mocks.flushLocalDb }));
vi.mock('../provider-fetch.js', () => ({
  createUserInitiatedFetch: mocks.createUserInitiatedFetch,
}));
vi.mock('../provider-registry.js', () => ({
  refreshRecipeProviderBindings: mocks.refreshRecipeProviderBindings,
}));
vi.mock('../provider-allowlist-sync.js', () => ({
  syncProviderNetworkAllowlistReported: mocks.syncAllowlist,
}));

import { useRecipeInstall } from '../use-recipe-install.js';

const db = { id: 'fake-db' } as never;
const REVIEW = { manifest: { id: 'example.recipe' }, checksum: 'abc' } as never;

function setup(initialDb: typeof db | null = db) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const close = vi.fn<() => void>();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    ({ currentDb }: { readonly currentDb: typeof db | null }) =>
      useRecipeInstall(currentDb as never, client, close),
    { wrapper, initialProps: { currentDb: initialDb } },
  );
  return { ...hook, client, invalidate, close };
}

beforeEach(() => {
  mocks.prepare.mockReset();
  mocks.prepareFromUrl.mockReset();
  mocks.confirm.mockReset();
  mocks.trust.mockReset();
  mocks.flushLocalDb.mockReset().mockResolvedValue(undefined);
  mocks.createUserInitiatedFetch.mockReset().mockReturnValue(mocks.userFetch);
  mocks.refreshRecipeProviderBindings.mockReset().mockResolvedValue(undefined);
  mocks.syncAllowlist.mockReset().mockResolvedValue(undefined);
});

describe('useRecipeInstall', () => {
  it('Given the database is still opening, Then ready is false and preparing surfaces the not-ready error', async () => {
    const { result } = setup(null);
    expect(result.current.ready).toBe(false);
    expect(result.current.review).toBeNull();
    expect(result.current.error).toBeNull();

    await act(async () => {
      result.current.prepareText('{}');
    });

    await waitFor(() => expect(result.current.error).not.toBeNull());
    // A thrown Error is internal text: the user sees the classified library message, never it.
    expect(result.current.error).toBe("The local library couldn't be read or saved. Try again.");
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it('Given pasted recipe text, When preparing, Then the review is produced without writing anything', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    const { result } = setup();

    await act(async () => {
      result.current.prepareText('{"id":"example.recipe"}');
    });

    await waitFor(() => expect(result.current.review).toEqual(REVIEW));
    expect(mocks.prepare).toHaveBeenCalledWith(
      { kind: 'text', text: '{"id":"example.recipe"}' },
      { db },
    );
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
    expect(result.current.ready).toBe(true);
  });

  it('Given invalid recipe text, When preparing, Then the validation message reaches the user', async () => {
    mocks.prepare.mockResolvedValue(
      err({ code: 'recipe.invalid', message: 'Recipe manifest is missing an id.' }),
    );
    const { result } = setup();

    await act(async () => {
      result.current.prepareText('{}');
    });

    await waitFor(() => expect(result.current.error).toBe('Recipe manifest is missing an id.'));
    expect(result.current.review).toBeNull();
  });

  it('Given a recipe file, When preparing, Then its text is read and reviewed', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    const { result } = setup();
    const file = new File(['{"id":"example.recipe"}'], 'recipe.json', {
      type: 'application/json',
    });

    await act(async () => {
      result.current.prepareFile(file);
    });

    await waitFor(() => expect(result.current.review).toEqual(REVIEW));
    expect(mocks.prepare).toHaveBeenCalledWith(
      { kind: 'text', text: '{"id":"example.recipe"}' },
      { db },
    );
  });

  it('Given a recipe URL, When preparing, Then the URL fetcher is user-initiated and the review lands', async () => {
    mocks.prepareFromUrl.mockResolvedValue(ok(REVIEW));
    const { result } = setup();

    await act(async () => {
      result.current.prepareUrl('https://example.com/recipe.json');
    });

    await waitFor(() => expect(result.current.review).toEqual(REVIEW));
    expect(mocks.createUserInitiatedFetch).toHaveBeenCalledTimes(1);
    expect(mocks.prepareFromUrl).toHaveBeenCalledWith(
      'https://example.com/recipe.json',
      { fetch: mocks.userFetch },
      { db },
    );
  });

  it('Given a failing recipe URL, When preparing, Then the fetch error message is shown', async () => {
    mocks.prepareFromUrl.mockResolvedValue(
      err({ code: 'recipe.fetch', message: 'Could not download the recipe.' }),
    );
    const { result } = setup();

    await act(async () => {
      result.current.prepareUrl('https://example.com/missing.json');
    });

    await waitFor(() => expect(result.current.error).toBe('Could not download the recipe.'));
  });

  it('Given a reviewed recipe, When confirming, Then it persists, flushes, refreshes bindings and closes', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    mocks.confirm.mockResolvedValue(ok(undefined));
    const { result, close, invalidate } = setup();
    await act(async () => {
      result.current.prepareText('{}');
    });
    await waitFor(() => expect(result.current.review).toEqual(REVIEW));

    await act(async () => {
      result.current.confirm();
    });

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.confirm).toHaveBeenCalledWith(REVIEW, { db });
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(mocks.refreshRecipeProviderBindings).toHaveBeenCalledWith(db);
    expect(mocks.syncAllowlist).toHaveBeenCalledWith(db);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['search', 'providers'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['discover', 'providers'] });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    // The review is consumed by the successful install.
    await waitFor(() => expect(result.current.review).toBeNull());
  });

  it('Given nothing reviewed, When confirming, Then nothing is installed', async () => {
    const { result } = setup();

    await act(async () => {
      result.current.confirm();
    });

    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('Given confirm fails validation, When confirming, Then the install error shows and the dialog stays open', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    mocks.confirm.mockResolvedValue(
      err({ code: 'recipe.install', message: 'A recipe with this id already exists.' }),
    );
    const { result, close } = setup();
    await act(async () => {
      result.current.prepareText('{}');
    });
    await waitFor(() => expect(result.current.review).toEqual(REVIEW));

    await act(async () => {
      result.current.confirm();
    });

    await waitFor(() => expect(result.current.error).toBe('A recipe with this id already exists.'));
    expect(close).not.toHaveBeenCalled();
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('Given the database goes away after review, When confirming, Then the not-ready install error shows', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    const { result, rerender } = setup();
    await act(async () => {
      result.current.prepareText('{}');
    });
    await waitFor(() => expect(result.current.review).toEqual(REVIEW));

    rerender({ currentDb: null });
    await act(async () => {
      result.current.confirm();
    });

    await waitFor(() =>
      expect(result.current.error).toBe("The local library couldn't be read or saved. Try again."),
    );
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('Given a review and an error, When resetting, Then both clear', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    const { result } = setup();
    await act(async () => {
      result.current.prepareText('{}');
    });
    await waitFor(() => expect(result.current.review).toEqual(REVIEW));

    await act(async () => {
      result.current.reset();
    });

    await waitFor(() => expect(result.current.review).toBeNull());
    expect(result.current.error).toBeNull();
  });

  it('Given a reviewed custom key, When trusting it, Then only key trust writes and the review stays open', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    const trusted = {
      publisherId: 'custom-publisher',
      keyId: 'custom-key-1',
      displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
      status: 'trusted-custom',
      trusted: true,
    };
    mocks.trust.mockResolvedValue(ok(trusted));
    const { result, close, invalidate } = setup();
    await act(async () => {
      result.current.prepareText('{}');
    });
    await waitFor(() => expect(result.current.review).toEqual(REVIEW));

    await act(async () => {
      result.current.trustKey(trusted as never);
    });

    await waitFor(() => expect(result.current.trustedKey).toEqual(trusted));
    expect(mocks.trust).toHaveBeenCalledWith(db, { key: trusted });
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(close).not.toHaveBeenCalled();
    expect(result.current.review).toEqual(REVIEW);

    // A new review clears the previous trusted-key override.
    await act(async () => {
      result.current.prepareText('{}');
    });
    await waitFor(() => expect(result.current.trustedKey).toBeNull());
  });

  it('Given trust fails, When trusting a key, Then the error shows without installing', async () => {
    mocks.prepare.mockResolvedValue(ok(REVIEW));
    mocks.trust.mockResolvedValue(
      err({ code: 'extensions.catalog.key_substitution', message: 'Key substitution refused.' }),
    );
    const { result } = setup();
    await act(async () => {
      result.current.prepareText('{}');
    });
    await waitFor(() => expect(result.current.review).toEqual(REVIEW));

    await act(async () => {
      result.current.trustKey({ keyId: 'custom-key-1' } as never);
    });

    await waitFor(() => expect(result.current.error).toBe('Key substitution refused.'));
    expect(result.current.trustedKey).toBeNull();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});
