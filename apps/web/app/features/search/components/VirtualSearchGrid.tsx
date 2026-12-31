import { useCallback, useMemo, useRef, type HTMLAttributes } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { useLingui } from '@lingui/react/macro';
import { BROWSE_GRID_CLASSES, getCoverGridRowHeight, useRovingGrid } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useGridStaggerReveal } from '@app/design-system/motion';
import { ResultCard } from './ResultCard.js';
import { librarySourceLabel } from '@app/shared';
import type { MangaId, MangaIdentity } from '@app/shared';
import { useContainerWidth } from '../hooks/use-container-width.js';
import { useScrollMargin } from '../hooks/use-scroll-margin.js';
import { useScrollParent } from '../hooks/use-scroll-parent.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { isQuickLookToggleKey } from '@/features/quick-look/grid-keyboard.js';
import {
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
  /** `rail` leaves the source off the cards, for a page that shows one source only. */
  readonly density?: 'grid' | 'rail';
  /**
   * The source sends scores after its lists, so a card with no other meta keeps the line. A list of
   * several sources says it for each title.
   */
  readonly lateNumbers?: boolean | ((manga: MangaIdentity) => boolean);
  readonly gridProps?: HTMLAttributes<HTMLElement>;
  /** One tab stop for the whole grid, arrow-key roving. Off keeps the plain tab walk. */
  readonly roving?: boolean;
  /**
   * Stagger-reveal a new result set (m10). The reveal starts from a visible floor (the card
   * never paints an invisible frame between the skeleton and the results); off leaves
   * mounting to the caller.
   */
  readonly reveal?: boolean;
}

export function VirtualSearchGrid(props: VirtualSearchGridProps) {
  return (
    <LocaleScope>
      <LocalizedVirtualSearchGrid {...props} />
    </LocaleScope>
  );
}

