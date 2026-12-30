import type {
  ContentRating,
  ContentSelection,
  ContentSelectionResolution,
  MangaDemographic,
  MangaStatus,
  MangaTitle,
  ProviderCapabilityKey,
  ProviderManifest,
  ProviderMangaId,
  ProviderSettingsValues,
} from '@app/shared';

/** The reviewed operation a provider request belongs to (proposal §4 Gateway v2). */
export const PROVIDER_OPERATION_NAMES = [
  'search',
  'detail',
  'chapters',
  'pages',
  'browseLatest',
  'browsePopular',
  'browseTrending',
  'browseRecent',
  'browseTopRated',
  'browseFinished',
  'browseGenre',
] as const;
export type ProviderOperationName = (typeof PROVIDER_OPERATION_NAMES)[number];

/** A Discover section or genre tile a provider offers, tied to its declared capability. */
export interface ProviderSectionDefinition {
  readonly id: string;
  readonly title: string;
  readonly capability: ProviderCapabilityKey;
  readonly browse:
    | 'browseLatest'
    | 'browsePopular'
    | 'browseTrending'
    | 'browseRecent'
    | 'browseTopRated'
    | 'browseSpanishWebtoons'
    | 'browseNewSpanishWebtoons'
    | 'browseFinished'
    | 'browseGenre';
  /** Base language the section is curated for; absent means every selection. */
  readonly requiresLanguage?: string;
  /** The source's own id or slug for the genre a `browseGenre` section lists. */
  readonly tagId?: string;
  /** The source picks each page's length, so a page is never cut to the size asked for. */
  readonly ownPageSize?: true;
  /** The source lists this section on one page only: there is no second one to ask for. */
  readonly onePage?: true;
}

export type ProviderMethodName =
  | 'search'
  | 'advancedSearch'
  | 'browseLatest'
  | 'browsePopular'
  | 'getDetails'
  | 'getChapters'
  | 'getPages'
  | 'getRecommendations'
  | 'getRelatedTitles'
  | 'getTags'
  | 'login'
  | 'logout'
  | 'getDownloadInfo';

export interface ProviderRequest {
  readonly url: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: BodyInit | null;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /**
   * The reviewed operation this request belongs to when the caller knows it.
   * The web gateway selects its reviewed plan by this key instead of inferring
   * one from the URL; it never widens what the plan allows.
   */
  readonly operation?: ProviderOperationName;
  /** Reviewed request-step index for an explicit multi-step recipe operation (default step 0). */
  readonly stepIndex?: number;
  /** Per-request rate override, forwarded to the provider's request gate. */
  readonly requestsPerMinute?: number;
  /**
   * Fail fast instead of sleeping when the gate would wait longer than this.
   * Interactive callers (Discover) bound the visible wait; background
   * prefetches leave it unset and keep the gate's normal behavior.
   */
  readonly maxGateWaitMs?: number;
  /** Told how old a successful response says it is; see `ProviderContext.onAnswerAge`. */
  readonly onAnswerAge?: (ageMs: number) => void;
  /** Hard per-second request cap (MangaDex uses 5). */
  readonly maxRequestsPerSecond?: number;
}

export interface ProviderContext {
  readonly manifest: ProviderManifest;
  readonly providerId: string;
  /** User settings for this provider; providers fall back to their documented defaults. */
  readonly settings?: ProviderSettingsValues;
  /**
   * The effective atomic content choice for this call, already narrowed to the
   * source's declared languages. A recipe provider passes it only to a v2
   * document; a code provider prefers it over its stored settings.
   */
  readonly contentSelection?: ContentSelection;
  /**
   * The full resolution behind `contentSelection`: winning selection, whether
   * it came from the app or the provider override, the effective filter, the
   * typed no-match flag and the source's available choices. Never sent to the
   * recipe worker; it is host/provider data for the current call.
   */
  readonly contentSelectionResolution?: ContentSelectionResolution;
  readonly signal?: AbortSignal;
  /**
   * Interactive surfaces (Discover) bound the visible wait: the request fails
   * with a typed timeout instead of holding a spinner for the full default.
   */
  readonly timeoutMs?: number;
  /** Fail fast when the rate gate would wait longer than this, exposing its horizon. */
  readonly maxGateWaitMs?: number;
  /**
   * Called for each response that carries an `Age`: a cache on the way (the web gateway)
   * answered with a copy this old. `Infinity` means the header was unreadable, so the age is
   * unknown. Not called when the source itself answered.
   */
  readonly onAnswerAge?: (ageMs: number) => void;
}

