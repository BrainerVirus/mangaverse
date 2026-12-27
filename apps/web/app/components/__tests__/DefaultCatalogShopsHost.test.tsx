/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateLocale } from '@/i18n/runtime';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  online: true,
  syncConfig: { url: 'https://sync.test', anonKey: 'anon' } as unknown,
  signedIn: true,
  catalog: null as unknown,
  settings: {
    contentLanguages: { kind: 'only', tags: ['en'] } as
      | { readonly kind: 'all' }
      | { readonly kind: 'only'; readonly tags: readonly string[] },
    locale: 'en',
    explicitContent: false,
  },
  seedDefaultCatalogShops:
    vi.fn<
      (
        db: unknown,
        queryClient: unknown,
        input: unknown,
      ) => Promise<{ installed: readonly string[]; skipped: readonly string[] }>
    >(),
}));

vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('@/lib/use-online-status.js', () => ({
  useOnlineStatus: () => mocks.online,
}));

vi.mock('@/features/sync', () => ({
  readSyncConfig: () => mocks.syncConfig,
  loadSyncOverview: async () => ({ signedIn: mocks.signedIn }),
  syncQueryKeys: { overview: () => ['sync', 'overview'] as const },
}));

vi.mock('@/queries/settings-query-options.js', () => ({
  appSettingsQueryOptions: () => ({
    queryKey: ['settings', 'app'] as const,
    queryFn: async () => ({ settings: mocks.settings }),
  }),
}));

vi.mock('@/queries/catalog-query-options.js', () => ({
  sourceCatalogQueryOptions: () => ({
    queryKey: ['source-catalog', 'stable'] as const,
    queryFn: async () => ({
      catalog: mocks.catalog,
      expired: null,
      fetchedAt: null,
      needsAppUpdate: false,
    }),
  }),
}));

vi.mock('@/lib/default-catalog-shops.js', () => ({
  seedDefaultCatalogShops: (db: unknown, queryClient: unknown, input: unknown) =>
    mocks.seedDefaultCatalogShops(db, queryClient, input),
}));

import { DefaultCatalogShopsHost } from '../DefaultCatalogShopsHost.js';

function renderHost() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <DefaultCatalogShopsHost />
      </QueryClientProvider>,
    ),
  };
}

beforeEach(async () => {
  await activateLocale('en');
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.online = true;
  mocks.signedIn = true;
  mocks.catalog = {
    floor: { revision: 1, digest: 'digest-1', keyId: 'key-1' },
    sources: [],
    trustRoot: { formatVersion: 1, keys: [] },
  };
  mocks.settings = {
    contentLanguages: { kind: 'only', tags: ['en'] },
    locale: 'en',
    explicitContent: false,
  };
  mocks.seedDefaultCatalogShops.mockResolvedValue({ installed: [], skipped: [] });
});

afterEach(() => {
  cleanup();
});

describe('DefaultCatalogShopsHost', () => {
  it('triggers default shop seeding when signed in, online, and a verified catalog is saved', async () => {
    renderHost();
    await waitFor(() => expect(mocks.seedDefaultCatalogShops).toHaveBeenCalledTimes(1));
    expect(mocks.seedDefaultCatalogShops).toHaveBeenCalledWith(
      mocks.db,
      expect.any(QueryClient),
      expect.objectContaining({
        signedIn: true,
        online: true,
        catalog: mocks.catalog,
        contentLanguages: { kind: 'only', tags: ['en'] },
        locale: 'en',
        explicitContent: false,
      }),
    );
  });

  it('does not seed when catalog is null, user is signed out, or offline', async () => {
    mocks.catalog = null;
    renderHost();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(mocks.seedDefaultCatalogShops).not.toHaveBeenCalled();

    cleanup();
    mocks.catalog = { floor: { revision: 1, digest: 'digest-1', keyId: 'key-1' }, sources: [] };
    mocks.signedIn = false;
    renderHost();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(mocks.seedDefaultCatalogShops).not.toHaveBeenCalled();

    cleanup();
    mocks.signedIn = true;
    mocks.online = false;
    renderHost();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(mocks.seedDefaultCatalogShops).not.toHaveBeenCalled();
  });

  it('stays quiet with no retry loop when seeding resolves with skipped shops', async () => {
    mocks.seedDefaultCatalogShops.mockResolvedValue({
      installed: [],
      skipped: ['weebcentral'],
    });
    const { client, rerender } = renderHost();
    await waitFor(() => expect(mocks.seedDefaultCatalogShops).toHaveBeenCalledTimes(1));

    rerender(
      <QueryClientProvider client={client}>
        <DefaultCatalogShopsHost />
      </QueryClientProvider>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(mocks.seedDefaultCatalogShops).toHaveBeenCalledTimes(1);
  });
});