function LocalizedVirtualSearchGrid({
  results,
  onOpenManga,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
  density = 'grid',
  lateNumbers = false,
  gridProps,
  roving = false,
  reveal = false,
}: VirtualSearchGridProps) {
  const { t } = useLingui();
  const resultsLabel = t({ id: 'searchGrid.label', message: 'Search results' });
  const containerRef = useRef<HTMLElement>(null);
  const { scrollParent, isMeasured } = useScrollParent(containerRef);
  const containerWidth = useContainerWidth(containerRef);
  const deviceLayout = useLayoutStore((state) => state.deviceLayout);
  const tabletOrDesktop = deviceLayout !== 'mobile';
  const scrollMargin = useScrollMargin(containerRef, scrollParent);

  const columnCount = getSearchColumnCount(containerWidth, tabletOrDesktop);
  const rowGap = getSearchRowGap(tabletOrDesktop);
  const rowCount = getSearchRowCount(results.length, columnCount);
  const estimateRowSize = useMemo(
    () => getCoverGridRowHeight(containerWidth, columnCount, rowGap),
    [containerWidth, columnCount, rowGap],
  );
  const shouldVirtualize =
    results.length >= VIRTUALIZE_MIN_ITEMS && scrollParent !== null && containerWidth > 0;

  // The roving hook's active index, mirrored into a ref the virtualizer reads while
  // windowing: useRovingGrid is called after the virtualizer (it needs its
  // scrollToIndex), so the extractor cannot read the hook's state directly. The ref
  // starts at the hook's default (0) and onActiveIndexChange keeps it current.
  const activeIndexRef = useRef(0);
  // Keep the active row mounted outside the visible window (the useRovingGrid
  // contract): a manual scroll must never unmount the grid's only tab stop or the
  // element holding focus. Only a roving grid pays for the extra mounted row; a
  // plain grid keeps the default window.
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const indexes = defaultRangeExtractor(range);
      if (results.length === 0) return indexes;
      const activeIndex = Math.min(activeIndexRef.current, results.length - 1);
      const activeRow = Math.floor(activeIndex / Math.max(1, columnCount));
      return indexes.includes(activeRow) ? indexes : [...indexes, activeRow];
    },
    [columnCount, results.length],
  );

  // oxlint-disable-next-line react/incompatible-library, react-hooks-js/incompatible-library -- TanStack Virtual returns imperative measure/getVirtualItems closures; skipping compiler memoization of this grid is the intended, documented behaviour (ruling recorded)
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollParent,
    // Read the scroll parent's live offset when virtualization turns on (e.g. crossing 48 items
    // on page 2 or mounting a secondary "More from shop" grid below an already-scrolled list);
    // TanStack Virtual's default `initialOffset: 0` otherwise calls `scrollTo({ top: 0 })`.
    initialOffset: () => scrollParent?.scrollTop ?? 0,
    estimateSize: () => estimateRowSize,
    // Key rows by column layout and row height so a layout change drops stale row measurements
    // instead of shrinking cached tall rows and dragging the restored scroll position upward.
    getItemKey: (index) => `${columnCount}:${estimateRowSize}:${index}`,
    gap: rowGap,
    overscan: 3,
    scrollMargin,
    enabled: shouldVirtualize && rowCount > 0,
    ...(roving ? { rangeExtractor } : {}),
  });

  const isVirtualized = shouldVirtualize;
  // Roving focus (opt-in): the hook always runs, but its props reach the cards only when
  // `roving` is set, so a plain grid keeps its plain tab walk. A virtualized target scrolls
  // its row into view first; a plain grid lets the focused card scroll itself into view.
  const rovingGrid = useRovingGrid<HTMLElement>({
    containerRef,
    count: results.length,
    columns: columnCount,
    onActiveIndexChange: (index) => {
      activeIndexRef.current = index;
    },
    ...(isVirtualized
      ? {
          scrollToIndex: (index: number) => {
            const row = Math.floor(index / Math.max(1, columnCount));
            // The virtualizer does not know the pinned phone search bar, so a row above the
            // window stops below that bar here.
            const pinned =
              containerRef.current === null
                ? 0
                : Number.parseFloat(
                    getComputedStyle(containerRef.current).getPropertyValue('--pinned-bar-height'),
                  ) || 0;
            const top = scrollMargin + row * (estimateRowSize + rowGap) - pinned;
            if (pinned > 0 && top < (virtualizer.scrollOffset ?? 0)) {
              virtualizer.scrollToOffset(Math.max(0, top));
            } else {
              virtualizer.scrollToIndex(row);
            }
          },
        }
      : {}),
  });
  // m10: a new result set rises in on the stagger law. Keyed by the result ids, so scrolling
  // and virtual recycling never replay it; reduced motion shows every card at once (the hook).
  const revealKey = useMemo(() => results.map((manga) => manga.id).join('\u0000'), [results]);
  const revealRef = useGridStaggerReveal(
    revealKey,
    reveal && results.length > 0,
    '[data-manga-card]',
  );
  const setSectionRef = useCallback(
    (node: HTMLElement | null) => {
      containerRef.current = node;
      revealRef.current = node;
    },
    [revealRef],
  );
  // Before the first measurement only the first screenful can be trusted; the cap keeps a
  // large set from mounting every card for a frame.
  const fallbackResults = isMeasured ? results : results.slice(0, FALLBACK_CARD_LIMIT);

  const renderCard = (manga: MangaIdentity, index: number) => {
    const sourceLabel = librarySourceLabel(manga, sourceLabels);
    const itemProps = roving ? rovingGrid.getItemProps(index) : undefined;
    const pressButtonProps =
      itemProps === undefined
        ? undefined
        : {
            ...itemProps,
            onFocus: () => {
              itemProps.onFocus();
              useQuickLookStore.getState().follow({ mangaId: manga.id, manga });
            },
            onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
              if (event.target === event.currentTarget && isQuickLookToggleKey(event)) {
                event.preventDefault();
                useQuickLookStore.getState().toggle({ mangaId: manga.id, manga });
                return;
              }
              itemProps.onKeyDown(event);
            },
          };
    return (
      <ResultCard
        key={manga.id}
        manga={manga}
        density={density}
        lateNumbers={typeof lateNumbers === 'function' ? lateNumbers(manga) : lateNumbers}
        {...(sourceLabel === undefined ? {} : { sourceLabel })}
        {...(pressButtonProps === undefined ? {} : { pressButtonProps })}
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
      <div className="@container cover-grid-inset">
        <section
          ref={setSectionRef}
          aria-label={resultsLabel}
          data-testid="search-results-grid"
          className={BROWSE_GRID_CLASSES}
          {...gridProps}
        >
          {fallbackResults.map((manga, index) => renderCard(manga, index))}
        </section>
      </div>
    );
  }

  return (
    <div className="@container cover-grid-inset">
      <section
        ref={setSectionRef}
        aria-label={resultsLabel}
        data-testid="search-results-grid"
        {...gridProps}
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
            const rowItems = results.slice(startIndex, startIndex + columnCount);

            return (
              <div
                // Keep the React key stable across width/row-height changes so resizing
                // (e.g., opening Quick Look) preserves card DOM nodes and keyboard focus;
                // `virtualRow.key` still resets TanStack Virtual's itemSizeCache.
                key={virtualRow.index}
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
                {rowItems.map((manga, offset) => renderCard(manga, startIndex + offset))}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
