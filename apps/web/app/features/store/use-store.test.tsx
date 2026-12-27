/**
 * @vitest-environment jsdom
 */
import type * as ExtensionsCore from '@app/extensions/core';
import type * as ExtensionsModule from '@app/extensions';
import type { InstallLifecycle, ProviderUpdateCheck } from '@app/extensions/core';
import { ok, type ExtensionInstallMetadata, type ReleaseChannel } from '@app/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale } from '@/i18n/runtime.js';

import { install, lifecycle, listing, update } from './model/store-fixtures.js';
import { useStore } from './use-store.js';

const mocks = vi.hoisted(() => ({
  channel: 'stable' as ReleaseChannel,
  developerMode: false,
  signedIn: true,
  online: true,
  fetchedAt: '2027-02-15T12:00:00Z',
  installed: [] as ExtensionInstallMetadata[],
  lifecycles: new Map<string, InstallLifecycle>(),
  updates: [] as ProviderUpdateCheck[],
  loadDeveloperMode: vi.fn<() => Promise<boolean>>(),
  refreshSourceCatalogNow: vi.fn<() => Promise<{ kind: string }>>(),
  checkProviderUpdate: vi.fn<(...args: never[]) => Promise<ProviderUpdateCheck>>(),
  installReviewedUpdate: vi.fn<(...args: never[]) => Promise<void>>(),
  refreshRecipeProviderBindings: vi.fn<(...args: never[]) => Promise<void>>(),
}));

const db = {} as never;
const published = listing('kumo');
const draft = listing('tinta-draft', { draft: true });
const catalog = {
  sources: [published, draft],
  trustRoot: {
    formatVersion: 1 as const,
    keys: [published.publisherKey],
    revokedKeys: [],
    revokedDigests: [],
  },
};

vi.mock('@app/extensions/core', async (importOriginal) => ({
  ...(await importOriginal<typeof ExtensionsCore>()),
  loadInstallLifecycles: async () => ok(mocks.lifecycles),
  loadSourceStatuses: async () => ({}),
  compareInstalledWithCatalog: async () => mocks.updates,
}));

vi.mock('@app/extensions', async (importOriginal) => ({
  ...(await importOriginal<typeof ExtensionsModule>()),
  checkProviderUpdate: (...args: never[]) => mocks.checkProviderUpdate(...args),
}));

vi.mock('@app/extensions/core/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof ExtensionsCore>()),
  loadSourceCatalog: async () => ({
    catalog,
    expired: null,
    fetchedAt: mocks.fetchedAt,
    needsAppUpdate: false,
  }),
}));

vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => db,
  useLocalDbStatus: () => 'ready',
}));

vi.mock('@/lib/use-online-status.js', () => ({ useOnlineStatus: () => mocks.online }));
vi.mock('@/features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => true,
}));
vi.mock('@/features/sync', () => ({
  readSyncConfig: () => null,
  syncQueryKeys: { overview: () => ['sync', 'overview'] },
  loadSyncOverview: async () => ({ signedIn: mocks.signedIn }),
}));
vi.mock('@/features/settings', () => ({
  settingsQueryKeys: { app: () => ['settings', 'app'] },
  fetchAppSettings: async () => ({ settings: { explicitContent: false } }),
  fetchReaderSettings: async () => ({}),
}));
vi.mock('@/lib/provider-fetch.js', () => ({
  createUserInitiatedFetch: () => globalThis.fetch,
}));
vi.mock('@/lib/provider-registry.js', () => ({
  readInstalledExtensions: async () => mocks.installed,
  refreshRecipeProviderBindings: (...args: never[]) => mocks.refreshRecipeProviderBindings(...args),
}));
vi.mock('@/lib/provider-operations.js', () => ({
  installReviewedUpdate: (...args: never[]) => mocks.installReviewedUpdate(...args),
}));
vi.mock('@/lib/source-catalog-refresh.js', () => ({
  refreshSourceCatalogNow: () => mocks.refreshSourceCatalogNow(),
}));
vi.mock('./model/store-prefs.js', () => ({
  loadStorePrefs: async () => ({ hidden: [], lastStreet: null }),
  saveStorePrefs: async () => undefined,
}));
vi.mock('@/lib/app-channel.js', () => ({
  currentAppChannel: () => mocks.channel,
  currentAppVersion: () => '1.2.0',
}));
vi.mock('@/lib/developer-mode.js', () => ({
  loadDeveloperMode: mocks.loadDeveloperMode,
}));

