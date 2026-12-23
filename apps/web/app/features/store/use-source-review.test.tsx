/**
 * @vitest-environment jsdom
 */
import type * as Extensions from '@app/extensions';
import { notify, useStateReducer } from '@app/design-system';
import { createAppError, err, ok } from '@app/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale } from '@/i18n/runtime.js';

import { build, install as installedEntry, listing } from './model/store-fixtures.js';
import type { ReviewEntry } from './use-review-entry.js';
import { useSourceReview } from './use-source-review.js';
import type { Store } from './use-store.js';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn<(...args: unknown[]) => unknown>(),
  confirm: vi.fn<(...args: unknown[]) => unknown>(),
  check: vi.fn<(...args: unknown[]) => unknown>(),
  installUpdate: vi.fn<(...args: unknown[]) => unknown>(),
  refresh: vi.fn<(...args: unknown[]) => unknown>(),
}));
vi.mock('@app/extensions', async (importOriginal) => ({
  ...(await importOriginal<typeof Extensions>()),
  prepareRecipeInstallFromUrl: mocks.prepare,
  confirmRecipeInstall: mocks.confirm,
  checkProviderUpdate: mocks.check,
}));
vi.mock('@/lib/provider-operations.js', () => ({ installReviewedUpdate: mocks.installUpdate }));
vi.mock('@/lib/first-party-providers.js', () => ({
  installFirstPartyProviders: vi.fn<() => void>(),
}));
vi.mock('@/lib/local-db.js', () => ({ flushLocalDb: vi.fn<() => void>() }));
vi.mock('@/lib/provider-registry.js', () => ({
  refreshRecipeProviderBindings: vi.fn<() => void>(),
}));
vi.mock('@/lib/provider-allowlist-sync.js', () => ({
  syncProviderNetworkAllowlistReported: vi.fn<() => void>(),
}));
vi.mock('@/lib/source-catalog-refresh.js', () => ({ refreshSourceCatalogNow: mocks.refresh }));

const kumo = listing('kumo');
const nextKumo = {
  ...kumo,
  bundleUrl: 'https://family.example/signed/kumo-next.json',
  releaseNotes: { en: 'Next notes', es: 'Notas nuevas' },
  descriptor: { ...kumo.descriptor, version: '1.1.0', digest: 'b'.repeat(64) },
};
const storeOf = (listings: ReturnType<typeof listing>[], isInstalled = false) => {
  const installed = isInstalled ? [installedEntry('kumo')] : [];
  return {
    db: {},
    catalog: { sources: listings },
    sources: build({ listings, installed }),
    installed,
    updates: new Map(),
  } as unknown as Store;
};
const store = storeOf([kumo]);
const failure = (code: string) => createAppError({ code, message: code });
const install = { id: 'kumo', name: 'Kumo', mode: 'install' } as const;
const update = { id: 'kumo', name: 'Kumo', mode: 'update' } as const;
const available = (requiresConfirmation: boolean, checksum = kumo.descriptor.digest) => ({
  status: 'available',
  requiresConfirmation,
  remoteManifest: { id: 'kumo', checksum },
});

/** The browser history, reduced to the one entry that matters. */
function useFakeEntry(): ReviewEntry {
  const [openId, setOpenId] = useStateReducer(
    (_previous: string | null, next: string | null) => next,
    null,
  );
  return {
    openId,
    isFree: () => openId === null,
    enter: setOpenId,
    leave: (id) => {
      if (openId === id) setOpenId(null);
    },
  };
}

function open(first = store) {
  const client = new QueryClient();
  const { result, rerender } = renderHook(
    (current: Store) => {
      const entry = useFakeEntry();
      return { ...useSourceReview(current, entry), entry };
    },
    {
      initialProps: first,
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <LocaleScope>{children}</LocaleScope>
        </QueryClientProvider>
      ),
    },
  );
  return {
    rerender,
    get current() {
      return result.current;
    },
  };
}

beforeAll(() => activateLocale('en'));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.prepare.mockResolvedValue(ok({ checksum: kumo.descriptor.digest }));
  mocks.confirm.mockResolvedValue(ok(undefined));
});

