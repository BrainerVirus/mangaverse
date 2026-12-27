/**
 * The store's sources and the state of each (provider store spec 7.3). Pure and
 * layout-neutral: the street, the list and the details all draw a `StoreSource`.
 */
import {
  isSourceBroken,
  OFFICIAL_CATALOG_TRUST_ROOT,
  type CatalogSource,
  type InstallLifecycle,
  type ProviderUpdateCheck,
  type SourceStatuses,
  type VerifiedCatalogSource,
  type VerifiedSourceCatalog,
} from '@app/extensions/core';
import { hostVersionAtLeast } from '@app/extensions/core/host-version';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex/manifest';
import {
  normalizeDeclaredLanguages,
  type ExtensionInstallMetadata,
  type ProviderManifest,
} from '@app/shared';

import { localized } from '@/lib/localized-text';

const BUNDLED_ID = String(MANGADEX_MANIFEST.id);
const NEW_FOR_MS = 30 * 24 * 60 * 60_000;

/**
 * - `bundled`: comes with the app.
 * - `catalog`: published by a family MangaVerse vouches for.
 * - `external`: signed by anyone else and installed before the store.
 * - `local`: an unsigned recipe of the reader's own.
 */
type StoreOrigin = 'bundled' | 'catalog' | 'external' | 'local';

export type StoreSourceState =
  | { readonly kind: 'available' }
  | { readonly kind: 'installed' }
  | { readonly kind: 'update'; readonly version: string; readonly needsReview: boolean }
  | { readonly kind: 'not-responding' }
  /** `reason` is `null` when the owner's text cannot be read. */
  | { readonly kind: 'paused'; readonly reason: string | null }
  | { readonly kind: 'desktop-only' }
  /** The saved catalogue has expired, so it no longer approves the source on web. */
  | { readonly kind: 'needs-refresh' }
  | { readonly kind: 'needs-app-update'; readonly minVersion: string }
  /** Installed, but the app makes no calls to it until the reader decides. */
  | { readonly kind: 'stopped'; readonly reason: 'revoked' | 'held' | 'disabled' };

export interface StoreSource {
  readonly id: string;
  readonly name: string;
  readonly origin: StoreOrigin;
  /** MangaVerse vouches for the publisher and its signature was checked. */
  readonly verified: boolean;
  /** `null` when the catalogue does not describe the source. */
  readonly kind: CatalogSource['kind'] | null;
  /** Canonical language tags. */
  readonly languages: readonly string[];
  readonly adult: boolean;
  readonly draft: boolean;
  /** Not installed and published in the last 30 days. */
  readonly isNew: boolean;
  /** The version the catalogue offers, or the installed one without a listing. */
  readonly version: string;
  readonly installedVersion: string | null;
  readonly state: StoreSourceState;
  /** Kept beside `state`, because an update can hide that the source is broken. */
  readonly notRespondingSince: string | null;
  readonly pitch: string | null;
  readonly description: string | null;
  readonly releaseNotes: string | null;
  readonly palette: NonNullable<CatalogSource['palette']> | null;
  /** Platforms the current release runs on; `null` when unknown (local or external recipes). */
  readonly platforms: readonly CatalogSource['platforms'][number][] | null;
}

export interface StoreInput {
  /** `null` until a catalogue was verified on this device. */
  readonly catalog: Pick<VerifiedSourceCatalog, 'sources' | 'trustRoot'> | null;
  /** The saved catalogue once it expired: it still names the families, and offers nothing. */
  readonly expired: Pick<VerifiedSourceCatalog, 'trustRoot'> | null;
  readonly installed: readonly ExtensionInstallMetadata[];
  readonly lifecycles: ReadonlyMap<string, InstallLifecycle>;
  readonly statuses: SourceStatuses;
  /** The latest update check of each source; core decides what needs a review. */
  readonly updates: ReadonlyMap<string, ProviderUpdateCheck>;
  readonly runtime: 'web' | 'desktop';
  readonly appVersion: string;
  /** The app's own language, for the catalogue texts. */
  readonly locale: string;
  readonly explicitContent: boolean;
  /** Developer mode shows draft sources. */
  readonly showDrafts: boolean;
  readonly now: number;
}

const KNOWN_STATUSES: ReadonlySet<string> = new Set<CatalogSource['status']>([
  'available',
  'paused',
  'draft',
]);

/** Whether the release the catalogue offers now may run on web. */
function isCurrentReleaseOnWeb(listing: VerifiedCatalogSource): boolean {
  return (
    listing.platforms.includes('web') &&
    listing.webReleases.some((release) => release.recipeDigest === listing.descriptor.digest)
  );
}