function renderStore() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook(() => useStore(), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <LocaleScope>{children}</LocaleScope>
      </QueryClientProvider>
    ),
  });
  return { ...hook, client };
}

beforeAll(() => activateLocale('en'));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.channel = 'stable';
  mocks.developerMode = false;
  mocks.signedIn = true;
  mocks.online = true;
  // Fresh by default relative to current wall clock so unrelated tests never trigger a refresh.
  mocks.fetchedAt = new Date(Date.now() - 60_000).toISOString();
  mocks.installed = [];
  mocks.lifecycles = new Map();
  mocks.updates = [];
  mocks.loadDeveloperMode.mockImplementation(async () => mocks.developerMode);
  mocks.refreshSourceCatalogNow.mockResolvedValue({ kind: 'updated' });
  mocks.checkProviderUpdate.mockResolvedValue({
    providerId: 'kumo',
    status: 'up-to-date',
    currentVersion: '1.0.0',
    checkedAt: new Date().toISOString(),
  });
  mocks.installReviewedUpdate.mockResolvedValue(undefined);
  mocks.refreshRecipeProviderBindings.mockResolvedValue(undefined);
  vi.stubEnv('DEVELOPER_TOOLS', '1');
});

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  });
  vi.unstubAllEnvs();
});

describe('useStore showDrafts gate', () => {
  it('hides drafts when developer mode is off even on nightly', async () => {
    mocks.channel = 'nightly';
    mocks.developerMode = false;

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));

    expect(result.current.sources.map((source) => source.id)).toContain('kumo');
    expect(result.current.sources.map((source) => source.id)).not.toContain('tinta-draft');
  });

  it('hides drafts when developer mode is on in the stable channel', async () => {
    mocks.channel = 'stable';
    mocks.developerMode = true;

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));

    expect(result.current.sources.map((source) => source.id)).toContain('kumo');
    expect(result.current.sources.map((source) => source.id)).not.toContain('tinta-draft');
  });

  it('shows drafts when developer mode is on in the nightly channel', async () => {
    mocks.channel = 'nightly';
    mocks.developerMode = true;

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));

    expect(result.current.sources.map((source) => source.id)).toContain('kumo');
    expect(result.current.sources).toContainEqual(
      expect.objectContaining({ id: 'tinta-draft', draft: true }),
    );
  });

  it('skips reading developer mode and hides drafts when DEVELOPER_TOOLS is disabled', async () => {
    vi.stubEnv('DEVELOPER_TOOLS', '');
    mocks.channel = 'nightly';
    mocks.developerMode = true;

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));

    expect(mocks.loadDeveloperMode).not.toHaveBeenCalled();
    expect(result.current.sources.map((source) => source.id)).not.toContain('tinta-draft');
  });
});

describe('useStore catalog auto-refresh', () => {
  it('silently refreshes a stale catalog on Store visit without flashing loading state', async () => {
    mocks.fetchedAt = new Date(Date.now() - 10 * 60_000).toISOString();

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));
    await waitFor(() => expect(mocks.refreshSourceCatalogNow).toHaveBeenCalledTimes(1));

    expect(result.current.state).toBe('open');
    expect(result.current.sources.map((source) => source.id)).toContain('kumo');
  });

  it('skips background refresh when the saved catalog is still fresh', async () => {
    mocks.fetchedAt = new Date(Date.now() - 2 * 60_000).toISOString();

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));
    await new Promise<void>((resolve) => setTimeout(resolve, 25));

    expect(mocks.refreshSourceCatalogNow).not.toHaveBeenCalled();
  });

  it('refreshes silently on visibility resume when stale and throttles rapid bursts', async () => {
    mocks.fetchedAt = new Date(Date.now() - 10 * 60_000).toISOString();

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));
    await waitFor(() => expect(mocks.refreshSourceCatalogNow).toHaveBeenCalledTimes(1));

    // Rapid visibility resumes stay throttled inside the 60s window.
    act(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 25));

    expect(mocks.refreshSourceCatalogNow).toHaveBeenCalledTimes(1);
  });
});

