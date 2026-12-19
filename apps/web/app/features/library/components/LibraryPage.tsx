import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { formatters } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useCallback, useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { Button, PageContainer, PageHeader } from '@app/design-system';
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
import type { LibraryOverviewData } from '../fetch-library-overview.js';
import {
  collectLibraryMigrationSelection,
  libraryMigrationSelectionError,
  type LibraryMigrationOverflow,
  type LibraryMigrationSelection,
} from '../migration-selection.js';
import { hasLibraryFilters } from '../view-state.js';
import { BulkEditBar, SelectTitlesButton } from './BulkEditBar.js';
import { LibraryLoadingRegion } from './LibraryLoadingRegion.js';
import { LibraryPaginator } from './LibraryPaginator.js';
import { LibraryToolbar } from './LibraryToolbar.js';
import {
  ContinueReadingSection,
  LibraryUpdatePanel,
  RecentlyUpdatedSection,
  type LibraryUpdatesControl,
} from './LibrarySections.js';
import { VirtualLibraryGrid } from './VirtualLibraryGrid.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';

const NOOP_ORGANIZE = async (): Promise<void> => {};
const EMPTY_SAVED_VIEWS: readonly LibrarySavedView[] = [];
const NOOP_MIGRATE = (): void => {};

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
  /** Card overflow actions; omitted leaves them inert. */
  onCardAction?: (manga: MangaIdentity, action: string, entry?: LibraryEntry) => void;
  onBrowse?: () => void;
  /** First-run empty library: the outward paths beside Browse providers. */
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
  /** Continue reading and recently updated, already filtered like the grid. */
  overview?: LibraryOverviewData;
  /** Per-title offline availability for cards and shelves, from one bulk query. */
  offlineByManga?: ReadonlyMap<MangaId, OfflineSummary> | undefined;
  /**
   * The shelves' first load is still running. The grid waits for it, so the shelves never
   * appear above rows that are already on screen and push them down.
   */
  isOverviewLoading?: boolean;
  onOpenChapter?: (chapterId: ChapterId) => void;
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

function LibraryHeaderActions({
  showSelect,
  onOpenUpdates,
  onOpenActivity,
  onToggleSelection,
  selectDisabled,
}: {
  readonly showSelect: boolean;
  readonly onOpenUpdates: (() => void) | undefined;
  readonly onOpenActivity: (() => void) | undefined;
  readonly onToggleSelection: () => void;
  readonly selectDisabled: boolean;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {onOpenUpdates === undefined ? null : (
        <Button type="button" variant="ghost" size="sm" onClick={onOpenUpdates}>
          <RefreshCw aria-hidden className="size-4" />
          {t({ id: 'library.updates.title', message: 'Updates' })}
        </Button>
      )}
      {onOpenActivity === undefined ? null : (
        <Button type="button" variant="ghost" size="sm" onClick={onOpenActivity}>
          <Activity aria-hidden className="size-4" />
          {t({ id: 'library.activity', message: 'Activity' })}
        </Button>
      )}
      {showSelect ? (
        <SelectTitlesButton onClick={onToggleSelection} disabled={selectDisabled} />
      ) : null}
    </div>
  );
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
  updates: LibraryUpdatesControl | undefined;
  isError: boolean;
  itemCount: number;
  filtersActive: boolean;
  manualFiltersActive: boolean;
  activeShelfName: string | undefined;
  onBrowse?: (() => void) | undefined;
  onGoDiscover?: (() => void) | undefined;
  onRestoreBackup?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onClearFilters: () => void;
  onClearShelf?: (() => void) | undefined;
}

