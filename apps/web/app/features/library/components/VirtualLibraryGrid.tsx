import { useLingui } from '@lingui/react/macro';
import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { WALL_GRID_CLASSES, Checkbox, cn, useRovingGrid } from '@app/design-system';
import { useGridStaggerReveal } from '@app/design-system/motion';
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import type {
  LibraryEntry,
  LibraryEntryId,
  LibraryLayoutMode,
  MangaId,
  MangaIdentity,
} from '@app/shared';
import { librarySourceLabel } from '@app/shared';
import { LocaleScope } from '@/i18n/LocaleScope';
import { localizeLibraryStatus } from '../status-labels.js';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import type { LibraryItem } from '../types.js';
import {
  estimateRowHeight,
  getColumnCount,
  getLibraryRowCount,
  getRowGap,
  LIST_GRID_CLASSES,
} from '../library-layout-metrics.js';
import { useContainerWidth } from '../hooks/use-container-width.js';
import { useScrollMargin } from '../hooks/use-scroll-margin.js';
import { useScrollParent } from '../hooks/use-scroll-parent.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { isQuickLookToggleKey } from '@/features/quick-look/grid-keyboard.js';
import {
  buildCardMenuItems,
  buildLibrarySheetMenuItems,
  CARD_ACTION,
} from '@/features/card-actions/card-menu.js';

/** Cap the pre-measurement fallback so a large library never mounts every card twice. */
const FALLBACK_CARD_LIMIT = 48;

/**
 * Keeps the roving active row mounted while it scrolls out of the window, so the grid never
 * loses its one tab stop (`useRovingGrid` contract). The active row is tracked in a ref the
 * roving change callback writes, because the virtualizer is created before the hook.
 */
function keepActiveRowMounted(
  range: { readonly startIndex: number; readonly endIndex: number; readonly count: number },
  activeRow: number,
): number[] {
  const rows: number[] = [];
  for (let index = range.startIndex; index <= range.endIndex; index += 1) rows.push(index);
  if (range.count > 0 && activeRow >= 0 && activeRow < range.count && !rows.includes(activeRow)) {
    rows.push(activeRow);
  }
  return rows.sort((a, b) => a - b);
}

export interface VirtualLibraryGridProps {
  items: readonly LibraryItem[];
  layout: LibraryLayoutMode;
  onOpenManga: (mangaId: MangaId) => void;
  /** Card overflow actions; omitted leaves them inert. */
  onCardAction?: ((manga: MangaIdentity, action: string, entry: LibraryEntry) => void) | undefined;
  selectionMode?: boolean;
  selectedIds?: ReadonlySet<LibraryEntryId>;
  onToggleSelected?: (entryId: LibraryEntryId) => void;
  /** Shift+Click on a card enters selection mode with that card selected. */
  onEnterSelectionMode?: (entryId: LibraryEntryId) => void;
  /** Registered provider names keyed by provider id; omitted labels print nothing. */
  sourceLabels?: Readonly<Record<string, string>>;
  /** Per-title offline availability, read in one bulk query for the loaded titles. */
  offlineByManga?: ReadonlyMap<MangaId, OfflineSummary>;
}

interface LibraryCardProps {
  entry: LibraryEntry;
  manga: MangaIdentity;
  variant: LibraryLayoutMode;
  index: number;
  tabIndex: 0 | -1;
  selectionMode: boolean;
  selected: boolean;
  sourceLabel: string | undefined;
  offline: OfflineSummary | undefined;
  onOpenManga: (mangaId: MangaId) => void;
  onCardAction: ((manga: MangaIdentity, action: string, entry: LibraryEntry) => void) | undefined;
  onToggleSelected: ((entryId: LibraryEntryId) => void) | undefined;
  onRovingFocus: (index: number) => void;
  onRovingKeyDown: (index: number, event: React.KeyboardEvent<HTMLElement>) => void;
  onEnterSelectionMode: ((entryId: LibraryEntryId) => void) | undefined;
}

function libraryCardOptionalProps(input: {
  readonly entry: LibraryEntry;
  readonly manga: MangaIdentity;
  readonly selectionMode: boolean;
  readonly sourceLabel: string | undefined;
  readonly offline: OfflineSummary | undefined;
  readonly onCardAction: LibraryCardProps['onCardAction'];
  readonly onEnterSelectionMode: LibraryCardProps['onEnterSelectionMode'];
}) {
  const { entry, manga, selectionMode, sourceLabel, offline, onCardAction, onEnterSelectionMode } =
    input;
  const chapterCount = entry.chapterCount ?? manga.chapterCount;
  return {
    ...(sourceLabel === undefined ? {} : { sourceLabel }),
    ...(offline === undefined ? {} : { offline }),
    ...(entry.progressPercent === undefined ? {} : { progressPercent: entry.progressPercent }),
    ...(chapterCount !== undefined && chapterCount > 0 ? { numbers: { chapterCount } } : {}),
    // The unread badge shares the top-left corner with the selection
    // checkbox; in selection mode the checkbox owns it.
    ...(selectionMode ? {} : { unreadCount: entry.unreadCount }),
    ...(selectionMode || onEnterSelectionMode === undefined
      ? {}
      : { onShiftClick: () => onEnterSelectionMode(entry.id) }),
    ...(selectionMode || onCardAction === undefined
      ? {}
      : {
          onAction: (action: string) => {
            if (action === CARD_ACTION.select) onEnterSelectionMode?.(entry.id);
            else onCardAction(manga, action, entry);
          },
        }),
  };
}

