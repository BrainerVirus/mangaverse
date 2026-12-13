import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { useRovingGrid } from '../src/hooks/use-roving-grid.js';

/*
 * A 500-item virtualized grid in a real scroller (Chromium, real layout and scrolling), windowed the
 * way TanStack Virtual windows a row virtualizer: only the rows in view plus one row of overscan are
 * mounted, rows are absolutely placed by their offset, and the row of the active item is always
 * kept (the `rangeExtractor` rule), so the grid never loses its tab stop. The DS takes no virtualizer
 * dependency; `scrollToIndex` here does what `virtualizer.scrollToIndex(row, { align: 'auto' })`
 * does.
 */
const COUNT = 500;
const COLUMNS = 5;
/** One row: a 56px cell plus the 8px gap. */
const ROW_HEIGHT = 64;
const ROWS = Math.ceil(COUNT / COLUMNS);
const OVERSCAN = 1;
/** The scroller's height (`h-80`). */
const VIEW_HEIGHT = 320;

function VirtualizedGrid() {
  const scrollerRef = React.useRef<HTMLElement | null>(null);
  const [scrollTop, setScrollTop] = React.useReducer((_: number, next: number) => next, 0);

  const scrollToIndex = (index: number) => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    const top = Math.floor(index / COLUMNS) * ROW_HEIGHT;
    const bottom = top + ROW_HEIGHT;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (bottom > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = bottom - scroller.clientHeight;
    }
    setScrollTop(scroller.scrollTop);
  };

  const grid = useRovingGrid<HTMLElement>({
    containerRef: scrollerRef,
    count: COUNT,
    columns: COLUMNS,
    pageRows: () => Math.max(1, Math.floor((scrollerRef.current?.clientHeight ?? 0) / ROW_HEIGHT)),
    scrollToIndex,
  });

  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(ROWS - 1, Math.ceil((scrollTop + VIEW_HEIGHT) / ROW_HEIGHT) + OVERSCAN);
  const rows = new Set<number>();
  for (let row = first; row <= last; row += 1) rows.add(row);
  rows.add(Math.floor(grid.activeIndex / COLUMNS));

  return (
    <div className="flex flex-col gap-2">
      <p id="grid-help" className="type-meta text-muted-foreground">
        Tab into the grid, then use the arrows, Home/End, Control+Home/End and PageUp/PageDown.
      </p>
      <section
        ref={scrollerRef}
        aria-label="Library"
        aria-describedby="grid-help"
        data-testid="scroller"
        className="relative h-80 w-full max-w-xl overflow-y-auto rounded-box edge bg-surface p-2"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div className="relative w-full" style={{ height: ROWS * ROW_HEIGHT }}>
          {Array.from({ length: ROWS }, (_, row) => row)
            .filter((row) => rows.has(row))
            .map((row) => (
              <div
                key={row}
                className="absolute inset-x-0 top-0 grid grid-cols-5 gap-2"
                style={{ transform: `translateY(${row * ROW_HEIGHT}px)` }}
              >
                {Array.from({ length: COLUMNS }, (_, column) => {
                  const index = row * COLUMNS + column;
                  if (index >= COUNT) return null;
                  return (
                    <button
                      key={index}
                      type="button"
                      {...grid.getItemProps(index)}
                      className="flex h-14 items-center justify-center rounded-control bg-muted type-label text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
                    >
                      {`Title ${index + 1}`}
                    </button>
                  );
                })}
              </div>
            ))}
        </div>
      </section>
    </div>
  );
}

const meta = {
  title: 'Hooks/useRovingGrid',
  component: VirtualizedGrid,
} satisfies Meta<typeof VirtualizedGrid>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A cell, found only while it is mounted. */
function cell(canvasElement: HTMLElement, index: number) {
  return within(canvasElement).getByRole('button', { name: `Title ${index + 1}` });
}

/** Whether a cell sits wholly inside the scroller's visible box. */
function inView(canvasElement: HTMLElement, index: number): boolean {
  const scroller = within(canvasElement).getByTestId('scroller').getBoundingClientRect();
  const box = cell(canvasElement, index).getBoundingClientRect();
  return box.top >= scroller.top - 1 && box.bottom <= scroller.bottom + 1;
}

/**
 * The 500-item roving acceptance (proposal W1.6) in a real browser: one tab stop; arrows by one
 * item and by the column count; Home/End in the row; Control+End scrolls the window to item 500
 * before focusing it (it was not mounted); PageDown/PageUp move by the rows in view; Control+Home
 * returns to the top. Far fewer than 500 cells are ever mounted.
 */
export const Virtualized500: Story = {
  play: async ({ canvasElement }) => {
    const scroller = within(canvasElement).getByTestId('scroller');
    await expect(within(scroller).getAllByRole('button').length).toBeLessThan(60);
    await expect(within(scroller).queryByRole('button', { name: 'Title 500' })).toBeNull();

    await userEvent.tab();
    await expect(cell(canvasElement, 0)).toHaveFocus();
    await expect(
      within(scroller)
        .getAllByRole('button')
        .filter((item) => item.tabIndex === 0),
    ).toHaveLength(1);

    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowDown}');
    await expect(cell(canvasElement, 7)).toHaveFocus();
    await userEvent.keyboard('{End}');
    await expect(cell(canvasElement, 9)).toHaveFocus();
    await userEvent.keyboard('{Home}');
    await expect(cell(canvasElement, 5)).toHaveFocus();

    // PageDown moves by the rows the scroller shows (its height less the theme's edge), keeping
    // the column.
    const page = Math.floor(scroller.clientHeight / ROW_HEIGHT);
    await expect(page).toBeGreaterThanOrEqual(3);
    const pagedDown = 5 + page * COLUMNS;
    await userEvent.keyboard('{PageDown}');
    await waitFor(() => expect(cell(canvasElement, pagedDown)).toHaveFocus());
    await expect(inView(canvasElement, pagedDown)).toBe(true);

    await userEvent.keyboard('{Control>}{End}{/Control}');
    await waitFor(() => expect(cell(canvasElement, 499)).toHaveFocus());
    await expect(inView(canvasElement, 499)).toBe(true);
    await expect(scroller.scrollTop).toBeGreaterThan(0);
    await expect(within(scroller).queryByRole('button', { name: 'Title 1' })).toBeNull();

    const pagedUp = 499 - page * COLUMNS;
    await userEvent.keyboard('{PageUp}');
    await waitFor(() => expect(cell(canvasElement, pagedUp)).toHaveFocus());
    await expect(inView(canvasElement, pagedUp)).toBe(true);

    await userEvent.keyboard('{Control>}{Home}{/Control}');
    await waitFor(() => expect(cell(canvasElement, 0)).toHaveFocus());
    await expect(scroller.scrollTop).toBe(0);
    await expect(within(scroller).getAllByRole('button').length).toBeLessThan(60);
  },
};

/** The same grid in the dark token set, focus on an inner cell. */
export const Virtualized500Dark: Story = {
  globals: { theme: 'dark' },
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    await expect(cell(canvasElement, 6)).toHaveFocus();
  },
};
