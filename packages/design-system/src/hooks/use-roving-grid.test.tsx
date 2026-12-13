import * as React from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { nextGridIndex, useRovingGrid } from './use-roving-grid.js';

// jsdom has no layout: a plain (unvirtualized) grid scrolls its item into view before focusing it.
beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
});

const shape = { count: 23, columns: 5, pageRows: 2, rtl: false };
const key = (name: string, ctrlKey = false) => ({ key: name, ctrlKey });

describe('nextGridIndex', () => {
  it('steps one item horizontally and carries across row ends, clamped at the grid edges', () => {
    expect(nextGridIndex(4, key('ArrowRight'), shape)).toBe(5);
    expect(nextGridIndex(5, key('ArrowLeft'), shape)).toBe(4);
    expect(nextGridIndex(0, key('ArrowLeft'), shape)).toBe(0);
    expect(nextGridIndex(22, key('ArrowRight'), shape)).toBe(22);
  });

  it('swaps the horizontal arrows in right-to-left layout', () => {
    expect(nextGridIndex(4, key('ArrowLeft'), { ...shape, rtl: true })).toBe(5);
    expect(nextGridIndex(4, key('ArrowRight'), { ...shape, rtl: true })).toBe(3);
  });

  it('moves vertically by the column count, keeping the column', () => {
    expect(nextGridIndex(7, key('ArrowDown'), shape)).toBe(12);
    expect(nextGridIndex(12, key('ArrowUp'), shape)).toBe(7);
    expect(nextGridIndex(2, key('ArrowUp'), shape)).toBe(2);
  });

  it('lands on the last item when ArrowDown enters a short last row, and stays on the last row', () => {
    // Rows: 0-4, 5-9, 10-14, 15-19, 20-22. Column 4 of row 3 (19) has no item below it.
    expect(nextGridIndex(19, key('ArrowDown'), shape)).toBe(22);
    expect(nextGridIndex(21, key('ArrowDown'), shape)).toBe(21);
  });

  it('keeps Home and End in the row; with Control they reach the first and last item', () => {
    expect(nextGridIndex(13, key('Home'), shape)).toBe(10);
    expect(nextGridIndex(13, key('End'), shape)).toBe(14);
    expect(nextGridIndex(21, key('End'), shape)).toBe(22);
    expect(nextGridIndex(13, key('Home', true), shape)).toBe(0);
    expect(nextGridIndex(13, key('End', true), shape)).toBe(22);
  });

  it('pages by the visible rows, keeping the column, clamped to the first and last rows', () => {
    expect(nextGridIndex(2, key('PageDown'), shape)).toBe(12);
    expect(nextGridIndex(12, key('PageDown'), shape)).toBe(22);
    expect(nextGridIndex(13, key('PageDown'), shape)).toBe(22);
    expect(nextGridIndex(17, key('PageUp'), shape)).toBe(7);
    expect(nextGridIndex(7, key('PageUp'), shape)).toBe(2);
  });

  it('ignores other keys and empty grids', () => {
    expect(nextGridIndex(3, key('a'), shape)).toBeNull();
    expect(nextGridIndex(3, key('Enter'), shape)).toBeNull();
    expect(nextGridIndex(0, key('ArrowRight'), { ...shape, count: 0 })).toBeNull();
  });
});

/*
 * A unit-simulated virtualized grid: jsdom has no layout or scrolling, so the window is state the
 * fixture's `scrollToIndex` moves, as TanStack Virtual's would. Only the rows in the window (plus
 * the active row, the `rangeExtractor` rule) are mounted; a key that leaves the window must scroll
 * it, wait for the item to mount and then focus it.
 */
const COUNT = 500;
const COLUMNS = 5;
const VISIBLE_ROWS = 4;

function VirtualGrid({
  onScrollTo,
  stuck = false,
}: {
  onScrollTo?: (index: number) => void;
  /** The window never moves, so a target outside it never mounts (a broken or slow virtualizer). */
  stuck?: boolean;
}) {
  const [firstRow, setFirstRow] = React.useReducer((_: number, next: number) => next, 0);
  const firstRowRef = React.useRef(0);
  const scrollToIndex = (index: number) => {
    onScrollTo?.(index);
    if (stuck) return;
    const row = Math.floor(index / COLUMNS);
    const current = firstRowRef.current;
    const next =
      row < current ? row : row >= current + VISIBLE_ROWS ? row - VISIBLE_ROWS + 1 : current;
    firstRowRef.current = next;
    // The virtualizer re-renders asynchronously after the scroll, like a scroll event would.
    queueMicrotask(() => setFirstRow(next));
  };
  const grid = useRovingGrid({
    count: COUNT,
    columns: COLUMNS,
    pageRows: VISIBLE_ROWS,
    scrollToIndex,
  });
  const activeRow = Math.floor(grid.activeIndex / COLUMNS);
  const rows = new Set<number>();
  for (let row = firstRow; row < firstRow + VISIBLE_ROWS; row += 1) rows.add(row);
  rows.add(activeRow);

  return (
    <section ref={grid.containerRef} aria-label="Library">
      {Array.from({ length: COUNT / COLUMNS }, (_, row) => row)
        .filter((row) => rows.has(row))
        .map((row) => (
          <div key={row}>
            {Array.from({ length: COLUMNS }, (_, column) => {
              const index = row * COLUMNS + column;
              return (
                <button key={index} type="button" {...grid.getItemProps(index)}>
                  {`Title ${index + 1}`}
                </button>
              );
            })}
          </div>
        ))}
    </section>
  );
}

