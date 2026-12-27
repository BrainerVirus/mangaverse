/**
 * @vitest-environment jsdom
 */
import type * as ExtensionsCore from '@app/extensions/core';
import { ok, type ReleaseChannel } from '@app/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale } from '@/i18n/runtime.js';

import { listing } from './model/store-fixtures.js';
import { useStore } from './use-store.js';

const mocks = vi.hoisted(() => ({
  channel: 'stable' as ReleaseChannel,
  developerMode: false,
  loadDeveloperMode: vi.fn<() => Promise<boolean>>(),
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
  loadInstallLifecycles: async () => ok(new Map()),
  loadSourceStatuses: async () => ({}),
  compareInstalledWithCatalog: async () => [],
}));

vi.mock('@app/extensions/core/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof ExtensionsCore>()),
  loadSourceCatalog: async () => ({
    catalog,
    expired: null,
    fetchedAt: '2027-02-15T12:00:00Z',
    needsAppUpdate: false,
  }),
}));

vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => db,
  useLocalDbStatus: () => 'ready',
}));

vi.mock('@/lib/use-online-status.js', () => ({ useOnlineStatus: () => true }));
vi.mock('@/features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => true,
}));
vi.mock('@/features/sync', () => ({
  readSyncConfig: () => null,
  syncQueryKeys: { overview: () => ['sync', 'overview'] },
  loadSyncOverview: async () => ({ signedIn: true }),
}));
vi.mock('@/features/settings', () => ({
  settingsQueryKeys: { app: () => ['settings', 'app'] },
  fetchAppSettings: async () => ({ settings: { explicitContent: false } }),
  fetchReaderSettings: async () => ({}),
}));
vi.mock('@/lib/provider-registry.js', () => ({
  readInstalledExtensions: async () => [],
}));
vi.mock('@/lib/source-catalog-refresh.js', () => ({
  refreshSourceCatalogNow: async () => ({ kind: 'updated' }),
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
  return renderHook(() => useStore(), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <LocaleScope>{children}</LocaleScope>
      </QueryClientProvider>
    ),
  });
}

beforeAll(() => activateLocale('en'));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.channel = 'stable';
  mocks.developerMode = false;
  mocks.loadDeveloperMode.mockImplementation(async () => mocks.developerMode);
  vi.stubEnv('DEVELOPER_TOOLS', '1');
});

afterEach(() => {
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
