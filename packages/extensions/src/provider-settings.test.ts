import { describe, expect, it } from 'vitest';
import { upsertInstalledExtension } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';

import {
  applyExplicitContentGate,
  loadProviderSettings,
  updateProviderSettings,
} from './provider-settings.js';

const manifest: ProviderManifest = {
  id: toProviderId('settings-demo'),
  name: 'Settings Demo',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web', 'desktop'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

async function install(db: Awaited<ReturnType<typeof createSqlJsHarness>>['db']) {
  const result = await upsertInstalledExtension(db, {
    id: toExtensionInstallId(String(manifest.id)),
    manifest,
    sourceUrl: 'https://example.com/m.json',
    manifestUrl: 'https://example.com/m.json',
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  });
  if (!result.ok) throw new Error(result.error.message);
}

describe('provider settings app helpers', () => {
  it('loads defaults for a missing provider, reads saved values, and falls back on db failure', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);
    expect(await loadProviderSettings(db, String(manifest.id))).toEqual({});
    const updated = await updateProviderSettings(db, String(manifest.id), {
      enabled: false,
      providerOptions: { quality: 'high' },
    });
    expect(updated.ok).toBe(true);
    expect(await loadProviderSettings(db, String(manifest.id))).toEqual({
      enabled: false,
      providerOptions: { quality: 'high' },
    });
    const failing = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    expect(await loadProviderSettings(failing, String(manifest.id))).toEqual({});
  });

  it('rejects update when listing fails or the provider is not installed', async () => {
    const { db } = await createSqlJsHarness();
    const missing = await updateProviderSettings(db, String(manifest.id), { enabled: false });
    expect(missing).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.providers.not_found', details: { id: manifest.id } },
    });

    const failing = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    const listed = await updateProviderSettings(failing, String(manifest.id), { enabled: false });
    expect(listed).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.providers.list_failed' },
    });
  });

  it('rejects settings that are invalid for the installed manifest', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);
    const invalid = await updateProviderSettings(db, String(manifest.id), {
      nsfwAllowed: true,
    });
    expect(invalid).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.settings.unsupported' },
    });
    expect(await loadProviderSettings(db, String(manifest.id))).toEqual({});
  });

  it('applies the app-wide explicit-content gate over provider settings', () => {
    const base = {
      nsfwAllowed: true,
      contentRatingFilters: ['safe', 'suggestive', 'mature', 'explicit'] as const,
    };
    expect(applyExplicitContentGate(base, true)).toBe(base);
    expect(applyExplicitContentGate(base, false)).toEqual({
      nsfwAllowed: false,
      contentRatingFilters: ['safe', 'suggestive'],
    });
    expect(applyExplicitContentGate({ nsfwAllowed: true }, false)).toEqual({
      nsfwAllowed: false,
    });
  });
});
