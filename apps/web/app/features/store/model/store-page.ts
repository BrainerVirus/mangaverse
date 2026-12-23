/** What the store page shows around its sources: its state, the search and the plain facts. */
import type { SourceCatalogRefreshOutcome, VerifiedSourceCatalog } from '@app/extensions/core';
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
  readonly permissions: readonly string[];
  readonly domains: readonly string[];
  readonly contentFlags: ProviderContentFlags;
  /** `null` for a source that comes with the app. */
  readonly checksum: string | null;
}

/** The facts a reader checks before trusting a source; never less than the review needs. */
export function selectSourceFacts(
  source: StoreSource,
  catalog: Pick<VerifiedSourceCatalog, 'sources'> | null,
  installed: readonly ExtensionInstallMetadata[],
): SourceFacts | null {
  const entry = installed.find((item) => String(item.id) === source.id);
  const listing = catalog?.sources.find((item) => item.id === source.id);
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
      permissions: descriptor.permissions,
      domains: descriptor.declaredDomains,
      contentFlags: descriptor.contentFlags,
      checksum: descriptor.digest,
    };
  }
  const bundled = source.origin === 'bundled';
  const manifest = entry?.manifest ?? (bundled ? MANGADEX_MANIFEST : undefined);
  if (manifest === undefined) return null;
  const signed = manifest.signature !== undefined ? manifest.source.publisher : undefined;
  return {
    address: entry?.manifestUrl ?? manifest.source.url,
    publisher: bundled ? 'MangaVerse' : (signed ?? null),
    permissions: manifest.permissions,
    domains: manifest.network?.domains ?? [],
    contentFlags: manifest.contentFlags,
    checksum: entry?.checksum ?? null,
  };
}
