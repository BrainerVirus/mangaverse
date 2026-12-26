import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { formatters } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Activity,
  CheckSquare,
  History,
  Compass,
  Funnel,
  MoreHorizontal,
  RefreshCw,
  Search,
} from 'lucide-react';
import { ActionMenu, Button, PageContainer, PageHeader, useStateReducer } from '@app/design-system';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { useSkeletonReveal } from '@app/design-system/motion';
import {
  type ChapterId,
  type LibraryEntry,
  type LibraryEntryId,
  type LibraryFilter,
  type LibraryLayoutMode,
  type LibrarySavedView,
  type LibraryViewId,
  type LibraryViewState,
  type MangaId,
  type MangaIdentity,
  type ProviderId,
} from '@app/shared';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import type { LibraryUpdateItem } from '../update-queue.js';
import type { LibraryItem, LibraryPageData, LibraryOrganizationAction } from '../types.js';
import { hasNewChapter, type LibraryOverviewData } from '../fetch-library-overview.js';
import {
  collectLibraryMigrationSelection,
  libraryMigrationSelectionError,
  type LibraryMigrationOverflow,
  type LibraryMigrationSelection,
} from '../migration-selection.js';
import { countActiveFilters, hasLibraryFilters } from '../view-state.js';
import { BulkEditBar } from './BulkEditBar.js';
import { LIBRARY_TOP, LibraryLoadingRegion } from './LibraryLoadingRegion.js';
import { LibraryPaginator } from './LibraryPaginator.js';
import { LibraryToolbar, type LibraryChrome } from './LibraryToolbar.js';
import {
  PullIndicator,
  SheetUpdateActions,
  UpdateCheckButton,
  UpdateReviewSheet,
} from './LibraryUpdates.js';
import { useMinWidth } from '../hooks/use-min-width.js';
import { usePullToRefresh } from '../hooks/use-pull-to-refresh.js';
import {
  NewChaptersShelf,
  ReadingShelf,
  SimilarShelf,
  type UpdateDigestProps,
  type LibraryUpdatesControl,
} from './LibrarySections.js';
import { VirtualLibraryGrid } from './VirtualLibraryGrid.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';

const NOOP_ORGANIZE = async (): Promise<void> => {};
const EMPTY_SAVED_VIEWS: readonly LibrarySavedView[] = [];
const NO_SIMILAR: readonly MangaIdentity[] = [];
const NOOP = (): void => {};

/** Validates the batch, then hands it off; a rejected batch reports instead of navigating. */
function handOffMigrationSelection(input: {
  readonly items: readonly LibraryItem[];
  readonly entryIds: readonly LibraryEntryId[];
  readonly limit: number | undefined;
  readonly onError: (error: LibraryMigrationOverflow | null) => void;
  readonly onMigrate: (selection: LibraryMigrationSelection) => void;
}): void {
  const handoff = collectLibraryMigrationSelection(input.items, input.entryIds);
  const error = libraryMigrationSelectionError(handoff, input.limit);
  input.onError(error);
  if (error === null) input.onMigrate(handoff);
}

export interface LibraryPageProps {
  data: LibraryPageData | undefined;
  isLoading: boolean;
  isError: boolean;
  viewState: LibraryViewState;
  onViewStateChange: (next: LibraryViewState) => void;
  onOpenManga: (mangaId: MangaId) => void;
  /** Opens Library → Updates, the durable release inbox. */
  onOpenUpdates?: () => void;
  /** Opens Library → Activity, the local-only reading recap. */
  onOpenActivity?: () => void;
  /** Opens Library → History, the chronological reading history. */
  onOpenHistory?: () => void;
  /** Card overflow actions; omitted leaves them inert. */
  onCardAction?: (manga: MangaIdentity, action: string, entry?: LibraryEntry) => void;
  /** Retained for host wiring; the first-run empty library's outward paths are Discover and restore. */
  onBrowse?: () => void;
  /** First-run empty library: Go to Discover leads outward, beside Restore a backup. */
  onGoDiscover?: () => void;
  onRestoreBackup?: () => void;
  onRetry?: () => void;
  onOrganize?: (action: LibraryOrganizationAction) => Promise<void>;
  /** Hands the selection to the migration flow; grouped by reading provider. */
  onMigrate?: (selection: LibraryMigrationSelection) => void;
  /** Maximum titles one migration hand-off can carry; the app supplies it. */
  migrationBatchLimit?: number;
  /** Registered provider names keyed by provider id, so cards show the manifest name. */
  sourceLabels?: Readonly<Record<string, string>>;
  /** Asks for the next page of the view; the grid keeps the rows already on screen. */
  onLoadMore?: () => Promise<void>;
  /** Continue reading (or titles to start) and new chapters, already filtered like the grid. */
  overview?: LibraryOverviewData;
  /** Per-title offline availability for cards and shelves, from one bulk query. */
  offlineByManga?: ReadonlyMap<MangaId, OfflineSummary> | undefined;
  /**
   * The first load of what sits above the grid (shelves, saved views, last report) still runs. The grid waits for it, so the shelves never
   * appear above rows that are already on screen and push them down.
   */
  isOverviewLoading?: boolean;
  onOpenChapter?: (chapterId: ChapterId) => void;
  /** Opens a title's first unread chapter, from the shelf of titles to start. */
  onStartReading?: ((mangaId: MangaId) => void) | undefined;
  /** Titles to try next; asked for and shown while the library has just one. */
  similar?: readonly MangaIdentity[] | undefined;
  /** Opens the Discover section they come from. */
  onSeeAllSimilar?: (() => void) | undefined;
  updates?: LibraryUpdatesControl;
  /** Hands a failing digest title to the migration flow with its source preselected. */
  onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  /** Whether another installed, enabled provider can receive a failing title. */
  canChooseAnotherSource?: ((providerId: ProviderId | undefined) => boolean) | undefined;
  /** Opens Extensions to install or enable another provider. */
  onManageProviders?: (() => void) | undefined;
  /** Saved local-only library shelves shown as chips in the category row. */
  savedViews?: readonly LibrarySavedView[];
  /** The active live shelf id and its chip/clear handlers. */
  activeShelfId?: LibraryViewId | undefined;
  onSelectShelf?: (view: LibrarySavedView) => void;
  onClearShelf?: () => void;
  onCreateSavedView?: (input: {
    readonly name: string;
    readonly filter: LibraryFilter;
  }) => Promise<void>;
  onRenameSavedView?: (id: LibraryViewId, name: string) => Promise<void>;
  onDeleteSavedView?: (id: LibraryViewId) => Promise<void>;
  /** Quick Look pane/host supplied by the route; omitted means no preview pane. */
  quickLookHost?: ReactNode;
}

