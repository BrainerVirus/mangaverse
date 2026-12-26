import type { SearchViewState } from './types.js';

export const searchQueryKeys = {
  all: ['search'] as const,
  pages: () => [...searchQueryKeys.all, 'page'] as const,
  // Explicit content gates stored identities too, so the page read is partitioned by it.
  page: (viewState: SearchViewState, explicitContent = false) =>
    [...searchQueryKeys.pages(), viewState, explicitContent] as const,
  providers: () => [...searchQueryKeys.all, 'providers'] as const,
  /**
   * One provider's answers are scoped by the normalized effective content
   * selection (source + canonical tags), the temporary search filter and the
   * provider's approval revision, so another selection never reuses them.
   */
  provider: (providerId: string, query: string, explicitContent = false, scopeKey: string) =>
    [...searchQueryKeys.all, 'provider', providerId, query, explicitContent, scopeKey] as const,
  savedSearches: () => [...searchQueryKeys.all, 'saved-searches'] as const,
};

export const discoverQueryKeys = {
  all: ['discover'] as const,
  /** The installed-provider descriptors; independent of the content gate. */
  providers: () => [...discoverQueryKeys.all, 'providers'] as const,
  /** Local preference for which source Discover opens first and whether the guide ran. */
  homeSource: () => [...discoverQueryKeys.all, 'home-source'] as const,
  /** One six-cover section preview, independent from its paged `section` query. */
  preview: (
    providerId: string,
    sectionId: string,
    explicitContent = false,
    scopeKey = 'unresolved',
  ) =>
    [
      ...discoverQueryKeys.all,
      'preview',
      providerId,
      sectionId,
      explicitContent,
      scopeKey,
    ] as const,
  section: (
    providerId: string,
    sectionId: string,
    explicitContent = false,
    scopeKey = 'unresolved',
  ) =>
    [
      ...discoverQueryKeys.all,
      'section',
      providerId,
      sectionId,
      explicitContent,
      scopeKey,
    ] as const,
};
