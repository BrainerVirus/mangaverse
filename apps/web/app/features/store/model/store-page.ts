/** What the store page shows around its sources: its state, the search and the plain facts. */
import {
  recipeCapabilityKey,
  type CatalogSource,
  type SourceCatalogRefreshOutcome,
  type VerifiedSourceCatalog,
} from '@app/extensions/core';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex/manifest';
import type { ExtensionInstallMetadata, ProviderContentFlags } from '@app/shared';

import type { StoreSource } from './store-source.js';
import { baseLanguages } from './streets.js';

/** `open` is the normal store; every other state keeps the sources that already work. */
export type StorePageState =
  | 'loading'
  | 'open'
  | 'signed-out'
  | 'offline'
  | 'failed'
  | 'empty'
  | 'needs-app-update';

export interface StorePageInput {
  /** Everything saved on the device was read, the install lifecycles included. */
  readonly ready: boolean;
  readonly signedIn: boolean;
  readonly online: boolean;
  readonly hasCatalog: boolean;
  readonly needsAppUpdate: boolean;
  /** What the first request answered; `undefined` while it runs. */
  readonly firstRefresh: SourceCatalogRefreshOutcome['kind'] | undefined;
}

export function selectStorePage(input: StorePageInput): StorePageState {
  if (!input.ready) return 'loading';
  if (!input.signedIn) return 'signed-out';
  if (input.needsAppUpdate) return 'needs-app-update';
  if (input.hasCatalog) return 'open';
  if (!input.online) return 'offline';
  switch (input.firstRefresh) {
    case 'empty':
      return 'empty';
    case 'signed-out':
      return 'signed-out';
    case 'failed':
    case 'refused':
      return 'failed';
    default:
      return 'loading';
  }
}

/**
 * Whether there is a street to walk, or one on its way. Without a catalogue there is only what
 * already works, and a plain list with the reason under it says that better.
 */
export function hasStreet(state: StorePageState): boolean {
  return state === 'open' || state === 'needs-app-update' || state === 'loading';
}

/** The saved catalogue stays after signing out, but only what already works is shown. */
export function visibleWhenSignedOut(sources: readonly StoreSource[]): StoreSource[] {
  return sources.filter(
    (source) => source.origin === 'bundled' || source.installedVersion !== null,
  );
}

/** Only a source that is not installed can be hidden, so nothing the reader uses disappears. */
export const canHide = (source: StoreSource): boolean =>
  source.origin === 'catalog' && source.installedVersion === null;

export function splitHidden(
  sources: readonly StoreSource[],
  hidden: readonly string[],
): { readonly shown: readonly StoreSource[]; readonly hiddenCount: number } {
  const unwanted = new Set(hidden);
  const shown = sources.filter((source) => !(canHide(source) && unwanted.has(source.id)));
  return { shown, hiddenCount: sources.length - shown.length };
}

/** Sources with an update, or that stopped responding: what the reader may want to look at. */
export function selectWaiting(sources: readonly StoreSource[]): StoreSource[] {
  return sources.filter(
    (source) =>
      source.installedVersion !== null &&
      (source.state.kind === 'update' || source.notRespondingSince !== null),
  );
}

export interface StoreFilter {
  readonly text: string;
  /** A base language, so `es` finds `es-419` too. */
  readonly language: string | null;
  readonly kind: NonNullable<StoreSource['kind']> | null;
}