describe('useSourceReview', () => {
  it('writes nothing until the reader confirms', async () => {
    const result = open();
    act(() => result.current.open(install));
    expect(result.current).toMatchObject({ isOpen: true, status: 'preparing' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(mocks.confirm).not.toHaveBeenCalled();
    act(() => result.current.confirm());
    await waitFor(() => expect(result.current.isOpen).toBe(false));
    expect(mocks.confirm).toHaveBeenCalledOnce();
  });

  it('keeps the facts of the release it prepared, and asks again when the list changes', async () => {
    const result = open();
    act(() => result.current.open(install));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const { source, facts } = result.current;

    result.rerender(storeOf([nextKumo]));
    expect(result.current).toMatchObject({ isOpen: true, status: 'changed' });
    expect(result.current.source).toBe(source);
    expect(result.current.facts).toBe(facts);
    act(() => result.current.confirm());
    expect(mocks.confirm).not.toHaveBeenCalled();

    const review = { checksum: nextKumo.descriptor.digest };
    mocks.prepare.mockResolvedValue(ok(review));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(mocks.prepare.mock.lastCall?.[0]).toBe(nextKumo.bundleUrl);
    expect(result.current.facts?.checksum).toBe(nextKumo.descriptor.digest);
    expect(result.current.source).toMatchObject({ version: '1.1.0', releaseNotes: 'Notas nuevas' });
    expect(mocks.confirm).not.toHaveBeenCalled();
    act(() => result.current.confirm());
    await waitFor(() => expect(result.current.isOpen).toBe(false));
    expect(mocks.confirm.mock.lastCall?.[0]).toBe(review);
  });

  it('keeps a withdrawn source on screen until the reader closes it, then opens another', async () => {
    const tinta = listing('tinta');
    const result = open(storeOf([kumo, tinta]));
    act(() => result.current.open(install));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    result.rerender(storeOf([tinta]));
    expect(result.current).toMatchObject({ isOpen: true, status: 'gone', source: { id: 'kumo' } });
    act(() => result.current.confirm());
    expect(mocks.confirm).not.toHaveBeenCalled();
    act(() => result.current.close());
    expect(result.current.isOpen).toBe(false);
    act(() => result.current.open({ ...install, id: 'tinta' }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current).toMatchObject({ isOpen: true, source: { id: 'tinta' } });
  });

  it.each([
    ['the download is another release', ok({ checksum: 'f'.repeat(64) })],
    ['the list does not know the download', err(failure('extensions.source.not_published'))],
  ])('says the list changed when %s, and asks for a new one', async (_name, answer) => {
    mocks.prepare.mockResolvedValue(answer);
    const result = open();
    act(() => result.current.open(install));
    await waitFor(() => expect(result.current.status).toBe('changed'));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    act(() => result.current.confirm());
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('closes with its history entry, and is one entry however often it is tried', async () => {
    mocks.prepare.mockResolvedValue(err(failure('extensions.source.not_published')));
    const result = open();
    act(() => result.current.open(install));
    const id = result.current.entry.openId;
    await waitFor(() => expect(result.current.status).toBe('changed'));
    act(() => result.current.retry());
    expect(result.current.entry.openId).toBe(id);
    act(() => result.current.entry.leave(id!));
    expect(result.current.isOpen).toBe(false);
  });

  it('says so when the source was paused during the review', async () => {
    mocks.confirm.mockResolvedValue(err(failure('extensions.source.paused')));
    const result = open();
    act(() => result.current.open(install));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => result.current.confirm());
    await waitFor(() => expect(result.current).toMatchObject({ status: 'gone' }));
    expect(result.current.isOpen).toBe(true);
  });

  it('tries a busy site again before the reader hears about it', async () => {
    mocks.prepare.mockResolvedValueOnce(err(failure('extensions.fetch.http_error')));
    const result = open();
    act(() => result.current.open(install));
    await waitFor(() => expect(result.current.status).toBe('ready'), { timeout: 4000 });
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
  });

  it('applies a plain update at once, and opens the review for one that asks for more', async () => {
    mocks.check.mockResolvedValue(available(false));
    const result = open();
    act(() => result.current.applyUpdate(update));
    await waitFor(() => expect(mocks.installUpdate).toHaveBeenCalledOnce());
    expect(result.current.isOpen).toBe(false);

    await waitFor(() => expect(result.current.updatingId).toBeNull());
    mocks.check.mockResolvedValue(available(true));
    act(() => result.current.applyUpdate(update));
    await waitFor(() => expect(result.current).toMatchObject({ isOpen: true, status: 'ready' }));
    expect(mocks.installUpdate).toHaveBeenCalledOnce();
  });

  it('reviews an update only when the download is the release on screen', async () => {
    mocks.check.mockResolvedValue(available(true, 'f'.repeat(64)));
    const result = open(storeOf([kumo], true));
    act(() => result.current.open(update));
    await waitFor(() => expect(result.current.status).toBe('changed'));
  });

  it('calls a busy site a failure, not a source that is gone', async () => {
    mocks.check.mockResolvedValue({ status: 'network-error' });
    const result = open(storeOf([kumo], true));
    act(() => result.current.open(update));
    await waitFor(() => expect(result.current.status).toBe('failed'), { timeout: 5000 });
  });

  it('never lets a late one-tap update replace an open review', async () => {
    let answer: (check: unknown) => void = () => undefined;
    mocks.check.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const failed = vi.spyOn(notify, 'failure');
    const tinta = listing('tinta');
    const result = open(storeOf([kumo, tinta], true));
    act(() => result.current.applyUpdate(update));
    act(() => result.current.open({ ...install, id: 'tinta' }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await act(async () => answer(available(true)));
    await waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(result.current).toMatchObject({ isOpen: true, source: { id: 'tinta' } });
    expect(mocks.installUpdate).not.toHaveBeenCalled();
  });
});
