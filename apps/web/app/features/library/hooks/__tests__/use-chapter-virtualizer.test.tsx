/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useChapterVirtualizer } from '../use-chapter-virtualizer.js';

const virtualizerMocks = vi.hoisted(() => ({
  returnEmptyItems: false,
  lastOptions: undefined as
    | {
        readonly count: number;
        readonly overscan?: number;
        readonly scrollMargin?: number;
        readonly useFlushSync?: boolean;
        readonly enabled?: boolean;
      }
    | undefined,
}));

vi.mock('@tanstack/react-virtual', () => {
  const measureElement = vi.fn<(...args: unknown[]) => unknown>();
  const scrollToOffset = vi.fn<(...args: unknown[]) => unknown>();
  return {
    useVirtualizer: (options: {
      count: number;
      overscan?: number;
      scrollMargin?: number;
      useFlushSync?: boolean;
      enabled?: boolean;
    }) => {
      virtualizerMocks.lastOptions = options;
      return {
        getTotalSize: () => options.count * 64,
        getVirtualItems: () =>
          options.enabled === false || virtualizerMocks.returnEmptyItems
            ? []
            : Array.from({ length: Math.min(options.count, 5) }, (_, index) => ({
                key: index,
                index,
                start: (options.scrollMargin ?? 0) + index * 64,
                end: (options.scrollMargin ?? 0) + (index + 1) * 64,
                size: 64,
                lane: 0,
              })),
        measureElement,
        scrollToOffset,
      };
    },
  };
});

class MockResizeObserver {
  observe() {}
  disconnect() {}
}

function Harness({ rowCount }: { readonly rowCount: number }) {
  const { regionRef, containerRef, isVirtualized, scrollMargin, rows, totalSize } =
    useChapterVirtualizer(rowCount);
  return (
    <section ref={regionRef} data-testid="region">
      {rowCount > 0 ? (
        <ol
          ref={containerRef}
          data-testid="list"
          data-virtualized={String(isVirtualized)}
          data-margin={String(scrollMargin)}
          data-rows={String(rows.length)}
          data-total-size={String(totalSize)}
        />
      ) : (
        <div data-testid="empty" />
      )}
    </section>
  );
}

beforeEach(() => {
  virtualizerMocks.returnEmptyItems = false;
  virtualizerMocks.lastOptions = undefined;
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  const realGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    if (element instanceof HTMLElement && element.dataset.testid === 'scroller') {
      return { overflow: '', overflowY: 'auto' } as CSSStyleDeclaration;
    }
    return realGetComputedStyle(element);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useChapterVirtualizer', () => {
  it('Given chapters arrive after an initial empty mount, Then scrollParent and scrollMargin still bind and virtualization activates', () => {
    const { rerender } = render(
      <div data-testid="scroller" className="overflow-y-auto">
        <Harness rowCount={0} />
      </div>,
    );

    expect(screen.getByTestId('empty')).toBeInTheDocument();

    const scroller = screen.getByTestId('scroller');
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 852,
      left: 0,
      right: 393,
      width: 393,
      height: 852,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    vi.spyOn(HTMLOListElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 640.3333333,
      bottom: 19520.3333333,
      left: 16,
      right: 377,
      width: 361,
      height: 18880,
      x: 16,
      y: 640.3333333,
      toJSON: () => ({}),
    });

    rerender(
      <div data-testid="scroller" className="overflow-y-auto">
        <Harness rowCount={295} />
      </div>,
    );

    const list = screen.getByTestId('list');
    expect(list).toHaveAttribute('data-virtualized', 'true');
    // Subpixel 640.3333333 rounds to integer 640 to stop 3x DPR scroll jitter.
    expect(list).toHaveAttribute('data-margin', '640');
    expect(virtualizerMocks.lastOptions?.overscan).toBeGreaterThanOrEqual(20);
    expect(virtualizerMocks.lastOptions?.useFlushSync).toBe(false);
  });

  it('Given the virtualizer transiently returns no items for a populated list, Then fallback recovery rows render around the scroll offset instead of a blank box', () => {
    virtualizerMocks.returnEmptyItems = true;
    const { container } = render(
      <div data-testid="scroller" className="overflow-y-auto">
        <Harness rowCount={295} />
      </div>,
    );

    const scroller = container.querySelector('[data-testid="scroller"]') as HTMLElement;
    act(() => {
      scroller.scrollTop = 1600;
    });

    const list = screen.getByTestId('list');
    expect(list).toHaveAttribute('data-virtualized', 'true');
    expect(Number(list.getAttribute('data-rows'))).toBeGreaterThan(20);
    expect(Number(list.getAttribute('data-total-size'))).toBe(295 * 64);
  });
});