function searchable(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

export function filterSources(
  sources: readonly StoreSource[],
  { text, language, kind }: StoreFilter,
): StoreSource[] {
  const wanted = searchable(text);
  const speaks = (source: StoreSource) =>
    language === null || new Set(baseLanguages(source.languages)).has(language);
  const matches = (source: StoreSource) =>
    searchable(`${source.name} ${source.pitch ?? ''}`).includes(wanted);
  return sources.filter(
    (source) => (kind === null || source.kind === kind) && speaks(source) && matches(source),
  );
}

const KINDS = ['manga', 'manhwa', 'webtoon', 'comic'] as const;

/** MangaDex speaks dozens of languages, so only the others decide which filters are worth it. */
export function selectFilterOptions(sources: readonly StoreSource[]): {
  readonly languages: readonly string[];
  readonly kinds: readonly (typeof KINDS)[number][];
} {
  return {
    languages: baseLanguages(
      sources.filter(({ origin }) => origin !== 'bundled').flatMap((source) => source.languages),
    ),
    kinds: KINDS.filter((kind) => sources.some((source) => source.kind === kind)),
  };
}

export interface SourceFacts {
  /** Where the source is downloaded from. */
  readonly address: string;
  /** `null` for an unsigned recipe. */
  readonly publisher: string | null;
  /** MangaVerse vouches for the publisher, and its signature was checked. */
  readonly verified: boolean;
  readonly permissions: readonly string[];
  readonly domains: readonly string[];
  /** Capability keys of the app's manifest vocabulary. */
  readonly capabilities: readonly string[];
  readonly contentFlags: ProviderContentFlags;
  /** `null` for a source that comes with the app. */
  readonly checksum: string | null;
  /** Only the catalogue says it. */
  readonly publishedAt: string | null;
  readonly platforms: CatalogSource['platforms'] | null;
}

/**
 * True only for a signature MangaVerse vouches for: a catalogue listing that is not revoked, or an
 * installed source whose official key was verified and is neither held nor revoked.
 */
function isVerifiedPublisher({ origin, state, verified }: StoreSource): boolean {
  if (state.kind === 'stopped' && (state.reason === 'revoked' || state.reason === 'held')) {
    return false;
  }
  return origin === 'catalog' && verified;
}

/** The facts a reader checks before trusting a source; never less than the review needs. */
export function selectSourceFacts(
  source: StoreSource,
  catalog: Pick<VerifiedSourceCatalog, 'sources'> | null,
  installed: readonly ExtensionInstallMetadata[],
): SourceFacts | null {
  const entry = installed.find((item) => String(item.id) === source.id);
  const listing = catalog?.sources.find((item) => item.id === source.id);
  const verified = isVerifiedPublisher(source);
  const isListed =
    listing !== undefined &&
    (entry === undefined ||
      (entry.manifest.signature !== undefined &&
        entry.manifest.source.publisher === listing.descriptor.publisherId));
  if (isListed) {
    const { descriptor } = listing;
    return {
      address: listing.bundleUrl,
      publisher: descriptor.publisherId,
      verified,
      permissions: descriptor.permissions,
      domains: descriptor.declaredDomains,
      capabilities: [...new Set(descriptor.operations.map(recipeCapabilityKey))],
      contentFlags: descriptor.contentFlags,
      checksum: descriptor.digest,
      publishedAt: listing.publishedAt,
      platforms: listing.platforms,
    };
  }
  const bundled = source.origin === 'bundled';
  const manifest = entry?.manifest ?? (bundled ? MANGADEX_MANIFEST : undefined);
  if (manifest === undefined) return null;
  const signed = manifest.signature !== undefined ? manifest.source.publisher : undefined;
  return {
    address: entry?.manifestUrl ?? manifest.source.url,
    publisher: bundled ? 'MangaVerse' : (signed ?? null),
    verified,
    permissions: manifest.permissions,
    domains: manifest.network?.domains ?? [],
    capabilities: Object.entries(manifest.capabilities).flatMap(([key, isOn]) =>
      isOn === true ? [key] : [],
    ),
    contentFlags: manifest.contentFlags,
    checksum: entry?.checksum ?? null,
    publishedAt: null,
    platforms: null,
  };
}

/** The source an outside link means: its address is one the store or an installed source has. */
export function findLinkedSource(
  recipeUrl: string,
  catalog: Pick<VerifiedSourceCatalog, 'sources'> | null,
  installed: readonly ExtensionInstallMetadata[],
): string | null {
  const listed = catalog?.sources.find(({ bundleUrl }) => bundleUrl === recipeUrl);
  const own = installed.find(({ manifestUrl }) => manifestUrl === recipeUrl);
  return listed?.id ?? (own === undefined ? null : String(own.id));
}
