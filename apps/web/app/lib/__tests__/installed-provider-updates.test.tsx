/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstalledProviderSummary } from '@app/extensions';
import { ok } from '@app/shared';

const mocks = vi.hoisted(() => ({
  checkAll: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(),
  checkOne: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  apply: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  flush: vi.fn<() => Promise<void>>(),
  sync: vi.fn<() => Promise<void>>(),
}));

vi.mock('@app/extensions', () => ({
  applyProviderUpdate: mocks.apply,
  checkAllProviderUpdates: mocks.checkAll,
  checkProviderUpdate: mocks.checkOne,
  extensionsQueryKeys: {
    all: ['extensions'],
    updates: (installed?: string) =>
      installed === undefined ? ['extension-updates'] : ['extension-updates', installed],
  },
}));
vi.mock('@/features/search', () => ({
  searchQueryKeys: { providers: () => ['search', 'providers'] },
}));
vi.mock('../provider-fetch.js', () => ({ createUserInitiatedFetch: () => fetch }));
vi.mock('../provider-allowlist-sync.js', () => ({ syncProviderNetworkAllowlist: mocks.sync }));
vi.mock('../local-db.js', () => ({ flushLocalDb: mocks.flush }));
vi.mock('../provider-registry.js', () => ({
  currentProviderRefusal: vi.fn<() => Promise<null>>(),
  getProviderBinding: () => null,
}));
vi.mock('../provider-selection.js', () => ({ loadProviderCallSelection: vi.fn<() => void>() }));

import { useInstalledProviderUpdates, useProviderUpdate } from '../provider-operations.js';

const db = { id: 'fake-db' } as never;
const PROVIDERS = [{ id: 'demo', version: '1.0.0' } as InstalledProviderSummary];
const MANIFEST = { version: '1.1.0' };

function available(extra: Record<string, unknown> = {}) {
  return {
    providerId: 'demo',
    status: 'available',
    currentVersion: '1.0.0',
    remoteVersion: '1.1.0',
    remoteManifest: MANIFEST,
    requiresConfirmation: false,
    checkedAt: '2026-01-01T00:00:00Z',
    ...extra,
  };
}

let client: QueryClient;
function wrapper({ children }: { readonly children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}

function mount(onReviewUpdate = vi.fn<(providerId: string) => void>()) {
  return renderHook(
    () => useInstalledProviderUpdates(db, PROVIDERS, { enabled: true, onReviewUpdate }),
    { wrapper },
  );
}

beforeEach(() => {
  client = new QueryClient();
  setOnline(true);
  mocks.checkAll.mockReset().mockResolvedValue([available()]);
  mocks.checkOne.mockReset().mockResolvedValue(available());
  mocks.apply.mockReset().mockResolvedValue(ok(undefined));
  mocks.flush.mockReset().mockResolvedValue(undefined);
  mocks.sync.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useInstalledProviderUpdates', () => {
  it('reuses a fresh result instead of checking again on the next visit', async () => {
    const first = mount();
    await waitFor(() => expect(first.result.current.checks['demo']).toBeDefined());
    first.unmount();

    const second = mount();

    expect(second.result.current.checks['demo']?.remoteVersion).toBe('1.1.0');
    expect(mocks.checkAll).toHaveBeenCalledTimes(1);
  });

  it('defers while offline and checks when the connection returns', async () => {
    setOnline(false);
    const { result } = mount();
    act(() => {
      result.current.onCheckAll();
    });
    expect(mocks.checkAll).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
    expect(result.current.checkSummary).toBe('offline');

    setOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => expect(mocks.checkAll).toHaveBeenCalledTimes(1));
  });

  it.each([
    ['up-to-date', 'up-to-date'],
    ['not-offered', 'not-offered'],
    ['network-error', 'failed'],
  ])('summarizes a manual check that ends %s', async (status, summary) => {
    mocks.checkAll.mockResolvedValue([available({ status })]);
    const { result } = mount();
    await waitFor(() => expect(result.current.checks['demo']).toBeDefined());
    expect(result.current.checkSummary).toBeNull();

    act(() => {
      result.current.onCheckAll();
    });

    await waitFor(() => expect(result.current.checkSummary).toBe(summary));
  });

  it('tells a failed check apart from a failed update', async () => {
    mocks.apply.mockResolvedValue({ ok: false, error: new Error('Disk full.') });
    const { result } = mount();
    await waitFor(() => expect(result.current.checks['demo']).toBeDefined());
    mocks.checkAll.mockRejectedValueOnce(new Error('No database.'));

    act(() => {
      result.current.onCheckAll();
    });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.errorKind).toBe('check');

    act(() => {
      result.current.onApplyUpdate('demo');
    });
    await waitFor(() => expect(result.current.errorKind).toBe('update'));
  });

  it('does not offer the detail page a version that is already installed', async () => {
    const list = mount();
    await waitFor(() => expect(list.result.current.checks['demo']).toBeDefined());

    const detail = (version: string) =>
      renderHook(() => useProviderUpdate(db, 'demo', true, version), { wrapper }).result.current
        .state.check;

    expect(detail('1.0.0')?.remoteVersion).toBe('1.1.0');
    expect(detail('1.1.0')).toBeNull();
  });

  it('prefers the newest cached check over an older available one', async () => {
    client.setQueryData(['extension-updates', 'old'], { demo: available() });
    client.setQueryData(['extension-updates', 'new'], {
      demo: available({ status: 'up-to-date', checkedAt: '2026-02-01T00:00:00Z' }),
    });

    const { result } = renderHook(() => useProviderUpdate(db, 'demo', true, '1.0.0'), { wrapper });

    expect(result.current.state.check).toBeNull();
  });

  it('applies the freshly reviewed manifest, syncs hosts and invalidates', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = mount();
    await waitFor(() => expect(result.current.checks['demo']).toBeDefined());

    act(() => {
      result.current.onApplyUpdate('demo');
    });

    await waitFor(() => expect(mocks.apply).toHaveBeenCalledWith('demo', MANIFEST, { db }));
    await waitFor(() => expect(result.current.checks['demo']).toBeUndefined());
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['extension-updates'],
      refetchType: 'none',
    });
  });

  it('routes to review without applying when the update needs confirmation', async () => {
    mocks.checkAll.mockResolvedValue([available({ requiresConfirmation: true })]);
    const onReview = vi.fn<(providerId: string) => void>();
    const { result } = mount(onReview);
    await waitFor(() => expect(result.current.checks['demo']).toBeDefined());

    act(() => {
      result.current.onApplyUpdate('demo');
    });

    expect(onReview).toHaveBeenCalledWith('demo');
    expect(mocks.checkOne).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('routes to review when the check at tap time now needs confirmation', async () => {
    mocks.checkOne.mockResolvedValue(available({ requiresConfirmation: true }));
    const onReview = vi.fn<(providerId: string) => void>();
    const { result } = mount(onReview);
    await waitFor(() => expect(result.current.checks['demo']).toBeDefined());

    act(() => {
      result.current.onApplyUpdate('demo');
    });

    await waitFor(() => expect(onReview).toHaveBeenCalledWith('demo'));
    expect(mocks.apply).not.toHaveBeenCalled();
  });
});
