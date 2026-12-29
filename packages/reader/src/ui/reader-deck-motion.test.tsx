// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { ReaderChrome } from './index.js';

describe('ReaderChrome bottom deck motion and filmstrip performance', () => {
  afterEach(() => {
    setInAppReducedMotionPreference(false);
    cleanup();
    vi.restoreAllMocks();
  });

  it('Given phone chrome toggling visibility, Then the bottom deck runs GPU-composited enter/exit motion and stays inert with pointer-events-none when hidden', () => {
    const { container, rerender } = render(
      <ReaderChrome visible={false} currentPage={10} totalPages={40} phoneLayout />,
    );

    const toolbar = container.querySelector('[role="toolbar"]')!;
    const deckMotion = container.querySelector<HTMLElement>('[data-reader-deck-motion]')!;
    expect(toolbar).toHaveAttribute('inert');
    expect(toolbar).toHaveAttribute('aria-hidden', 'true');
    expect(toolbar.className).toContain('pointer-events-none');
    expect(deckMotion).toHaveAttribute('data-deck-state', 'hidden');
    expect(deckMotion.className).toContain('pointer-events-none');
    // Initial mount rests cleanly hidden with zero active will-change promotion.
    expect(deckMotion.style.opacity).toBe('0');
    expect(deckMotion.style.visibility).toBe('hidden');
    expect(deckMotion.style.willChange).toBe('');

    // Center tap shows chrome -> enter motion starts on GPU-composited transform + opacity.
    rerender(<ReaderChrome visible={true} currentPage={10} totalPages={40} phoneLayout />);
    expect(toolbar).not.toHaveAttribute('inert');
    expect(toolbar).toHaveAttribute('aria-hidden', 'false');
    expect(deckMotion).toHaveAttribute('data-deck-state', 'visible');
    expect(deckMotion.className).not.toContain('pointer-events-none');
    expect(deckMotion.style.visibility).toBe('visible');
    expect(deckMotion.style.willChange).toBe('transform, opacity');
    // Zero layout-heavy properties touched.
    expect(deckMotion.style.height).toBe('');
    expect(deckMotion.style.bottom).toBe('');

    // Center tap hides chrome -> immediate inert/pointer-events-none + GPU-composited exit motion.
    rerender(<ReaderChrome visible={false} currentPage={10} totalPages={40} phoneLayout />);
    expect(toolbar).toHaveAttribute('inert');
    expect(toolbar).toHaveAttribute('aria-hidden', 'true');
    expect(toolbar.className).toContain('pointer-events-none');
    expect(deckMotion).toHaveAttribute('data-deck-state', 'hidden');
    expect(deckMotion.className).toContain('pointer-events-none');
    expect(deckMotion.style.willChange).toBe('transform, opacity');
  });

  it('Given desktop SplitPlateChrome, Then the bottom plate uses deck motion and neither plate captures pointers when hidden', () => {
    const { container, rerender } = render(
      <ReaderChrome visible={false} currentPage={4} totalPages={20} phoneLayout={false} />,
    );

    const topPlateWrapper = container.querySelector(
      '[data-testid="reader-chrome-plate-top"]',
    )!.parentElement!;
    const bottomDeckMotion = container.querySelector<HTMLElement>('[data-reader-deck-motion]')!;
    expect(topPlateWrapper.className).toContain('pointer-events-none');
    expect(topPlateWrapper.className).not.toContain('pointer-events-auto');
    expect(bottomDeckMotion.className).toContain('pointer-events-none');
    expect(bottomDeckMotion.className).not.toContain('pointer-events-auto');
    expect(bottomDeckMotion.style.visibility).toBe('hidden');

    rerender(<ReaderChrome visible={true} currentPage={4} totalPages={20} phoneLayout={false} />);
    expect(topPlateWrapper.className).toContain('pointer-events-auto');
    expect(bottomDeckMotion.className).toContain('pointer-events-auto');
    expect(bottomDeckMotion.style.visibility).toBe('visible');
    expect(bottomDeckMotion.style.willChange).toBe('transform, opacity');
  });

  it('Given prefers-reduced-motion, When toggling bottom deck visibility, Then it snaps instantaneously with zero travel or will-change promotion', () => {
    setInAppReducedMotionPreference(true);
    const { container, rerender } = render(
      <ReaderChrome visible={false} currentPage={5} totalPages={30} phoneLayout />,
    );
    const deckMotion = container.querySelector<HTMLElement>('[data-reader-deck-motion]')!;
    expect(deckMotion.style.opacity).toBe('0');
    expect(deckMotion.style.visibility).toBe('hidden');
    expect(deckMotion.style.transform).toBe('');
    expect(deckMotion.style.willChange).toBe('');

    rerender(<ReaderChrome visible={true} currentPage={5} totalPages={30} phoneLayout />);
    expect(deckMotion.style.opacity).toBe('1');
    expect(deckMotion.style.visibility).toBe('visible');
    expect(deckMotion.style.transform).toBe('');
    expect(deckMotion.style.willChange).toBe('');

    rerender(<ReaderChrome visible={false} currentPage={5} totalPages={30} phoneLayout />);
    expect(deckMotion.style.opacity).toBe('0');
    expect(deckMotion.style.visibility).toBe('hidden');
    expect(deckMotion.style.transform).toBe('');
    expect(deckMotion.style.willChange).toBe('');
  });

  it('Given a 300-page phone filmstrip, Then it virtualizes frames, avoids re-rendering unaffected frames on page turn, and keeps mounted thumbnails warm across chrome toggles', () => {
    const renderCounts = new Map<number, number>();
    const renderThumbnail = (page: number) => {
      renderCounts.set(page, (renderCounts.get(page) ?? 0) + 1);
      return <img data-testid={`thumb-${page}`} alt="" loading="lazy" decoding="async" />;
    };
    const onPageChange = vi.fn<(page: number) => void>();

    // Initially hidden: zero thumbnails are mounted before the user ever opens the deck.
    const { rerender } = render(
      <ReaderChrome
        visible={false}
        currentPage={100}
        totalPages={300}
        phoneLayout
        onPageChange={onPageChange}
        renderPageThumbnail={renderThumbnail}
      />,
    );
    expect(renderCounts.size).toBe(0);

    // Open deck -> only frames in the small virtualized window mount.
    rerender(
      <ReaderChrome
        visible={true}
        currentPage={100}
        totalPages={300}
        phoneLayout
        onPageChange={onPageChange}
        renderPageThumbnail={renderThumbnail}
      />,
    );
    const film = within(screen.getByRole('group', { name: 'Pages' }));
    const initialButtons = film.getAllByRole('button');
    expect(initialButtons.length).toBeLessThan(20);
    expect(renderCounts.get(100)).toBe(1);
    expect(renderCounts.get(98)).toBe(1);
    expect(renderCounts.get(103)).toBe(1);

    // Turn from page 100 to 101 with stable callbacks: ONLY pages 100 and 101 re-render,
    // leaving neighboring memoized frames (e.g. 98, 103) completely untouched!
    renderCounts.clear();
    rerender(
      <ReaderChrome
        visible={true}
        currentPage={101}
        totalPages={300}
        phoneLayout
        onPageChange={onPageChange}
        renderPageThumbnail={renderThumbnail}
      />,
    );
    expect(renderCounts.get(100)).toBe(1);
    expect(renderCounts.get(101)).toBe(1);
    expect(renderCounts.get(98)).toBeUndefined();
    expect(renderCounts.get(103)).toBeUndefined();

    // Hide then reopen chrome on the same page: mounted thumbnails stay warm (no unmount/remount burst).
    const thumb101Before = screen.getByTestId('thumb-101');
    rerender(
      <ReaderChrome
        visible={false}
        currentPage={101}
        totalPages={300}
        phoneLayout
        onPageChange={onPageChange}
        renderPageThumbnail={renderThumbnail}
      />,
    );
    expect(screen.getByTestId('thumb-101')).toBe(thumb101Before);

    rerender(
      <ReaderChrome
        visible={true}
        currentPage={101}
        totalPages={300}
        phoneLayout
        onPageChange={onPageChange}
        renderPageThumbnail={renderThumbnail}
      />,
    );
    expect(screen.getByTestId('thumb-101')).toBe(thumb101Before);
  });

  it('Given horizontal filmstrip scrolling, Then window updates coalesce via requestAnimationFrame without re-querying frame DOM geometry', () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    render(<ReaderChrome visible={true} currentPage={1} totalPages={200} phoneLayout />);

    const strip = screen.getByTestId('reader-filmstrip');
    const querySpy = vi.spyOn(strip, 'querySelector');

    // Burst of rapid scroll events coalesces into a single rAF callback and zero DOM queries.
    Object.defineProperty(strip, 'scrollLeft', { configurable: true, writable: true, value: 540 });
    fireEvent.scroll(strip);
    Object.defineProperty(strip, 'scrollLeft', { configurable: true, writable: true, value: 1080 });
    fireEvent.scroll(strip);
    Object.defineProperty(strip, 'scrollLeft', { configurable: true, writable: true, value: 2700 });
    fireEvent.scroll(strip);

    expect(rafCallbacks).toHaveLength(1);
    expect(querySpy).not.toHaveBeenCalled();

    act(() => {
      rafCallbacks[0]!(16);
    });

    expect(querySpy).not.toHaveBeenCalled();
    // Scrolled to 2700px (page ~51): page 51 is now mounted, while far-off page 150 is still not mounted.
    expect(screen.getByRole('button', { name: 'Page 51' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Page 150' })).toBeNull();
  });

  it('Given phoneDeckRef, Then ReaderDeckMotionSurface carries safe-area classes directly as the grandparent of the phone plate and runs ref cleanup on unmount', () => {
    const cleanupSpy = vi.fn<() => void>();
    let attachedNode: HTMLDivElement | null = null;
    const phoneDeckRef = vi.fn<(node: HTMLDivElement | null) => () => void>((node) => {
      attachedNode = node;
      return cleanupSpy;
    });

    const { unmount } = render(
      <ReaderChrome
        visible={true}
        currentPage={1}
        totalPages={20}
        phoneLayout
        phoneDeckRef={phoneDeckRef}
      />,
    );

    const plate = screen.getByTestId('reader-chrome-plate-phone-deck');
    const grandparent = plate.parentElement?.parentElement;
    expect(grandparent).not.toBeNull();
    expect(grandparent).toHaveAttribute('data-reader-deck-motion');
    expect(grandparent?.className).toContain('safe-area-x');
    expect(grandparent?.className).toContain('safe-area-bottom');
    expect(attachedNode).toBe(grandparent);

    unmount();
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
  });

  it('Given an open phone filmstrip that widens on rotation, Then ResizeObserver immediately mounts newly exposed rightmost frames', () => {
    const resizeCallbacks: ResizeObserverCallback[] = [];
    const OriginalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    try {
      render(<ReaderChrome visible={true} currentPage={1} totalPages={40} phoneLayout />);
      const strip = screen.getByTestId('reader-filmstrip');

      // Start narrow (portrait 390px -> ~10 frames mounted with overscan); page 14 is off-screen.
      expect(screen.queryByRole('button', { name: 'Page 14' })).toBeNull();

      // Rotate to wider phone width (720px) -> ResizeObserver widens the mounted window immediately.
      Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 720 });
      act(() => {
        for (const cb of resizeCallbacks) {
          cb([], {} as ResizeObserver);
        }
      });

      expect(screen.getByRole('button', { name: 'Page 14' })).toBeInTheDocument();
    } finally {
      vi.stubGlobal('ResizeObserver', OriginalResizeObserver);
    }
  });
});
