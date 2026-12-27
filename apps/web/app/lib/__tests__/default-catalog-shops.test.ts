import { QueryClient } from '@tanstack/react-query';
import type { RecipeInstallReview } from '@app/extensions';
import type {
  PublisherKeyTrustStatus,
  VerifiedCatalogSource,
  VerifiedSourceCatalog,
} from '@app/extensions/core';
import {
  appSettingSyncPolicy,
  createAppError,
  err,
  ok,
  toExtensionInstallId,
  type AppResult,
  type ExtensionInstallMetadata,
} from '@app/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LocalDataHandle } from '@/data/local-data-handle';

const store = new Map<string, unknown>();

vi.mock('@/data/settings-repository', () => ({
  getAppSetting: (_db: unknown, key: string) => Promise.resolve(store.get(key)),
  upsertAppSetting: (_db: unknown, key: string, value: unknown) => {
    store.set(key, value);
    return Promise.resolve();
  },
}));

import {
  DEFAULT_SHOP_SEEDS_KEY,
  DEFAULT_SHOP_SEEDS_QUERY_KEY,
  configuredSeedLanguages,
  loadDefaultShopSeedState,
  recordDefaultShopUninstalled,
  seedDefaultCatalogShops,
  selectEligibleDefaultCatalogShops,
  type SeedDefaultCatalogShopsDeps,
} from '../default-catalog-shops.js';

const PUBLISHER_ID = 'brainervirus';
const KEY_ID = 'asura-key-1';
const TEXT = { en: 'Shop', es: 'Tienda' };

function makeListing(
  id: string,
  overrides: {
    readonly languages?: readonly string[];
    readonly nsfw?: boolean;
    readonly status?: 'available' | 'paused' | 'draft';
    readonly platforms?: ('desktop' | 'web')[];
    readonly webDigest?: string | null;
    readonly digest?: string;
    readonly minHostVersion?: string;
    readonly publisherId?: string;
    readonly keyId?: string;
  } = {},
): VerifiedCatalogSource {
  const digest = overrides.digest ?? `${id.padEnd(64, 'a').slice(0, 64)}`;
  const platforms = overrides.platforms ?? ['desktop', 'web'];
  const webDigest = overrides.webDigest === undefined ? digest : overrides.webDigest;
  const status = overrides.status ?? 'available';
  const base = {
    id,
    name: id,
    kind: 'manga' as const,
    pitch: TEXT,
    description: TEXT,
    releaseNotes: TEXT,
    publishedAt: '2026-12-26T00:00:00Z',
    updatedAt: '2026-12-26T00:00:00Z',
    platforms,
    bundleUrl: `https://recipes.example.org/${id}.json`,
    descriptor: {
      formatVersion: 1 as const,
      registryId: 'mangaverse',
      providerId: id,
      name: id,
      version: '1.0.0',
      revision: 1,
      publisherId: overrides.publisherId ?? PUBLISHER_ID,
      keyId: overrides.keyId ?? KEY_ID,
      artifactLocator: `https://recipes.example.org/${id}.recipe.json`,
      digest,
      signature: 'sig',
      issuedAt: '2026-12-26T00:00:00Z',
      domains: [`${id}.example.org`],
      languages: [...(overrides.languages ?? ['en'])],
      contentFlags: {
        nsfw: overrides.nsfw ?? false,
        suggestive: false,
        violence: false,
      },
      ...(overrides.minHostVersion !== undefined
        ? { minHostVersion: overrides.minHostVersion }
        : {}),
    },
    webReleases:
      platforms.includes('web') && webDigest !== null
        ? [{ recipeDigest: webDigest, gatewayVersion: '1.0.0', gatewayDigest: 'd'.repeat(64) }]
        : [],
  };
  if (status === 'paused') {
    return { ...base, status: 'paused', pausedReason: TEXT } as unknown as VerifiedCatalogSource;
  }
  return { ...base, status } as unknown as VerifiedCatalogSource;
}