/** Cards read the entry's display fields; the entry id only keys the list. */
const LibraryCard = memo(function LibraryCard({
  entry,
  manga,
  variant,
  index,
  tabIndex,
  selectionMode,
  selected,
  sourceLabel,
  offline,
  onOpenManga,
  onCardAction,
  onToggleSelected,
  onRovingFocus,
  onRovingKeyDown,
  onEnterSelectionMode,
}: LibraryCardProps) {
  const { t, i18n } = useLingui();
  const entryId = entry.id;
  const toggle = () => onToggleSelected?.(entryId);
  const checkboxId = useId();
  const selectable = onEnterSelectionMode !== undefined;
  const menuItems = buildCardMenuItems(i18n, { entry, selectable });
  const sheetItems = buildLibrarySheetMenuItems(i18n, entry);
  const optionalProps = libraryCardOptionalProps({
    entry,
    manga,
    selectionMode,
    sourceLabel,
    offline,
    onCardAction,
    onEnterSelectionMode,
  });
  return (
    <div
      data-library-card
      className={cn(
        'relative',
        selected && 'rounded-box ring-2 ring-primary ring-offset-2 ring-offset-background',
      )}
    >
      {selectionMode ? (
        <label
          htmlFor={checkboxId}
          className="absolute top-2 left-2 z-20 flex size-7 cursor-pointer items-center justify-center rounded-control bg-background shadow-sm pointer-coarse:size-11"
        >
          <Checkbox
            id={checkboxId}
            aria-label={t({
              id: 'library.selectTitle',
              comment: 'Selection checkbox accessible name; title follows.',
              message: `Select ${manga.canonicalTitle}`,
            })}
            checked={selected}
            onCheckedChange={toggle}
          />
        </label>
      ) : null}
      <CachedMangaCard
        manga={manga}
        // The wall is covers with their titles; the peek has the source and status.
        variant={variant === 'grid' ? 'rail' : variant}
        pressButtonProps={{
          tabIndex,
          'data-roving-index': index,
          onFocus: () => onRovingFocus(index),
          onKeyDown: (event) => onRovingKeyDown(index, event),
        }}
        statusLabel={localizeLibraryStatus(i18n, entry.status)}
        showOverflow={!selectionMode}
        libraryItem
        menuItems={menuItems}
        sheetItems={sheetItems}
        plainSheet
        onClick={selectionMode ? toggle : () => onOpenManga(manga.id)}
        {...optionalProps}
      />
    </div>
  );
});

export function VirtualLibraryGrid(props: VirtualLibraryGridProps) {
  return (
    <LocaleScope>
      <LocalizedVirtualLibraryGrid {...props} />
    </LocaleScope>
  );
}

