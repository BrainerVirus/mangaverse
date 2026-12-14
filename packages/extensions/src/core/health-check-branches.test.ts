import { describe, expect, it, vi } from 'vitest';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';
import { upsertInstalledExtension } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';

import { compareSemver, parseSemver, runProviderHealthCheck } from './health-check.js';
import { listInstalledProviders } from './providers-ops.js';

const manifest: ProviderManifest = {
  id: toProviderId('health-demo'),
  name: 'Health Demo',
  version: '1.0.0',
  source: { url: 'https://example.com/provider' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

const providerId = toExtensionInstallId('health-demo');

async function seed(db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'], m = manifest) {
  const result = await upsertInstalledExtension(db, {
    id: providerId,
    manifest: m,
    sourceUrl: m.source.url,
    manifestUrl: 'https://example.com/provider.json',
    installedVersion: m.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  });
  if (!result.ok) throw new Error(result.error.message);
}

describe('health check semver and report branches', () => {
  it('rejects overflowing numeric versions and orders all prerelease cases', () => {
    expect(parseSemver(`${'9'.repeat(400)}.0.0`)).toBeNull();
    expect(compareSemver('1.0.0', '1.0.0-beta')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-alpha', '1.0.0-alpha.1')).toBeLessThan(0);
    expect(compareSemver('1.0.0-alpha.1', '1.0.0-alpha')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0);
    expect(compareSemver('1.0.0-alpha', '1.0.0-1')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-alpha.2', '1.0.0-alpha.10')).toBeLessThan(0);
    expect(compareSemver('1.0.0-alpha.10', '1.0.0-alpha.2')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-alpha', '1.0.0-alpha')).toBe(0);
    expect(compareSemver('1.0.0-alpha.1b', '1.0.0-alpha.1a')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-alpha.1a', '1.0.0-alpha.1b')).toBeLessThan(0);
  });

  it('reports not-installed and capability-summary failures', async () => {
    const { db } = await createSqlJsHarness();
    const missing = await runProviderHealthCheck('ext-missing', { db });
    expect(missing).toMatchObject({
      status: 'broken',
      networkChecked: false,
      checks: [{ id: 'installed', status: 'fail', reason: 'Provider is not installed.' }],
    });

    await seed(db, {
      ...manifest,
      capabilities: { 'discovery.search': false },
    });
    const noCapabilities = await runProviderHealthCheck(providerId, {
      db,
      runtimeAvailable: () => true,
    });
    expect(noCapabilities.status).toBe('broken');
    expect(noCapabilities.checks.find((item) => item.id === 'capabilities')).toMatchObject({
      status: 'fail',
      reason: 'Manifest declares no enabled capability.',
    });

    const { db: db2 } = await createSqlJsHarness();
    await seed(db2, {
      ...manifest,
      capabilityDetails: [
        { key: 'discovery.search', supported: true },
        { key: 'discovery.search', supported: true },
      ],
    });
    const duplicate = await runProviderHealthCheck(providerId, {
      db: db2,
      runtimeAvailable: () => true,
    });
    expect(duplicate.status).toBe('broken');
    expect(duplicate.checks.find((item) => item.id === 'capabilities')?.reason).toBe(
      'Duplicate capability details for discovery.search.',
    );
  });

  it('marks skipped manifest URL and runtime checks when absent', async () => {
    const { db } = await createSqlJsHarness();
    await upsertInstalledExtension(db, {
      id: providerId,
      manifest,
      sourceUrl: 'https://example.com/provider',
      installedVersion: '1.0.0',
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
    const report = await runProviderHealthCheck(providerId, { db });
    expect(report.status).toBe('ok');
    expect(report.checks.find((item) => item.id === 'manifest-url')?.status).toBe('skipped');
    expect(report.checks.find((item) => item.id === 'runtime')?.status).toBe('skipped');
    expect(report.checks.find((item) => item.id === 'runtime')?.reason).toBe(
      'No runtime registry was supplied.',
    );
  });

  it('fails malformed installed versions and manifest URLs', async () => {
    const { db, raw } = await createSqlJsHarness();
    await seed(db);
    raw.run("UPDATE installed_extensions SET installed_version = 'not-semver'");
    raw.run("UPDATE installed_extensions SET manifest_url = 'ftp://example.com/provider.json'");
    const report = await runProviderHealthCheck(providerId, {
      db,
      runtimeAvailable: () => true,
    });
    expect(report.status).toBe('broken');
    expect(report.checks.find((item) => item.id === 'version')?.reason).toBe(
      'Installed version is not valid semver.',
    );
    expect(report.checks.find((item) => item.id === 'manifest-url')?.status).toBe('fail');
    const installed = await listInstalledProviders(db);
    expect(installed.ok && installed.value[0]?.health).toBe('broken');
  });

  it('passes a network probe and forwards external abort during a probe', async () => {
    const { db } = await createSqlJsHarness();
    await seed(db);
    const probe = vi.fn<(signal: AbortSignal) => Promise<void>>(async () => {});
    const report = await runProviderHealthCheck(providerId, {
      db,
      runtimeAvailable: () => true,
      includeNetwork: true,
      networkProbe: probe,
    });
    expect(report.status).toBe('ok');
    expect(report.networkChecked).toBe(true);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(report.checks.find((item) => item.id === 'network')).toMatchObject({
      status: 'pass',
      reason: 'Provider responded.',
    });

    const controller = new AbortController();
    const forwarded = await runProviderHealthCheck(providerId, {
      db,
      runtimeAvailable: () => true,
      includeNetwork: true,
      signal: controller.signal,
      networkProbe: async (signal) => {
        controller.abort();
        expect(signal.aborted).toBe(true);
      },
    });
    expect(forwarded.status).toBe('ok');
    expect(forwarded.networkChecked).toBe(true);
  });
});
