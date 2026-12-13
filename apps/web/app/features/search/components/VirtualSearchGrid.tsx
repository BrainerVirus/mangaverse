import { useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { BROWSE_GRID_CLASSES } from '@app/design-system';
import { ResultCard } from './ResultCard.js';
import { librarySourceLabel } from '@app/shared';
import type { MangaId, MangaIdentity } from '@app/shared';
import { useContainerWidth } from '../hooks/use-container-width.js';
import { useScrollMargin } from '../hooks/use-scroll-margin.js';
import { useScrollParent } from '../hooks/use-scroll-parent.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import {
  estimateSearchRowHeight,
  getSearchColumnCount,
  getSearchRowCount,
  getSearchRowGap,
} from '../search-layout-metrics.js';

/** Virtualize only large result sets; smaller grids use plain CSS for reliability. */
const VIRTUALIZE_MIN_ITEMS = 48;
/** Cap the pre-measurement fallback so a large result set never mounts every card. */
const FALLBACK_CARD_LIMIT = 48;

export interface VirtualSearchGridProps {
  results: readonly MangaIdentity[];
  onOpenManga: (mangaId: MangaId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  /** Library membership for the "In library" badge; omitted renders no badge. */
  libraryMangaIds?: ReadonlySet<MangaId>;
  /** Registered provider names keyed by provider id; omitted labels print nothing. */
  sourceLabels?: Readonly<Record<string, string>>;
}

export function VirtualSearchGrid({
  results,
  onOpenManga,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
}: VirtualSearchGridProps) {
  const containerRef = useRef<HTMLElement>(null);
  const { scrollParent, isMeasured } = useScrollParent(containerRef);
  const containerWidth = useContainerWidth(containerRef);
  const deviceLayout = useLayoutStore((state) => state.deviceLayout);
  const tabletOrDesktop = deviceLayout !== 'mobile';
  const scrollMargin = useScrollMargin(containerRef, scrollParent);

  const columnCount = getSearchColumnCount(containerWidth, tabletOrDesktop);
  const rowGap = getSearchRowGap();
  const rowCount = getSearchRowCount(results.length, columnCount);
  const estimateRowSize = useMemo(
    () => estimateSearchRowHeight(containerWidth, columnCount, rowGap),
    [containerWidth, columnCount, rowGap],
  );

  const shouldVirtualize =
    results.length >= VIRTUALIZE_MIN_ITEMS && scrollParent !== null && containerWidth > 0;

  // oxlint-disable-next-line react/incompatible-library, react-hooks-js/incompatible-library -- TanStack Virtual returns imperative measure/getVirtualItems closures; skipping compiler memoization of this grid is the intended, documented behaviour (ruling recorded)
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollParent,
    estimateSize: () => estimateRowSize,
    gap: rowGap,
    overscan: 3,
    scrollMargin,
    enabled: shouldVirtualize && rowCount > 0,
  });

  const isVirtualized = shouldVirtualize;
  // No reveal: cards that start hidden leave a frame where the page background shows through
  // between the loading state and the results.
  const fallbackResults = isMeasured ? results : results.slice(0, FALLBACK_CARD_LIMIT);

  const renderCard = (manga: MangaIdentity) => {
    const sourceLabel = librarySourceLabel(manga, sourceLabels);
    return (
      <ResultCard
        key={manga.id}
        manga={manga}
        {...(sourceLabel === undefined ? {} : { sourceLabel })}
        onOpen={() => onOpenManga(manga.id)}
        inLibrary={libraryMangaIds?.has(manga.id) ?? false}
        {...(onResultAction === undefined
          ? {}
          : { onAction: (action: string) => onResultAction(manga, action) })}
      />
    );
  };

  // Both branches keep the same <section> element (in the same `@container` wrapper): the
  // measuring hooks stay bound to the node they saw first, and a detached node would report a
  // width of 0. The fallback's columns read the content column like the virtualized rows.
  if (!isVirtualized) {
    return (
      <div className="@container">
        <section
          ref={containerRef}
          aria-label="Search results"
          data-testid="search-results-grid"
          className={BROWSE_GRID_CLASSES}
        >
          {fallbackResults.map(renderCard)}
        </section>
      </div>
    );
  }

  return (
    <div className="@container">
      <section ref={containerRef} aria-label="Search results" data-testid="search-results-grid">
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const startIndex = virtualRow.index * columnCount;
            const rowItems = results.slice(startIndex, startIndex + columnCount);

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
                {rowItems.map(renderCard)}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
