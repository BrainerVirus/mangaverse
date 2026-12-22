import { describe, expect, it } from 'vitest';
import { toExtensionInstallId, toProviderId } from '@app/shared';
import type { ProviderManifest } from '@app/shared';
import { createSqlJsHarness } from '@app/db/testing';
import type { AppDrizzleDb } from '@app/db';

import { confirmExtensionInstall } from './confirm-install.js';
import { createExtensionInstallSession, transitionExtensionInstall } from './install-session.js';
import type { ExtensionInstallPreview } from './install-types.js';
import { getProviderSettings, saveProviderSettings } from './settings-persistence.js';
import { listInstalledProviders } from './providers-ops.js';
import { listProviderActivity } from './extension-logs.js';
import { declineUnverifiedInstall } from './install-lifecycle.js';
import {
  applyProviderUpdate,
  checkAllProviderUpdates,
  checkProviderUpdate,
} from './update-check.js';

const manifestV1: ProviderManifest = {
  id: toProviderId('update-demo'),
  name: 'Update Demo',
  version: '1.0.0',
  source: { url: 'https://example.com/provider' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true, 'metadata.languages': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

const manifestUrl = 'https://example.com/provider.json';

function preview(m: ProviderManifest): ExtensionInstallPreview {
  return {
    providerName: m.name,
    providerId: m.id,
    version: m.version,
    sourceUrl: m.source.url,
    manifestUrl,
    domains: m.network?.domains ?? [],
    platforms: m.compatibility.platforms,
    capabilities: m.capabilities,
    capabilityLimitations: [],
    permissions: m.permissions,
    languages: m.languages,
    contentFlags: m.contentFlags,
    checksumStatus: 'absent',
    signatureStatus: 'absent',
    warnings: [],
  };
}

async function install(db: AppDrizzleDb, m: ProviderManifest = manifestV1): Promise<void> {
  let session = createExtensionInstallSession();
  session = transitionExtensionInstall(session, { type: 'startFromManualUrl', url: manifestUrl });
  session = transitionExtensionInstall(session, {
    type: 'manifestFetched',
    manifest: m,
    preview: preview(m),
    source: { kind: 'manual', manifestUrl },
  });
  const result = await confirmExtensionInstall(session, { db });
  expect(result.ok).toBe(true);
}

function remoteFetch(manifest: unknown): () => Promise<Response> {
  return async () =>
    new Response(JSON.stringify(manifest), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
}

const providerId = toExtensionInstallId(String(manifestV1.id));

describe('checkProviderUpdate', () => {
  it('reports an available update with the remote manifest', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);

    const result = await checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch({ ...manifestV1, version: '1.1.0' }),
    });

    expect(result.status).toBe('available');
    expect(result.remoteVersion).toBe('1.1.0');
    expect(result.remoteManifest?.version).toBe('1.1.0');
    const activity = await listProviderActivity(db, providerId);
    expect(activity[0]?.code).toBe('extensions.update_check.available');
  });

  it('reports up to date and older remote versions without offering an update', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);

    const same = await checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch(manifestV1),
    });
    expect(same.status).toBe('up-to-date');
    expect(same.remoteManifest).toBeUndefined();

    const older = await checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch({ ...manifestV1, version: '0.9.0' }),
    });
    expect(older.status).toBe('older');
    expect(older.remoteManifest).toBeUndefined();
  });

  it('rejects a remote manifest for another provider or a malformed version', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);

    const other = await checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch({ ...manifestV1, id: 'someone-else', version: '2.0.0' }),
    });
    expect(other.status).toBe('invalid');

    const malformed = await checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch({ ...manifestV1, version: '2.0' }),
    });
    expect(malformed.status).toBe('invalid');
    expect(malformed.message).toBe('Remote manifest version is not valid semver.');
  });

  it('reports invalid JSON and network failures without writing installation state', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);

    const invalid = await checkProviderUpdate(providerId, {
      db,
      fetch: async () => new Response('not json', { status: 200 }),
    });
    expect(invalid.status).toBe('invalid');

    const network = await checkProviderUpdate(providerId, {
      db,
      fetch: async () => {
        throw new Error('offline');
      },
    });
    expect(network.status).toBe('network-error');

    const installed = await listInstalledProviders(db);
    if (!installed.ok) throw new Error('expected installed list');
    expect(installed.value[0]?.installedVersion).toBe('1.0.0');
  });

  it('reports a missing manifest URL', async () => {
    const { db, raw } = await createSqlJsHarness();
    await install(db);
    // Bundled installs have no manifest URL; simulate that state on the same row.
    raw.run('UPDATE installed_extensions SET manifest_url = NULL');

    const result = await checkProviderUpdate(providerId, { db, fetch: remoteFetch(manifestV1) });
    expect(result.status).toBe('no-manifest-url');
  });
});

describe('applyProviderUpdate', () => {
  it('updates the manifest while preserving enabled state and settings', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);
    const saved = await saveProviderSettings(
      manifestV1,
      { contentSelection: { kind: 'only', tags: ['ja'] }, enabled: true },
      { db },
    );
    expect(saved.ok).toBe(true);

    const check = await checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch({ ...manifestV1, version: '1.2.0' }),
    });
    if (check.remoteManifest === undefined) throw new Error('expected remote manifest');

    const applied = await applyProviderUpdate(providerId, check.remoteManifest, { db });
    expect(applied.ok).toBe(true);

    const installed = await listInstalledProviders(db);
    if (!installed.ok) throw new Error('expected installed list');
    expect(installed.value[0]?.installedVersion).toBe('1.2.0');
    expect(installed.value[0]?.manifest.version).toBe('1.2.0');
    expect(installed.value[0]?.enabled).toBe(true);

    const settings = await getProviderSettings(providerId, { db });
    expect(settings.ok).toBe(true);
    if (!settings.ok) return;
    expect(settings.value.contentSelection).toEqual({ kind: 'only', tags: ['ja'] });

    const activity = await listProviderActivity(db, providerId);
    expect(activity[0]?.code).toBe('extensions.ops.updated');
  });

  it('refuses a same or older version', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);

    const same = await applyProviderUpdate(providerId, manifestV1, { db });
    expect(same.ok).toBe(false);
    if (same.ok) return;
    expect(same.error.code).toBe('extensions.update.not_newer');

    const older = await applyProviderUpdate(
      providerId,
      { ...manifestV1, version: '0.5.0' },
      { db },
    );
    expect(older.ok).toBe(false);
  });
});

