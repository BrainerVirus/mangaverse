/**
 * Language-based auto-installation for verified default official catalog shops.
 *
 * State is stored in `app_settings` under an unmarked device-local key so
 * auto-seed records and explicit user uninstalls never sync across devices or
 * leak into backups. Every install goes through the real signed-recipe
 * verification and confirmation pipeline (`prepareRecipeInstallFromUrl` ->
 * digest & authenticity check -> `confirmRecipeInstall`).
 */
import type { QueryClient } from '@tanstack/react-query';
import {
  confirmRecipeInstall,
  extensionsQueryKeys,
  prepareRecipeInstallFromUrl,
} from '@app/extensions';
import {
  OFFICIAL_CATALOG_TRUST_ROOT,
  type VerifiedCatalogSource,
  type VerifiedSourceCatalog,
} from '@app/extensions/core';
import { hostVersionAtLeast } from '@app/extensions/core/host-version';
import {
  normalizeDeclaredLanguages,
  normalizeLanguageTag,
  UNKNOWN_LANGUAGE_TAG,
  type ContentSelection,
  type ExtensionInstallMetadata,
} from '@app/shared';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSetting, upsertAppSetting } from '@/data/settings-repository';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import {
  DEFAULT_HOME_PROVIDER_BY_LANGUAGE,
  discoverQueryKeys,
  searchQueryKeys,
} from '@/features/search';

import { currentAppVersion } from './app-channel.js';
import { flushLocalDb } from './local-db.js';
import { syncProviderNetworkAllowlistReported } from './provider-allowlist-sync.js';
import { createUserInitiatedFetch } from './provider-fetch.js';
import { readInstalledExtensions, refreshRecipeProviderBindings } from './provider-registry.js';

export const DEFAULT_SHOP_SEEDS_KEY = 'extensions.catalog.defaultSeeds' as const;
export const DEFAULT_SHOP_SEEDS_QUERY_KEY = [
  'extensions',
  'default-catalog-shops',
  'seed-state',
] as const;

const BUNDLED_ID = 'mangadex';

/**
 * Curated official catalog shops eligible for automatic default installation per
 * base language, ordered by audited mainstream catalog rank (bundled MangaDex excluded).
 */
const DEFAULT_CATALOG_SHOPS_BY_LANGUAGE: Readonly<Record<string, readonly string[]>> =
  Object.fromEntries(
    Object.entries(DEFAULT_HOME_PROVIDER_BY_LANGUAGE).map(([language, ids]) => [
      language,
      ids.filter((id) => id !== BUNDLED_ID),
    ]),
  );

export interface DefaultShopSeedState {
  /** Official shop IDs already auto-seeded on this device (run once per shop). */
  readonly seededIds: readonly string[];
  /** Shop IDs explicitly uninstalled by the user (never auto-reinstalled). */
  readonly uninstalledIds: readonly string[];
}

const EMPTY_SEED_STATE: DefaultShopSeedState = {
  seededIds: [],
  uninstalledIds: [],
};

function parseStringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0) unique.add(item);
  }
  return [...unique];
}

function parseSeedState(raw: unknown): DefaultShopSeedState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return EMPTY_SEED_STATE;
  }
  const record = raw as Readonly<Record<string, unknown>>;
  return {
    seededIds: parseStringList(record['seededIds']),
    uninstalledIds: parseStringList(record['uninstalledIds']),
  };
}

export async function loadDefaultShopSeedState(db: LocalDataHandle): Promise<DefaultShopSeedState> {
  return parseSeedState(await getAppSetting(db, DEFAULT_SHOP_SEEDS_KEY));
}

const stateWrites = new WeakMap<object, Promise<DefaultShopSeedState>>();

function updateDefaultShopSeedState(
  db: LocalDataHandle,
  change: (current: DefaultShopSeedState) => DefaultShopSeedState,
): Promise<DefaultShopSeedState> {
  const previous = stateWrites.get(db) ?? Promise.resolve(EMPTY_SEED_STATE);
  const next = previous
    .catch(() => EMPTY_SEED_STATE)
    .then(async () => {
      const current = await loadDefaultShopSeedState(db);
      const updated = change(current);
      const normalized: DefaultShopSeedState = {
        seededIds: [...new Set(updated.seededIds)],
        uninstalledIds: [...new Set(updated.uninstalledIds)],
      };
      await upsertAppSetting(db, DEFAULT_SHOP_SEEDS_KEY, normalized);
      return normalized;
    });
  stateWrites.set(db, next);
  return next;
}