function LibraryStatus({
  isLoading,
  layout,
  updates,
  isError,
  itemCount,
  filtersActive,
  manualFiltersActive,
  activeShelfName,
  onBrowse,
  onGoDiscover,
  onRestoreBackup,
  onRetry,
  onClearFilters,
  onClearShelf,
}: LibraryStatusProps) {
  const { t } = useLingui();
  // An empty-library message before the rows have loaded would be premature.
  if (isLoading) return <LibraryLoadingRegion layout={layout} updates={updates} />;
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
      {...(onBrowse === undefined
        ? {}
        : {
            secondaryAction: {
              label: t({ id: 'discover.browseProviders', message: 'Browse providers' }),
              onClick: onBrowse,
            },
          })}
      {...(onGoDiscover === undefined
        ? {}
        : {
            action: {
              label: t({ id: 'status.notFound.discover', message: 'Go to Discover' }),
              onClick: onGoDiscover,
            },
          })}
      {...(onRestoreBackup === undefined
        ? {}
        : {
            tertiaryAction: {
              label: t({ id: 'status.empty.restore', message: 'Restore a backup' }),
              onClick: onRestoreBackup,
            },
          })}
    />
  );
}

function LibraryUpdatesSection({
  updates,
  isLoading,
  isError,
  itemCount,
  providerLabels,
  overview,
  onOpenManga,
  onOpenChapter,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: {
  updates: LibraryPageProps['updates'];
  isLoading: boolean;
  isError: boolean;
  itemCount: number;
  providerLabels: Readonly<Record<string, string>> | undefined;
  overview: LibraryOverviewData | undefined;
  onOpenManga: (mangaId: MangaId) => void;
  onOpenChapter?: ((chapterId: ChapterId) => void) | undefined;
  onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  canChooseAnotherSource?: ((providerId: ProviderId | undefined) => boolean) | undefined;
  onManageProviders?: (() => void) | undefined;
}) {
  const digestChapters = useMemo(() => {
    const chapters = new Map<
      LibraryEntryId,
      { readonly chapterId: ChapterId; readonly chapterTitle: string }
    >();
    for (const item of overview?.recentlyUpdated ?? []) {
      if (item.latestChapter !== undefined) {
        chapters.set(item.item.entry.id, {
          chapterId: item.latestChapter.id,
          chapterTitle: item.latestChapter.title,
        });
      }
    }
    return chapters;
  }, [overview]);

  if (isLoading || isError || updates === undefined) return null;
  if (itemCount === 0 && updates.report === undefined) return null;
  return (
    <LibraryUpdatePanel
      updates={updates}
      onOpenManga={onOpenManga}
      digestChapters={digestChapters}
      {...(providerLabels === undefined ? {} : { providerLabels })}
      {...(onOpenChapter === undefined ? {} : { onOpenChapter })}
      onChooseAnotherSource={onChooseAnotherSource}
      canChooseAnotherSource={canChooseAnotherSource}
      onManageProviders={onManageProviders}
    />
  );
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
}

/**
 * The toolbar stays out of an empty, unfiltered library's way. Loading keeps it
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
}: LibraryToolbarRegionProps) {
  const showToolbar = isLoading || itemCount > 0 || filtersActive;
  if (!showToolbar) return null;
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
  readonly filtersActive: boolean;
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
  readonly sourceLabels?: Readonly<Record<string, string>> | undefined;
  readonly updates?: LibraryPageProps['updates'];
  readonly onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  readonly canChooseAnotherSource?: ((providerId: ProviderId | undefined) => boolean) | undefined;
  readonly onManageProviders?: (() => void) | undefined;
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
  filtersActive,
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
  sourceLabels,
  updates,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: LibraryCollectionProps) {
  const { t } = useLingui();
  if (itemCount === 0 || regionLoading || isError) return null;
  return (
    <div
      ref={revealRef}
      className={selection.selectionMode ? 'flex flex-col gap-6 pb-24' : 'flex flex-col gap-6'}
    >
      {overview !== undefined ? (
        <ContinueReadingSection
          items={overview.continueReading}
          {...(offlineByManga === undefined ? {} : { offlineByManga })}
          onResume={(chapterId) => onOpenChapter?.(chapterId)}
          showEmpty={!filtersActive}
        />
      ) : null}
      <LibraryUpdatesSection
        updates={updates}
        isLoading={regionLoading}
        isError={isError}
        itemCount={itemCount}
        providerLabels={sourceLabels}
        overview={overview}
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
        onChooseAnotherSource={onChooseAnotherSource}
        canChooseAnotherSource={canChooseAnotherSource}
        onManageProviders={onManageProviders}
      />
      {overview !== undefined ? (
        <RecentlyUpdatedSection
          items={overview.recentlyUpdated}
          {...(offlineByManga === undefined ? {} : { offlineByManga })}
          onOpenManga={onOpenManga}
        />
      ) : null}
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
        {...(onCardAction === undefined ? {} : { onCardAction })}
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

function LibraryPageHeading({
  isLoading,
  itemCount,
  selectionMode,
  onOpenUpdates,
  onOpenActivity,
  onToggleSelection,
}: {
  readonly isLoading: boolean;
  readonly itemCount: number;
  readonly selectionMode: boolean;
  readonly onOpenUpdates: (() => void) | undefined;
  readonly onOpenActivity: (() => void) | undefined;
  readonly onToggleSelection: () => void;
}) {
  const { t } = useLingui();
  return (
    <PageHeader
      title={t({ id: 'library.title', message: 'Library' })}
      description={t({
        id: 'library.description',
        message: 'Your saved manga, comics, and webtoons',
      })}
      {...(isLoading
        ? {}
        : {
            count: itemCount,
            countLabel: t({
              id: 'library.countLabel',
              comment: 'Unit beside the library title total.',
              message: plural(itemCount, { one: 'title', other: 'titles' }),
            }),
          })}
      {...(!selectionMode &&
      (itemCount > 0 || isLoading || onOpenActivity !== undefined || onOpenUpdates !== undefined)
        ? {
            actions: (
              <LibraryHeaderActions
                showSelect={itemCount > 0 || isLoading}
                onOpenUpdates={onOpenUpdates}
                onOpenActivity={onOpenActivity}
                onToggleSelection={onToggleSelection}
                selectDisabled={itemCount === 0}
              />
            ),
          }
        : {})}
    />
  );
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
  onOpenActivity,
  onCardAction,
  onBrowse,
  onGoDiscover,
  onRestoreBackup,
  onRetry,
  onOrganize,
  onMigrate = NOOP_MIGRATE,
  migrationBatchLimit,
  onLoadMore,
  sourceLabels,
  overview,
  offlineByManga,
  isOverviewLoading = false,
  onOpenChapter,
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
  }, [clearSelectedIds]);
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

  useEscapeExitSelectionMode(selection.selectionMode, () => {
    setMigrationError(null);
    selection.toggleSelectionMode();
  });

  return (
    <PageContainer>
      <div className="flex items-start gap-6">
        <section
          aria-label={t({ id: 'library.title', message: 'Library' })}
          className="flex min-w-0 flex-1 flex-col gap-6"
        >
          <LibraryPageHeading
            isLoading={isLoading}
            itemCount={itemCount}
            selectionMode={selection.selectionMode}
            onOpenUpdates={onOpenUpdates}
            onOpenActivity={onOpenActivity}
            onToggleSelection={toggleSelectionMode}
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
          />

          <LibraryStatus
            isLoading={regionLoading}
            layout={viewState.layout}
            updates={updates}
            isError={isError}
            itemCount={itemCount}
            filtersActive={filtersActive}
            manualFiltersActive={manualFiltersActive}
            activeShelfName={activeShelf?.name}
            onBrowse={onBrowse}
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
            filtersActive={filtersActive}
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
            {...(updates === undefined ? {} : { updates })}
            onChooseAnotherSource={onChooseAnotherSource}
            canChooseAnotherSource={canChooseAnotherSource}
            onManageProviders={onManageProviders}
          />
        </section>
        {quickLookHost}
      </div>
    </PageContainer>
  );
}