/** Platforms where the currently listed release actually runs. */
function resolvedPlatforms(listing: VerifiedCatalogSource): CatalogSource['platforms'] {
  if (isCurrentReleaseOnWeb(listing)) return listing.platforms;
  const filtered = listing.platforms.filter((platform) => platform !== 'web');
  return filtered.length > 0 ? filtered : ['desktop'];
}

function pausedState(
  listing: VerifiedCatalogSource | undefined,
  locale: string,
): StoreSourceState | undefined {
  return listing?.status === 'paused'
    ? { kind: 'paused', reason: localized(listing.pausedReason, locale) }
    : undefined;
}

/** Covers a listing this app cannot read and a catalogue that has expired. */
function pausedByLifecycle(
  lifecycle: InstallLifecycle | undefined,
  locale: string,
): StoreSourceState | undefined {
  if (lifecycle === undefined || lifecycle.pause === null) return undefined;
  const { reason } = lifecycle.pause;
  return { kind: 'paused', reason: reason === null ? null : localized(reason, locale) };
}

function listedState(listing: VerifiedCatalogSource, input: StoreInput): StoreSourceState {
  const paused = pausedState(listing, input.locale);
  if (paused !== undefined) return paused;
  if (input.runtime === 'web' && !isCurrentReleaseOnWeb(listing)) return { kind: 'desktop-only' };
  const minVersion = listing.descriptor.minHostVersion;
  if (minVersion !== undefined && hostVersionAtLeast(input.appVersion, minVersion) !== true) {
    return { kind: 'needs-app-update', minVersion };
  }
  return { kind: 'available' };
}

function stoppedReason(lifecycle: InstallLifecycle | undefined): 'revoked' | 'held' | undefined {
  if (lifecycle === undefined) return undefined;
  if (lifecycle.revokedBy !== null) return 'revoked';
  return lifecycle.decision === 'held' || lifecycle.heldByDefault ? 'held' : undefined;
}

function updateState(
  entry: ExtensionInstallMetadata,
  check: ProviderUpdateCheck | undefined,
): StoreSourceState | undefined {
  if (check?.status !== 'available' || check.remoteVersion === undefined) return undefined;
  // A check made before the last update says nothing about this version.
  if (check.currentVersion !== entry.installedVersion) return undefined;
  return {
    kind: 'update',
    version: check.remoteVersion,
    needsReview: check.requiresConfirmation !== false,
  };
}

function installedState(
  entry: ExtensionInstallMetadata,
  listing: VerifiedCatalogSource | undefined,
  origin: StoreOrigin,
  input: StoreInput,
): StoreSourceState {
  const id = String(entry.id);
  const lifecycle = input.lifecycles.get(id);
  const stopped = stoppedReason(lifecycle);
  if (stopped !== undefined) return { kind: 'stopped', reason: stopped };
  const paused = pausedState(listing, input.locale) ?? pausedByLifecycle(lifecycle, input.locale);
  if (paused !== undefined) return paused;
  if (!entry.enabled) return { kind: 'stopped', reason: 'disabled' };

  const update = origin === 'catalog' ? updateState(entry, input.updates.get(id)) : undefined;
  const refusedOnWeb =
    input.runtime === 'web' &&
    origin !== 'bundled' &&
    lifecycle !== undefined &&
    lifecycle.webGateway === undefined;
  if (refusedOnWeb) {
    const updateRuns = listing !== undefined && isCurrentReleaseOnWeb(listing);
    if (update !== undefined && updateRuns) return update;
    const expired = lifecycle.webRefusal?.code === 'extensions.source.catalog_expired';
    return { kind: expired ? 'needs-refresh' : 'desktop-only' };
  }
  if (update !== undefined) return update;
  return { kind: isSourceBroken(input.statuses[id]) ? 'not-responding' : 'installed' };
}

function installedOrigin(
  { manifest }: ExtensionInstallMetadata,
  publishers: ReadonlySet<string>,
): StoreOrigin {
  if (manifest.signature === undefined || manifest.source.publisher === undefined) return 'local';
  return publishers.has(manifest.source.publisher) ? 'catalog' : 'external';
}

function describe(
  listing: VerifiedCatalogSource | undefined,
  locale: string,
): Pick<StoreSource, 'kind' | 'pitch' | 'description' | 'releaseNotes' | 'palette'> {
  if (listing === undefined) {
    return { kind: null, pitch: null, description: null, releaseNotes: null, palette: null };
  }
  return {
    kind: listing.kind,
    pitch: localized(listing.pitch, locale),
    description: localized(listing.description, locale),
    releaseNotes: localized(listing.releaseNotes, locale),
    palette: listing.palette ?? null,
  };
}