/**
 * Records that the reader explicitly uninstalled a shop so automatic default
 * seeding will never reinstall it on this device.
 */
export async function recordDefaultShopUninstalled(
  db: LocalDataHandle,
  providerId: string,
): Promise<void> {
  if (providerId.length === 0) return;
  await updateDefaultShopSeedState(db, (current) => ({
    seededIds: current.seededIds,
    uninstalledIds: [...new Set([...current.uninstalledIds, providerId])],
  }));
}

function toBaseLanguage(tag: string): string | undefined {
  if (tag === 'system') return undefined;
  const language = normalizeLanguageTag(tag)?.split('-')[0];
  return language === undefined || language === UNKNOWN_LANGUAGE_TAG ? undefined : language;
}

function toBaseLanguages(tags: readonly string[]): readonly string[] {
  const unique = new Set<string>();
  for (const tag of tags) {
    const base = toBaseLanguage(tag);
    if (base !== undefined) unique.add(base);
  }
  return [...unique];
}

/**
 * Base languages that drive default official shop auto-installation:
 * explicit `only` content languages when chosen, otherwise the primary app UI locale.
 */
export function configuredSeedLanguages(input: {
  readonly contentLanguages: ContentSelection;
  readonly locale: string;
}): readonly string[] {
  if (input.contentLanguages.kind === 'only') {
    const chosen = toBaseLanguages(input.contentLanguages.tags);
    if (chosen.length > 0) return chosen;
  }
  return toBaseLanguages([input.locale]);
}

function isCurrentReleaseOnWeb(listing: VerifiedCatalogSource): boolean {
  return (
    listing.platforms.includes('web') &&
    listing.webReleases.some((release) => release.recipeDigest === listing.descriptor.digest)
  );
}

function isPlatformCompatible(listing: VerifiedCatalogSource, runtime: 'web' | 'desktop'): boolean {
  return runtime === 'web' ? isCurrentReleaseOnWeb(listing) : listing.platforms.includes('desktop');
}

function isHostCompatible(listing: VerifiedCatalogSource, appVersion: string): boolean {
  const minVersion = listing.descriptor.minHostVersion;
  return minVersion === undefined || hostVersionAtLeast(appVersion, minVersion) === true;
}

export interface SelectEligibleDefaultShopsInput {
  readonly catalog: Pick<VerifiedSourceCatalog, 'sources' | 'trustRoot'> | null;
  readonly installed: readonly Pick<ExtensionInstallMetadata, 'id'>[];
  readonly seedState: DefaultShopSeedState;
  readonly contentLanguages: ContentSelection;
  readonly locale: string;
  readonly explicitContent: boolean;
  readonly runtime: 'web' | 'desktop';
  readonly appVersion: string;
}

/**
 * Pure selection of verified official catalog shops eligible for one-time
 * auto-installation for the reader's configured language(s).
 */
