import type { SearchHistoryEntry } from '@/data/search-repository';
import type {
  ContentRating,
  ContentSelectionResolution,
  MangaIdentity,
  MangaStatus,
} from '@app/shared';

export type SearchSort = 'relevance' | 'title' | 'latest';

/** The statuses Search can ask for; the rest are too rare to be worth a chip. */
export const SEARCH_STATUSES = [
  'ongoing',
  'completed',
  'hiatus',
] as const satisfies readonly MangaStatus[];
export type SearchStatus = (typeof SEARCH_STATUSES)[number];

/**
 * Filters applied to identities the app already stores. `providerId` narrows
 * which remote providers are queried; local results always stay visible.
 */
export interface SearchFilters {
  readonly providerId?: string | undefined;
  readonly language?: string | undefined;
  readonly includedTags?: readonly string[] | undefined;
  readonly excludedTags?: readonly string[] | undefined;
  readonly contentRating?: ContentRating | undefined;
  readonly status?: SearchStatus | undefined;
  readonly sort?: SearchSort | undefined;
}

export interface SearchViewState {
  readonly query: string;
  readonly filters?: SearchFilters;
}

/** One provider's slice of a global search, kept apart so failures stay local to it. */
export interface SearchProviderResult {
  readonly providerId: string;
  readonly results: readonly MangaIdentity[];
}

export interface SearchPageData {
  readonly results: readonly MangaIdentity[];
  readonly recentSearches: readonly SearchHistoryEntry[];
  readonly viewState: SearchViewState;
}

/** One active provider's local content-selection scope for the Search surface. */
export interface SearchLanguageScope {
  readonly providerId: string;
  readonly label: string;
  readonly available: readonly string[];
  readonly noMatch: boolean;
  readonly source: ContentSelectionResolution['source'];
}

export interface SearchContentNoMatchState {
  readonly kind: 'selection' | 'temporary-filter';
  readonly sources: readonly {
    readonly providerId?: string | undefined;
    readonly label?: string | undefined;
    readonly available: readonly string[];
  }[];
  readonly temporaryFilter?: string | undefined;
}
