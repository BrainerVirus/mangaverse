import type { ContentSelection } from './content-selection.js';

/** Branded string IDs for manga domain. */

declare const mangaIdBrand: unique symbol;
export type MangaId = string & { readonly [mangaIdBrand]: typeof mangaIdBrand };

declare const providerIdBrand: unique symbol;
export type ProviderId = string & { readonly [providerIdBrand]: typeof providerIdBrand };

declare const providerMangaIdBrand: unique symbol;
export type ProviderMangaId = string & {
  readonly [providerMangaIdBrand]: typeof providerMangaIdBrand;
};

declare const providerMappingIdBrand: unique symbol;
export type ProviderMappingId = string & {
  readonly [providerMappingIdBrand]: typeof providerMappingIdBrand;
};

export function toMangaId(id: string): MangaId {
  return id as MangaId;
}

export function toProviderId(id: string): ProviderId {
  return id as ProviderId;
}

export function toProviderMangaId(id: string): ProviderMangaId {
  return id as ProviderMangaId;
}

export function toProviderMappingId(id: string): ProviderMappingId {
  return id as ProviderMappingId;
}

export type MangaStatus = 'ongoing' | 'completed' | 'hiatus' | 'cancelled' | 'unknown';

/** Who a series is drawn for, as Japanese magazines sort it. */
export const MANGA_DEMOGRAPHICS = ['shounen', 'shoujo', 'seinen', 'josei'] as const;
export type MangaDemographic = (typeof MANGA_DEMOGRAPHICS)[number];

export type ContentRating = 'unknown' | 'safe' | 'suggestive' | 'mature' | 'explicit';

export interface MangaTitle {
  readonly locale?: string;
  readonly value: string;
}

export interface MangaPerson {
  readonly name: string;
  readonly role?: string;
}

export interface MangaTag {
  readonly id?: string;
  readonly label: string;
  readonly namespace?: string;
}

export interface MangaProviderMapping {
  readonly id: ProviderMappingId;
  readonly providerId: ProviderId;
  readonly providerMangaId: ProviderMangaId;
  readonly providerTitle?: string;
  readonly providerUrl?: string;
  readonly lastSyncedAt?: string;
  /** The chapter languages this source says the title has; absent when it has not said. */
  readonly availableLanguages?: readonly string[];
}

export interface UserTitleOverride {
  readonly title?: string;
  readonly coverImageUrl?: string;
  readonly rating?: number;
  readonly notes?: string;
}

export interface TrackingLink {
  readonly service: string;
  readonly externalId: string;
  readonly externalUrl?: string;
  readonly lastSyncedAt?: string;
}