export interface ProviderSearchInput {
  readonly query: string;
  readonly page?: number;
  readonly limit?: number;
}

export interface ProviderSearchResult {
  readonly items: readonly ProviderSearchResultItem[];
  readonly hasMore?: boolean;
}

/** What a source says about a series itself, each only when it does. */
export interface ProviderSeriesFacts {
  readonly status?: MangaStatus;
  /** The year the series started. */
  readonly releaseYear?: number;
  readonly demographic?: MangaDemographic;
  readonly tags?: readonly ProviderTag[];
}

export interface ProviderSearchResultItem extends ProviderSeriesFacts {
  readonly providerMangaId: ProviderMangaId;
  readonly title: string;
  readonly description?: string;
  readonly coverUrl?: string;
  /** The source's readers' score, 0 to 10. Absent when the list does not carry one. */
  readonly communityScore?: number;
  /** How many chapters the source holds. Absent when unknown, never a guess from a number. */
  readonly chapterCount?: number;
  /** The newest chapter's number, as the source writes it. */
  readonly latestChapter?: string;
  /** When the newest chapter came out, as an ISO instant. */
  readonly latestChapterAt?: string;
}

export interface ProviderTag {
  readonly id: string;
  readonly label: string;
}

export interface ProviderDetails extends ProviderSeriesFacts {
  readonly providerMangaId: ProviderMangaId;
  readonly titles: readonly MangaTitle[];
  readonly description?: string;
  readonly coverUrl?: string;
  readonly contentRating?: ContentRating;
  readonly authors?: readonly string[];
  readonly artists?: readonly string[];
  /** The number of the last chapter there will ever be, once the source knows it. */
  readonly finalChapter?: string;
  /** The languages this title has chapters in (canonical tags); absent when the source does not say. */
  readonly availableLanguages?: readonly string[];
}

export interface ProviderChapter {
  readonly id: string;
  /**
   * Stable release identity within the provider manga mapping. It must survive
   * provider edits, reordering and pagination; it defaults to `id` when a source
   * only has one identity. Two releases may share `index`; they are never merged.
   */
  readonly releaseId?: string;
  /** Canonical content language (S8 codec), `und` when the source does not say. */
  readonly language?: string;
  readonly title: string;
  readonly index: number;
  readonly volume?: string;
  readonly publishedAt?: string;
}

export interface ProviderPage {
  /** Stable page position within the release (0-based). */
  readonly index: number;
  /** Volatile page locator URL; never the page identity or cache key. */
  readonly imageUrl: string;
  /**
   * Typed expiry of the volatile locator (ISO-8601 UTC), when the provider
   * response carries one. Absent means no typed signal; generic HTTP 403/404
   * never triggers a locator refresh.
   */
  readonly locatorExpiresAt?: string;
  /**
   * Host-derived Referer for this page's image-byte fetch, set only when the
   * recipe's pages operation declared `imageReferer: 'origin'`. Absent means
   * the fetch sends no Referer.
   */
  readonly referer?: string;
}

export type ProviderAuthState =
  | { readonly kind: 'anonymous' }
  | { readonly kind: 'session'; readonly label?: string }
  | { readonly kind: 'unknown' };

/** What just came out for one title. */
export interface ProviderChapterNews {
  /** The newest chapter's number, as the source writes it. */
  readonly chapter: string;
  /** How many different chapters came out in the batch the source answered with. */
  readonly newChapters: number;
}

