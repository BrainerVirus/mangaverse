import { useCallback, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useStateReducer } from './use-state-reducer.js';

/** The keys the grid answers, with the modifiers that change them. */
interface GridKey {
  readonly key: string;
  /** Control (or Command): Home and End reach the first and last item of the whole grid. */
  readonly ctrlKey: boolean;
}

interface GridShape {
  readonly count: number;
  readonly columns: number;
  /** Rows PageUp and PageDown move by. */
  readonly pageRows: number;
  /** Right-to-left layout: ArrowLeft moves forward. */
  readonly rtl: boolean;
}

/**
 * The index a key moves to from `index`, or `null` when the key is not a grid key (so the event is
 * left alone). Items flow row by row: ArrowLeft and ArrowRight step one item and carry across row
 * ends; ArrowUp and ArrowDown keep the column (ArrowDown into a short last row lands on its last
 * item); Home and End stay in the row; with Control they reach the first and last item; PageUp and
 * PageDown move `pageRows` rows and keep the column. Every result is clamped to the grid.
 */
export function nextGridIndex(
  index: number,
  { key, ctrlKey }: GridKey,
  shape: GridShape,
): number | null {
  const { count, rtl } = shape;
  if (count <= 0) return null;
  const columns = Math.max(1, Math.floor(shape.columns));
  const pageRows = Math.max(1, Math.floor(shape.pageRows));
  const last = count - 1;
  const current = Math.min(Math.max(index, 0), last);
  const row = Math.floor(current / columns);
  const column = current % columns;
  const lastRow = Math.floor(last / columns);
  const inRow = (target: number) => Math.min(target * columns + column, last);

  switch (key) {
    case 'ArrowRight':
      return Math.min(Math.max(current + (rtl ? -1 : 1), 0), last);
    case 'ArrowLeft':
      return Math.min(Math.max(current + (rtl ? 1 : -1), 0), last);
    case 'ArrowDown':
      return row < lastRow ? inRow(row + 1) : current;
    case 'ArrowUp':
      return row > 0 ? inRow(row - 1) : current;
    case 'Home':
      return ctrlKey ? 0 : row * columns;
    case 'End':
      return ctrlKey ? last : Math.min(row * columns + columns - 1, last);
    case 'PageDown':
      return inRow(Math.min(row + pageRows, lastRow));
    case 'PageUp':
      return inRow(Math.max(row - pageRows, 0));
    default:
      return null;
  }
}

/** How many animation frames a focus waits for a virtualized item to mount. */
const MOUNT_FRAMES = 12;

export interface RovingGridOptions<Container extends HTMLElement = HTMLElement> {
  /**
   * The scrolling container's ref, when the caller already holds one (the ref TanStack Virtual's
   * `getScrollElement` reads). Without it the hook makes one; attach the returned `containerRef`.
   */
  readonly containerRef?: RefObject<Container | null> | undefined;
  /** How many items the grid holds, mounted or not. */
  readonly count: number;
  /** Items per row, as the layout currently places them. */
  readonly columns: number;
  /**
   * Rows PageUp and PageDown move by: a number, or a function read at key time (such as the rows
   * the scroller shows now). Defaults to the rows that fit the container, measured from the active
   * item; 1 where nothing can be measured.
   */
  readonly pageRows?: number | (() => number) | undefined;
  /**
   * Brings an index into view before it takes focus, such as TanStack Virtual's
   * `virtualizer.scrollToIndex(Math.floor(index / columns))`. It may mount the item later: focus
   * then waits for it for a few frames. Without it, a mounted item scrolls itself into view.
   */
  readonly scrollToIndex?: ((index: number) => void) | undefined;
  /**
   * The element of a mounted index, or `null` while it is not mounted. Defaults to the element with
   * `data-roving-index` inside the container.
   */
  readonly getItemElement?: ((index: number) => HTMLElement | null) | undefined;
  /** The roving index at first (default 0). */
  readonly defaultActiveIndex?: number | undefined;
  /** Runs whenever the roving index moves: when another item takes focus, by a key or a pointer. */
  readonly onActiveIndexChange?: ((index: number) => void) | undefined;
  /** Reading direction; in `rtl` the horizontal arrows swap. */
  readonly dir?: 'ltr' | 'rtl' | undefined;
}

export interface RovingGrid<Container extends HTMLElement> {
  /** The one index that holds the tab stop, clamped to the grid. */
  readonly activeIndex: number;
  /** Attach to the scrolling container that holds the items. */
  readonly containerRef: RefObject<Container | null>;
  /**
   * Spread on each rendered item (a focusable element such as a button or link): the roving
   * `tabIndex`, its index, focus tracking and the grid keys.
   */
  readonly getItemProps: (index: number) => {
    readonly tabIndex: 0 | -1;
    readonly 'data-roving-index': number;
    readonly onFocus: () => void;
    readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  };
  /** Scrolls an index into view, then focuses it once it is mounted. */
  readonly focusIndex: (index: number) => void;
}

