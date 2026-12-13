import { describe, expect, it } from 'vitest';
import { toExtensionInstallId, toProviderId, type ExtensionInstallMetadata } from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  deleteInstalledExtension,
  listExtensionRegistries,
  listInstalledExtensions,
  updateInstalledExtensionHealth,
  upsertExtensionRegistry,
  upsertInstalledExtension,
} from './extensions.js';
import { upsertProviderSettingsRecord } from './settings.js';
import { providerSettings } from '../schema.js';

const INSTALLED_AT = '2026-01-01T00:00:00.000Z';

function metadata(overrides: Partial<ExtensionInstallMetadata> = {}): ExtensionInstallMetadata {
  return {
    id: toExtensionInstallId('ext-1'),
    manifest: {
      id: toProviderId('demo'),
      name: 'Demo Provider',
      version: '1.0.0',
      source: { url: 'https://example.com/src' },
      compatibility: { platforms: ['web'] },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    },
    sourceUrl: 'https://example.com/ext',
    manifestUrl: 'https://example.com/ext/manifest.json',
    registryUrl: 'https://example.com/registry.json',
    checksum: 'sha256:abc',
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: INSTALLED_AT,
    state: 'installed',
    health: 'ok',
    warnings: [],
    ...overrides,
  };
}

describe('installed extensions', () => {
  it('round-trips an install, preserving optional fields and the installed timestamp', async () => {
    const { db } = await createSqlJsHarness();
    expect((await upsertInstalledExtension(db, metadata())).ok).toBe(true);

    const listed = await listInstalledExtensions(db);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: 'ext-1',
      sourceUrl: 'https://example.com/ext',
      manifestUrl: 'https://example.com/ext/manifest.json',
      registryUrl: 'https://example.com/registry.json',
      checksum: 'sha256:abc',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: INSTALLED_AT,
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    expect(listed[0]?.manifest.id).toBe(toProviderId('demo'));
    expect(listed[0]?.manifest.name).toBe('Demo Provider');
  });

  it('updates an existing install in place instead of duplicating it', async () => {
    const { db } = await createSqlJsHarness();
    await upsertInstalledExtension(db, metadata());
    const updated = metadata({
      enabled: false,
      installedVersion: '1.1.0',
      state: 'disabled',
      // An update must edit the existing row, never its installedAt.
      installedAt: '2999-01-01T00:00:00.000Z',
    });
    expect((await upsertInstalledExtension(db, updated)).ok).toBe(true);

    const listed = await listInstalledExtensions(db);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      enabled: false,
      installedVersion: '1.1.0',
      state: 'disabled',
      installedAt: INSTALLED_AT,
    });
  });

  it('rejects an invalid manifest and stores nothing', async () => {
    const { db } = await createSqlJsHarness();
    const invalid = metadata({
      manifest: { ...metadata().manifest, languages: [] },
    } as Partial<ExtensionInstallMetadata>);
    const result = await upsertInstalledExtension(db, invalid);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('db.extensions.manifest_invalid');
    expect(await listInstalledExtensions(db)).toEqual([]);
  });

  it('skips a stored row whose manifest no longer validates', async () => {
    const { db, raw } = await createSqlJsHarness();
    raw.run(
      `INSERT INTO installed_extensions
         (id, manifest_json, source_url, installed_version, enabled, installed_at, state, health, warnings_json)
       VALUES ('ext-corrupt', '{}', 'https://example.com/bad', '0', 1, ?, 'installed', 'ok', '[]')`,
      [INSTALLED_AT],
    );
    await upsertInstalledExtension(db, metadata());
    expect((await listInstalledExtensions(db)).map((entry) => entry.id)).toEqual(['ext-1']);
  });
});