describe('useStore silent auto-update of verified installed shops', () => {
  it('quietly auto-applies non-escalating verified shop updates and invalidates queries', async () => {
    const installedEntry = install('kumo');
    const remoteManifest = { ...installedEntry.manifest, version: '1.1.0' };
    mocks.installed = [installedEntry];
    mocks.lifecycles = new Map([['kumo', lifecycle('kumo')]]);
    mocks.updates = [update('kumo', { remoteVersion: '1.1.0', requiresConfirmation: false })];
    mocks.checkProviderUpdate.mockResolvedValue({
      ...update('kumo', { remoteVersion: '1.1.0', requiresConfirmation: false }),
      remoteManifest,
    });

    const { result, client } = renderStore();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    await waitFor(() => expect(result.current.state).toBe('open'));
    await waitFor(() => expect(mocks.installReviewedUpdate).toHaveBeenCalledTimes(1));

    expect(mocks.checkProviderUpdate).toHaveBeenCalledWith('kumo', expect.objectContaining({ db }));
    expect(mocks.installReviewedUpdate).toHaveBeenCalledWith(db, 'kumo', remoteManifest);
    expect(mocks.refreshRecipeProviderBindings).toHaveBeenCalledWith(db);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: expect.arrayContaining(['store']),
    });
  });

  it('never auto-applies privilege-escalating updates that require user review', async () => {
    mocks.installed = [install('kumo')];
    mocks.lifecycles = new Map([['kumo', lifecycle('kumo')]]);
    mocks.updates = [update('kumo', { remoteVersion: '1.1.0', requiresConfirmation: true })];

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));
    await new Promise<void>((resolve) => setTimeout(resolve, 25));

    expect(result.current.sources.find((source) => source.id === 'kumo')?.state).toEqual({
      kind: 'update',
      version: '1.1.0',
      needsReview: true,
    });
    expect(mocks.checkProviderUpdate).not.toHaveBeenCalled();
    expect(mocks.installReviewedUpdate).not.toHaveBeenCalled();
  });

  it('aborts auto-apply if the freshly downloaded bundle reports requiresConfirmation', async () => {
    const installedEntry = install('kumo');
    const remoteManifest = { ...installedEntry.manifest, version: '1.1.0' };
    mocks.installed = [installedEntry];
    mocks.lifecycles = new Map([['kumo', lifecycle('kumo')]]);
    mocks.updates = [update('kumo', { remoteVersion: '1.1.0', requiresConfirmation: false })];
    mocks.checkProviderUpdate.mockResolvedValue({
      ...update('kumo', { remoteVersion: '1.1.0', requiresConfirmation: true }),
      remoteManifest,
    });

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));
    await waitFor(() => expect(mocks.checkProviderUpdate).toHaveBeenCalledTimes(1));

    expect(mocks.installReviewedUpdate).not.toHaveBeenCalled();
    expect(mocks.refreshRecipeProviderBindings).not.toHaveBeenCalled();
  });

  it('fails silently on transient auto-update network errors', async () => {
    mocks.installed = [install('kumo')];
    mocks.lifecycles = new Map([['kumo', lifecycle('kumo')]]);
    mocks.updates = [update('kumo', { remoteVersion: '1.1.0', requiresConfirmation: false })];
    mocks.checkProviderUpdate.mockRejectedValue(new Error('offline'));

    const { result } = renderStore();
    await waitFor(() => expect(result.current.state).toBe('open'));
    await waitFor(() => expect(mocks.checkProviderUpdate).toHaveBeenCalledTimes(1));

    expect(result.current.unreadable).toBe(false);
    expect(mocks.installReviewedUpdate).not.toHaveBeenCalled();
  });
});
