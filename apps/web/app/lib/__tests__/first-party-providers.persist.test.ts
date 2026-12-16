// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  applyBackupRestore,
  exportBackupDocumentV1,
  getAppSetting,
  getProviderSettingsRecord,
  listInstalledExtensions,
  upsertInstalledExtension,
  upsertProviderSettingsRecord,
} from '@app/db';
import { createSqlJsHarness } from '@/data/testing';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex';
import {
  confirmProviderInstall,
  createExtensionInstallSession,
  removeProvider,
  transitionExtensionInstall,
} from '@app/extensions';
import { buildInstallPreview, loadUninstallIntentProviderIds } from '@app/extensions/core';
import { toExtensionInstallId, toProviderId } from '@app/shared';
import { installFirstPartyProviders } from '../first-party-providers.js';

describe('installFirstPartyProviders persistence', () => {
  it('Given an older stored MangaDex manifest, When startup upserts, Then version and languages update while disabled state and settings stay', async () => {
    const { db } = await createSqlJsHarness();
    const oldManifest = {
      ...MANGADEX_MANIFEST,
      version: '0.1.2',
      languages: ['en', 'zh-Hans', 'zh-Hant'],
    };
    const seeded = await upsertInstalledExtension(db, {
      id: toExtensionInstallId('mangadex'),
      manifest: oldManifest,
      sourceUrl: 'https://mangadex.org',
      installedVersion: '0.1.2',
      enabled: false,
      installedAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    expect(seeded.ok).toBe(true);
    await upsertProviderSettingsRecord(db, {
      providerId: 'mangadex',
      settings: { contentSelection: { kind: 'only', tags: ['ja'] }, nsfwAllowed: true },
    });

    await installFirstPartyProviders(db);

    const installed = await listInstalledExtensions(db);
    const entry = installed.find((item) => String(item.manifest.id) === 'mangadex');
    expect(entry?.installedVersion).toBe(MANGADEX_MANIFEST.version);
    expect(entry?.manifest.version).toBe(MANGADEX_MANIFEST.version);
    expect(entry?.manifest.languages).toEqual(MANGADEX_MANIFEST.languages);
    expect(entry?.manifest.languages).toContain('es-419');
    expect(entry?.manifest.languages).toContain('zh-HK');
    expect(entry?.manifest.languages).not.toContain('zh-Hans');
    expect(entry?.enabled).toBe(false);
    const settings = await getProviderSettingsRecord(db, 'mangadex');
    expect(settings?.settings).toEqual({
      contentSelection: { kind: 'only', tags: ['ja'] },
      nsfwAllowed: true,
    });
  });

  it('Given a bundled provider uninstalled, When the app restarts with a newer bundled version, Then it stays removed while a new provider id seeds', async () => {
    const { db } = await createSqlJsHarness();
    await installFirstPartyProviders(db);
    expect((await removeProvider(db, 'mangadex')).ok).toBe(true);
    expect(await listInstalledExtensions(db)).toEqual([]);

    const intents = await loadUninstallIntentProviderIds(db);
    expect(intents.ok && [...intents.value]).toEqual(['mangadex']);
    expect(await getAppSetting(db, 'extensions.install.lifecycle')).toMatchObject({
      uninstallIntents: { mangadex: { uninstalledAt: expect.any(String) } },
    });

    // Simulated restart after an app upgrade: same provider id with a new
    // version/digest stays removed; a brand-new bundled provider id seeds.
    const bumped = { ...MANGADEX_MANIFEST, version: '9.9.9', checksum: 'new-lineage-digest' };
    const nextBuiltIn = {
      ...MANGADEX_MANIFEST,
      id: toProviderId('next-built-in'),
      name: 'Next Built-in',
      version: '1.0.0',
    };
    await installFirstPartyProviders(db, [bumped, nextBuiltIn]);

    const installed = await listInstalledExtensions(db);
    expect(installed.some((item) => String(item.id) === 'mangadex')).toBe(false);
    expect(installed.find((item) => String(item.id) === 'next-built-in')).toMatchObject({
      installedVersion: '1.0.0',
    });
  });

  it('Given a removed bundled provider, When it is installed again through the normal install flow, Then intent clears and it stays after restart', async () => {
    const { db } = await createSqlJsHarness();
    await installFirstPartyProviders(db);
    expect((await removeProvider(db, 'mangadex')).ok).toBe(true);
    expect(await listInstalledExtensions(db)).toEqual([]);

    const manifestUrl = 'https://example.com/mangadex.json';
    const source = { kind: 'manual' as const, manifestUrl };
    let session = createExtensionInstallSession();
    session = transitionExtensionInstall(session, { type: 'startFromManualUrl', url: manifestUrl });
    session = transitionExtensionInstall(session, {
      type: 'manifestFetched',
      manifest: MANGADEX_MANIFEST,
      preview: buildInstallPreview(MANGADEX_MANIFEST, source),
      source,
    });
    expect((await confirmProviderInstall(db, session)).ok).toBe(true);
    expect(await loadUninstallIntentProviderIds(db)).toEqual({ ok: true, value: new Set() });

    await installFirstPartyProviders(db);
    const installed = await listInstalledExtensions(db);
    expect(installed.find((item) => String(item.id) === 'mangadex')).toMatchObject({
      installedVersion: MANGADEX_MANIFEST.version,
    });
  });

  it('Given a recorded uninstall intent, When a backup restores on a fresh profile, Then intent does not travel and the bundled provider seeds normally', async () => {
    const source = await createSqlJsHarness();
    await installFirstPartyProviders(source.db);
    expect((await removeProvider(source.db, 'mangadex')).ok).toBe(true);

    const doc = await exportBackupDocumentV1(source.db, {
      createdAt: '2026-06-01T00:00:00.000Z',
      appVersion: '0.0.1',
    });
    expect(JSON.stringify(doc)).not.toContain('extensions.install.lifecycle');
    expect(JSON.stringify(doc)).not.toContain('uninstallIntents');

    const target = await createSqlJsHarness();
    expect((await applyBackupRestore(target.db, structuredClone(doc))).ok).toBe(true);
    expect(await getAppSetting(target.db, 'extensions.install.lifecycle')).toBeUndefined();
    await installFirstPartyProviders(target.db);
    const installed = await listInstalledExtensions(target.db);
    expect(installed.some((item) => String(item.id) === 'mangadex')).toBe(true);
  });
});