function LocalizedVirtualLibraryGrid({
  items,
  layout,
  onOpenManga,
  onCardAction,
  selectionMode = false,
  selectedIds,
  onToggleSelected,
  onEnterSelectionMode,
  sourceLabels,
  offlineByManga,
}: VirtualLibraryGridProps) {
  const { t } = useLingui();
  const titlesLabel = t({ id: 'library.titlesRegion', message: 'Library titles' });
  const containerRef = useRef<HTMLElement>(null);
  const { scrollParent, isMeasured } = useScrollParent(containerRef);
  const containerWidth = useContainerWidth(containerRef);
  const deviceLayout = useLayoutStore((state) => state.deviceLayout);
  const tabletOrDesktop = deviceLayout !== 'mobile';
  // The grid sits below the overview shelves, so row offsets are relative to the scroll parent.
  const scrollMargin = useScrollMargin(containerRef, scrollParent);
  const itemsKey = useMemo(() => items.map((item) => item.entry.id).join(','), [items]);

  const columnCount = getColumnCount(layout, containerWidth, tabletOrDesktop);
  const rowGap = getRowGap(layout, tabletOrDesktop);
  const rowCount = getLibraryRowCount(items.length, columnCount);
  const estimateRowSize = useMemo(
    () => estimateRowHeight(layout, containerWidth, columnCount, rowGap),
    [layout, containerWidth, columnCount, rowGap],
  );
  const activeRowRef = useRef(0);
  // The roving callbacks read the virtualizer and items through refs, so they stay stable
  // (and memoised cards stay memoised) across renders.
  const virtualizerRef = useRef<Virtualizer<HTMLElement, Element> | null>(null);
  const itemsRef = useRef(items);
  useLayoutEffect(() => {
    itemsRef.current = items;
  });

  // oxlint-disable-next-line react/incompatible-library, react-hooks-js/incompatible-library -- TanStack Virtual returns imperative measure/getVirtualItems closures; skipping compiler memoization of this grid is the intended, documented behaviour (ruling recorded)
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollParent,
    initialOffset: () => scrollParent?.scrollTop ?? 0,
    estimateSize: () => estimateRowSize,
    gap: rowGap,
    overscan: 3,
    scrollMargin,
    rangeExtractor: (range) => keepActiveRowMounted(range, activeRowRef.current),
    enabled: rowCount > 0 && scrollParent !== null && containerWidth > 0,
  });

  // One tab stop for the whole grid: arrows move by column, Home/End stay in the row,
  // PageUp/PageDown move by the rows the scroller shows. The virtualizer scrolls the
  // target row in before focus lands (mounted via `rangeExtractor` above). The callbacks
  // stay stable across renders so unchanged cards keep their memo.
  const pageRows = useCallback(() => {
    const visibleHeight = scrollParent?.clientHeight ?? 0;
    const rowHeight = estimateRowSize + rowGap;
    return visibleHeight > 0 && rowHeight > 0
      ? Math.max(1, Math.floor(visibleHeight / rowHeight))
      : 1;
  }, [scrollParent, estimateRowSize, rowGap]);
  const scrollToRovingIndex = useCallback(
    (index: number) => {
      virtualizerRef.current?.scrollToIndex(Math.floor(index / columnCount));
    },
    [columnCount],
  );
  const handleActiveIndexChange = useCallback(
    (index: number) => {
      activeRowRef.current = Math.floor(index / columnCount);
    },
    [columnCount],
  );
  const roving = useRovingGrid({
    containerRef,
    count: items.length,
    columns: columnCount,
    pageRows,
    scrollToIndex: scrollToRovingIndex,
    onActiveIndexChange: handleActiveIndexChange,
  });
  const { getItemProps } = roving;
  const handleRovingFocus = useCallback(
    (index: number) => {
      getItemProps(index).onFocus();
      const item = itemsRef.current[index];
      if (item !== undefined) {
        useQuickLookStore.getState().follow({
          mangaId: item.manga.id,
          entryId: item.entry.id,
          manga: item.manga,
        });
      }
    },
    [getItemProps],
  );
  const handleRovingKeyDown = useCallback(
    (index: number, event: React.KeyboardEvent<HTMLElement>) => {
      const item = itemsRef.current[index];
      if (
        !selectionMode &&
        item !== undefined &&
        event.target === event.currentTarget &&
        isQuickLookToggleKey(event)
      ) {
        event.preventDefault();
        useQuickLookStore.getState().toggle({
          mangaId: item.manga.id,
          entryId: item.entry.id,
          manga: item.manga,
        });
        return;
      }
      getItemProps(index).onKeyDown(event);
    },
    [getItemProps, selectionMode],
  );

  const isVirtualized = scrollParent !== null && containerWidth > 0;
  const fallbackItems = isMeasured ? items : items.slice(0, FALLBACK_CARD_LIMIT);
  const revealRef = useGridStaggerReveal(itemsKey, items.length > 0);

  const renderCard = (item: LibraryItem, index: number) => {
    const { entry, manga } = item;
    return (
      <LibraryCard
        key={entry.id}
        entry={entry}
        manga={manga}
        variant={layout}
        index={index}
        tabIndex={index === roving.activeIndex ? 0 : -1}
        selectionMode={selectionMode}
        selected={selectedIds?.has(entry.id) ?? false}
        sourceLabel={librarySourceLabel(manga, sourceLabels)}
        offline={offlineByManga?.get(manga.id)}
        onOpenManga={onOpenManga}
        onCardAction={onCardAction}
        onToggleSelected={onToggleSelected}
        onRovingFocus={handleRovingFocus}
        onRovingKeyDown={handleRovingKeyDown}
        onEnterSelectionMode={onEnterSelectionMode}
      />
    );
  };

  // Both branches sit in the same `@container` wrapper: the fallback's columns read the content
  // column like the virtualized rows (`getColumnCount`), not the viewport.
  const gridWrapperClass = cn('@container', layout === 'grid' && 'cover-grid-inset');
  if (!isVirtualized) {
    return (
      <div className={gridWrapperClass}>
        <section
          ref={(node) => {
            containerRef.current = node;
            revealRef.current = node;
            virtualizerRef.current = virtualizer;
          }}
          aria-label={titlesLabel}
          className={
            layout === 'grid'
              ? WALL_GRID_CLASSES
              : layout === 'list'
                ? LIST_GRID_CLASSES
                : 'grid grid-cols-1 gap-2 @min-[640px]:grid-cols-2 @min-[1024px]:grid-cols-3'
          }
        >
          {fallbackItems.map((item, index) => renderCard(item, index))}
        </section>
      </div>
    );
  }

  return (
    <div className={gridWrapperClass}>
      <section
        ref={(node) => {
          containerRef.current = node;
          revealRef.current = node;
          virtualizerRef.current = virtualizer;
        }}
        aria-label={titlesLabel}
      >
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const startIndex = virtualRow.index * columnCount;
            const rowItems = items.slice(startIndex, startIndex + columnCount);

            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                  gap: `${rowGap}px`,
                }}
              >
                {rowItems.map((item, offset) => renderCard(item, startIndex + offset))}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
