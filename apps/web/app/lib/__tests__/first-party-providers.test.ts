import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex';
import type { ExtensionInstallMetadata, ProviderManifest } from '@app/shared';
import { createAppError, toExtensionInstallId, toProviderId } from '@app/shared';

const { listInstalledExtensions, upsertInstalledExtension, loadUninstallIntentProviderIds } =
  vi.hoisted(() => ({
    listInstalledExtensions: vi.fn<(...args: unknown[]) => unknown>(),
    upsertInstalledExtension: vi.fn<
      (
        _db: unknown,
        metadata: ExtensionInstallMetadata,
      ) => Promise<{
        ok: true;
        value: undefined;
      }>
    >(async () => ({ ok: true as const, value: undefined })),
    loadUninstallIntentProviderIds: vi.fn<() => Promise<unknown>>(),
  }));

vi.mock('@app/db/browser/extensions', () => ({
  listInstalledExtensions,
  upsertInstalledExtension,
}));

vi.mock('@app/extensions/core/install-lifecycle', () => ({
  loadUninstallIntentProviderIds,
}));

import { installFirstPartyProviders } from '../first-party-providers.js';

const db = { id: 'fake-db' } as never;

function entry(overrides: Partial<ExtensionInstallMetadata>): ExtensionInstallMetadata {
  return {
    id: toExtensionInstallId('mangadex'),
    manifest: MANGADEX_MANIFEST,
    sourceUrl: 'https://mangadex.org',
    installedVersion: MANGADEX_MANIFEST.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
    ...overrides,
  };
}

describe('installFirstPartyProviders', () => {
  beforeEach(() => {
    listInstalledExtensions.mockReset();
    upsertInstalledExtension.mockClear();
    loadUninstallIntentProviderIds.mockReset();
    loadUninstallIntentProviderIds.mockResolvedValue({ ok: true, value: new Set<string>() });
  });

  it('Given no installed entries, When installing, Then the bundled manifest is registered enabled', async () => {
    listInstalledExtensions.mockResolvedValue([]);
    await installFirstPartyProviders(db);

    expect(upsertInstalledExtension).toHaveBeenCalledTimes(1);
    const metadata = upsertInstalledExtension.mock.calls[0]?.[1];
    expect(metadata?.enabled).toBe(true);
    expect(metadata?.installedVersion).toBe(MANGADEX_MANIFEST.version);
  });

  it('Given the same version already installed, When installing, Then nothing is written', async () => {
    listInstalledExtensions.mockResolvedValue([entry({})]);
    await installFirstPartyProviders(db);
    expect(upsertInstalledExtension).not.toHaveBeenCalled();
  });

  it('Given the same version without network domains, When installing, Then the bundled manifest is refreshed', async () => {
    listInstalledExtensions.mockResolvedValue([
      entry({ manifest: { ...MANGADEX_MANIFEST, network: undefined } }),
    ]);
    await installFirstPartyProviders(db);

    expect(upsertInstalledExtension).toHaveBeenCalledTimes(1);
    const metadata = upsertInstalledExtension.mock.calls[0]?.[1];
    expect(metadata?.manifest.network?.domains).toEqual(MANGADEX_MANIFEST.network?.domains);
    expect(metadata?.enabled).toBe(true);
  });

  it('Given a disabled MangaDex install from before web approval at the same version, When installing, Then it gains approval and stays disabled', async () => {
    listInstalledExtensions.mockResolvedValue([
      entry({ enabled: false, manifest: { ...MANGADEX_MANIFEST, approvedForWeb: undefined } }),
    ]);

    await installFirstPartyProviders(db);

    expect(upsertInstalledExtension).toHaveBeenCalledOnce();
    const metadata = upsertInstalledExtension.mock.calls[0]?.[1];
    expect(metadata?.manifest.approvedForWeb).toBe(true);
    expect(metadata?.enabled).toBe(false);
  });

  it('Given a disabled entry at an older version, When installing, Then the manifest refreshes without re-enabling', async () => {
    listInstalledExtensions.mockResolvedValue([
      entry({ enabled: false, installedVersion: '0.0.9' }),
    ]);
    await installFirstPartyProviders(db);

    expect(upsertInstalledExtension).toHaveBeenCalledTimes(1);
    const metadata = upsertInstalledExtension.mock.calls[0]?.[1];
    expect(metadata?.enabled).toBe(false);
    expect(metadata?.installedVersion).toBe(MANGADEX_MANIFEST.version);
  });

  it('Given recorded uninstall intent, When startup seeds a newer bundled version, Then the provider stays removed', async () => {
    loadUninstallIntentProviderIds.mockResolvedValue({
      ok: true,
      value: new Set(['mangadex']),
    });
    listInstalledExtensions.mockResolvedValue([]);

    await installFirstPartyProviders(db, [
      { ...MANGADEX_MANIFEST, version: '9.9.9', checksum: 'new-lineage-digest' },
    ]);

    expect(upsertInstalledExtension).not.toHaveBeenCalled();
  });

  it('Given intent for the old provider id only, When a new bundled provider id ships, Then the new id seeds normally', async () => {
    loadUninstallIntentProviderIds.mockResolvedValue({
      ok: true,
      value: new Set(['mangadex']),
    });
    listInstalledExtensions.mockResolvedValue([]);
    const nextBuiltIn: ProviderManifest = {
      ...MANGADEX_MANIFEST,
      id: toProviderId('next-built-in'),
      name: 'Next Built-in',
      version: '1.0.0',
    };

    await installFirstPartyProviders(db, [MANGADEX_MANIFEST, nextBuiltIn]);

    expect(upsertInstalledExtension).toHaveBeenCalledTimes(1);
    expect(upsertInstalledExtension.mock.calls[0]?.[1]?.manifest.id).toBe('next-built-in');
  });

  it('Given an unreadable lifecycle store, When startup seeds, Then the bundled provider still installs', async () => {
    loadUninstallIntentProviderIds.mockResolvedValue({
      ok: false,
      error: createAppError({
        code: 'extensions.install.lifecycle_store_invalid',
        message: 'The device install decisions are unreadable.',
      }),
    });
    listInstalledExtensions.mockResolvedValue([]);

    await installFirstPartyProviders(db);

    expect(upsertInstalledExtension).toHaveBeenCalledTimes(1);
    expect(upsertInstalledExtension.mock.calls[0]?.[1]?.installedVersion).toBe(
      MANGADEX_MANIFEST.version,
    );
  });
});