function makeCatalog(
  sources: readonly VerifiedCatalogSource[],
  overrides: {
    readonly revokedKeys?: readonly string[];
    readonly revokedDigests?: readonly string[];
  } = {},
): Pick<VerifiedSourceCatalog, 'sources' | 'trustRoot'> {
  return {
    sources,
    trustRoot: {
      formatVersion: 1,
      keys: [
        {
          keyId: KEY_ID,
          publisherId: PUBLISHER_ID,
          algorithm: 'Ed25519',
          publicKey: 'IL917j1mzwEIWc7tNKz-59dCN2CFcpAAhvLMW3npde8',
          status: 'active',
        },
      ],
      revokedKeys: [...(overrides.revokedKeys ?? [])],
      revokedDigests: [...(overrides.revokedDigests ?? [])],
    },
  };
}

function makeReview(
  listing: VerifiedCatalogSource,
  verified = true,
  authenticityOverrides: {
    readonly keyTrustStatus?: PublisherKeyTrustStatus;
    readonly publisherId?: string;
    readonly keyId?: string;
  } = {},
): RecipeInstallReview {
  const publisherId = authenticityOverrides.publisherId ?? listing.descriptor.publisherId;
  const keyId = authenticityOverrides.keyId ?? listing.descriptor.keyId;
  const keyTrustStatus = authenticityOverrides.keyTrustStatus ?? 'official';
  return {
    state: 'install',
    recipe: {} as RecipeInstallReview['recipe'],
    providerId: listing.id,
    name: listing.name,
    version: listing.descriptor.version,
    previousVersion: null,
    sourceUrl: `https://${listing.id}.example.org`,
    manifestUrl: listing.bundleUrl,
    checksum: listing.descriptor.digest,
    domains: listing.descriptor.domains,
    permissions: [],
    languages: listing.descriptor.languages,
    contentFlags: listing.descriptor.contentFlags,
    capabilities: ['search'],
    update: null,
    authenticity: verified
      ? {
          status: 'verified',
          registryId: 'mangaverse',
          publisherId,
          keyId,
          revision: 1,
          keyTrust: {
            status: keyTrustStatus,
            publisherId,
            keyId,
            algorithm: 'Ed25519',
            publicKey: 'pub',
            trusted: keyTrustStatus === 'official' || keyTrustStatus === 'trusted-custom',
            fingerprint: 'fp',
            displayFingerprint: 'fp',
            record: {
              keyId,
              publisherId,
              algorithm: 'Ed25519',
              publicKey: 'pub',
              status: 'active',
            },
          },
        }
      : { status: 'unverified', reason: 'unsigned-manual' },
  };
}

function installedEntry(id: string): ExtensionInstallMetadata {
  return { id: toExtensionInstallId(id) } as ExtensionInstallMetadata;
}

let db: LocalDataHandle;
let queryClient: QueryClient;

beforeEach(() => {
  store.clear();
  db = { id: Math.random() } as unknown as LocalDataHandle;
  queryClient = new QueryClient();
});

