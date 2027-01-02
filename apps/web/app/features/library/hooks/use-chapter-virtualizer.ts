import { useRef, type RefObject } from 'react';
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import { useContainerWidth } from './use-container-width.js';
import { useScrollMargin } from './use-scroll-margin.js';
import { useScrollParent } from './use-scroll-parent.js';

/**
 * Rows below this count stay a plain list. A detail page with a handful of
 * chapters reads better unvirtualized, and jsdom renders no layout to window
 * against; large libraries (the 138-chapter case) window at this boundary.
 */
const CHAPTER_VIRTUALIZE_MIN_ROWS = 40;

/** First-paint estimate for one row; `measureElement` corrects each mounted row. */
const CHAPTER_ROW_ESTIMATE_PX = 64;

/**
 * Overscan lines above and below the viewport. Fast 120Hz mobile Safari momentum scrolls can
 * advance over 1,000px on the compositor before the main thread commits, so 1-column mobile lists
 * keep 16 overscan lines (~1,024px) while multi-column desktop lists scale down per column
 * (8 lines at 2 columns = 16 chapter rows) to keep mounted DOM rows bounded (< 40).
 */
const CHAPTER_VIRTUALIZE_OVERSCAN_SINGLE = 16;
const CHAPTER_VIRTUALIZE_OVERSCAN_MIN = 8;

function chapterOverscan(columns: number): number {
  return columns <= 1
    ? CHAPTER_VIRTUALIZE_OVERSCAN_SINGLE
    : Math.max(
        CHAPTER_VIRTUALIZE_OVERSCAN_MIN,
        Math.floor(CHAPTER_VIRTUALIZE_OVERSCAN_SINGLE / columns),
      );
}

function shouldVirtualizeChapters(rowCount: number): boolean {
  return rowCount >= CHAPTER_VIRTUALIZE_MIN_ROWS;
}

/**
 * Recovery window when `virtualizer.getVirtualItems()` transiently returns empty while rows
 * exist (for example, when the scroll container briefly reports zero height during a route
 * transition or Safari viewport chrome resize). Computes a bounded slice around the current
 * scroll offset so the bordered list container never renders as an empty dark box.
 */
function fallbackVirtualRows(
  lineCount: number,
  scrollTop: number,
  scrollMargin: number,
  overscan: number,
): readonly VirtualItem[] {
  if (lineCount <= 0) return [];
  const relativeOffset = Math.max(0, scrollTop - scrollMargin);
  const anchor = Math.min(lineCount - 1, Math.floor(relativeOffset / CHAPTER_ROW_ESTIMATE_PX));
  const start = Math.max(0, anchor - overscan);
  const end = Math.min(lineCount - 1, anchor + overscan + 12);
  const items: VirtualItem[] = [];
  for (let index = start; index <= end; index += 1) {
    const rowStart = scrollMargin + index * CHAPTER_ROW_ESTIMATE_PX;
    items.push({
      key: index,
      index,
      start: rowStart,
      end: rowStart + CHAPTER_ROW_ESTIMATE_PX,
      size: CHAPTER_ROW_ESTIMATE_PX,
      lane: 0,
    });
  }
  return items;
}

export interface ChapterVirtualizer {
  /** Attach to the element that holds the list, there before the list and as wide as it is. */
  readonly regionRef: RefObject<HTMLElement | null>;
  /** How many chapters stand side by side in one line of the list. */
  readonly columns: number;
  /** Attach to the list element in both the plain and the windowed path. */
  readonly containerRef: RefObject<HTMLOListElement | null>;
  /** True once a scroll parent is known and the row count crosses the threshold. */
  readonly isVirtualized: boolean;
  /** Offset of the list inside its scroll parent; subtract it from row start. */
  readonly scrollMargin: number;
  readonly totalSize: number;
  /** The lines in the window; each holds `columns` chapters. */
  readonly rows: readonly VirtualItem[];
  readonly measureRow: (node: Element | null) => void;
  /** Scroll a row into the window so the caller can move focus to it. */
  readonly scrollToRow: (index: number) => void;
}

/** The narrowest a chapter's column gets once there is more than one: 448px. */
const CHAPTER_COLUMN_MIN_PX = 448;
const CHAPTER_COLUMNS_MAX = 4;

/** One column on a phone or tablet, two from 896px of list, up to four. A few chapters keep a column's width. */
function chapterColumns(width: number): number {
  const fitting = Math.floor(width / CHAPTER_COLUMN_MIN_PX);
  return Math.max(1, Math.min(fitting, CHAPTER_COLUMNS_MAX));
}

/**
 * Window a uniform-height chapter list inside the page's single scroll parent.
 * Presentational only: the caller still owns the sorted rows and the data layer
 * is untouched. The window follows the scroll position; the caller moves focus
 * through unmounted rows with `scrollToRow`.
 */
export function useChapterVirtualizer(rowCount: number): ChapterVirtualizer {
  const regionRef = useRef<HTMLElement>(null);
  const containerRef = useRef<HTMLOListElement>(null);
  const columns = chapterColumns(useContainerWidth(regionRef));
  const lineCount = Math.ceil(rowCount / columns);
  // Observe `regionRef` (always mounted) instead of `containerRef` (`<ol>` unmounts while loading
  // or filtered empty), so chapters arriving asynchronously still attach to the scroll parent.
  const { scrollParent } = useScrollParent(regionRef);
  const scrollMargin = useScrollMargin(containerRef, scrollParent, rowCount > 0);
  const isVirtualized = scrollParent !== null && shouldVirtualizeChapters(rowCount);
  const overscan = chapterOverscan(columns);

  // oxlint-disable-next-line react/incompatible-library, react-hooks-js/incompatible-library -- TanStack Virtual returns imperative measure/getVirtualItems closures; skipping compiler memoization of this list is the intended, documented behaviour (ruling recorded)
  const virtualizer = useVirtualizer({
    count: lineCount,
    getScrollElement: () => scrollParent,
    initialOffset: () => scrollParent?.scrollTop ?? 0,
    estimateSize: () => CHAPTER_ROW_ESTIMATE_PX,
    overscan,
    scrollMargin,
    // Keep passive scroll events off synchronous `flushSync` commits so iOS Safari 120Hz
    // momentum scrolling never stalls the main thread and leaves blank gaps.
    useFlushSync: false,
    enabled: isVirtualized,
  });

  const virtualRows = isVirtualized ? virtualizer.getVirtualItems() : [];
  const rows =
    isVirtualized && virtualRows.length === 0 && lineCount > 0
      ? fallbackVirtualRows(lineCount, scrollParent?.scrollTop ?? 0, scrollMargin, overscan)
      : virtualRows;
  const totalSize =
    virtualizer.getTotalSize() || (isVirtualized ? lineCount * CHAPTER_ROW_ESTIMATE_PX : 0);

  return {
    regionRef,
    columns,
    containerRef,
    isVirtualized,
    scrollMargin,
    totalSize,
    rows,
    measureRow: virtualizer.measureElement,
    scrollToRow: (index) => {
      // `scrollToIndex` measures in list-local coordinates here, so a row
      // outside the window lands one list-offset short. Scroll the absolute
      // position instead; chapter rows are uniform, so the average is exact.
      const size = totalSize;
      const lineHeight = lineCount > 0 ? size / lineCount : CHAPTER_ROW_ESTIMATE_PX;
      virtualizer.scrollToOffset(scrollMargin + Math.floor(index / columns) * lineHeight);
    },
  };
}