describe('guarded extension writes', () => {
  it('writes only when the reviewed snapshot is still current', async () => {
    const { db } = await createSqlJsHarness();

    // No existing row and none expected: the install proceeds.
    expect((await upsertInstalledExtension(db, metadata())).ok).toBe(true);

    const reviewed = (await listInstalledExtensions(db))[0]!;
    const toggled = metadata({ enabled: false });
    expect((await upsertInstalledExtension(db, { ...toggled, ifUnchanged: reviewed })).ok).toBe(
      true,
    );
    expect((await listInstalledExtensions(db))[0]?.enabled).toBe(false);
  });

  it('refuses a write based on a snapshot another writer has moved past', async () => {
    const { db } = await createSqlJsHarness();
    await upsertInstalledExtension(db, metadata());
    const reviewed = (await listInstalledExtensions(db))[0]!;

    // A health check lands after the review snapshot was taken.
    await updateInstalledExtensionHealth(db, 'ext-1', 'broken');

    const attempted = await upsertInstalledExtension(db, {
      ...metadata({ enabled: false }),
      ifUnchanged: reviewed,
    });
    expect(attempted.ok).toBe(false);
    if (attempted.ok) return;
    expect(attempted.error.code).toBe('db.extensions.stale_review');
    // The user's toggle was not applied over the newer health state.
    const current = (await listInstalledExtensions(db))[0]!;
    expect(current.enabled).toBe(true);
    expect(current.health).toBe('broken');
  });

  it('requires no existing row when the expected snapshot is null', async () => {
    const { db } = await createSqlJsHarness();
    expect((await upsertInstalledExtension(db, { ...metadata(), ifUnchanged: null })).ok).toBe(
      true,
    );

    const second = await upsertInstalledExtension(db, {
      ...metadata({ enabled: false }),
      ifUnchanged: null,
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error.code).toBe('db.extensions.stale_review');
    expect((await listInstalledExtensions(db))[0]?.enabled).toBe(true);
  });

  it('updates only the health column, never a concurrently toggled enabled flag', async () => {
    const { db } = await createSqlJsHarness();
    await upsertInstalledExtension(db, metadata({ enabled: false }));
    await updateInstalledExtensionHealth(db, 'ext-1', 'degraded');

    const current = (await listInstalledExtensions(db))[0]!;
    expect(current.health).toBe('degraded');
    expect(current.enabled).toBe(false);
    expect(current.installedVersion).toBe('1.0.0');
  });
});

describe('extension registries', () => {
  it('re-importing the same registry URL updates the row instead of duplicating it', async () => {
    const { db } = await createSqlJsHarness();
    await upsertExtensionRegistry(db, {
      name: 'Community',
      registryUrl: 'https://example.com/index.json',
    });
    expect(await listExtensionRegistries(db)).toEqual([
      { name: 'Community', registryUrl: 'https://example.com/index.json' },
    ]);

    await upsertExtensionRegistry(db, {
      name: 'Community renamed',
      registryUrl: 'https://example.com/index.json',
      description: 'Curated sources',
    });
    expect(await listExtensionRegistries(db)).toEqual([
      {
        name: 'Community renamed',
        registryUrl: 'https://example.com/index.json',
        description: 'Curated sources',
      },
    ]);
  });

  it('updates by explicit id, and an empty description reads back as absent', async () => {
    const { db } = await createSqlJsHarness();
    await upsertExtensionRegistry(db, {
      id: 'registry-1',
      name: 'One',
      registryUrl: 'https://example.com/one.json',
      description: 'First',
    });
    await upsertExtensionRegistry(db, {
      id: 'registry-1',
      name: 'One renamed',
      registryUrl: 'https://example.com/one-renamed.json',
      description: '',
    });
    expect(await listExtensionRegistries(db)).toEqual([
      { name: 'One renamed', registryUrl: 'https://example.com/one-renamed.json' },
    ]);
  });
});

describe('deleteInstalledExtension', () => {
  it('removes the install and its saved provider settings together', async () => {
    const { db } = await createSqlJsHarness();
    await upsertInstalledExtension(db, metadata());
    await upsertProviderSettingsRecord(db, {
      providerId: 'ext-1',
      label: 'Demo',
      settings: { token: 'secret' },
    });
    await upsertProviderSettingsRecord(db, {
      providerId: 'other-provider',
      settings: { token: 'keep' },
    });

    await deleteInstalledExtension(db, 'ext-1');

    expect(await listInstalledExtensions(db)).toEqual([]);
    expect(
      db
        .select({ providerId: providerSettings.providerId })
        .from(providerSettings)
        .all()
        .map((row) => row.providerId),
    ).toEqual(['other-provider']);
  });
});
