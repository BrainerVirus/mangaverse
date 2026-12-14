// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  getProviderSettingsRecord,
  listInstalledExtensions,
  upsertInstalledExtension,
  upsertProviderSettingsRecord,
} from '@app/db';
import { createSqlJsHarness } from '@/data/testing';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex';
import { toExtensionInstallId } from '@app/shared';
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
});