export interface MangaIdentity {
  readonly id: MangaId;
  /** Primary canonical title for display. */
  readonly canonicalTitle: string;
  /** All known titles (canonical + alternatives) across all providers. */
  readonly alternativeTitles: readonly MangaTitle[];
  readonly authors: readonly MangaPerson[];
  readonly artists: readonly MangaPerson[];
  readonly tags: readonly MangaTag[];
  readonly status: MangaStatus;
  readonly contentRating: ContentRating;
  /** Language of the manga content (ISO 639-1 or BCP-47). */
  readonly language?: string;
  readonly providerMappings: readonly MangaProviderMapping[];
  readonly defaultProviderMappingId: ProviderMappingId;
  /** Preferred provider mapping for reading chapters. */
  readonly preferredChapterSourceId?: ProviderMappingId;
  /** The title's own chapter languages; absent follows the source and app settings. */
  readonly chapterSelection?: ContentSelection;
  readonly description?: string;
  readonly coverImageUrl?: string;
  /** The source's readers' score, 0 to 10, when a list gave one. Not the reader's own rating. */
  readonly communityScore?: number;
  /** How many chapters the source holds, when a list gave it. */
  readonly chapterCount?: number;
  /** The year the series started, when the source says. */
  readonly releaseYear?: number;
  readonly demographic?: MangaDemographic;
  /** The number of the last chapter there will ever be, once the source knows it. */
  readonly finalChapter?: string;
  /** The newest chapter's number, when a list gave it. */
  readonly latestChapter?: string;
  /** When the newest chapter came out (ISO instant), when a list gave it. */
  readonly latestChapterAt?: string;
  /** True when this identity was merged from multiple provider results. */
  readonly merged: boolean;
  /** IDs of identities absorbed into this one (for unmerge). */
  readonly mergedFromIds?: readonly MangaId[];
  /** User-applied overrides for title, cover, rating, notes. */
  readonly userOverrides?: UserTitleOverride;
  /** External tracking links (AniList, MAL, etc.). */
  readonly trackingLinks?: readonly TrackingLink[];
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export function getDefaultProviderMapping(
  identity: MangaIdentity,
): MangaProviderMapping | undefined {
  return identity.providerMappings.find((m) => m.id === identity.defaultProviderMappingId);
}

/** The words sources use for each status, lower case. Anything else is not a status we know. */
const STATUS_WORDS: Readonly<Record<Exclude<MangaStatus, 'unknown'>, readonly string[]>> = {
  ongoing: [
    'ongoing',
    'on going',
    'on-going',
    'publishing',
    'releasing',
    'en curso',
    'en emisión',
    'en emision',
    'activo',
    'em andamento',
  ],
  completed: [
    'completed',
    'complete',
    'finished',
    'ended',
    'completado',
    'completo',
    'finalizado',
    'terminado',
  ],
  hiatus: [
    'hiatus',
    'on hiatus',
    'on hold',
    'paused',
    'season end',
    'pausado',
    'en pausa',
    'hiato',
    'en espera',
  ],
  cancelled: [
    'cancelled',
    'canceled',
    'discontinued',
    'dropped',
    'abandoned',
    'cancelado',
    'abandonado',
  ],
};

/** Reads a source's own word for a series' status; `undefined` when it is not one we know. */
export function parseMangaStatus(value: string): MangaStatus | undefined {
  const word = value.trim().toLowerCase();
  for (const [status, words] of Object.entries(STATUS_WORDS)) {
    if (words.includes(word)) return status as MangaStatus;
  }
  return undefined;
}

/** A plausible first year of publication, or nothing. */
export function parseReleaseYear(value: unknown): number | undefined {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  const year = Number(/^\s*(\d{4})(?!\d)/.exec(text)?.[1]);
  return year >= 1900 && year <= 2100 ? year : undefined;
}

/** Reads a source's own word for the audience; the short spellings are as common. */
export function parseMangaDemographic(value: unknown): MangaDemographic | undefined {
  if (typeof value !== 'string') return undefined;
  const word = value.trim().toLowerCase();
  if (word === 'shonen') return 'shounen';
  if (word === 'shojo') return 'shoujo';
  return MANGA_DEMOGRAPHICS.find((demographic) => demographic === word);
}

/**
 * The mapping a card attributes the title to: the default source, else the first
 * attached one. Kept next to the cover helper so every surface picks the same row.
 */
export function getPrimaryProviderMapping(
  identity: MangaIdentity,
): MangaProviderMapping | undefined {
  return getDefaultProviderMapping(identity) ?? identity.providerMappings[0];
}

/**
 * The registered display name for a provider id. Surfaces print this instead of
 * the raw id; `undefined` means no name is known yet, so nothing is shown rather
 * than `mangadex`.
 */
export function providerDisplayName(
  providerId: string,
  providerLabels: Readonly<Record<string, string>> | undefined,
): string | undefined {
  const label = providerLabels?.[providerId]?.trim();
  return label !== undefined && label.length > 0 ? label : undefined;
}

/**
 * A readable label for a provider id when no registered display name is
 * available: `my-provider` becomes `My Provider`. Surfaces that only have the
 * id print this, never the raw token.
 */
export function humanizeProviderId(providerId: string): string {
  const words = providerId.split(/[-_\s]+/).filter((word) => word.length > 0);
  if (words.length === 0) return providerId;
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/**
 * A status the provider actually supplied. `unknown` is the absence of one, so
 * it gets no badge instead of a raw `unknown` label.
 */
export function mangaStatusLabel(status: MangaStatus): string | undefined {
  return status === 'unknown' ? undefined : status;
}

/** The cover every surface should show: the user's override wins over provider art. */
export function getMangaCoverUrl(identity: MangaIdentity): string | undefined {
  return identity.userOverrides?.coverImageUrl ?? identity.coverImageUrl;
}

export function getCanonicalTitle(identity: MangaIdentity): string {
  return identity.canonicalTitle;
}

export function getAlternativeTitles(identity: MangaIdentity): readonly string[] {
  return identity.alternativeTitles.map((t) => t.value);
}

export function getAllTitles(identity: MangaIdentity): readonly string[] {
  return [identity.canonicalTitle, ...identity.alternativeTitles.map((t) => t.value)];
}
