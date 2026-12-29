export { announceUpdateResult } from './update-labels.js';
export { LibraryPage, type LibraryPageProps } from './components/LibraryPage.js';
export { ActivityPage, type ActivityPageProps } from './components/ActivityPage.js';
export {
  ReadingHistoryPage,
  type ReadingHistoryPageProps,
} from './components/ReadingHistoryPage.js';
export { UpdatesPage, type UpdatesPageProps } from './components/UpdatesPage.js';
export { fetchReadingRecap, type FetchReadingRecapInput } from './fetch-reading-recap.js';
export {
  clearReadingHistoryRange,
  fetchReadingHistory,
  formatReadingHistoryTime,
  groupReadingHistoryByDay,
  READING_HISTORY_PAGE_SIZE,
  removeReadingHistoryEntries,
  restoreRemovedReadingHistory,
  type ClearReadingHistoryInput,
  type DeleteReadingHistoryResult,
  type GroupReadingHistoryOptions,
  type ReadingHistoryDayGroup,
  type ReadingHistoryEntry,
  type ReadingHistoryListItem,
  type ReadingHistoryQuery,
  type ReadingHistoryQueryResult,
} from './reading-history.js';
export { LibraryPaginator, type LibraryPaginatorProps } from './components/LibraryPaginator.js';
export { LibraryToolbar, type LibraryToolbarProps } from './components/LibraryToolbar.js';
export {
  CategoryManagerDialog,
  type CategoryManagerDialogProps,
} from './components/CategoryManagerDialog.js';
export { BulkEditBar, type BulkEditBarProps } from './components/BulkEditBar.js';
export {
  MangaDetailPage,
  type MangaDetailPageProps,
  type MangaDetailRelatedState,
} from './components/MangaDetailPage.js';
export { MangaChapterList, type MangaChapterListProps } from './components/MangaChapterList.js';
export { MangaProviderSwitcher } from './components/MangaProviderSwitcher.js';
export { MangaCustomCoverDialog } from './components/MangaCustomCoverDialog.js';
export {
  MangaDuplicatesSection,
  MangaUnmergeDialog,
  type DuplicateCandidatesState,
  type MangaDuplicatesSectionProps,
  type MangaUnmergeDialogProps,
  type MergeDuplicateInput,
} from './components/MangaIdentityMerge.js';
export { MangaRelatedTitles } from './components/MangaRelatedTitles.js';
export {
  chaptersForMapping,
  chaptersInLanguages,
  readChapterIdsInAnyRelease,
  filterChapters,
  nextUnreadChapter,
  readChapterIds,
  selectChapters,
  sortChapters,
  type ChapterFilter,
  type ChapterSort,
} from './chapter-list.js';
export { chapterRowCounter } from './chapter-rows.js';
export {
  fetchLibraryCardIndex,
  fetchLibraryItemsByIds,
  fetchLibraryItems,
  fetchLibraryPage,
  fetchLibraryShelfCount,
  fetchLibraryTitleMatches,
  fetchLibraryTotal,
  LIBRARY_PAGE_SIZE,
  type LibraryCardIndex,
  type LibraryItemPage,
  type LibraryPageRequest,
} from './fetch-library-page.js';
export { editEntriesOptimistically } from './library-collections.js';
export { chooseAnotherSourceSearch, providerHasAlternateSource } from './source-switch.js';
export { useLibraryList, type LibraryList } from './hooks/use-library-list.js';
export { useChapterVirtualizer } from './hooks/use-chapter-virtualizer.js';
export { useChapterLanguageName } from './components/ChapterLanguagePicker.js';
export { useChapterWindow, type ChapterWindowState } from './hooks/use-chapter-window.js';
export { chapterRowToChapter } from './chapter-collection.js';
export {
  CONTINUE_READING_LIMIT,
  RECENTLY_UPDATED_LIMIT,
  fetchLibraryOverview,
  type FetchLibraryOverviewOptions,
  type LibraryChapterRef,
  type LibraryOverviewData,
  type LibraryOverviewItem,
} from './fetch-library-overview.js';
export {
  fetchMangaDetail,
  fetchNextUnreadChapter,
  countLoadedChapters,
  fetchStartChapter,
} from './fetch-manga-detail.js';
export {
  DUPLICATE_CANDIDATE_LIMIT,
  DUPLICATE_CANDIDATE_THRESHOLD,
  duplicateConfidence,
  findDuplicateCandidates,
  rankDuplicateCandidates,
  scoreDuplicateCandidate,
  type DuplicateCandidate,
  type DuplicateConfidence,
  type RankDuplicateOptions,
} from './duplicate-candidates.js';
export {
  fetchRecentLibrary,
  RECENT_LIBRARY_LIMIT,
  type RecentLibraryItem,
} from './fetch-recent-library.js';
export {
  clearLibraryUpdateReport,
  LIBRARY_UPDATE_REPORT_KEY,
  readLibraryUpdateReport,
  runLibraryUpdateQueue,
  type LibraryUpdateItem,
  type LibraryUpdateItemStatus,
  type LibraryUpdateProvider,
  type LibraryUpdateProviderChapter,
  type LibraryUpdateProviderResolution,
  type LibraryUpdateProviderResolver,
  type LibraryUpdateReport,
  type RunLibraryUpdateOptions,
} from './update-queue.js';
export {
  dismissReleaseEvent,
  fetchActiveReleaseEvents,
  fetchUnseenReleaseCount,
  markReleaseEventsRead,
  type ReleaseEventListItem,
} from './release-events.js';
export {
  formatReleaseEventTime,
  groupReleaseEventsByDay,
  groupUpdateFailures,
  localCivilDateKey,
  selectNextNewEvent,
  type ReleaseDayGroup,
  type ReleaseEventFailureGroup,
} from './updates-grouping.js';
export { filterLibraryItemsByQuery } from './filter-items.js';
export {
  collectLibraryMigrationSelection,
  libraryMigrationSelectionError,
  type LibraryMigrationSelection,
} from './migration-selection.js';
export {
  addMangaToLibrary,
  applyLibraryOrganizationAction,
  markPreviousChaptersRead,
  markTitleChaptersRead,
  removeMangaFromLibrary,
  setChapterRead,
  setMangaFavorite,
} from './library-actions.js';
export {
  optimisticallyAddMangaToLibrary,
  optimisticallyApplyLibraryOrganizationAction,
  optimisticallyRemoveMangaFromLibrary,
  optimisticallyRestoreLibraryEntry,
  optimisticallySetMangaFavorite,
} from './optimistic-library-cache.js';
export { lastRemovedEntry } from './last-removed-entry.js';
export { libraryQueryKeys } from './query-keys.js';
export {
  DEFAULT_LIBRARY_VIEW_STATE,
  cloneLibraryFilter,
  hasLibraryFilters,
  libraryFiltersEqual,
  withLibraryLayout,
} from './view-state.js';
export {
  createSavedLibraryView,
  deleteSavedLibraryView,
  fetchLibrarySavedViews,
  fetchShelfEditorOptions,
  renameSavedLibraryView,
  updateSavedLibraryView,
  type CreateSavedLibraryViewInput,
  type ShelfEditorOptions,
} from './saved-views.js';
export {
  ShelvesSettingsPage,
  type ShelvesSettingsPageProps,
} from './components/ShelvesSettingsPage.js';
export type {
  ChapterLanguageChoice,
  ChapterLanguageOption,
  ChapterWindowProps,
  LibraryItem,
  LibraryOrganizationAction,
  LibraryPageData,
  MangaDetailData,
} from './types.js';