function fromInstall(
  entry: ExtensionInstallMetadata,
  origin: StoreOrigin,
  listing: VerifiedCatalogSource | undefined,
  input: StoreInput,
): StoreSource {
  const { manifest } = entry;
  const id = String(entry.id);
  const status = input.statuses[id];
  const lifecycle = input.lifecycles.get(id);
  const verified =
    origin === 'catalog' &&
    lifecycle !== undefined &&
    lifecycle.trustClass === 'signed-trusted' &&
    lifecycle.officialKey &&
    lifecycle.decision !== 'held' &&
    !lifecycle.heldByDefault;
  const platforms: CatalogSource['platforms'] | null =
    listing !== undefined
      ? resolvedPlatforms(listing)
      : origin === 'bundled' || (origin === 'catalog' && lifecycle?.webGateway !== undefined)
        ? ['desktop', 'web']
        : null;
  return {
    ...describe(listing, input.locale),
    id,
    name: listing?.name ?? manifest.name,
    origin,
    verified,
    languages: normalizeDeclaredLanguages(listing?.descriptor.languages ?? manifest.languages),
    adult: manifest.contentFlags.nsfw || listing?.descriptor.contentFlags.nsfw === true,
    draft: listing?.status === 'draft',
    isNew: false,
    version: listing?.descriptor.version ?? entry.installedVersion,
    installedVersion: entry.installedVersion,
    state: installedState(entry, listing, origin, input),
    notRespondingSince: isSourceBroken(status) ? (status?.firstFailureAt ?? null) : null,
    platforms,
  };
}

function fromListing(listing: VerifiedCatalogSource, input: StoreInput): StoreSource {
  return {
    ...describe(listing, input.locale),
    id: listing.id,
    name: listing.name,
    origin: 'catalog',
    verified: true,
    languages: normalizeDeclaredLanguages(listing.descriptor.languages),
    adult: listing.descriptor.contentFlags.nsfw,
    draft: listing.status === 'draft',
    isNew: input.now - Date.parse(listing.publishedAt) < NEW_FOR_MS,
    version: listing.descriptor.version,
    installedVersion: null,
    state: listedState(listing, input),
    notRespondingSince: null,
    platforms: resolvedPlatforms(listing),
  };
}

function fromBundled(
  manifest: ProviderManifest,
  entry: ExtensionInstallMetadata | undefined,
  input: StoreInput,
): StoreSource {
  const shared = { ...describe(undefined, input.locale), kind: 'manga' } as const;
  if (entry !== undefined) {
    return { ...fromInstall(entry, 'bundled', undefined, input), ...shared };
  }
  return {
    ...shared,
    id: String(manifest.id),
    name: manifest.name,
    origin: 'bundled',
    verified: false,
    languages: normalizeDeclaredLanguages(manifest.languages),
    adult: manifest.contentFlags.nsfw,
    draft: false,
    isNew: false,
    version: manifest.version,
    installedVersion: null,
    state: { kind: 'available' },
    notRespondingSince: null,
    platforms: ['desktop', 'web'],
  };
}

/**
 * Every source the store may show, MangaDex first. A listing belongs to an
 * installed source only when both the id and the publisher match; otherwise the
 * installed one wins, because two sources cannot share an id.
 */
export function buildStoreSources(input: StoreInput): StoreSource[] {
  const listings = new Map(
    (input.catalog?.sources ?? [])
      .filter((listing) => KNOWN_STATUSES.has(listing.status))
      .map((listing) => [listing.id, listing]),
  );
  const publishers = new Set(
    [OFFICIAL_CATALOG_TRUST_ROOT, input.catalog?.trustRoot, input.expired?.trustRoot]
      .flatMap((root) => root?.keys ?? [])
      .map((key) => key.publisherId),
  );
  const installed = new Map(input.installed.map((entry) => [String(entry.id), entry]));

  const sources: StoreSource[] = [];
  for (const [id, entry] of installed) {
    if (id === BUNDLED_ID) continue;
    const origin = installedOrigin(entry, publishers);
    const listing = listings.get(id);
    const matches =
      origin === 'catalog' && listing?.descriptor.publisherId === entry.manifest.source.publisher;
    sources.push(fromInstall(entry, origin, matches ? listing : undefined, input));
  }
  for (const [id, listing] of listings) {
    if (!installed.has(id)) sources.push(fromListing(listing, input));
  }

  return [
    // MangaDex carries the adult flag but filters its own titles, so it always shows.
    fromBundled(MANGADEX_MANIFEST, installed.get(BUNDLED_ID), input),
    ...sources.filter(
      (source) =>
        (input.explicitContent || !source.adult) &&
        (input.showDrafts || !source.draft || source.installedVersion !== null),
    ),
  ];
}