describe('default-catalog-shops policy and selection', () => {
  it('stores seed state under an unmarked device-only key that never syncs', () => {
    expect(appSettingSyncPolicy(DEFAULT_SHOP_SEEDS_KEY)).toBe('device');
  });

  it('derives configured seed languages from explicit contentLanguages or falls back to app locale', () => {
    expect(
      configuredSeedLanguages({
        contentLanguages: { kind: 'only', tags: ['es-419', 'en-US'] },
        locale: 'fr',
      }),
    ).toEqual(['es', 'en']);
    expect(
      configuredSeedLanguages({
        contentLanguages: { kind: 'all' },
        locale: 'es-CL',
      }),
    ).toEqual(['es']);
    expect(
      configuredSeedLanguages({
        contentLanguages: { kind: 'all' },
        locale: 'system',
      }),
    ).toEqual([]);
  });

  it('selects matching-language eligible official shops and respects adult-content, platform, status, revocation, and host version gates', () => {
    const weebcentral = makeListing('weebcentral', { languages: ['en'], nsfw: false });
    const mangapill = makeListing('mangapill', { languages: ['en'], nsfw: false });
    const mangagoku = makeListing('mangagoku', { languages: ['en'], nsfw: true });
    const asurascans = makeListing('asurascans', {
      languages: ['en'],
      nsfw: false,
      minHostVersion: '99.0.0',
    });
    const zonatmo = makeListing('zonatmo', { languages: ['es'], nsfw: true });
    const ikigai = makeListing('ikigai', { languages: ['es'], nsfw: false });
    const apollcomics = makeListing('apollcomics', {
      languages: ['es'],
      nsfw: false,
      platforms: ['desktop'],
      webDigest: null,
    });
    const olympus = makeListing('olympus', { languages: ['es'], status: 'paused' });
    const uncurated = makeListing('kumo-discover', { languages: ['en'], nsfw: false });

    const catalog = makeCatalog([
      weebcentral,
      mangapill,
      mangagoku,
      asurascans,
      zonatmo,
      ikigai,
      apollcomics,
      olympus,
      uncurated,
    ]);

    // English + SFW on web: gets weebcentral and mangapill in ranked order; skips nsfw mangagoku,
    // incompatible minHostVersion asurascans, Spanish shops, and non-curated kumo-discover.
    const enSfw = selectEligibleDefaultCatalogShops({
      catalog,
      installed: [installedEntry('mangadex')],
      seedState: { seededIds: [], uninstalledIds: [] },
      contentLanguages: { kind: 'only', tags: ['en'] },
      locale: 'en',
      explicitContent: false,
      runtime: 'web',
      appVersion: '0.2.2',
    });
    expect(enSfw.map((s) => s.id)).toEqual(['weebcentral', 'mangapill']);

    // English + explicitContent enabled on web: mangagoku becomes eligible too.
    const enMature = selectEligibleDefaultCatalogShops({
      catalog,
      installed: [installedEntry('mangadex')],
      seedState: { seededIds: [], uninstalledIds: [] },
      contentLanguages: { kind: 'only', tags: ['en'] },
      locale: 'en',
      explicitContent: true,
      runtime: 'web',
      appVersion: '0.2.2',
    });
    expect(enMature.map((s) => s.id)).toEqual(['weebcentral', 'mangapill', 'mangagoku']);

    // Spanish + SFW on web: gets ikigai; skips nsfw zonatmo, desktop-only apollcomics, paused olympus.
    const esSfwWeb = selectEligibleDefaultCatalogShops({
      catalog,
      installed: [installedEntry('mangadex')],
      seedState: { seededIds: [], uninstalledIds: [] },
      contentLanguages: { kind: 'only', tags: ['es'] },
      locale: 'es',
      explicitContent: false,
      runtime: 'web',
      appVersion: '0.2.2',
    });
    expect(esSfwWeb.map((s) => s.id)).toEqual(['ikigai']);

    // Spanish + explicitContent on desktop: gets zonatmo, ikigai, and desktop-only apollcomics.
    const esMatureDesktop = selectEligibleDefaultCatalogShops({
      catalog,
      installed: [installedEntry('mangadex')],
      seedState: { seededIds: [], uninstalledIds: [] },
      contentLanguages: { kind: 'only', tags: ['es'] },
      locale: 'es',
      explicitContent: true,
      runtime: 'desktop',
      appVersion: '0.2.2',
    });
    expect(esMatureDesktop.map((s) => s.id)).toEqual(['zonatmo', 'ikigai', 'apollcomics']);
  });

  it('skips draft shops, revoked keys/digests, mismatched webRelease digests, and unknown publishers', () => {
    const draft = makeListing('weebcentral', { status: 'draft' });
    const badWebRelease = makeListing('mangapill', { webDigest: 'f'.repeat(64) });
    const revokedDigest = makeListing('asurascans');
    const unknownPublisher = makeListing('mangagoku', {
      publisherId: 'community-pub',
      keyId: 'community-key',
    });
    const catalog = makeCatalog([draft, badWebRelease, revokedDigest, unknownPublisher], {
      revokedDigests: [revokedDigest.descriptor.digest],
    });

    const eligible = selectEligibleDefaultCatalogShops({
      catalog,
      installed: [],
      seedState: { seededIds: [], uninstalledIds: [] },
      contentLanguages: { kind: 'only', tags: ['en'] },
      locale: 'en',
      explicitContent: true,
      runtime: 'web',
      appVersion: '0.2.2',
    });
    expect(eligible).toEqual([]);
  });
});