/** What a source's readers think of one title. */
export interface ProviderCommunityNumbers {
  /** 0 to 10; absent until someone votes. */
  readonly score?: number;
  /** How many readers follow it there. */
  readonly followers?: number;
}

export interface ProviderDownloadInfo {
  readonly chapterId: string;
  readonly urls: readonly string[];
}

/**
 * Optional provider surface; methods must match manifest capabilities.
 */
export interface ProviderContract {
  readonly manifest: ProviderManifest;
  /** Declared Discover sections this provider offers, when available on the contract. */
  readonly discoverSections?: readonly ProviderSectionDefinition[];
  /** Declared Discover genre tiles this provider offers, when available on the contract. */
  readonly discoverGenres?: readonly ProviderSectionDefinition[];
  readonly search?: (
    ctx: ProviderContext,
    input: ProviderSearchInput,
  ) => Promise<ProviderSearchResult>;
  readonly advancedSearch?: (
    ctx: ProviderContext,
    input: ProviderSearchInput & Readonly<Record<string, string | number | boolean | undefined>>,
  ) => Promise<ProviderSearchResult>;
  readonly browseLatest?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  readonly browsePopular?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  readonly browseTrending?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  readonly browseRecent?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  readonly browseTopRated?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  /** Curated Spanish Long Strip rail: popular order over Spanish translations. */
  readonly browseSpanishWebtoons?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  /** Curated Spanish Long Strip rail: newest catalog entries first. */
  readonly browseNewSpanishWebtoons?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  /** Finished titles, most followed first. A page may hold more or fewer titles than `limit`. */
  readonly browseFinished?: (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ) => Promise<ProviderSearchResult>;
  /** One genre's titles, most followed first; `tagId` or `genre` is the source's id/slug for the genre. */
  readonly browseGenre?: (
    ctx: ProviderContext,
    input: {
      readonly page?: number;
      readonly limit?: number;
      readonly offset?: number;
      readonly tagId?: string;
      readonly genre?: string;
    },
  ) => Promise<ProviderSearchResult>;
  readonly getDetails?: (
    ctx: ProviderContext,
    mangaId: ProviderMangaId,
  ) => Promise<ProviderDetails>;
  readonly getChapters?: (
    ctx: ProviderContext,
    mangaId: ProviderMangaId,
  ) => Promise<readonly ProviderChapter[]>;
  readonly getPages?: (
    ctx: ProviderContext,
    mangaId: ProviderMangaId,
    chapterId: string,
  ) => Promise<readonly ProviderPage[]>;
  readonly getRecommendations?: (
    ctx: ProviderContext,
    mangaId: ProviderMangaId,
  ) => Promise<ProviderSearchResult>;
  readonly getRelatedTitles?: (
    ctx: ProviderContext,
    mangaId: ProviderMangaId,
  ) => Promise<ProviderSearchResult>;
  /**
   * Readers' scores and followers for one page of titles, keyed by provider manga id, for a
   * source whose lists do not carry them. One request; a title with neither is left out.
   */
  readonly getCommunityNumbers?: (
    ctx: ProviderContext,
    mangaIds: readonly ProviderMangaId[],
  ) => Promise<ReadonlyMap<string, ProviderCommunityNumbers>>;
  /**
   * The newest chapters across the source, by provider manga id, for a source whose lists do not
   * carry them. One request; a title missing from the answer has no recent chapter to show.
   */
  readonly getChapterNews?: (
    ctx: ProviderContext,
  ) => Promise<ReadonlyMap<string, ProviderChapterNews>>;
  readonly getTags?: (ctx: ProviderContext) => Promise<readonly ProviderTag[]>;
  readonly login?: (
    ctx: ProviderContext,
    input: Readonly<Record<string, string>>,
  ) => Promise<ProviderAuthState>;
  readonly logout?: (ctx: ProviderContext) => Promise<ProviderAuthState>;
  readonly getDownloadInfo?: (
    ctx: ProviderContext,
    mangaId: ProviderMangaId,
    chapterId: string,
  ) => Promise<ProviderDownloadInfo>;
}
