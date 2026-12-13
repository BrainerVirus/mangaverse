import { describe, expect, it } from 'vitest';
import { toExtensionInstallId, toProviderId } from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { summarizeLocalDatabase } from './diagnostics.js';
import { createMangaIdentityWithInitialMapping } from './identities.js';
import { addLibraryEntry, createLibraryCategory } from './library.js';
import { upsertInstalledExtension, updateInstalledExtensionHealth } from './extensions.js';
import { appendExtensionLog } from './extension-logs.js';
import { upsertProviderSettingsRecord } from './settings.js';

describe('summarizeLocalDatabase', () => {
  it('counts an empty database as all zeroes', async () => {
    const { db } = await createSqlJsHarness();
    expect(await summarizeLocalDatabase(db)).toEqual({
      libraryEntryCount: 0,
      mangaIdentityCount: 0,
      installedExtensionCount: 0,
      enabledExtensionCount: 0,
      brokenExtensionCount: 0,
      categoryCount: 0,
      providerSettingsCount: 0,
      extensionLogCount: 0,
      extensionErrorLogCount: 0,
    });
  });

  it('counts library, extension, settings and log rows by their discriminators', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Diagnostics',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('mangadex'),
      providerMangaId: 'diag-1',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    await createLibraryCategory(db, { name: 'Diag category' });

    const manifest = {
      id: toProviderId('demo'),
      name: 'Demo Provider',
      version: '1.0.0',
      source: { url: 'https://example.com/src' },
      compatibility: { platforms: ['web'] as const },
      capabilities: { 'discovery.search': true },
      permissions: ['network.http' as const],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    };
    const install = (id: string, enabled: boolean) =>
      upsertInstalledExtension(db, {
        id: toExtensionInstallId(id),
        manifest,
        sourceUrl: 'https://example.com/ext',
        installedVersion: '1.0.0',
        enabled,
        installedAt: '2026-01-01T00:00:00.000Z',
        state: 'installed',
        health: 'ok',
        warnings: [],
      });
    expect((await install('ext-enabled', true)).ok).toBe(true);
    expect((await install('ext-disabled', false)).ok).toBe(true);
    expect((await install('ext-broken', true)).ok).toBe(true);
    await updateInstalledExtensionHealth(db, 'ext-broken', 'broken');

    await upsertProviderSettingsRecord(db, {
      providerId: 'mangadex',
      settings: { language: 'en' },
    });
    await upsertProviderSettingsRecord(db, { providerId: 'demo', settings: {} });

    await appendExtensionLog(db, {
      providerId: 'demo',
      level: 'info',
      code: 'demo.started',
      message: 'started',
    });
    await appendExtensionLog(db, {
      providerId: 'demo',
      level: 'error',
      code: 'demo.failed',
      message: 'failed',
    });
    await appendExtensionLog(db, {
      providerId: 'mangadex',
      level: 'error',
      code: 'mangadex.timeout',
      message: 'timed out',
    });

    expect(await summarizeLocalDatabase(db)).toEqual({
      libraryEntryCount: 1,
      mangaIdentityCount: 1,
      installedExtensionCount: 3,
      enabledExtensionCount: 2,
      brokenExtensionCount: 1,
      categoryCount: 1,
      providerSettingsCount: 2,
      extensionLogCount: 3,
      extensionErrorLogCount: 2,
    });
  });
});