export function selectEligibleDefaultCatalogShops(
  input: SelectEligibleDefaultShopsInput,
): readonly VerifiedCatalogSource[] {
  const { catalog } = input;
  if (catalog === null) return [];

  const languages = configuredSeedLanguages({
    contentLanguages: input.contentLanguages,
    locale: input.locale,
  });
  if (languages.length === 0) return [];
  const languageSet = new Set(languages);

  const orderedCandidateIds: string[] = [];
  const seenCandidates = new Set<string>();
  for (const language of languages) {
    for (const id of DEFAULT_CATALOG_SHOPS_BY_LANGUAGE[language] ?? []) {
      if (!seenCandidates.has(id)) {
        seenCandidates.add(id);
        orderedCandidateIds.push(id);
      }
    }
  }
  if (orderedCandidateIds.length === 0) return [];

  const installedIds = new Set(input.installed.map((entry) => String(entry.id)));
  const seededIds = new Set(input.seedState.seededIds);
  const uninstalledIds = new Set(input.seedState.uninstalledIds);

  const allKeys = [...OFFICIAL_CATALOG_TRUST_ROOT.keys, ...catalog.trustRoot.keys];
  const revokedKeys = new Set([
    ...(OFFICIAL_CATALOG_TRUST_ROOT.revokedKeys ?? []),
    ...(catalog.trustRoot.revokedKeys ?? []),
    ...allKeys.filter((key) => key.status === 'revoked').map((key) => key.keyId),
  ]);
  const revokedDigests = new Set([
    ...(OFFICIAL_CATALOG_TRUST_ROOT.revokedDigests ?? []),
    ...(catalog.trustRoot.revokedDigests ?? []),
  ]);
  const activeKeys = new Set(
    allKeys
      .filter((key) => key.status === 'active' && !revokedKeys.has(key.keyId))
      .map((key) => `${key.publisherId}\0${key.keyId}`),
  );

  const listingsById = new Map(catalog.sources.map((listing) => [listing.id, listing]));
  const eligible: VerifiedCatalogSource[] = [];

  for (const id of orderedCandidateIds) {
    if (installedIds.has(id) || seededIds.has(id) || uninstalledIds.has(id)) continue;
    const listing = listingsById.get(id);
    if (listing === undefined || listing.status !== 'available') continue;
    if (!input.explicitContent && listing.descriptor.contentFlags.nsfw) continue;
    if (!isPlatformCompatible(listing, input.runtime)) continue;
    if (!isHostCompatible(listing, input.appVersion)) continue;
    if (revokedKeys.has(listing.descriptor.keyId)) continue;
    if (revokedDigests.has(listing.descriptor.digest)) continue;
    if (!activeKeys.has(`${listing.descriptor.publisherId}\0${listing.descriptor.keyId}`)) continue;

    const declaredLanguages = toBaseLanguages(
      normalizeDeclaredLanguages(listing.descriptor.languages),
    );
    if (!declaredLanguages.some((language) => languageSet.has(language))) continue;

    eligible.push(listing);
  }

  return eligible;
}

export interface SeedDefaultCatalogShopsInput {
  readonly signedIn: boolean;
  readonly online: boolean;
  readonly catalog: Pick<VerifiedSourceCatalog, 'sources' | 'trustRoot'> | null;
  readonly contentLanguages: ContentSelection;
  readonly locale: string;
  readonly explicitContent: boolean;
}

export interface SeedDefaultCatalogShopsResult {
  readonly installed: readonly string[];
  readonly skipped: readonly string[];
}

export interface SeedDefaultCatalogShopsDeps {
  readonly runtime?: 'web' | 'desktop';
  readonly appVersion?: string;
  readonly readInstalled?: typeof readInstalledExtensions;
  readonly prepareFromUrl?: typeof prepareRecipeInstallFromUrl;
  readonly confirmInstall?: typeof confirmRecipeInstall;
  readonly createFetch?: typeof createUserInitiatedFetch;
  readonly flush?: typeof flushLocalDb;
  readonly refreshBindings?: typeof refreshRecipeProviderBindings;
  readonly syncAllowlist?: typeof syncProviderNetworkAllowlistReported;
}

const seedQueues = new WeakMap<object, Promise<SeedDefaultCatalogShopsResult>>();

/**
 * Installs eligible default official catalog shops once through the real
 * signed-recipe verification path. Serialized per database handle so concurrent
 * triggers dedupe in-flight and never double-install or double-fetch.
 */
export function seedDefaultCatalogShops(
  db: LocalDataHandle,
  queryClient: QueryClient,
  input: SeedDefaultCatalogShopsInput,
  deps: SeedDefaultCatalogShopsDeps = {},
): Promise<SeedDefaultCatalogShopsResult> {
  if (!input.signedIn || !input.online || input.catalog === null) {
    return Promise.resolve({ installed: [], skipped: [] });
  }
  const previous = seedQueues.get(db) ?? Promise.resolve({ installed: [], skipped: [] });
  const run = previous
    .catch(() => ({ installed: [], skipped: [] }))
    .then(() => runSeedPass(db, queryClient, input, deps));
  seedQueues.set(db, run);
  return run;
}