describe('seedDefaultCatalogShops execution and invariants', () => {
  it('no-ops cleanly when catalog is null, signed out, or offline', async () => {
    const prepareFromUrl = vi.fn<() => Promise<AppResult<RecipeInstallReview>>>();
    const listing = makeListing('weebcentral');
    const catalog = makeCatalog([listing]);
    const deps: SeedDefaultCatalogShopsDeps = {
      runtime: 'web',
      appVersion: '0.2.2',
      prepareFromUrl: prepareFromUrl as never,
    };

    expect(
      await seedDefaultCatalogShops(
        db,
        queryClient,
        {
          signedIn: true,
          online: true,
          catalog: null,
          contentLanguages: { kind: 'only', tags: ['en'] },
          locale: 'en',
          explicitContent: false,
        },
        deps,
      ),
    ).toEqual({ installed: [], skipped: [] });

    expect(
      await seedDefaultCatalogShops(
        db,
        queryClient,
        {
          signedIn: false,
          online: true,
          catalog,
          contentLanguages: { kind: 'only', tags: ['en'] },
          locale: 'en',
          explicitContent: false,
        },
        deps,
      ),
    ).toEqual({ installed: [], skipped: [] });

    expect(
      await seedDefaultCatalogShops(
        db,
        queryClient,
        {
          signedIn: true,
          online: false,
          catalog,
          contentLanguages: { kind: 'only', tags: ['en'] },
          locale: 'en',
          explicitContent: false,
        },
        deps,
      ),
    ).toEqual({ installed: [], skipped: [] });

    expect(prepareFromUrl).not.toHaveBeenCalled();
  });

  it('installs eligible verified shops once, invalidates provider queries, and dedupes concurrent calls', async () => {
    const weeb = makeListing('weebcentral', { languages: ['en'] });
    const pill = makeListing('mangapill', { languages: ['en'] });
    const catalog = makeCatalog([weeb, pill]);
    const installedList: ExtensionInstallMetadata[] = [installedEntry('mangadex')];

    const prepareFromUrl = vi.fn<(url: string) => Promise<AppResult<RecipeInstallReview>>>(
      async (url) => {
        const listing = [weeb, pill].find((item) => item.bundleUrl === url)!;
        return ok(makeReview(listing, true));
      },
    );
    const confirmInstall = vi.fn<(review: RecipeInstallReview) => Promise<AppResult<void>>>(
      async (review) => {
        installedList.push(installedEntry(review.providerId));
        return ok(undefined);
      },
    );
    const flush = vi.fn<() => Promise<void>>(async () => undefined);
    const refreshBindings = vi.fn<() => Promise<void>>(async () => undefined);
    const syncAllowlist = vi.fn<() => Promise<void>>(async () => undefined);
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    const deps: SeedDefaultCatalogShopsDeps = {
      runtime: 'web',
      appVersion: '0.2.2',
      readInstalled: async () => [...installedList],
      prepareFromUrl: prepareFromUrl as never,
      confirmInstall: confirmInstall as never,
      createFetch: () => vi.fn<typeof fetch>(),
      flush,
      refreshBindings,
      syncAllowlist,
    };
    const input = {
      signedIn: true,
      online: true,
      catalog,
      contentLanguages: { kind: 'only' as const, tags: ['en'] },
      locale: 'en',
      explicitContent: false,
    };

    // Concurrent calls are serialized so the second pass sees both installed and seeded.
    const [first, second] = await Promise.all([
      seedDefaultCatalogShops(db, queryClient, input, deps),
      seedDefaultCatalogShops(db, queryClient, input, deps),
    ]);

    expect(first).toEqual({ installed: ['weebcentral', 'mangapill'], skipped: [] });
    expect(second).toEqual({ installed: [], skipped: [] });
    expect(prepareFromUrl).toHaveBeenCalledTimes(2);
    expect(confirmInstall).toHaveBeenCalledTimes(2);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(refreshBindings).toHaveBeenCalledTimes(1);
    expect(syncAllowlist).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: DEFAULT_SHOP_SEEDS_QUERY_KEY });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['search', 'providers'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['discover', 'providers'] });
    expect(queryClient.getQueryData(DEFAULT_SHOP_SEEDS_QUERY_KEY)).toEqual({
      seededIds: ['weebcentral', 'mangapill'],
      uninstalledIds: [],
    });
    expect(await loadDefaultShopSeedState(db)).toEqual({
      seededIds: ['weebcentral', 'mangapill'],
      uninstalledIds: [],
    });
  });

  it('never reinstalls a shop after the user explicitly uninstalls it', async () => {
    const weeb = makeListing('weebcentral', { languages: ['en'] });
    const pill = makeListing('mangapill', { languages: ['en'] });
    const catalog = makeCatalog([weeb, pill]);
    const installedList: ExtensionInstallMetadata[] = [installedEntry('mangadex')];

    const prepareFromUrl = vi.fn<(url: string) => Promise<AppResult<RecipeInstallReview>>>(
      async (url) => {
        const listing = [weeb, pill].find((item) => item.bundleUrl === url)!;
        return ok(makeReview(listing, true));
      },
    );
    const confirmInstall = vi.fn<(review: RecipeInstallReview) => Promise<AppResult<void>>>(
      async (review) => {
        installedList.push(installedEntry(review.providerId));
        return ok(undefined);
      },
    );
    const deps: SeedDefaultCatalogShopsDeps = {
      runtime: 'web',
      appVersion: '0.2.2',
      readInstalled: async () => [...installedList],
      prepareFromUrl: prepareFromUrl as never,
      confirmInstall: confirmInstall as never,
      createFetch: () => vi.fn<typeof fetch>(),
      flush: async () => undefined,
      refreshBindings: async () => undefined,
      syncAllowlist: async () => undefined,
    };

    // User uninstalled mangapill BEFORE auto-seeding ever ran.
    await recordDefaultShopUninstalled(db, 'mangapill');

    const first = await seedDefaultCatalogShops(
      db,
      queryClient,
      {
        signedIn: true,
        online: true,
        catalog,
        contentLanguages: { kind: 'only', tags: ['en'] },
        locale: 'en',
        explicitContent: false,
      },
      deps,
    );
    expect(first).toEqual({ installed: ['weebcentral'], skipped: [] });

    // Now the user also uninstalls weebcentral (which was auto-seeded) and removes it from installed rows.
    installedList.splice(
      installedList.findIndex((entry) => String(entry.id) === 'weebcentral'),
      1,
    );
    await recordDefaultShopUninstalled(db, 'weebcentral');

    const second = await seedDefaultCatalogShops(
      db,
      queryClient,
      {
        signedIn: true,
        online: true,
        catalog,
        contentLanguages: { kind: 'only', tags: ['en'] },
        locale: 'en',
        explicitContent: false,
      },
      deps,
    );
    expect(second).toEqual({ installed: [], skipped: [] });
    expect(prepareFromUrl).toHaveBeenCalledTimes(1);
    expect(confirmInstall).toHaveBeenCalledTimes(1);
  });

  it('refuses unverified or digest-mismatched downloads and does not mark transient failures as seeded', async () => {
    const weeb = makeListing('weebcentral', { languages: ['en'] });
    const pill = makeListing('mangapill', { languages: ['en'] });
    const asura = makeListing('asurascans', { languages: ['en'] });
    const catalog = makeCatalog([weeb, pill, asura]);

    const confirmInstall = vi.fn<() => Promise<AppResult<void>>>(async () => ok(undefined));
    const prepareFromUrl = vi.fn<(url: string) => Promise<AppResult<RecipeInstallReview>>>(
      async (url) => {
        if (url === weeb.bundleUrl) {
          // Tampered digest mismatch.
          return ok({ ...makeReview(weeb, true), checksum: '0'.repeat(64) });
        }
        if (url === pill.bundleUrl) {
          // Unsigned / unverified review.
          return ok(makeReview(pill, false));
        }
        // Transient network error on asura.
        return err(createAppError({ code: 'network.timeout', message: 'timeout' }));
      },
    );

    const result = await seedDefaultCatalogShops(
      db,
      queryClient,
      {
        signedIn: true,
        online: true,
        catalog,
        contentLanguages: { kind: 'only', tags: ['en'] },
        locale: 'en',
        explicitContent: false,
      },
      {
        runtime: 'web',
        appVersion: '0.2.2',
        readInstalled: async () => [installedEntry('mangadex')],
        prepareFromUrl: prepareFromUrl as never,
        confirmInstall: confirmInstall as never,
        createFetch: () => vi.fn<typeof fetch>(),
        flush: async () => undefined,
        refreshBindings: async () => undefined,
        syncAllowlist: async () => undefined,
      },
    );

    expect(result).toEqual({ installed: [], skipped: ['weebcentral', 'mangapill', 'asurascans'] });
    expect(confirmInstall).not.toHaveBeenCalled();
    expect(await loadDefaultShopSeedState(db)).toEqual({ seededIds: [], uninstalledIds: [] });
  });

  it('refuses verified bundles whose keyTrust is non-official or whose publisherId/keyId differ from the catalog listing', async () => {
    const weeb = makeListing('weebcentral', { languages: ['en'] });
    const pill = makeListing('mangapill', { languages: ['en'] });
    const goku = makeListing('mangagoku', { languages: ['en'] });
    const asura = makeListing('asurascans', { languages: ['en'] });
    const zona = makeListing('zonatmo', { languages: ['es'] });
    const catalog = makeCatalog([weeb, pill, goku, asura, zona]);

    const confirmInstall = vi.fn<() => Promise<AppResult<void>>>(async () => ok(undefined));
    const prepareFromUrl = vi.fn<(url: string) => Promise<AppResult<RecipeInstallReview>>>(
      async (url) => {
        if (url === weeb.bundleUrl) {
          return ok(makeReview(weeb, true, { keyTrustStatus: 'first-use' }));
        }
        if (url === pill.bundleUrl) {
          return ok(makeReview(pill, true, { keyTrustStatus: 'pinned-unverified' }));
        }
        if (url === goku.bundleUrl) {
          return ok(makeReview(goku, true, { keyTrustStatus: 'trusted-custom' }));
        }
        if (url === asura.bundleUrl) {
          return ok(makeReview(asura, true, { publisherId: 'other-publisher' }));
        }
        return ok(makeReview(zona, true, { keyId: 'other-key-id' }));
      },
    );

    const result = await seedDefaultCatalogShops(
      db,
      queryClient,
      {
        signedIn: true,
        online: true,
        catalog,
        contentLanguages: { kind: 'only', tags: ['en', 'es'] },
        locale: 'en',
        explicitContent: true,
      },
      {
        runtime: 'web',
        appVersion: '0.2.2',
        readInstalled: async () => [installedEntry('mangadex')],
        prepareFromUrl: prepareFromUrl as never,
        confirmInstall: confirmInstall as never,
        createFetch: () => vi.fn<typeof fetch>(),
        flush: async () => undefined,
        refreshBindings: async () => undefined,
        syncAllowlist: async () => undefined,
      },
    );

    expect(result).toEqual({
      installed: [],
      skipped: ['weebcentral', 'mangapill', 'mangagoku', 'asurascans', 'zonatmo'],
    });
    expect(confirmInstall).not.toHaveBeenCalled();
    expect(await loadDefaultShopSeedState(db)).toEqual({ seededIds: [], uninstalledIds: [] });
  });
});
