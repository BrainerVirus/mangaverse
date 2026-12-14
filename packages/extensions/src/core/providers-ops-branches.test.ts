import { describe, expect, it } from 'vitest';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';

import {
  disableInstalledProvider,
  enableInstalledProvider,
  listInstalledProviders,
  markProviderBroken,
  markProviderUnavailable,
  uninstallInstalledProvider,
  updateInstalledProviderManifest,
} from './providers-ops.js';

const manifest: ProviderManifest = {
  id: toProviderId('ops-demo'),
  name: 'Ops Demo',
  version: '1.0.0',
  source: { url: 'https://example.com', manifestUrl: 'https://example.com/m.json' },
  compatibility: { platforms: ['web', 'desktop'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

async function installDemo(db: Awaited<ReturnType<typeof createSqlJsHarness>>['db']) {
  const result = await upsertInstalledExtension(db, {
    id: toExtensionInstallId('ops-demo'),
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

describe('providers ops branches', () => {
  it('reports list failures and missing providers for every operation', async () => {
    const failing = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    expect(await listInstalledProviders(failing)).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.providers.list_failed' },
    });

    const { db } = await createSqlJsHarness();
    const missingId = toExtensionInstallId('missing');
    for (const result of await Promise.all([
      disableInstalledProvider(missingId, { db }),
      enableInstalledProvider(missingId, { db }),
      markProviderBroken(missingId, { code: 'x', message: 'x' }, { db }),
      markProviderUnavailable(missingId, new Error('boom'), { db }),
      uninstallInstalledProvider(missingId, { db }),
      updateInstalledProviderManifest(missingId, manifest, { db }),
    ])) {
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'extensions.core.providers.not_found' },
      });
    }
  });

  it('marks a provider unavailable while preserving the enabled choice', async () => {
    const { db } = await createSqlJsHarness();
    await installDemo(db);
    const id = toExtensionInstallId('ops-demo');
    const marked = await markProviderUnavailable(id, new Error('structural failure'), { db });
    expect(marked.ok).toBe(true);
    const rows = await listInstalledExtensions(db);
    expect(rows[0]).toMatchObject({ health: 'broken', enabled: true });
  });

  it('validates manifest id, recipe review, and policy before updating a manifest', async () => {
    const { db } = await createSqlJsHarness();
    await installDemo(db);
    const id = toExtensionInstallId('ops-demo');

    const mismatch = await updateInstalledProviderManifest(
      id,
      { ...manifest, id: toProviderId('other') },
      { db, policy: { runtime: 'web' } },
    );
    expect(mismatch).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.providers.manifest_id_mismatch' },
    });

    const policyRejected = await updateInstalledProviderManifest(
      id,
      { ...manifest, version: '2.0.0', permissions: ['network.websocket'] },
      { db, policy: { runtime: 'web' } },
    );
    expect(policyRejected).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.unsupported_permission' },
    });

    const recipeRow = {
      ...(await listInstalledExtensions(db))[0]!,
      manifest: { ...manifest, recipe: { schemaVersion: 1, id: 'ops-demo' } },
    };
    const recipeRejected = await updateInstalledProviderManifest(
      id,
      { ...manifest, version: '2.0.0' },
      { db, policy: { runtime: 'web' }, reviewedInstall: recipeRow },
    );
    expect(recipeRejected).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.providers.recipe_update_requires_review' },
    });
  });

  it('updates a manifest with reviewed install metadata, checksum, and stale review', async () => {
    const { db } = await createSqlJsHarness();
    await installDemo(db);
    const id = toExtensionInstallId('ops-demo');
    const [current] = await listInstalledExtensions(db);
    if (current === undefined) throw new Error('missing install');

    const updated = await updateInstalledProviderManifest(
      id,
      {
        ...manifest,
        version: '2.0.0',
        checksum: 'checksum-v2',
        source: { ...manifest.source },
      },
      { db, policy: { runtime: 'web' }, reviewedInstall: current },
    );
    expect(updated.ok).toBe(true);
    const [after] = await listInstalledExtensions(db);
    expect(after?.installedVersion).toBe('2.0.0');
    expect(after?.checksum).toBe('checksum-v2');
    expect(after?.manifestUrl).toBe('https://example.com/m.json');
    expect(after?.manifest.source.manifestUrl).toBe('https://example.com/m.json');

    const stale = await updateInstalledProviderManifest(
      id,
      { ...manifest, version: '3.0.0' },
      {
        db,
        policy: { runtime: 'web' },
        reviewedInstall: { ...current, enabled: !current.enabled },
      },
    );
    expect(stale).toMatchObject({
      ok: false,
      error: { code: 'db.extensions.stale_review' },
    });
  });
});
