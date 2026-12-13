import { formatters } from '@/i18n/formatters';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorState, PageContainer, PageHeader } from '@app/design-system';
import { useSkeletonReveal } from '@app/design-system/motion';
import {
  type ChapterId,
  type LibraryEntryId,
  type LibraryFilter,
  type LibraryLayoutMode,
  type LibraryViewState,
  type MangaId,
  type MangaIdentity,
  type ProviderId,
} from '@app/shared';
import type { LibraryItem, LibraryPageData, LibraryOrganizationAction } from '../types.js';
import type { LibraryOverviewData } from '../fetch-library-overview.js';
import {
  collectLibraryMigrationSelection,
  libraryMigrationSelectionError,
  type LibraryMigrationSelection,
} from '../migration-selection.js';
import { hasLibraryFilters } from '../view-state.js';
import { BulkEditBar } from './BulkEditBar.js';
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

const NOOP_ORGANIZE = async (): Promise<void> => {};
const NOOP_MIGRATE = (): void => {};

/** Validates the batch, then hands it off; a rejected batch reports instead of navigating. */
function handOffMigrationSelection(input: {
  readonly items: readonly LibraryItem[];
  readonly entryIds: readonly LibraryEntryId[];
  readonly limit: number | undefined;
  readonly onError: (error: string | null) => void;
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
  /** Card overflow actions (remove from library, open source); omitted leaves them inert. */
  onCardAction?: (manga: MangaIdentity, action: string) => void;
  onBrowse?: () => void;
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
  /**
   * The shelves' first load is still running. The grid waits for it, so the shelves never
   * appear above rows that are already on screen and push them down.
   */
  isOverviewLoading?: boolean;
  onOpenChapter?: (chapterId: ChapterId) => void;
  updates?: LibraryUpdatesControl;
}

function collectProviders(items: readonly LibraryItem[]): ProviderId[] {
  const providers = new Set<ProviderId>();
  for (const item of items) {
    for (const mapping of item.manga.providerMappings) providers.add(mapping.providerId);
  }
  return [...providers].sort((a, b) => formatters().collator.compare(a, b));
}

/** The count badge waits for the count: a placeholder page must not claim "0 titles". */
function headerCount(isLoading: boolean, itemCount: number) {
  return isLoading ? {} : { count: itemCount, countLabel: itemCount === 1 ? 'title' : 'titles' };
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

  return {
    selectionMode,
    selectedIds,
    selectedEntryIds,
    allVisibleSelected,
    toggleSelected,
    clearSelection,
    selectAllVisible,
    toggleSelectionMode,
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
  onBrowse?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onClearFilters: () => void;
}

function LibraryStatus({
  isLoading,
  layout,
  updates,
  isError,
  itemCount,
  filtersActive,
  onBrowse,
  onRetry,
  onClearFilters,
}: LibraryStatusProps) {
  // An empty-library message before the rows have loaded would be premature.
  if (isLoading) return <LibraryLoadingRegion layout={layout} updates={updates} />;
  if (isError) {
    return (
      <ErrorState
        title="Could not load library"
        message="Local data failed to load. Try again in a moment."
        {...(onRetry === undefined ? {} : { onRetry })}
      />
    );
  }
  if (itemCount > 0) return null;
  if (filtersActive) {
    return (
      <EmptyState type="no-results" action={{ label: 'Clear filters', onClick: onClearFilters }} />
    );
  }
  return (
    <EmptyState
      type="no-library"
      {...(onBrowse === undefined
        ? {}
        : { action: { label: 'Browse providers', onClick: onBrowse } })}
    />
  );
}

function LibraryUpdatesSection({
  updates,
  isLoading,
  isError,
  itemCount,
  providerLabels,
}: {
  updates: LibraryPageProps['updates'];
  isLoading: boolean;
  isError: boolean;
  itemCount: number;
  providerLabels: Readonly<Record<string, string>> | undefined;
}) {
  if (isLoading || isError || updates === undefined) return null;
  if (itemCount === 0 && updates.report === undefined) return null;
  return (
    <LibraryUpdatePanel
      updates={updates}
      {...(providerLabels === undefined ? {} : { providerLabels })}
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

export function LibraryPage({
  data,
  isLoading,
  isError,
  viewState,
  onViewStateChange,
  onOpenManga,
  onCardAction,
  onBrowse,
  onRetry,
  onOrganize,
  onMigrate = NOOP_MIGRATE,
  migrationBatchLimit,
  onLoadMore,
  sourceLabels,
  overview,
  isOverviewLoading = false,
  onOpenChapter,
  updates,
}: LibraryPageProps) {
  const { items, itemCount, categories, providers } = libraryViewOf(data);
  const regionLoading = isRegionLoading({ isLoading, isError, isOverviewLoading, itemCount });
  // The collection settles in where its skeleton stood (m11); the header never moves.
  const revealRef = useSkeletonReveal(regionLoading);
  const filtersActive = hasLibraryFilters(viewState.filter);
  const selection = useLibrarySelection(items);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const { clearSelection: clearSelectedIds } = selection;
  const clearSelection = useCallback(() => {
    clearSelectedIds();
    setMigrationError(null);
  }, [clearSelectedIds]);
  const toggleSelectionMode = () => {
    setMigrationError(null);
    selection.toggleSelectionMode();
  };
  const selectionMode = selection.selectionMode;
  const exitSelectionMode = selection.toggleSelectionMode;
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
  // An empty, unfiltered library has nothing to filter, so the controls stay out of the way.
  // Loading keeps it mounted so a sort or filter change never unmounts an open sheet.
  const showToolbar = isLoading || itemCount > 0 || filtersActive;

  // Escape leaves selection mode from anywhere: the "Select titles" trigger is
  // replaced by the bulk bar, so focus falls back to <body> and a section-level
  // handler would never see the key. A dialog opened from the bar owns its own
  // Escape, so an event inside one is skipped.
  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-window-keydown: Escape is a window-level dismissal; the page subtree is not the focus owner once the trigger unmounts.
  useEffect(() => {
    if (!selectionMode) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"],[role="alertdialog"]') !== null
      ) {
        return;
      }
      setMigrationError(null);
      exitSelectionMode();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectionMode, exitSelectionMode]);

  return (
    <PageContainer>
      <section aria-label="Library" className="flex flex-col gap-6">
        <PageHeader
          title="Library"
          description="Your saved manga, comics, and webtoons"
          {...headerCount(isLoading, itemCount)}
        />

        {showToolbar ? (
          <LibraryToolbar
            viewState={viewState}
            categories={categories}
            providers={providers}
            onViewStateChange={handleViewStateChange}
            onFilterChange={handleFilterChange}
            {...(onOrganize === undefined ? {} : { onOrganize })}
            {...(sourceLabels === undefined ? {} : { providerLabels: sourceLabels })}
          />
        ) : null}

        <LibraryStatus
          isLoading={regionLoading}
          layout={viewState.layout}
          updates={updates}
          isError={isError}
          itemCount={itemCount}
          filtersActive={filtersActive}
          onBrowse={onBrowse}
          onRetry={onRetry}
          onClearFilters={() => handleFilterChange({})}
        />

        <LibraryUpdatesSection
          updates={updates}
          isLoading={regionLoading}
          isError={isError}
          itemCount={itemCount}
          providerLabels={sourceLabels}
        />

        {itemCount > 0 && !regionLoading && !isError ? (
          <div ref={revealRef} className="flex flex-col gap-6">
            {overview !== undefined ? (
              <>
                <ContinueReadingSection
                  items={overview.continueReading}
                  onResume={(chapterId) => onOpenChapter?.(chapterId)}
                  showEmpty={!filtersActive}
                />
                <RecentlyUpdatedSection
                  items={overview.recentlyUpdated}
                  onOpenManga={onOpenManga}
                />
              </>
            ) : null}
            <BulkEditBar
              selectionMode={selection.selectionMode}
              selectedEntryIds={selection.selectedEntryIds}
              visibleCount={itemCount}
              loadedCount={items.length}
              allVisibleSelected={selection.allVisibleSelected}
              categories={categories}
              onToggleSelectionMode={toggleSelectionMode}
              onSelectAllLoaded={selection.selectAllVisible}
              onClearSelection={clearSelection}
              onOrganize={onOrganize ?? NOOP_ORGANIZE}
              onMigrateSelected={migrateSelected}
            />
            {migrationError !== null ? (
              <p role="alert" className="text-sm break-words text-destructive">
                {migrationError}
              </p>
            ) : null}
            <VirtualLibraryGrid
              items={items}
              layout={viewState.layout}
              onOpenManga={onOpenManga}
              {...(onCardAction === undefined ? {} : { onCardAction })}
              selectionMode={selection.selectionMode}
              selectedIds={selection.selectedIds}
              onToggleSelected={selection.toggleSelected}
              {...(sourceLabels === undefined ? {} : { sourceLabels })}
            />
            <LibraryPaginator loaded={items.length} total={itemCount} onLoadMore={onLoadMore} />
          </div>
        ) : null}
      </section>
    </PageContainer>
  );
}
