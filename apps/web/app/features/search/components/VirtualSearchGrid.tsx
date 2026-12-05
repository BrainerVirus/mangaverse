import { useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import { useGridStaggerReveal } from '@app/design-system/motion';
import { librarySourceLabel } from '@app/shared';
import type { MangaId, MangaIdentity } from '@app/shared';
import { useContainerWidth } from '../hooks/use-container-width.js';
import { useScrollMargin } from '../hooks/use-scroll-margin.js';
import { useScrollParent } from '../hooks/use-scroll-parent.js';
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
  /** Registered provider names keyed by provider id; omitted labels print nothing. */
  sourceLabels?: Readonly<Record<string, string>>;
}

export function VirtualSearchGrid({ results, onOpenManga, sourceLabels }: VirtualSearchGridProps) {
  const containerRef = useRef<HTMLElement>(null);
  const { scrollParent, isMeasured } = useScrollParent(containerRef);
  const containerWidth = useContainerWidth(containerRef);
  const scrollMargin = useScrollMargin(containerRef, scrollParent);

  const columnCount = getSearchColumnCount(containerWidth);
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
  // Reveal only the plain grid: virtualized rows mount as the user scrolls, which is not a new result set.
  const resultsKey = useMemo(() => results.map((manga) => manga.id).join(','), [results]);
  const revealRef = useGridStaggerReveal(
    resultsKey,
    !isVirtualized && results.length > 0,
    ':scope > *',
  );
  const fallbackResults = isMeasured ? results : results.slice(0, FALLBACK_CARD_LIMIT);

  const renderCard = (manga: MangaIdentity) => {
    const sourceLabel = librarySourceLabel(manga, sourceLabels);
    return (
      <CachedMangaCard
        key={manga.id}
        manga={manga}
        {...(sourceLabel === undefined ? {} : { sourceLabel })}
        onClick={() => onOpenManga(manga.id)}
      />
    );
  };

  // Both branches keep the same <section> element: the measuring hooks stay bound
  // to the node they saw first, and a detached node would report a width of 0.
  if (!isVirtualized) {
    return (
      <section
        ref={(node) => {
          containerRef.current = node;
          revealRef.current = node;
        }}
        aria-label="Search results"
        data-testid="search-results-grid"
        className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
      >
        {fallbackResults.map(renderCard)}
      </section>
    );
  }

  return (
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
  );
}
