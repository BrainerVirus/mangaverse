import { describe, expect, it } from 'vitest';
import { upsertExtensionRegistry, upsertInstalledExtension } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { toExtensionInstallId, toProviderId } from '@app/shared';

import { demoInstallMetadata, fetchExtensionsPage } from './fetch-extensions-page.js';

describe('fetchExtensionsPage', () => {
  it('returns installed providers sorted by name', async () => {
    const { db } = await createSqlJsHarness();

    const alphaManifest = {
      ...demoInstallMetadata().manifest,
      id: toProviderId('alpha-provider'),
      name: 'Alpha Provider',
    };
    const zetaManifest = {
      ...demoInstallMetadata().manifest,
      id: toProviderId('zeta-provider'),
      name: 'Zeta Provider',
    };

    await upsertInstalledExtension(
      db,
      demoInstallMetadata({
        id: toExtensionInstallId(String(zetaManifest.id)),
        manifest: zetaManifest,
      }),
    );
    await upsertInstalledExtension(
      db,
      demoInstallMetadata({
        id: toExtensionInstallId(String(alphaManifest.id)),
        manifest: alphaManifest,
      }),
    );

    const page = await fetchExtensionsPage(db);
    expect(page.providers).toHaveLength(2);
    expect(page.providers.map((provider) => provider.name)).toEqual([
      'Alpha Provider',
      'Zeta Provider',
    ]);
    expect(page.providers[0]?.capabilityCount).toBeGreaterThan(0);
  });

  it('lists imported registries sorted by name', async () => {
    const { db } = await createSqlJsHarness();
    await upsertExtensionRegistry(db, {
      name: 'Zeta registry',
      registryUrl: 'https://zeta.example/index.json',
    });
    await upsertExtensionRegistry(db, {
      name: 'Alpha registry',
      registryUrl: 'https://alpha.example/index.json',
      description: 'First',
    });

    const page = await fetchExtensionsPage(db);

    expect(page.providers).toEqual([]);
    expect(page.registries).toEqual([
      {
        name: 'Alpha registry',
        registryUrl: 'https://alpha.example/index.json',
        description: 'First',
      },
      { name: 'Zeta registry', registryUrl: 'https://zeta.example/index.json' },
    ]);
  });

  it('returns empty list when no providers are installed', async () => {
    const { db } = await createSqlJsHarness();
    const page = await fetchExtensionsPage(db);
    expect(page.providers).toEqual([]);
    expect(page.registries).toEqual([]);
  });

  it('marks an unapproved recipe unavailable on the web but keeps its metadata', async () => {
    const { db } = await createSqlJsHarness();
    const manifest = {
      ...demoInstallMetadata().manifest,
      recipe: { schemaVersion: 1, id: 'demo-recipe' },
      approvedForWeb: false,
    };
    await upsertInstalledExtension(
      db,
      demoInstallMetadata({
        id: toExtensionInstallId('demo-recipe'),
        manifest,
      }),
    );

    const web = await fetchExtensionsPage(db, 'web');
    expect(web.providers[0]?.isRecipe).toBe(true);
    expect(web.providers[0]?.recipeWebBlocked).toBe(true);

    const desktop = await fetchExtensionsPage(db, 'desktop');
    expect(desktop.providers[0]?.isRecipe).toBe(true);
    expect(desktop.providers[0]?.recipeWebBlocked).toBe(false);
  });
});