/**
 * A library of one title needs no second copy of it under the shelf that offers it. Someone who
 * picked the list or compact layout asked for the managing row, so it stays.
 */
function isSolo(input: {
  readonly itemCount: number;
  readonly filtersActive: boolean;
  readonly selectionMode: boolean;
  readonly layout: LibraryViewState['layout'];
  readonly overview: LibraryOverviewData | undefined;
}): boolean {
  const { itemCount, filtersActive, selectionMode, layout, overview } = input;
  return (
    itemCount === 1 &&
    !filtersActive &&
    !selectionMode &&
    layout === 'grid' &&
    overview !== undefined &&
    overview.continueReading.length + (overview.startReading?.length ?? 0) > 0
  );
}

/** Selecting titles, Library → Updates, History and Activity, at the end of the filter sheet. */
function SheetPageActions({
  updateActions,
  showSelect,
  onOpenUpdates,
  onOpenHistory,
  onOpenActivity,
  onToggleSelection,
}: {
  readonly updateActions: ReactNode;
  readonly showSelect: boolean;
  readonly onOpenUpdates: (() => void) | undefined;
  readonly onOpenHistory: (() => void) | undefined;
  readonly onOpenActivity: (() => void) | undefined;
  readonly onToggleSelection: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="mt-auto flex flex-col gap-2 border-t border-border pt-4">
      {updateActions}
      <div className="flex flex-wrap gap-2">
        {showSelect ? (
          <Button type="button" variant="ghost" size="sm" onClick={onToggleSelection}>
            <CheckSquare aria-hidden />
            {t({ id: 'library.selectTitles', message: 'Select titles' })}
          </Button>
        ) : null}
        {onOpenUpdates === undefined ? null : (
          <Button type="button" variant="ghost" size="sm" onClick={onOpenUpdates}>
            <RefreshCw aria-hidden />
            {t({ id: 'library.updates.title', message: 'Updates' })}
          </Button>
        )}
        {onOpenHistory === undefined ? null : (
          <Button type="button" variant="ghost" size="sm" onClick={onOpenHistory}>
            <History aria-hidden />
            {t({ id: 'library.history', message: 'History' })}
          </Button>
        )}
        {onOpenActivity === undefined ? null : (
          <Button type="button" variant="ghost" size="sm" onClick={onOpenActivity}>
            <Activity aria-hidden />
            {t({ id: 'library.activity', message: 'Activity' })}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Library → Updates, History and Activity while there is no filter sheet to hold them. */
function EmptyLibraryMenu({
  onOpenUpdates,
  onOpenHistory,
  onOpenActivity,
}: {
  readonly onOpenUpdates: (() => void) | undefined;
  readonly onOpenHistory: (() => void) | undefined;
  readonly onOpenActivity: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const label = t({ id: 'library.moreActions', message: 'More library actions' });
  const items = [
    ...(onOpenUpdates === undefined
      ? []
      : [
          {
            value: 'updates',
            label: t({ id: 'library.updates.title', message: 'Updates' }),
            icon: <RefreshCw aria-hidden className="size-4" />,
          },
        ]),
    ...(onOpenHistory === undefined
      ? []
      : [
          {
            value: 'history',
            label: t({ id: 'library.history', message: 'History' }),
            icon: <History aria-hidden className="size-4" />,
          },
        ]),
    ...(onOpenActivity === undefined
      ? []
      : [
          {
            value: 'activity',
            label: t({ id: 'library.activity', message: 'Activity' }),
            icon: <Activity aria-hidden className="size-4" />,
          },
        ]),
  ];
  if (items.length === 0) return null;
  return (
    // As wide as the icons that hold this place while the library is still loading.
    <div className="flex w-24 justify-end tablet:w-37">
      <ActionMenu
        items={items}
        label={label}
        align="end"
        onAction={(value) => {
          if (value === 'updates') onOpenUpdates?.();
          else if (value === 'history') onOpenHistory?.();
          else onOpenActivity?.();
        }}
        trigger={
          <Button
            type="button"
            variant="ghost"
            size="title"
            aria-label={label}
            className="shrink-0"
          >
            <MoreHorizontal aria-hidden />
          </Button>
        }
      />
    </div>
  );
}

/** Search and Filters as icons on the title's line, after the check where there is room for it. */
function TitleActions({
  chrome,
  activeFilterCount,
  onToggleSearch,
  checkButton,
}: {
  readonly checkButton: ReactNode;
  readonly chrome: LibraryChrome;
  readonly activeFilterCount: number;
  readonly onToggleSearch: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      {checkButton}
      <Button
        type="button"
        variant="ghost"
        size="title"
        aria-label={t({ id: 'library.searchLabel', message: 'Search library' })}
        aria-expanded={chrome.searchOpen}
        onClick={onToggleSearch}
      >
        <Search aria-hidden />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="title"
        className="relative"
        aria-label={
          activeFilterCount > 0
            ? `${t({ id: 'library.filters', message: 'Filters' })}, ${t({
                id: 'library.activeFilters',
                comment: 'Accessible name of the active filter count badge.',
                message: `${activeFilterCount} active`,
              })}`
            : t({ id: 'library.filters', message: 'Filters' })
        }
        aria-haspopup="dialog"
        onClick={() => chrome.onFiltersOpenChange(true)}
      >
        <Funnel aria-hidden />
        {activeFilterCount > 0 ? (
          <span aria-hidden className="absolute end-2 top-2 size-2 rounded-badge bg-primary" />
        ) : null}
      </Button>
    </>
  );
}

interface ChromeState {
  readonly searchOpen: boolean;
  readonly filtersOpen: boolean;
  readonly rowsReady: boolean;
}

/** The search row and the filter sheet, both opened from the title's line. */
function useLibraryChrome(
  filter: LibraryFilter,
  regionLoading: boolean,
  onFilterChange: (filter: LibraryFilter) => void,
) {
  const { query, ...withoutQuery } = filter;
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [state, patch] = useStateReducer(
    (current: ChromeState, next: Partial<ChromeState>) => ({ ...current, ...next }),
    { searchOpen: query !== undefined, filtersOpen: false, rowsReady: false },
  );
  if (!state.rowsReady && !regionLoading) patch({ rowsReady: true });
  const chrome: LibraryChrome = {
    // A query set elsewhere is never hidden: it is why titles are missing.
    searchOpen: state.searchOpen || query !== undefined,
    searchRef,
    filtersOpen: state.filtersOpen,
    onFiltersOpenChange: (open) => patch({ filtersOpen: open }),
    rowsReady: state.rowsReady || !regionLoading,
  };
  return {
    chrome,
    /** Opens the search row ready to type, or closes it and shows every title again. */
    toggleSearch: () => {
      const open = !chrome.searchOpen;
      // iOS only raises the keyboard when focus lands inside the tap itself.
      flushSync(() => patch({ searchOpen: open }));
      if (open) searchRef.current?.focus();
      else if (query !== undefined) onFilterChange(withoutQuery);
    },
  };
}

function collectProviders(items: readonly LibraryItem[]): ProviderId[] {
  const providers = new Set<ProviderId>();
  for (const item of items) {
    for (const mapping of item.manga.providerMappings) providers.add(mapping.providerId);
  }
  return [...providers].sort((a, b) => formatters().collator.compare(a, b));
}

/** One swap from placeholders to content: the rows wait for the shelves' first load too. */
function isRegionLoading(input: {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly isOverviewLoading: boolean;
  readonly itemCount: number;
}): boolean {
  return input.isLoading || (input.isOverviewLoading && input.itemCount > 0 && !input.isError);
}

function libraryViewOf(data: LibraryPageData | undefined) {
  const items = data?.items ?? [];
  return {
    items,
    // Counts describe the filtered view, not the loaded page.
    itemCount: data?.total ?? items.length,
    categories: data?.categories ?? [],
    providers: data?.providers
      ? [...data.providers].sort(formatters().collator.compare)
      : collectProviders(items),
  };
}

function useLibrarySelection(items: readonly LibraryItem[]) {
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<LibraryEntryId>>(
    () => new Set<LibraryEntryId>(),
  );

  const toggleSelected = useCallback((entryId: LibraryEntryId) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  const selectedEntryIds = items
    .map((item) => item.entry.id)
    .filter((entryId) => selectedIds.has(entryId));
  const allVisibleSelected = items.length > 0 && selectedEntryIds.length === items.length;

  const selectAllVisible = () =>
    setSelectedIds(allVisibleSelected ? new Set() : new Set(items.map((item) => item.entry.id)));

  const toggleSelectionMode = useCallback(() => {
    setSelectionMode((current) => !current);
    setSelectedIds(new Set());
  }, []);

  /** Shift+Click on a card: enter selection mode with that card already selected. */
  const enterSelectionMode = useCallback((entryId: LibraryEntryId) => {
    useQuickLookStore.getState().close();
    setSelectionMode(true);
    setSelectedIds(new Set([entryId]));
  }, []);

  return {
    selectionMode,
    selectedIds,
    selectedEntryIds,
    allVisibleSelected,
    toggleSelected,
    clearSelection,
    selectAllVisible,
    toggleSelectionMode,
    enterSelectionMode,
  };
}

interface LibraryStatusProps {
  /** The rows are still on their way: the placeholder region stands in for them. */
  isLoading: boolean;
  layout: LibraryLayoutMode;
  isError: boolean;
  itemCount: number;
  filtersActive: boolean;
  manualFiltersActive: boolean;
  activeShelfName: string | undefined;
  onGoDiscover?: (() => void) | undefined;
  onRestoreBackup?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onClearFilters: () => void;
  onClearShelf?: (() => void) | undefined;
}

function LibraryStatus({
  isLoading,
  layout,
  isError,
  itemCount,
  filtersActive,
  manualFiltersActive,
  activeShelfName,
  onGoDiscover,
  onRestoreBackup,
  onRetry,
  onClearFilters,
  onClearShelf,
}: LibraryStatusProps) {
  const { t } = useLingui();
  // An empty-library message before the rows have loaded would be premature.
  if (isLoading) return <LibraryLoadingRegion layout={layout} />;
  if (isError) {
    return (
      <ErrorState
        title={t({ id: 'library.loadError', message: 'Could not load library' })}
        message={t({
          id: 'library.localLoadError',
          message: 'Local data failed to load. Try again in a moment.',
        })}
        {...(onRetry === undefined ? {} : { onRetry })}
      />
    );
  }
  if (itemCount > 0) return null;
  if (activeShelfName !== undefined && !manualFiltersActive) {
    return (
      <EmptyState
        type="no-results"
        title={t({
          id: 'library.shelves.emptyTitle',
          comment: 'Smart shelf name between curly quotes.',
          message: `No titles match “${activeShelfName}”`,
        })}
        description={t({
          id: 'library.shelves.emptyDescription',
          message: 'Titles join this shelf automatically when they match its rules.',
        })}
        {...(onClearShelf === undefined
          ? {}
          : {
              action: {
                label: t({ id: 'library.shelves.clear', message: 'Clear shelf' }),
                onClick: onClearShelf,
              },
            })}
      />
    );
  }
  if (filtersActive) {
    return (
      <EmptyState
        type="no-results"
        action={{
          label: t({ id: 'library.clearFilters', message: 'Clear filters' }),
          onClick: onClearFilters,
        }}
      />
    );
  }
  return (
    <EmptyState
      type="no-library"
      {...(onGoDiscover === undefined
        ? {}
        : {
            action: {
              label: t({ id: 'status.notFound.discover', message: 'Go to Discover' }),
              icon: <Compass aria-hidden="true" />,
              onClick: onGoDiscover,
            },
          })}
      {...(onRestoreBackup === undefined
        ? {}
        : {
            secondaryAction: {
              label: t({ id: 'status.empty.restore', message: 'Restore a backup' }),
              onClick: onRestoreBackup,
            },
          })}
    />
  );
}

/** The digest's links to a title's newest chapter, for whichever shelf the title is on. */
function useDigestChapters(
  overview: LibraryOverviewData | undefined,
): NonNullable<UpdateDigestProps['digestChapters']> {
  return useMemo(() => {
    const chapters = new Map<
      LibraryEntryId,
      { readonly chapterId: ChapterId; readonly chapterTitle: string }
    >();
    if (overview === undefined) return chapters;
    const { continueReading, startReading = [], recentlyUpdated } = overview;
    for (const item of [...continueReading, ...startReading, ...recentlyUpdated]) {
      if (item.latestChapter !== undefined && hasNewChapter(item)) {
        chapters.set(item.item.entry.id, {
          chapterId: item.latestChapter.id,
          chapterTitle: item.latestChapter.title,
        });
      }
    }
    return chapters;
  }, [overview]);
}

/** Everything the update row and its digest need. */
function useDigest({
  updates,
  overview,
  sourceLabels,
  onOpenManga,
  onOpenChapter,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: Pick<LibraryPageProps, 'onOpenManga'> & {
  readonly [
    K in
      | 'updates'
      | 'overview'
      | 'sourceLabels'
      | 'onOpenChapter'
      | 'onChooseAnotherSource'
      | 'canChooseAnotherSource'
      | 'onManageProviders'
  ]: LibraryPageProps[K] | undefined;
}): UpdateDigestProps | undefined {
  const digestChapters = useDigestChapters(overview);
  if (updates === undefined) return undefined;
  return {
    updates,
    onOpenManga,
    digestChapters,
    ...(sourceLabels === undefined ? {} : { providerLabels: sourceLabels }),
    ...(onOpenChapter === undefined ? {} : { onOpenChapter }),
    onChooseAnotherSource,
    canChooseAnotherSource,
    onManageProviders,
  };
}

/**
 * Filter changes start a new result set; carrying ids from the old one would
 * let a bulk action touch titles the user can no longer see.
 */
function useFilterChangeHandlers(
  viewState: LibraryViewState,
  onViewStateChange: (next: LibraryViewState) => void,
  clearSelection: () => void,
) {
  const handleViewStateChange = useCallback(
    (next: LibraryViewState) => {
      if (next.filter !== viewState.filter) clearSelection();
      onViewStateChange(next);
    },
    [clearSelection, onViewStateChange, viewState.filter],
  );
  const handleFilterChange = useCallback(
    (filter: LibraryFilter) => handleViewStateChange({ ...viewState, filter }),
    [handleViewStateChange, viewState],
  );
  return { handleViewStateChange, handleFilterChange };
}

/**
 * Escape leaves selection mode from anywhere: the "Select titles" trigger is
 * replaced by the bulk bar, so focus falls back to <body> and a section-level
 * handler would never see the key. A dialog opened from the bar owns its own
 * Escape, so an event inside one is skipped.
 */
function useEscapeExitSelectionMode(enabled: boolean, onExit: () => void): void {
  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-window-keydown: Escape is a window-level dismissal; the page subtree is not the focus owner once the trigger unmounts.
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"],[role="alertdialog"]') !== null
      ) {
        return;
      }
      onExit();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, onExit]);
}

interface LibraryToolbarRegionProps {
  readonly isLoading: boolean;
  readonly itemCount: number;
  readonly filtersActive: boolean;
  readonly viewState: LibraryViewState;
  readonly categories: LibraryPageData['categories'];
  readonly providers: readonly ProviderId[];
  readonly onViewStateChange: (next: LibraryViewState) => void;
  readonly onFilterChange: (filter: LibraryFilter) => void;
  readonly onOrganize?: ((action: LibraryOrganizationAction) => Promise<void>) | undefined;
  readonly sourceLabels?: Readonly<Record<string, string>> | undefined;
  readonly savedViews: readonly LibrarySavedView[];
  readonly activeShelfId: LibraryViewId | undefined;
  readonly onSelectShelf: ((view: LibrarySavedView) => void) | undefined;
  readonly onClearShelf: (() => void) | undefined;
  readonly onCreateSavedView:
    | ((input: { readonly name: string; readonly filter: LibraryFilter }) => Promise<void>)
    | undefined;
  readonly onRenameSavedView: ((id: LibraryViewId, name: string) => Promise<void>) | undefined;
  readonly onDeleteSavedView: ((id: LibraryViewId) => Promise<void>) | undefined;
  readonly chrome: LibraryChrome;
  readonly pageActions: ReactNode;
}

/** Search, filters and update checks have nothing to act on in an empty, unfiltered library. */
function hasLibraryControls(input: {
  readonly isLoading: boolean;
  readonly itemCount: number;
  readonly filtersActive: boolean;
}): boolean {
  return input.isLoading || input.itemCount > 0 || input.filtersActive;
}

/**
 * Search and filters stay out of an empty, unfiltered library's way. Loading keeps them
 * mounted so a sort or filter change never unmounts an open sheet.
 */
function LibraryToolbarRegion({
  isLoading,
  itemCount,
  filtersActive,
  viewState,
  categories,
  providers,
  onViewStateChange,
  onFilterChange,
  onOrganize,
  sourceLabels,
  savedViews,
  activeShelfId,
  onSelectShelf,
  onClearShelf,
  onCreateSavedView,
  onRenameSavedView,
  onDeleteSavedView,
  chrome,
  pageActions,
}: LibraryToolbarRegionProps) {
  if (!hasLibraryControls({ isLoading, itemCount, filtersActive })) return null;
  return (
    <LibraryToolbar
      viewState={viewState}
      categories={categories}
      providers={providers}
      onViewStateChange={onViewStateChange}
      onFilterChange={onFilterChange}
      {...(onOrganize === undefined ? {} : { onOrganize })}
      {...(sourceLabels === undefined ? {} : { providerLabels: sourceLabels })}
      savedViews={savedViews}
      activeShelfId={activeShelfId}
      {...(onSelectShelf === undefined ? {} : { onSelectShelf })}
      {...(onClearShelf === undefined ? {} : { onClearShelf })}
      {...(onCreateSavedView === undefined ? {} : { onCreateSavedView })}
      {...(onRenameSavedView === undefined ? {} : { onRenameSavedView })}
      {...(onDeleteSavedView === undefined ? {} : { onDeleteSavedView })}
      chrome={chrome}
      pageActions={pageActions}
    />
  );
}

type LibrarySelection = ReturnType<typeof useLibrarySelection>;

interface LibraryCollectionProps {
  readonly items: readonly LibraryItem[];
  readonly itemCount: number;
  readonly regionLoading: boolean;
  readonly isError: boolean;
  readonly layout: LibraryViewState['layout'];
  readonly overview: LibraryOverviewData | undefined;
  readonly offlineByManga: ReadonlyMap<MangaId, OfflineSummary> | undefined;
  /** One saved title and it is already in the first shelf: no Saved grid, but titles like it. */
  readonly solo: boolean;
  readonly similar: readonly MangaIdentity[];
  readonly onSeeAllSimilar: () => void;
  readonly selection: LibrarySelection;
  readonly categories: LibraryPageData['categories'];
  readonly migrationError: LibraryMigrationOverflow | null;
  readonly revealRef: RefObject<HTMLDivElement | null>;
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onOpenChapter?: ((chapterId: ChapterId) => void) | undefined;
  readonly onCardAction?:
    | ((manga: MangaIdentity, action: string, entry?: LibraryEntry) => void)
    | undefined;
  readonly onOrganize: ((action: LibraryOrganizationAction) => Promise<void>) | undefined;
  readonly onToggleSelectionMode: () => void;
  readonly onClearSelection: () => void;
  readonly onMigrateSelected: () => void;
  readonly onLoadMore?: (() => Promise<void>) | undefined;
  readonly onStartReading: (mangaId: MangaId) => void;
  readonly sourceLabels?: Readonly<Record<string, string>> | undefined;
}

/** What sits above the saved titles, in its one order; each part renders only with something in it. */
function LibraryShelves({
  overview,
  solo,
  onOpenManga,
  onOpenChapter,
  onStartReading,
  onCardAction,
}: Pick<
  LibraryCollectionProps,
  'overview' | 'solo' | 'onOpenManga' | 'onOpenChapter' | 'onStartReading' | 'onCardAction'
>) {
  if (overview === undefined) return null;
  const reads = (overview.continueReading[0] ?? overview.startReading?.[0]) !== undefined;
  if (!reads && overview.recentlyUpdated.length === 0) return null;
  const reading = (
    <ReadingShelf
      overview={overview}
      onOpenManga={onOpenManga}
      onCardAction={onCardAction}
      onResume={(chapterId) => onOpenChapter?.(chapterId)}
      onStart={onStartReading}
    />
  );
  return (
    <div className="@container">
      <div className={LIBRARY_TOP}>
        {/* The only title's card stands for it in the grid's place. */}
        {solo ? <div data-library-card>{reading}</div> : reading}
        <NewChaptersShelf
          items={overview.recentlyUpdated}
          onOpenManga={onOpenManga}
          onCardAction={onCardAction}
        />
      </div>
    </div>
  );
}

/** Every saved title, last: selection, the grid and its pages. */
function SavedTitles({
  items,
  itemCount,
  layout,
  offlineByManga,
  selection,
  categories,
  migrationError,
  onOpenManga,
  onCardAction,
  onOrganize,
  onToggleSelectionMode,
  onClearSelection,
  onMigrateSelected,
  onLoadMore,
  sourceLabels,
}: Pick<
  LibraryCollectionProps,
  | 'items'
  | 'itemCount'
  | 'layout'
  | 'offlineByManga'
  | 'selection'
  | 'categories'
  | 'migrationError'
  | 'onOpenManga'
  | 'onOrganize'
  | 'onToggleSelectionMode'
  | 'onClearSelection'
  | 'onMigrateSelected'
> & {
  readonly onCardAction: LibraryCollectionProps['onCardAction'];
  readonly onLoadMore: LibraryCollectionProps['onLoadMore'];
  readonly sourceLabels: LibraryCollectionProps['sourceLabels'];
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-3">
      <h2 className="type-heading">
        {t({
          id: 'library.allSaved',
          comment: 'Library shelf heading: every title the reader saved.',
          message: 'All saved',
        })}
      </h2>
      <BulkEditBar
        selectionMode={selection.selectionMode}
        selectedEntryIds={selection.selectedEntryIds}
        visibleCount={itemCount}
        loadedCount={items.length}
        allVisibleSelected={selection.allVisibleSelected}
        categories={categories}
        onToggleSelectionMode={onToggleSelectionMode}
        onSelectAllLoaded={selection.selectAllVisible}
        onClearSelection={onClearSelection}
        onOrganize={onOrganize ?? NOOP_ORGANIZE}
        onMigrateSelected={onMigrateSelected}
      />
      {migrationError !== null ? (
        <p role="alert" className="text-sm break-words text-destructive">
          {t({
            id: 'library.migrationLimit',
            message: plural(migrationError.limit, {
              one: 'Select at most # title per migration batch;',
              other: 'Select at most # titles per migration batch;',
            }),
          })}{' '}
          {t({
            id: 'library.migrationSelected',
            comment: 'Follows the batch-limit sentence; selected count first.',
            message: `${migrationError.selected} are selected. Narrow the selection and try again.`,
          })}
        </p>
      ) : null}
      <VirtualLibraryGrid
        items={items}
        layout={layout}
        onOpenManga={onOpenManga}
        onCardAction={onCardAction}
        selectionMode={selection.selectionMode}
        selectedIds={selection.selectedIds}
        onToggleSelected={selection.toggleSelected}
        onEnterSelectionMode={selection.enterSelectionMode}
        {...(sourceLabels === undefined ? {} : { sourceLabels })}
        {...(offlineByManga === undefined ? {} : { offlineByManga })}
      />
      <LibraryPaginator
        loaded={items.length}
        total={itemCount}
        {...(onLoadMore === undefined ? {} : { onLoadMore })}
      />
    </div>
  );
}

/** The settled collection: overview shelves, bulk bar and the virtual grid. */
function LibraryCollection({
  items,
  itemCount,
  regionLoading,
  isError,
  layout,
  overview,
  offlineByManga,
  solo,
  similar,
  onSeeAllSimilar,
  selection,
  categories,
  migrationError,
  revealRef,
  onOpenManga,
  onOpenChapter,
  onCardAction,
  onOrganize,
  onToggleSelectionMode,
  onClearSelection,
  onMigrateSelected,
  onLoadMore,
  onStartReading,
  sourceLabels,
}: LibraryCollectionProps) {
  if (itemCount === 0 || regionLoading || isError) return null;
  const similarShelf =
    itemCount !== 1 || selection.selectionMode ? null : (
      <SimilarShelf
        items={similar}
        onOpenManga={onOpenManga}
        onCardAction={onCardAction}
        onSeeAll={onSeeAllSimilar}
      />
    );
  return (
    <div
      ref={revealRef}
      className={selection.selectionMode ? 'flex flex-col gap-6 pb-24' : 'flex flex-col gap-6'}
    >
      <LibraryShelves
        overview={overview}
        solo={solo}
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
        onStartReading={onStartReading}
        onCardAction={selection.selectionMode ? undefined : onCardAction}
      />
      {solo ? (
        similarShelf
      ) : (
        <SavedTitles
          items={items}
          itemCount={itemCount}
          layout={layout}
          offlineByManga={offlineByManga}
          selection={selection}
          categories={categories}
          migrationError={migrationError}
          onOpenManga={onOpenManga}
          onCardAction={onCardAction}
          onOrganize={onOrganize}
          onToggleSelectionMode={onToggleSelectionMode}
          onClearSelection={onClearSelection}
          onMigrateSelected={onMigrateSelected}
          onLoadMore={onLoadMore}
          sourceLabels={sourceLabels}
        />
      )}
      {solo ? null : similarShelf}
    </div>
  );
}

/** The title with Search and Filters at the end of its line. */
function LibraryPageHeading({
  chrome,
  hasControls,
  activeFilterCount,
  onToggleSearch,
  onOpenUpdates,
  onOpenHistory,
  onOpenActivity,
  checkButton,
}: {
  readonly checkButton: ReactNode;
  readonly chrome: LibraryChrome;
  readonly hasControls: boolean;
  readonly activeFilterCount: number;
  readonly onToggleSearch: () => void;
  readonly onOpenUpdates: (() => void) | undefined;
  readonly onOpenHistory: (() => void) | undefined;
  readonly onOpenActivity: (() => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <PageHeader
      title={t({ id: 'library.title', message: 'Library' })}
      titleActions={
        hasControls ? (
          <TitleActions
            chrome={chrome}
            activeFilterCount={activeFilterCount}
            onToggleSearch={onToggleSearch}
            checkButton={checkButton}
          />
        ) : (
          <EmptyLibraryMenu
            onOpenUpdates={onOpenUpdates}
            onOpenHistory={onOpenHistory}
            onOpenActivity={onOpenActivity}
          />
        )
      }
    />
  );
}

/** Checking for updates: a pull on a phone, an icon on wider screens, and the review of either. */
function useLibraryRefresh({
  digest,
  chrome,
  enabled,
  selecting,
  contentRef,
}: {
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly digest: UpdateDigestProps | undefined;
  readonly chrome: LibraryChrome;
  readonly enabled: boolean;
  readonly selecting: boolean;
}) {
  const phone = useMinWidth('(width < 37.5rem)');
  const [reviewOpen, setReviewOpen] = useStateReducer(
    (_open: boolean, next: boolean) => next,
    false,
  );
  const updates = digest?.updates;
  const running = updates?.status === 'running';
  const indicatorRef = useRef<HTMLDivElement | null>(null);
  usePullToRefresh({
    contentRef,
    indicatorRef,
    active: phone && digest !== undefined,
    enabled: enabled && !running && !selecting,
    refreshing: running && !selecting,
    onRefresh: () => updates?.onCheck(),
  });
  if (digest === undefined || updates === undefined) {
    return { checkButton: null, sheetActions: null, indicator: null, review: null };
  }
  const openReview = () => {
    chrome.onFiltersOpenChange(false);
    setReviewOpen(true);
  };
  const fromSheet: LibraryUpdatesControl = {
    ...updates,
    onCheck: () => {
      chrome.onFiltersOpenChange(false);
      updates.onCheck();
    },
  };
  return {
    checkButton: <UpdateCheckButton updates={updates} disabled={!enabled} onReview={openReview} />,
    sheetActions: (
      <SheetUpdateActions updates={fromSheet} disabled={!enabled} onReview={openReview} />
    ),
    indicator: phone ? <PullIndicator updates={updates} indicatorRef={indicatorRef} /> : null,
    review: <UpdateReviewSheet digest={digest} open={reviewOpen} onOpenChange={setReviewOpen} />,
  };
}

export function LibraryPage(props: LibraryPageProps) {
  return (
    <LocaleScope>
      <LocalizedLibraryPage {...props} />
    </LocaleScope>
  );
}

function LocalizedLibraryPage({
  data,
  isLoading,
  isError,
  viewState,
  onViewStateChange,
  onOpenManga,
  onOpenUpdates,
  onOpenHistory,
  onOpenActivity,
  onCardAction,
  onGoDiscover,
  onRestoreBackup,
  onRetry,
  onOrganize,
  onMigrate = NOOP,
  migrationBatchLimit,
  onLoadMore,
  sourceLabels,
  overview,
  offlineByManga,
  isOverviewLoading = false,
  onOpenChapter,
  onStartReading,
  similar = NO_SIMILAR,
  onSeeAllSimilar = NOOP,
  updates,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
  savedViews = EMPTY_SAVED_VIEWS,
  activeShelfId,
  onSelectShelf,
  onClearShelf,
  onCreateSavedView,
  onRenameSavedView,
  onDeleteSavedView,
  quickLookHost,
}: LibraryPageProps) {
  const { t } = useLingui();
  const { items, itemCount, categories, providers } = libraryViewOf(data);
  const regionLoading = isRegionLoading({ isLoading, isError, isOverviewLoading, itemCount });
  // The collection settles in where its skeleton stood (m11); the header never moves.
  const revealRef = useSkeletonReveal(regionLoading);
  const manualFiltersActive = hasLibraryFilters(viewState.filter);
  const activeShelf = savedViews.find((view) => view.id === activeShelfId);
  const filtersActive = manualFiltersActive || activeShelf !== undefined;
  const selection = useLibrarySelection(items);
  const [migrationError, setMigrationError] = useState<LibraryMigrationOverflow | null>(null);
  const { clearSelection: clearSelectedIds } = selection;
  const clearSelection = useCallback(() => {
    clearSelectedIds();
    setMigrationError(null);
  }, [clearSelectedIds, setMigrationError]);
  const toggleSelectionMode = () => {
    if (!selection.selectionMode) useQuickLookStore.getState().close();
    setMigrationError(null);
    selection.toggleSelectionMode();
  };
  const migrateSelected = () =>
    handOffMigrationSelection({
      items,
      entryIds: selection.selectedEntryIds,
      limit: migrationBatchLimit,
      onError: setMigrationError,
      onMigrate,
    });

  const { handleViewStateChange, handleFilterChange } = useFilterChangeHandlers(
    viewState,
    onViewStateChange,
    clearSelection,
  );

  const { chrome, toggleSearch } = useLibraryChrome(
    viewState.filter,
    regionLoading,
    handleFilterChange,
  );
  const digest = useDigest({
    updates,
    overview,
    sourceLabels,
    onOpenManga,
    onOpenChapter,
    onChooseAnotherSource,
    canChooseAnotherSource,
    onManageProviders,
  });
  const solo = isSolo({
    itemCount,
    filtersActive,
    selectionMode: selection.selectionMode,
    layout: viewState.layout,
    overview,
  });
  const hasControls = hasLibraryControls({ isLoading, itemCount, filtersActive });

  const contentRef = useRef<HTMLDivElement | null>(null);
  const refresh = useLibraryRefresh({
    contentRef,
    digest,
    chrome,
    enabled: hasControls && !isLoading,
    selecting: selection.selectionMode,
  });

  useEscapeExitSelectionMode(selection.selectionMode, () => {
    setMigrationError(null);
    selection.toggleSelectionMode();
  });

  return (
    <PageContainer>
      <div ref={contentRef} className="relative flex items-start gap-6">
        {refresh.indicator}
        <section
          aria-label={t({ id: 'library.title', message: 'Library' })}
          className="flex min-w-0 flex-1 flex-col gap-6"
        >
          <LibraryPageHeading
            chrome={chrome}
            hasControls={hasControls}
            activeFilterCount={countActiveFilters(viewState)}
            onToggleSearch={toggleSearch}
            onOpenUpdates={onOpenUpdates}
            onOpenHistory={onOpenHistory}
            onOpenActivity={onOpenActivity}
            checkButton={refresh.checkButton}
          />
          <LibraryToolbarRegion
            isLoading={isLoading}
            itemCount={itemCount}
            filtersActive={filtersActive}
            viewState={viewState}
            categories={categories}
            providers={providers}
            onViewStateChange={handleViewStateChange}
            onFilterChange={handleFilterChange}
            {...(onOrganize === undefined ? {} : { onOrganize })}
            {...(sourceLabels === undefined ? {} : { sourceLabels })}
            savedViews={savedViews}
            activeShelfId={activeShelfId}
            onSelectShelf={onSelectShelf}
            onClearShelf={onClearShelf}
            onCreateSavedView={onCreateSavedView}
            onRenameSavedView={onRenameSavedView}
            onDeleteSavedView={onDeleteSavedView}
            chrome={chrome}
            pageActions={
              <SheetPageActions
                updateActions={refresh.sheetActions}
                showSelect={itemCount > 0 && !isLoading && !selection.selectionMode}
                onOpenUpdates={onOpenUpdates}
                onOpenHistory={onOpenHistory}
                onOpenActivity={onOpenActivity}
                onToggleSelection={() => {
                  chrome.onFiltersOpenChange(false);
                  toggleSelectionMode();
                }}
              />
            }
          />

          <LibraryStatus
            isLoading={regionLoading}
            layout={viewState.layout}
            isError={isError}
            itemCount={itemCount}
            filtersActive={filtersActive}
            manualFiltersActive={manualFiltersActive}
            activeShelfName={activeShelf?.name}
            onGoDiscover={onGoDiscover}
            onRestoreBackup={onRestoreBackup}
            onRetry={onRetry}
            onClearFilters={() => handleFilterChange({})}
            onClearShelf={onClearShelf}
          />

          <LibraryCollection
            items={items}
            itemCount={itemCount}
            regionLoading={regionLoading}
            isError={isError}
            layout={viewState.layout}
            overview={overview}
            offlineByManga={offlineByManga}
            solo={solo}
            similar={similar}
            onSeeAllSimilar={onSeeAllSimilar}
            selection={selection}
            categories={categories}
            migrationError={migrationError}
            revealRef={revealRef}
            onOpenManga={onOpenManga}
            {...(onOpenChapter === undefined ? {} : { onOpenChapter })}
            {...(onCardAction === undefined ? {} : { onCardAction })}
            onOrganize={onOrganize}
            onToggleSelectionMode={toggleSelectionMode}
            onClearSelection={clearSelection}
            onMigrateSelected={migrateSelected}
            {...(onLoadMore === undefined ? {} : { onLoadMore })}
            {...(sourceLabels === undefined ? {} : { sourceLabels })}
            onStartReading={onStartReading ?? onOpenManga}
          />
        </section>
        {quickLookHost}
      </div>
      {refresh.review}
    </PageContainer>
  );
}