/**
 * Roving focus over a grid of `count` items laid out `columns` per row, for a virtualized grid
 * (TanStack Virtual) or a plain one. The grid is one tab stop; the keys move one roving index
 * (see `nextGridIndex`) and the hook scrolls that index into view before it focuses it, so the
 * target may be outside the rendered window. Keep the active item mounted while it scrolls out
 * (TanStack Virtual's `rangeExtractor`, adding the active row) so the grid never loses its tab
 * stop. Modelled on the chapter list's roving rows (MangaChapterList.tsx).
 */
export function useRovingGrid<Container extends HTMLElement = HTMLDivElement>({
  containerRef: externalRef,
  count,
  columns,
  pageRows,
  scrollToIndex,
  getItemElement,
  defaultActiveIndex = 0,
  onActiveIndexChange,
  dir = 'ltr',
}: RovingGridOptions<Container>): RovingGrid<Container> {
  const ownRef = useRef<Container | null>(null);
  const containerRef = externalRef ?? ownRef;
  const [storedIndex, setStoredIndex] = useStateReducer(
    (_: number, next: number) => next,
    defaultActiveIndex,
  );
  const activeIndex = count <= 0 ? 0 : Math.min(Math.max(storedIndex, 0), count - 1);
  // The newest pending focus: a later key press replaces it, so a stale frame never steals focus.
  const pending = useRef<{ index: number } | null>(null);

  const elementAt = useCallback(
    (index: number): HTMLElement | null =>
      getItemElement !== undefined
        ? getItemElement(index)
        : (containerRef.current?.querySelector<HTMLElement>(`[data-roving-index="${index}"]`) ??
          null),
    [containerRef, getItemElement],
  );

  const activate = useCallback(
    (index: number) => {
      if (index === storedIndex) return;
      setStoredIndex(index);
      onActiveIndexChange?.(index);
    },
    [onActiveIndexChange, setStoredIndex, storedIndex],
  );

  const focusIndex = useCallback(
    (index: number) => {
      if (count <= 0) return;
      const target = Math.min(Math.max(index, 0), count - 1);
      // The tab stop moves when the target takes focus (its `onFocus`), not before: until then the
      // focused item stays the active one, so a virtualizer that keeps the active row mounted keeps
      // focus on the page while the target scrolls in.
      const request = { index: target };
      pending.current = request;
      if (scrollToIndex !== undefined) scrollToIndex(target);
      const tryFocus = (): boolean => {
        if (pending.current !== request) return true;
        const element = elementAt(target);
        if (element === null) return false;
        pending.current = null;
        if (scrollToIndex === undefined)
          element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        element.focus({ preventScroll: scrollToIndex !== undefined });
        return true;
      };
      if (tryFocus()) return;
      // Outside the rendered window: the scroll mounts it on a later frame.
      // If it never mounts within the budget, the request is dropped: the next key then steps from
      // the item that actually holds focus (the active one, since the tab stop only moves on
      // focus), never from a target the person cannot see. A newer request is left alone.
      let frames = 0;
      const step = () => {
        frames += 1;
        if (tryFocus()) return;
        if (frames < MOUNT_FRAMES) requestAnimationFrame(step);
        else if (pending.current === request) pending.current = null;
      };
      requestAnimationFrame(step);
    },
    [count, elementAt, scrollToIndex],
  );

  const resolvePageRows = useCallback((): number => {
    if (typeof pageRows === 'number') return pageRows;
    if (typeof pageRows === 'function') return pageRows();
    const container = containerRef.current;
    const item = elementAt(activeIndex);
    const itemHeight = item?.getBoundingClientRect().height ?? 0;
    const viewHeight = container?.clientHeight ?? 0;
    return itemHeight > 0 && viewHeight > 0 ? Math.max(1, Math.floor(viewHeight / itemHeight)) : 1;
  }, [activeIndex, containerRef, elementAt, pageRows]);

  const onItemKeyDown = useCallback(
    (index: number, event: KeyboardEvent<HTMLElement>) => {
      // Keys typed into a control inside an item (a text field) stay with it.
      if (event.defaultPrevented || event.altKey || event.target !== event.currentTarget) return;
      // A key pressed while an earlier target is still mounting steps on from that target, not
      // from the item that kept focus in the meantime.
      const from = pending.current?.index ?? index;
      const next = nextGridIndex(
        from,
        { key: event.key, ctrlKey: event.ctrlKey || event.metaKey },
        { count, columns, pageRows: resolvePageRows(), rtl: dir === 'rtl' },
      );
      if (next === null) return;
      event.preventDefault();
      focusIndex(next);
    },
    [columns, count, dir, focusIndex, resolvePageRows],
  );

  const getItemProps = useCallback(
    (index: number) => ({
      tabIndex: index === activeIndex ? (0 as const) : (-1 as const),
      'data-roving-index': index,
      onFocus: () => activate(index),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => onItemKeyDown(index, event),
    }),
    [activate, activeIndex, onItemKeyDown],
  );

  return { activeIndex, containerRef, getItemProps, focusIndex };
}