/** Installs `count` code providers, each with its own id and manifest URL. */
async function installMany(db: AppDrizzleDb, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    const manifest = { ...manifestV1, id: toProviderId(id) };
    const url = `https://example.com/${id}.json`;
    let session = createExtensionInstallSession();
    session = transitionExtensionInstall(session, { type: 'startFromManualUrl', url });
    session = transitionExtensionInstall(session, {
      type: 'manifestFetched',
      manifest,
      preview: { ...preview(manifest), manifestUrl: url },
      source: { kind: 'manual', manifestUrl: url },
    });
    expect((await confirmExtensionInstall(session, { db })).ok).toBe(true);
  }
}

/** Serves a newer manifest for whichever provider URL is asked for. */
function fleetFetch(extra: Partial<ProviderManifest> = {}) {
  return async (input: RequestInfo | URL): Promise<Response> => {
    const id = String(input).split('/').at(-1)!.replace('.json', '');
    if (id === 'offline-one') throw new Error('offline');
    return new Response(JSON.stringify({ ...manifestV1, id, version: '1.1.0', ...extra }), {
      status: 200,
    });
  };
}

describe('checkAllProviderUpdates', () => {
  it('checks each provider with a manifest URL and isolates the ones that fail', async () => {
    const { db, raw } = await createSqlJsHarness();
    await installMany(db, ['alpha', 'offline-one', 'bundled']);
    raw.run("UPDATE installed_extensions SET manifest_url = NULL WHERE id = 'bundled'");

    const results = await checkAllProviderUpdates({ db, fetch: fleetFetch() });

    const byId = Object.fromEntries(results.map((result) => [result.providerId, result.status]));
    expect(byId).toEqual({ alpha: 'available', 'offline-one': 'network-error' });
  });

  it('never runs more checks at once than the concurrency bound', async () => {
    const { db } = await createSqlJsHarness();
    await installMany(db, ['a', 'b', 'c', 'd', 'e']);
    let running = 0;
    let peak = 0;
    const serve = fleetFetch();

    const results = await checkAllProviderUpdates({
      db,
      concurrency: 2,
      fetch: async (input) => {
        peak = Math.max(peak, ++running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return serve(input);
      },
    });

    expect(results).toHaveLength(5);
    expect(peak).toBe(2);
  });

  it('fetches nothing once the signal is aborted', async () => {
    const { db } = await createSqlJsHarness();
    await installMany(db, ['alpha', 'beta']);
    const controller = new AbortController();
    controller.abort();
    let calls = 0;

    const results = await checkAllProviderUpdates({
      db,
      signal: controller.signal,
      fetch: async () => {
        calls += 1;
        return new Response('{}');
      },
    });

    expect(results.map((result) => result.status)).toEqual(['cancelled', 'cancelled']);
    expect(calls).toBe(0);
  });
});

describe('requiresConfirmation', () => {
  async function checkAgainst(extra: Partial<ProviderManifest>) {
    const { db } = await createSqlJsHarness();
    await install(db);
    return checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch({ ...manifestV1, version: '1.1.0', ...extra }),
    });
  }

  it('is false for a same-scope version bump on a kept provider', async () => {
    const { db } = await createSqlJsHarness();
    await install(db);
    // An unsigned row is held until the user keeps it.
    expect((await declineUnverifiedInstall(providerId, { db })).ok).toBe(true);

    const result = await checkProviderUpdate(providerId, {
      db,
      fetch: remoteFetch({ ...manifestV1, version: '1.1.0' }),
    });

    expect(result).toMatchObject({ requiresConfirmation: false, reviewReasons: [] });
  });

  it('is true for a held-by-default row, which one tap would otherwise unhold', async () => {
    const result = await checkAgainst({});
    expect(result).toMatchObject({
      requiresConfirmation: true,
      reviewReasons: ['provider-refused'],
    });
  });

  it('lists exactly what the update adds', async () => {
    const result = await checkAgainst({
      network: { domains: ['api.example.org'] },
      permissions: [...manifestV1.permissions, 'storage.local'],
      contentFlags: { ...manifestV1.contentFlags, violence: true },
    });

    expect(result.additions).toEqual({
      domains: ['api.example.org'],
      permissions: ['storage.local'],
      contentFlags: ['violence'],
    });
  });

  it.each([
    ['domains', { network: { domains: ['api.example.org'] } }],
    ['permissions', { permissions: ['network.http', 'storage.local'] }],
    ['content-flags', { contentFlags: { nsfw: true, suggestive: false, violence: false } }],
    ['publisher-key', { source: { url: manifestV1.source.url, publisher: 'someone-new' } }],
  ] satisfies ReadonlyArray<readonly [string, Partial<ProviderManifest>]>)(
    'names %s when the update widens it',
    async (reason, extra) => {
      const result = await checkAgainst(extra);
      expect(result.requiresConfirmation).toBe(true);
      expect(result.reviewReasons).toContain(reason);
    },
  );
});
