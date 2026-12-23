/**
 * @vitest-environment jsdom
 */
import type * as Extensions from '@app/extensions';
import { createAppError, err, ok } from '@app/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale } from '@/i18n/runtime.js';

import { listing } from './model/store-fixtures.js';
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
const store = { db: {}, catalog: { sources: [kumo] }, updates: new Map() } as unknown as Store;
const failure = (code: string) => createAppError({ code, message: code });
const install = { id: 'kumo', name: 'Kumo', mode: 'install' } as const;
const update = { id: 'kumo', name: 'Kumo', mode: 'update' } as const;
const available = (requiresConfirmation: boolean) => ({
  status: 'available',
  requiresConfirmation,
  remoteManifest: { id: 'kumo' },
});

function open() {
  const client = new QueryClient();
  return renderHook(() => useSourceReview(store), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <LocaleScope>{children}</LocaleScope>
      </QueryClientProvider>
    ),
  }).result;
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

  it('refuses a download that is not the release on screen, and asks for a new list', async () => {
    mocks.prepare.mockResolvedValue(ok({ checksum: 'f'.repeat(64) }));
    const result = open();
    act(() => result.current.open(install));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'failed', isGone: true }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    act(() => result.current.confirm());
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('says so when the source was paused during the review', async () => {
    mocks.confirm.mockResolvedValue(err(failure('extensions.source.paused')));
    const result = open();
    act(() => result.current.open(install));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => result.current.confirm());
    await waitFor(() => expect(result.current).toMatchObject({ status: 'failed', isGone: true }));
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
});
