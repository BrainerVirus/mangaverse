import { afterEach, describe, expect, it, vi } from 'vitest';
import { upsertExtensionRegistry, upsertInstalledExtension } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { createAppError, ok, toExtensionInstallId, toProviderId } from '@app/shared';

import type * as Core from './core/index.js';
import { demoInstallMetadata, fetchExtensionsPage } from './fetch-extensions-page.js';

const expired = vi.hoisted(() => ({ code: null as string | null }));
// The shipped catalogue keys cannot sign a fixture.
vi.mock('./core/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  return {
    ...actual,
    loadInstallLifecycles: (async (deps, installed) => {
      const result = await actual.loadInstallLifecycles(deps, installed);
      if (!result.ok || expired.code === null) return result;
      const webRefusal = createAppError({ code: expired.code, message: 'Expired.' });
      return ok(new Map([...result.value].map(([id, row]) => [id, { ...row, webRefusal }])));
    }) satisfies typeof actual.loadInstallLifecycles,
  };
});

afterEach(() => {
  expired.code = null;
});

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

  it('marks an unverified recipe desktop-only despite legacy approval', async () => {
    const { db } = await createSqlJsHarness();
    const manifest = {
      ...demoInstallMetadata().manifest,
      recipe: { schemaVersion: 1, id: 'demo-recipe' },
      approvedForWeb: true,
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
    expect(web.providers[0]?.webApprovalExpired).toBe(false);
    expired.code = 'extensions.source.catalog_expired';
    const later = await fetchExtensionsPage(db, 'web');
    expect(later.providers[0]).toMatchObject({ recipeWebBlocked: true, webApprovalExpired: true });

    const desktop = await fetchExtensionsPage(db, 'desktop');
    expect(desktop.providers[0]?.isRecipe).toBe(true);
    expect(desktop.providers[0]?.recipeWebBlocked).toBe(false);
  });
});