const cell = (index: number) => screen.getByRole('button', { name: `Title ${index + 1}` });
const mounted = (index: number) => screen.queryByRole('button', { name: `Title ${index + 1}` });

describe('useRovingGrid over a virtualized 500-item grid (unit-simulated window)', () => {
  it('is one tab stop: only the active item is tabbable', async () => {
    const user = userEvent.setup();
    render(<VirtualGrid />);
    await user.tab();
    expect(cell(0)).toHaveFocus();
    expect(screen.getAllByRole('button').filter((item) => item.tabIndex === 0)).toHaveLength(1);
  });

  it('moves by arrows: right and left by one, down and up by the column count', async () => {
    const user = userEvent.setup();
    render(<VirtualGrid />);
    await user.tab();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(cell(2)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(cell(7)).toHaveFocus();
    expect(cell(7)).toHaveAttribute('tabindex', '0');
    expect(cell(2)).toHaveAttribute('tabindex', '-1');
    await user.keyboard('{ArrowUp}{ArrowLeft}');
    expect(cell(1)).toHaveFocus();
  });

  it('keeps Home and End within the row', async () => {
    const user = userEvent.setup();
    render(<VirtualGrid />);
    await user.tab();
    await user.keyboard('{ArrowDown}{ArrowRight}{ArrowRight}{End}');
    expect(cell(9)).toHaveFocus();
    await user.keyboard('{Home}');
    expect(cell(5)).toHaveFocus();
  });

  it('reaches the last item with Control+End: it scrolls the window first, then focuses once mounted', async () => {
    const user = userEvent.setup();
    const onScrollTo = vi.fn<(index: number) => void>();
    render(<VirtualGrid onScrollTo={onScrollTo} />);
    await user.tab();
    expect(mounted(499)).toBeNull();
    await user.keyboard('{Control>}{End}{/Control}');
    expect(onScrollTo).toHaveBeenLastCalledWith(499);
    await waitFor(() => expect(cell(499)).toHaveFocus());
    // The first rows left the window.
    expect(mounted(0)).toBeNull();

    await user.keyboard('{Control>}{Home}{/Control}');
    await waitFor(() => expect(cell(0)).toHaveFocus());
    expect(mounted(499)).toBeNull();
  });

  it('pages by the visible rows, out of the window and back', async () => {
    const user = userEvent.setup();
    render(<VirtualGrid />);
    await user.tab();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    // Rows 0-3 are mounted; PageDown twice lands on row 8, column 2.
    await user.keyboard('{PageDown}');
    await waitFor(() => expect(cell(22)).toHaveFocus());
    await user.keyboard('{PageDown}');
    await waitFor(() => expect(cell(42)).toHaveFocus());
    expect(mounted(2)).toBeNull();
    // Two presses before the first target has mounted: the second steps on from that target.
    await user.keyboard('{PageUp}{PageUp}');
    await waitFor(() => expect(cell(2)).toHaveFocus());
  });

  it('drops a target that never mounts: the next key steps from the item that holds focus', async () => {
    const user = userEvent.setup();
    const onScrollTo = vi.fn<(index: number) => void>();
    render(<VirtualGrid stuck onScrollTo={onScrollTo} />);
    await user.tab();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(cell(15)).toHaveFocus();

    await user.keyboard('{Control>}{End}{/Control}');
    expect(onScrollTo).toHaveBeenLastCalledWith(499);
    // Past the mount budget (12 frames): item 500 never appeared and focus stayed put.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(mounted(499)).toBeNull();
    expect(cell(15)).toHaveFocus();
    expect(cell(15)).toHaveAttribute('tabindex', '0');

    // From 15, not from the abandoned 499 (which would aim at 494 and 479, never mounted).
    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(cell(10)).toHaveFocus());
    await user.keyboard('{PageUp}');
    await waitFor(() => expect(cell(0)).toHaveFocus());
    expect(onScrollTo).not.toHaveBeenCalledWith(494);
  });

  it('walks down past the window one row at a time without losing focus', async () => {
    const user = userEvent.setup();
    render(<VirtualGrid />);
    await user.tab();
    const steps = Array.from({ length: 10 }, (_, step) => step + 1);
    await steps.reduce(async (previous, step) => {
      await previous;
      await user.keyboard('{ArrowDown}');
      await waitFor(() => expect(cell(step * COLUMNS)).toHaveFocus());
    }, Promise.resolve());
  });

  it('takes the roving index from a pointer focus and ignores keys typed into a nested control', async () => {
    const user = userEvent.setup();
    function WithField() {
      const grid = useRovingGrid({ count: 4, columns: 2, pageRows: 1 });
      return (
        <section ref={grid.containerRef} aria-label="Small">
          <button type="button" {...grid.getItemProps(0)}>
            One
          </button>
          <div {...grid.getItemProps(1)}>
            <input aria-label="Rename" />
          </div>
          <button type="button" {...grid.getItemProps(2)}>
            Three
          </button>
          <button type="button" {...grid.getItemProps(3)}>
            Four
          </button>
        </section>
      );
    }
    render(<WithField />);
    await user.click(screen.getByRole('button', { name: 'Three' }));
    expect(screen.getByRole('button', { name: 'Three' })).toHaveAttribute('tabindex', '0');
    await user.click(screen.getByRole('textbox', { name: 'Rename' }));
    await user.keyboard('{ArrowLeft}{Home}');
    expect(screen.getByRole('textbox', { name: 'Rename' })).toHaveFocus();
  });
});