async function installOneListing(
  db: LocalDataHandle,
  listing: VerifiedCatalogSource,
  deps: SeedDefaultCatalogShopsDeps,
): Promise<boolean> {
  const prepareFromUrl = deps.prepareFromUrl ?? prepareRecipeInstallFromUrl;
  const confirmInstall = deps.confirmInstall ?? confirmRecipeInstall;
  const fetchFn = (deps.createFetch ?? createUserInitiatedFetch)();

  const prepared = await prepareFromUrl(listing.bundleUrl, { fetch: fetchFn }, { db }).catch(
    () => undefined,
  );
  if (prepared === undefined || !prepared.ok) return false;
  if (prepared.value.providerId !== listing.id) return false;
  if (prepared.value.checksum !== listing.descriptor.digest) return false;
  if (
    prepared.value.authenticity.status !== 'verified' ||
    prepared.value.authenticity.keyTrust.status !== 'official' ||
    prepared.value.authenticity.publisherId !== listing.descriptor.publisherId ||
    prepared.value.authenticity.keyId !== listing.descriptor.keyId
  ) {
    return false;
  }

  const confirmed = await confirmInstall(prepared.value, { db }).catch(() => undefined);
  return confirmed !== undefined && confirmed.ok;
}

async function installListingsSequentially(
  db: LocalDataHandle,
  listings: readonly VerifiedCatalogSource[],
  index: number,
  deps: SeedDefaultCatalogShopsDeps,
  newlyInstalled: string[],
  skipped: string[],
): Promise<void> {
  const listing = listings[index];
  if (listing === undefined) return;
  const installed = await installOneListing(db, listing, deps);
  if (installed) {
    newlyInstalled.push(listing.id);
  } else {
    skipped.push(listing.id);
  }
  return installListingsSequentially(db, listings, index + 1, deps, newlyInstalled, skipped);
}

async function runSeedPass(
  db: LocalDataHandle,
  queryClient: QueryClient,
  input: SeedDefaultCatalogShopsInput,
  deps: SeedDefaultCatalogShopsDeps,
): Promise<SeedDefaultCatalogShopsResult> {
  if (!input.signedIn || !input.online || input.catalog === null) {
    return { installed: [], skipped: [] };
  }

  const readInstalled = deps.readInstalled ?? readInstalledExtensions;
  const [installed, seedState] = await Promise.all([
    readInstalled(db),
    loadDefaultShopSeedState(db),
  ]);

  const eligible = selectEligibleDefaultCatalogShops({
    catalog: input.catalog,
    installed,
    seedState,
    contentLanguages: input.contentLanguages,
    locale: input.locale,
    explicitContent: input.explicitContent,
    runtime: deps.runtime ?? (hasDesktopBridge() ? 'desktop' : 'web'),
    appVersion: deps.appVersion ?? currentAppVersion(),
  });
  if (eligible.length === 0) return { installed: [], skipped: [] };

  const newlyInstalled: string[] = [];
  const skipped: string[] = [];

  await installListingsSequentially(db, eligible, 0, deps, newlyInstalled, skipped);

  if (newlyInstalled.length > 0) {
    const updatedSeedState = await updateDefaultShopSeedState(db, (current) => ({
      seededIds: [...current.seededIds, ...newlyInstalled],
      uninstalledIds: current.uninstalledIds,
    }));
    queryClient.setQueryData<DefaultShopSeedState>(DEFAULT_SHOP_SEEDS_QUERY_KEY, updatedSeedState);
    await (deps.flush ?? flushLocalDb)();
    await (deps.refreshBindings ?? refreshRecipeProviderBindings)(db);
    void (deps.syncAllowlist ?? syncProviderNetworkAllowlistReported)(db);
    void queryClient.invalidateQueries({ queryKey: DEFAULT_SHOP_SEEDS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
    void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
  }

  return { installed: newlyInstalled, skipped };
}
