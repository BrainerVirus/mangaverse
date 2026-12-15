// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExtensionsModule from '@app/extensions';
import type * as SettingsRepositoryModule from '@/data/settings-repository';
import type { ExtensionInstallMetadata, ProviderSettingsValues } from '@app/shared';
import { getDefaultAppSettings } from '@app/shared';

const mocks = vi.hoisted(() => ({
  listInstalledExtensions: vi.fn<() => Promise<readonly ExtensionInstallMetadata[]>>(),
  loadProviderSettings:
    vi.fn<(db: unknown, providerId: string) => Promise<ProviderSettingsValues>>(),
  getAppSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@app/db/browser', () => ({
  listInstalledExtensions: mocks.listInstalledExtensions,
}));
vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return { ...actual, loadProviderSettings: mocks.loadProviderSettings };
});
vi.mock('@/data/settings-repository', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsRepositoryModule>();
  return { ...actual, getAppSettings: mocks.getAppSettings };
});

import {
  fetchProviderQueryScope,
  fetchProviderQueryScopes,
  providerQueryScopeKey,
} from '../provider-query-scope.js';

const db = { id: 'fake-db' } as never;

function installedEntry(
  overrides: Partial<ExtensionInstallMetadata> = {},
): ExtensionInstallMetadata {
  return {
    id: 'ext-prov',
    manifest: {
      id: 'prov',
      name: 'Provider',
      version: '1.0.0',
      source: { url: 'https://prov.example' },
      compatibility: { platforms: ['desktop'] },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http'],
      languages: ['en', 'ja'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      checksum: 'abc',
      approvedForWeb: false,
    },
    sourceUrl: 'https://prov.example/manifest.json',
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: '2026-01-01T00:00:00Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
    ...overrides,
  } as ExtensionInstallMetadata;
}

beforeEach(() => {
  mocks.listInstalledExtensions.mockReset().mockResolvedValue([installedEntry()]);
  mocks.loadProviderSettings.mockReset().mockResolvedValue({});
  mocks.getAppSettings.mockReset().mockResolvedValue({
    ...getDefaultAppSettings(),
    contentLanguages: { kind: 'only', tags: ['en'] },
  });
});

describe('provider query scope', () => {
  it('keys by normalized selection source, canonical effective tags and approval revision', () => {
    const scope = providerQueryScopeKey({
      approvalRevision: '1.0.0|abc|local',
      resolution: {
        selection: { kind: 'only', tags: ['EN', 'ja'] },
        source: 'app',
        languages: ['en', 'ja'],
        noMatch: false,
        available: ['en', 'ja'],
      },
    });
    expect(scope).toBe('1.0.0|abc|local|app:only:en,ja');
  });

  it('resolves app choice, provider override and manifest declarations locally', async () => {
    const [inherit] = await fetchProviderQueryScopes(db, [{ providerId: 'prov', label: 'P' }]);
    expect(inherit).toMatchObject({
      providerId: 'prov',
      label: 'P',
      approvalRevision: '1.0.0|abc|local',
      scopeKey: '1.0.0|abc|local|app:only:en',
      noMatch: false,
      available: ['en', 'ja'],
      resolution: { source: 'app', languages: ['en'] },
    });

    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ja'] },
    });
    const [override] = await fetchProviderQueryScopes(db, [{ providerId: 'prov' }]);
    expect(override).toMatchObject({
      scopeKey: '1.0.0|abc|local|provider:only:ja',
      resolution: { source: 'provider', languages: ['ja'] },
    });

    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
    });
    const [noMatch] = await fetchProviderQueryScopes(db, [{ providerId: 'prov' }]);
    expect(noMatch).toMatchObject({
      scopeKey: '1.0.0|abc|local|provider:nomatch:ko',
      noMatch: true,
      available: ['en', 'ja'],
    });
  });

  it('lets a temporary search filter overlay win for that query without changing saved settings', async () => {
    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
    });
    const [scoped] = await fetchProviderQueryScopes(db, [{ providerId: 'prov' }], {
      searchLanguage: 'ja',
    });
    expect(scoped).toMatchObject({
      scopeKey: '1.0.0|abc|local|search:only:ja',
      noMatch: false,
      resolution: { source: 'search', languages: ['ja'] },
    });
    // The read is local only: the app settings record is untouched by the overlay.
    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
    });
    const [withoutFilter] = await fetchProviderQueryScopes(db, [{ providerId: 'prov' }]);
    expect(withoutFilter?.resolution.source).toBe('provider');
  });

  it('changes scope on selection or approval revision and reports missing installs', async () => {
    mocks.getAppSettings.mockResolvedValue({
      ...getDefaultAppSettings(),
      contentLanguages: { kind: 'only', tags: ['ja'] },
    });
    const [ja] = await fetchProviderQueryScopes(db, [{ providerId: 'prov' }]);
    mocks.listInstalledExtensions.mockResolvedValue([
      installedEntry({
        manifest: {
          ...installedEntry().manifest,
          version: '2.0.0',
          checksum: 'def',
          approvedForWeb: true,
        },
      }),
    ]);
    const [reapproved] = await fetchProviderQueryScopes(db, [{ providerId: 'prov' }]);
    expect(ja?.scopeKey).not.toBe(reapproved?.scopeKey);
    expect(reapproved?.approvalRevision).toBe('2.0.0|def|web');

    mocks.listInstalledExtensions.mockResolvedValue([]);
    const single = await fetchProviderQueryScope(db, 'prov');
    expect(single).toMatchObject({ approvalRevision: 'missing', available: [] });
  });
});
