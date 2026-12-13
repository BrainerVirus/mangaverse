import { memo, useId, useMemo, useRef } from 'react';
import { BROWSE_GRID_CLASSES, Checkbox } from '@app/design-system';
import { useGridStaggerReveal } from '@app/design-system/motion';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import type {
  LibraryEntry,
  LibraryEntryId,
  LibraryLayoutMode,
  MangaId,
  MangaIdentity,
} from '@app/shared';
import { librarySourceLabel, libraryStatusLabel } from '@app/shared';
import type { LibraryItem } from '../types.js';
import {
  estimateRowHeight,
  getColumnCount,
  getLibraryRowCount,
  getRowGap,
} from '../library-layout-metrics.js';
import { useContainerWidth } from '../hooks/use-container-width.js';
import { useScrollMargin } from '../hooks/use-scroll-margin.js';
import { useScrollParent } from '../hooks/use-scroll-parent.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';

/** Cap the pre-measurement fallback so a large library never mounts every card twice. */
const FALLBACK_CARD_LIMIT = 48;

export interface VirtualLibraryGridProps {
  items: readonly LibraryItem[];
  layout: LibraryLayoutMode;
  onOpenManga: (mangaId: MangaId) => void;
  /** Card overflow actions; omitted leaves them inert. */
  onCardAction?: (manga: MangaIdentity, action: string) => void;
  selectionMode?: boolean;
  selectedIds?: ReadonlySet<LibraryEntryId>;
  onToggleSelected?: (entryId: LibraryEntryId) => void;
  /** Registered provider names keyed by provider id; omitted labels print nothing. */
  sourceLabels?: Readonly<Record<string, string>>;
}

interface LibraryCardProps {
  entry: LibraryEntry;
  manga: MangaIdentity;
  variant: LibraryLayoutMode;
  selectionMode: boolean;
  selected: boolean;
  sourceLabel: string | undefined;
  onOpenManga: (mangaId: MangaId) => void;
  onCardAction: ((manga: MangaIdentity, action: string) => void) | undefined;
  onToggleSelected: ((entryId: LibraryEntryId) => void) | undefined;
}

/** Cards read the entry's display fields; the entry id only keys the list. */
const LibraryCard = memo(function LibraryCard({
  entry,
  manga,
  variant,
  selectionMode,
  selected,
  sourceLabel,
  onOpenManga,
  onCardAction,
  onToggleSelected,
}: LibraryCardProps) {
  const entryId = entry.id;
  const toggle = () => onToggleSelected?.(entryId);
  const checkboxId = useId();
  return (
    <div data-library-card className="relative">
      {selectionMode ? (
        <label
          htmlFor={checkboxId}
          className="absolute top-2 left-2 z-20 flex size-7 cursor-pointer items-center justify-center rounded-control bg-background shadow-sm pointer-coarse:size-11"
        >
          <Checkbox
            id={checkboxId}
            aria-label={`Select ${manga.canonicalTitle}`}
            checked={selected}
            onCheckedChange={toggle}
          />
        </label>
      ) : null}
      <CachedMangaCard
        manga={manga}
        variant={variant}
        {...(sourceLabel === undefined ? {} : { sourceLabel })}
        statusLabel={libraryStatusLabel(entry.status)}
        {...(entry.progressPercent === undefined ? {} : { progressPercent: entry.progressPercent })}
        showOverflow={!selectionMode}
        libraryItem
        // The unread badge shares the top-left corner with the selection
        // checkbox; in selection mode the checkbox owns it.
        {...(selectionMode ? {} : { unreadCount: entry.unreadCount })}
        onClick={selectionMode ? toggle : () => onOpenManga(manga.id)}
        {...(onCardAction === undefined
          ? {}
          : { onAction: (action: string) => onCardAction(manga, action) })}
      />
    </div>
  );
});

export function VirtualLibraryGrid({
  items,
  layout,
  onOpenManga,
  onCardAction,
  selectionMode = false,
  selectedIds,
  onToggleSelected,
  sourceLabels,
}: VirtualLibraryGridProps) {
  const containerRef = useRef<HTMLElement>(null);
  const { scrollParent, isMeasured } = useScrollParent(containerRef);
  const containerWidth = useContainerWidth(containerRef);
  const deviceLayout = useLayoutStore((state) => state.deviceLayout);
  const tabletOrDesktop = deviceLayout !== 'mobile';
  // The grid sits below the overview shelves, so row offsets are relative to the scroll parent.
  const scrollMargin = useScrollMargin(containerRef, scrollParent);
  const itemsKey = useMemo(() => items.map((item) => item.entry.id).join(','), [items]);

  const columnCount = getColumnCount(layout, containerWidth, tabletOrDesktop);
  const rowGap = getRowGap(layout);
  const rowCount = getLibraryRowCount(items.length, columnCount);
  const estimateRowSize = useMemo(
    () => estimateRowHeight(layout, containerWidth, columnCount, rowGap),
    [layout, containerWidth, columnCount, rowGap],
  );

  // oxlint-disable-next-line react/incompatible-library, react-hooks-js/incompatible-library -- TanStack Virtual returns imperative measure/getVirtualItems closures; skipping compiler memoization of this grid is the intended, documented behaviour (ruling recorded)
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollParent,
    estimateSize: () => estimateRowSize,
    gap: rowGap,
    overscan: 3,
    scrollMargin,
    enabled: rowCount > 0 && scrollParent !== null && containerWidth > 0,
  });

  const isVirtualized = scrollParent !== null && containerWidth > 0;
  const fallbackItems = isMeasured ? items : items.slice(0, FALLBACK_CARD_LIMIT);
  const revealRef = useGridStaggerReveal(itemsKey, items.length > 0);

  // Both branches sit in the same `@container` wrapper: the fallback's columns read the content
  // column like the virtualized rows (`getColumnCount`), not the viewport.
  if (!isVirtualized) {
    return (
      <div className="@container">
        <section
          ref={(node) => {
            containerRef.current = node;
            revealRef.current = node;
          }}
          aria-label="Library titles"
          className={
            layout === 'grid'
              ? BROWSE_GRID_CLASSES
              : layout === 'list'
                ? 'flex flex-col gap-3'
                : 'grid grid-cols-1 gap-2 @min-[640px]:grid-cols-2 @min-[1024px]:grid-cols-3'
          }
        >
          {fallbackItems.map(({ entry, manga }) => (
            <LibraryCard
              key={entry.id}
              entry={entry}
              manga={manga}
              variant={layout}
              selectionMode={selectionMode}
              selected={selectedIds?.has(entry.id) ?? false}
              sourceLabel={librarySourceLabel(manga, sourceLabels)}
              onOpenManga={onOpenManga}
              onCardAction={onCardAction}
              onToggleSelected={onToggleSelected}
            />
          ))}
        </section>
      </div>
    );
  }

  return (
    <div className="@container">
      <section
        ref={(node) => {
          containerRef.current = node;
          revealRef.current = node;
        }}
        aria-label="Library titles"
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
                {rowItems.map(({ entry, manga }) => (
                  <LibraryCard
                    key={entry.id}
                    entry={entry}
                    manga={manga}
                    variant={layout}
                    selectionMode={selectionMode}
                    selected={selectedIds?.has(entry.id) ?? false}
                    sourceLabel={librarySourceLabel(manga, sourceLabels)}
                    onOpenManga={onOpenManga}
                    onCardAction={onCardAction}
                    onToggleSelected={onToggleSelected}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
