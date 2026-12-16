import { describe, expect, it } from 'vitest';
import { upsertInstalledExtension } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';

import { runProviderHealthCheck } from './health-check.js';
import { listProviderActivity } from './extension-logs.js';
import { exportExtensionRegistryData, parseExtensionRegistryDocument } from './registry-import.js';
import { validateProviderSettings } from './settings.js';

const manifest: ProviderManifest = {
  id: toProviderId('copy-seam'),
  name: 'Copy Seam',
  version: '1.0.0',
  source: { url: 'https://example.com/provider' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true, 'metadata.details': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

const providerId = toExtensionInstallId(String(manifest.id));

async function seed(db: Awaited<ReturnType<typeof createSqlJsHarness>>['db']) {
  const result = await upsertInstalledExtension(db, {
    id: providerId,
    manifest,
    sourceUrl: manifest.source.url,
    manifestUrl: 'https://example.com/manifest.json',
    installedVersion: manifest.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  });
  if (!result.ok) throw new Error(result.error.message);
}

describe('core copy seam codes and English fallbacks', () => {
  it('keeps the rate-limit code stable while marking the too-high variant with details', () => {
    const tooHigh = validateProviderSettings(manifest, { rateLimitOverrideRpm: 10_001 });
    expect(tooHigh.ok).toBe(false);
    if (tooHigh.ok) throw new Error('expected failure');
    expect(tooHigh.error).toMatchObject({
      code: 'extensions.core.settings.bad_rate_limit',
      message: 'rateLimitOverrideRpm must be at most 10000.',
      details: { reason: 'too_high', max: 10_000 },
    });

    const negative = validateProviderSettings(manifest, { rateLimitOverrideRpm: -1 });
    expect(negative.ok).toBe(false);
    if (negative.ok) throw new Error('expected failure');
    expect(negative.error.message).toBe('rateLimitOverrideRpm must be a non-negative number.');
    expect(negative.error.details).toBeUndefined();
  });

  it('attaches stable health-check reason codes and count details without changing English copy', async () => {
    const { db } = await createSqlJsHarness();
    await seed(db);

    const report = await runProviderHealthCheck(providerId, {
      db,
      runtimeAvailable: () => false,
    });
    expect(report.status).toBe('broken');
    const runtime = report.checks.find((item) => item.id === 'runtime');
    expect(runtime).toMatchObject({
      label: 'Runtime binding',
      reason: 'No runtime binding is registered.',
      reasonCode: 'runtime_binding_missing',
    });
    const capabilities = report.checks.find((item) => item.id === 'capabilities');
    expect(capabilities).toMatchObject({
      label: 'Capabilities',
      reason: '2 declared capabilities.',
      reasonCode: 'capability_count',
      reasonParams: { count: 2 },
    });
    const version = report.checks.find((item) => item.id === 'version');
    expect(version).toMatchObject({
      reason: 'v1.0.0',
      reasonCode: 'version_value',
      reasonParams: { version: '1.0.0' },
    });

    const activity = await listProviderActivity(db, String(providerId));
    expect(activity[0]).toMatchObject({
      code: 'extensions.health.broken',
      message: 'Health check: 7 passed, 1 failed, 0 degraded.',
      details: { passed: 7, failed: 1, degraded: 0 },
    });

    const missing = await runProviderHealthCheck('missing-provider', { db });
    expect(missing.checks[0]).toMatchObject({
      id: 'installed',
      label: 'Install record',
      reason: 'Provider is not installed.',
      reasonCode: 'not_installed',
    });
  });

  it('keys registry and export warnings by messageKey while keeping the English fallback', async () => {
    const parsed = parseExtensionRegistryDocument({
      name: 'Main',
      registryUrl: 'https://reg.example/index.json',
      entries: [{ name: 'Bad', manifestUrl: 'file:///x' }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('expected preview');
    const warning = parsed.value.warnings[0];
    expect(warning).toMatchObject({
      code: 'extensions.core.registry.bad_entry',
      messageKey: 'extensions.warning.registry.entryInvalidManifestUrl',
      params: { index: 0 },
    });
    expect(warning?.message).toContain('Entry 0 has invalid manifest URL:');

    const { db } = await createSqlJsHarness();
    const installed = await upsertInstalledExtension(db, {
      id: providerId,
      manifest,
      sourceUrl: manifest.source.url,
      installedVersion: manifest.version,
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    if (!installed.ok) throw new Error(installed.error.message);
    const exported = await exportExtensionRegistryData({ db });
    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error('expected export');
    expect(exported.value.warnings[0]).toMatchObject({
      code: 'extensions.core.export.missing_manifest_url',
      messageKey: 'extensions.warning.export.missingManifestUrl',
      params: { name: 'Copy Seam' },
    });
    expect(exported.value.warnings[0]?.message).toBe(
      'Copy Seam has no recorded manifest URL and will be skipped on import. Reinstall it from its manifest URL to include it.',
    );
  });
});
