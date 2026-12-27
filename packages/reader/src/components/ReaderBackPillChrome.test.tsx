// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { getDefaultReaderSettings, toChapterPageId, type ReaderSettings } from '@app/shared';

vi.mock('../ui/CachedPageImage.js', () => ({ CachedPageImage: () => null }));
vi.mock('@app/cache', () => ({
  createPageDecodePool: () => ({
    setPlan: () => {},
    snapshot: () => ({ decoded: 0, pending: 0, released: 0, failures: 0 }),
    dispose: () => {},
  }),
  holdReaderLocks: () => () => {},
  evictCacheToLimit: async () => ({ evictedCount: 0, failedBlobKeys: [] }),
  listCachedChapterPageIndexes: async () => [],
  markChapterPagesAsRead: async () => {},
  prefetchChapterPages: async () => {},
  useCoverCacheContext: () => null,
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= ResizeObserverStub;

if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

import { ReaderScreen, type ReaderScreenProps } from './ReaderScreen.js';
import { BACK_PILL_INTRO_PEEK_MS, useBackPillIntroPeek } from './use-back-pill-intro-peek.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';

function buildChapter(
  chapterId: string,
  title: string,
  pageCount: number,
  patch: Partial<ReaderSettings> = {},
  options: { readonly initialPageIndex?: number; readonly chapterLanguage?: string } = {},
): ReaderPageData {
  const settings = { ...getDefaultReaderSettings(), readingMode: 'ltr' as const, ...patch };
  const pages = Array.from({ length: pageCount }, (_value, index) => ({
    id: toChapterPageId(`${chapterId}-p${index}`),
    index,
    image: { url: `https://example.com/${chapterId}/${index}.jpg`, width: 800, height: 1200 },
  }));
  return {
    chapter: {
      id: chapterId,
      mangaId: 'manga-1',
      title,
      pages,
      pageCount: pages.length,
    },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: chapterId as ReaderPageData['chapterId'],
    seriesTitle: 'Horimiya',
    sourceName: 'MangaDex',
    providerId: 'mangadex',
    ...(options.chapterLanguage !== undefined ? { chapterLanguage: options.chapterLanguage } : {}),
    initialPageIndex: options.initialPageIndex ?? 0,
    settings,
    engineSettings: toReaderEngineSettings(settings, { pages }),
  };
}

function renderReader(
  data: ReaderPageData,
  overrides: Partial<ReaderScreenProps> = {},
): ReturnType<typeof render> {
  return render(
    <ReaderScreen
      data={data}
      isLoading={false}
      isError={false}
      chromeVisible={false}
      onToggleChrome={() => {}}
      onClose={() => {}}
      {...overrides}
    />,
  );
}

function exitButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('[data-testid="reader-exit"] button');
  if (button === null) throw new Error('Expected persistent reader exit button');
  return button;
}

describe('ReaderScreen back pill intro peek and chrome sync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    setInAppReducedMotionPreference(false);
    vi.useRealTimers();
  });

  it('Given a chapter hydrating then opening, Then the back pill starts expanded with title and chapter meta and collapses to round after the intro peek', () => {
    const hydrating = buildChapter('ch-126', 'Chapter 126', 0);
    const loaded = buildChapter('ch-126', 'Chapter 126', 12);

    const { rerender } = renderReader(hydrating, { isHydrating: true });
    const pendingPill = screen.getByRole('button', { description: 'Closes the reader' });
    expect(pendingPill).toHaveAttribute('data-variant', 'pill');
    expect(pendingPill).toHaveTextContent('HorimiyaCh. 126');

    rerender(
      <ReaderScreen
        data={loaded}
        isLoading={false}
        isError={false}
        isHydrating={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );

    const liveButton = exitButton();
    expect(liveButton).toHaveAttribute('data-variant', 'pill');
    expect(liveButton).toHaveTextContent('HorimiyaCh. 126');

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS - 1);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'pill');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(exitButton()).toBe(liveButton);
    expect(exitButton()).toHaveAttribute('data-variant', 'round');
    expect(exitButton()).toHaveAttribute('aria-label', 'Close reader');
  });

  it('Given an active intro peek, When the reader taps the page, turns a page, or scrolls, Then the pill collapses immediately', () => {
    // 1. Tap on page
    const data = buildChapter('ch-126', 'Chapter 126', 12);
    const view = renderReader(data);
    const button = exitButton();
    expect(button).toHaveAttribute('data-variant', 'pill');
    fireEvent(
      screen.getByTestId('reader-surface'),
      new MouseEvent('pointerup', { bubbles: true, clientX: 780, clientY: 300 }),
    );
    expect(exitButton()).toBe(button);
    expect(exitButton()).toHaveAttribute('data-variant', 'round');
    view.unmount();

    // 2. Keyboard page turn
    const keyView = renderReader(buildChapter('ch-127', 'Chapter 127', 12));
    expect(exitButton()).toHaveAttribute('data-variant', 'pill');
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(exitButton()).toHaveAttribute('data-variant', 'round');
    keyView.unmount();

    // 3. Wheel scroll
    const wheelView = renderReader(
      buildChapter('ch-128', 'Chapter 128', 12, { readingMode: 'vertical' }),
    );
    expect(exitButton()).toHaveAttribute('data-variant', 'pill');
    fireEvent.wheel(screen.getByTestId('reader-surface'), { deltaY: 120 });
    expect(exitButton()).toHaveAttribute('data-variant', 'round');
    wheelView.unmount();
  });

  it('Given a chapter change after collapsing, Then the intro peek resets for the new chapter', () => {
    const ch126 = buildChapter('ch-126', 'Chapter 126', 12);
    const ch127 = buildChapter('ch-127', 'Chapter 127', 12);
    const { rerender } = renderReader(ch126);

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'round');

    rerender(
      <ReaderScreen
        data={ch127}
        isLoading={false}
        isError={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );
    expect(exitButton()).toHaveAttribute('data-variant', 'pill');
    expect(exitButton()).toHaveTextContent('HorimiyaCh. 127');

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'round');
  });

  it('Given center-tap chrome toggles, Then the exact same back button DOM node switches round -> pill -> round with no duplicate close control', () => {
    const data = buildChapter('ch-126', 'Chapter 126', 12);
    const onToggleChrome = vi.fn<() => void>();
    const { rerender } = renderReader(data, { chromeVisible: false, onToggleChrome });

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS);
    });
    const node = exitButton();
    expect(node).toHaveAttribute('data-variant', 'round');
    expect(node).toHaveAttribute('aria-label', 'Close reader');

    // Center tap opens chrome.
    rerender(
      <ReaderScreen
        data={data}
        isLoading={false}
        isError={false}
        chromeVisible={true}
        onToggleChrome={onToggleChrome}
        onClose={() => {}}
      />,
    );
    expect(exitButton()).toBe(node);
    expect(node).toHaveAttribute('data-variant', 'pill');
    expect(node).toHaveTextContent('Horimiya');
    expect(node).toHaveTextContent('Ch. 126');
    expect(screen.getByTestId('reader-page-number')).toHaveTextContent('1 / 12');
    // Only one close button exists in the entire document (no duplicate inside SplitPlateChrome).
    expect(screen.getAllByRole('button', { description: 'Closes the reader' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Close reader' })).toBeNull();

    // Center tap closes chrome.
    rerender(
      <ReaderScreen
        data={data}
        isLoading={false}
        isError={false}
        chromeVisible={false}
        onToggleChrome={onToggleChrome}
        onClose={() => {}}
      />,
    );
    expect(exitButton()).toBe(node);
    expect(node).toHaveAttribute('data-variant', 'round');
    expect(node).toHaveAttribute('aria-label', 'Close reader');
  });

  it('Given reduced motion, When toggling chrome visibility, Then the back pill snaps cleanly with no ghost or inline width', () => {
    setInAppReducedMotionPreference(true);
    const data = buildChapter('ch-126', 'Chapter 126', 12);
    const { rerender } = renderReader(data, { chromeVisible: false });

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS);
    });
    const node = exitButton();
    expect(node).toHaveAttribute('data-variant', 'round');
    expect(node.querySelector('[data-back-pill-ghost]')).toBeNull();
    expect(node.style.width).toBe('');

    rerender(
      <ReaderScreen
        data={data}
        isLoading={false}
        isError={false}
        chromeVisible={true}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );
    expect(exitButton()).toBe(node);
    expect(node).toHaveAttribute('data-variant', 'pill');
    expect(node.style.width).toBe('');

    rerender(
      <ReaderScreen
        data={data}
        isLoading={false}
        isError={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );
    expect(exitButton()).toBe(node);
    expect(node).toHaveAttribute('data-variant', 'round');
    expect(node.querySelector('[data-back-pill-ghost]')).toBeNull();
    expect(node.style.width).toBe('');
  });

  it('Given a phone viewport, Then the exact same mounted exit button morphs peek -> round -> pill -> round with zero duplicate title or close controls', () => {
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    const originalClientHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientHeight',
    );
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 390,
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 844,
    });
    try {
      const data = buildChapter('ch-126', 'Chapter 126', 12, {}, { chapterLanguage: 'es' });
      const { rerender } = renderReader(data, { chromeVisible: false });

      // 1. Intro peek starts expanded on phone.
      const node = exitButton();
      expect(node).toHaveAttribute('data-variant', 'pill');
      expect(node).toHaveTextContent('HorimiyaCh. 126');
      expect(node.closest('[data-glass-tier]')).not.toBeNull();

      // 2. Peek ends -> collapses to round exit button (same DOM node).
      act(() => {
        vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS);
      });
      expect(exitButton()).toBe(node);
      expect(node).toHaveAttribute('data-variant', 'round');
      expect(node).toHaveAttribute('aria-label', 'Close reader');

      // 3. Center tap opens phone chrome -> same DOM node expands to pill at top-left,
      //    complementing ReaderPhoneDeck at the bottom with zero duplicate title/close.
      rerender(
        <ReaderScreen
          data={data}
          isLoading={false}
          isError={false}
          chromeVisible={true}
          onToggleChrome={() => {}}
          onClose={() => {}}
        />,
      );
      expect(exitButton()).toBe(node);
      expect(node).toHaveAttribute('data-variant', 'pill');
      expect(node).toHaveTextContent('HorimiyaCh. 126');
      expect(node.closest('[data-glass-tier]')).not.toBeNull();
      expect(screen.getByTestId('reader-chrome-plate-phone-deck')).toBeInTheDocument();
      expect(screen.getByTestId('reader-deck-language')).toHaveTextContent('es');
      expect(screen.queryByTestId('reader-deck-title')).toBeNull();
      expect(screen.getAllByRole('button', { description: 'Closes the reader' })).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Close reader' })).toBeNull();

      // 4. Center tap hides phone chrome -> exact same DOM node collapses back to round.
      rerender(
        <ReaderScreen
          data={data}
          isLoading={false}
          isError={false}
          chromeVisible={false}
          onToggleChrome={() => {}}
          onClose={() => {}}
        />,
      );
      expect(exitButton()).toBe(node);
      expect(node).toHaveAttribute('data-variant', 'round');
      expect(node).toHaveAttribute('aria-label', 'Close reader');
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
      }
      if (originalClientHeight) {
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
      } else {
        delete (HTMLElement.prototype as { clientHeight?: unknown }).clientHeight;
      }
    }
  });

  it('Given a hydrated chapter resuming at initialPageIndex = 5, Then the intro peek stays active on frame 1 until the timeout elapses', () => {
    const hydrating = buildChapter('ch-resume', 'Chapter 8', 0, {}, { initialPageIndex: 5 });
    const loaded = buildChapter('ch-resume', 'Chapter 8', 12, {}, { initialPageIndex: 5 });

    const { rerender } = renderReader(hydrating, { isHydrating: true });
    rerender(
      <ReaderScreen
        data={loaded}
        isLoading={false}
        isError={false}
        isHydrating={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );

    expect(exitButton()).toHaveAttribute('data-variant', 'pill');
    expect(exitButton()).toHaveTextContent('HorimiyaCh. 8');

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS - 1);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'pill');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'round');
  });

  it('Given advancing from Chapter 1 at page index 11 to Chapter 2 at page index 0 without remounting, Then the intro peek resets and stays active on frame 1', () => {
    const ch1 = buildChapter('ch-1', 'Chapter 1', 12, {}, { initialPageIndex: 11 });
    const ch2 = buildChapter('ch-2', 'Chapter 2', 12, {}, { initialPageIndex: 0 });
    const { rerender } = renderReader(ch1);

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'round');

    rerender(
      <ReaderScreen
        data={ch2}
        isLoading={false}
        isError={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );

    expect(exitButton()).toHaveAttribute('data-variant', 'pill');
    expect(exitButton()).toHaveTextContent('HorimiyaCh. 2');

    act(() => {
      vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS - 1);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'pill');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(exitButton()).toHaveAttribute('data-variant', 'round');
  });

  it('Given an already-dismissed intro peek, When dismiss() is called repeatedly, Then zero re-renders occur', () => {
    let renderCount = 0;
    let dismissFn: (() => void) | null = null;
    function Probe({ chapterId }: { readonly chapterId: string }) {
      renderCount += 1;
      const peek = useBackPillIntroPeek({ chapterId });
      dismissFn = peek.dismiss;
      return <span data-active={String(peek.active)} />;
    }

    render(<Probe chapterId="ch-1" />);
    expect(renderCount).toBe(1);

    act(() => {
      dismissFn?.();
    });
    expect(renderCount).toBe(2);

    act(() => {
      dismissFn?.();
      dismissFn?.();
      dismissFn?.();
    });
    // Reducer returns the exact same state reference when already inactive -> zero extra renders.
    expect(renderCount).toBe(2);
  });
});
