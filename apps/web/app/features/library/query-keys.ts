import type {
  LibraryFilter,
  LibraryShelfPredicate,
  LibraryViewState,
  MangaId,
  ReadingRecapPeriod,
} from '@app/shared';

export const libraryQueryKeys = {
  all: ['library'] as const,
  page: (viewState: LibraryViewState) => [...libraryQueryKeys.all, 'page', viewState] as const,
  detailAll: () => [...libraryQueryKeys.all, 'detail'] as const,
  detail: (mangaId: MangaId) => [...libraryQueryKeys.detailAll(), mangaId] as const,
  recent: (limit: number) => [...libraryQueryKeys.all, 'recent', limit] as const,
  titleSearch: (query: string, limit: number) =>
    [...libraryQueryKeys.all, 'title-search', query, limit] as const,
  titleTargets: (mangaIds: readonly MangaId[]) =>
    [...libraryQueryKeys.all, 'title-targets', ...mangaIds] as const,
  overviewAll: () => [...libraryQueryKeys.all, 'overview'] as const,
  overview: (filter: LibraryFilter, predicate?: LibraryShelfPredicate) =>
    [
      ...libraryQueryKeys.overviewAll(),
      filter,
      ...(predicate === undefined ? [] : [predicate]),
    ] as const,
  shelfPreview: (predicate: LibraryShelfPredicate) =>
    [...libraryQueryKeys.all, 'shelf-preview', predicate] as const,
  shelfOptions: () => [...libraryQueryKeys.all, 'shelf-options'] as const,
  savedViews: () => [...libraryQueryKeys.all, 'saved-views'] as const,
  recapAll: () => [...libraryQueryKeys.all, 'recap'] as const,
  recap: (period: ReadingRecapPeriod, timeZone: string) =>
    [...libraryQueryKeys.recapAll(), period, timeZone] as const,
  historyAll: () => [...libraryQueryKeys.all, 'history'] as const,
  history: (query: string, timeZone: string) =>
    [...libraryQueryKeys.historyAll(), query, timeZone] as const,
  updateReport: () => [...libraryQueryKeys.all, 'update-report'] as const,
  releaseEventsAll: () => [...libraryQueryKeys.all, 'release-events'] as const,
  activeReleaseEvents: () => [...libraryQueryKeys.releaseEventsAll(), 'active'] as const,
  unseenReleaseCount: () => [...libraryQueryKeys.releaseEventsAll(), 'unseen-count'] as const,
  offlineSummariesAll: () => [...libraryQueryKeys.all, 'offline-summaries'] as const,
  offlineSummaries: (mangaIds: readonly MangaId[]) =>
    [
      ...libraryQueryKeys.all,
      'offline-summaries',
      [...new Set(mangaIds)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
    ] as const,
  /** Local duplicate detection, outside `all` so a merge refreshes it explicitly. */
  duplicates: (mangaId: MangaId) => ['manga-duplicates', mangaId] as const,
  allDuplicates: () => ['manga-duplicates'] as const,
};
