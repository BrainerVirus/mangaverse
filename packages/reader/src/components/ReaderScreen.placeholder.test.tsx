// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, type ReactNode } from 'react';
import type { CachedPageImageProps } from '../ui/CachedPageImage.js';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { getDefaultReaderSettings, toChapterPageId, type ReaderSettings } from '@app/shared';

const images = vi.hoisted(() => [] as CachedPageImageProps[]);
// One identity for the whole file: the prefetch effect keys on the context.
const cacheContext = vi.hoisted(() => ({ db: {}, adapter: {}, cacheLimitBytes: 1024 }));

vi.mock('../ui/CachedPageImage.js', () => ({
  // A page whose image never arrives: the box keeps its placeholder.
  CachedPageImage: (props: CachedPageImageProps) => {
    images.push(props);
    return null;
  },
}));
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
  useCoverCacheContext: () => cacheContext,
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

import { ReaderScreen } from './ReaderScreen.js';
import { BACK_PILL_INTRO_PEEK_MS } from './use-back-pill-intro-peek.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';

/** Every element reports this box: the reader surface and the strip's scroller alike. */
const viewport = { width: 1280, height: 800 };
const LANDSCAPE = { width: 1280, height: 800 } as const;
const PHONE = { width: 390, height: 844 } as const;
const PORTRAIT = { width: 800, height: 1280 } as const;

const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const originalOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop');
const originalScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => viewport.width,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => viewport.height,
  });
  // jsdom has no layout: a strip row's offset is its absolute `top`, as a browser reports it.
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
    configurable: true,
    get(this: HTMLElement) {
      return Number.parseFloat(this.style.top) || 0;
    },
  });
  // jsdom ignores scroll offsets; keep them, so a resumed strip's scroll position is readable.
  const scrollTops = new WeakMap<Element, number>();
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return scrollTops.get(this) ?? 0;
    },
    set(this: Element, value: number) {
      scrollTops.set(this, value);
    },
  });
});

afterAll(() => {
  if (originalClientWidth) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
  }
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  }
  if (originalScrollTop) Object.defineProperty(Element.prototype, 'scrollTop', originalScrollTop);
  if (originalOffsetTop) {
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', originalOffsetTop);
  }
});

function buildData(
  patch: Partial<ReaderSettings>,
  options: { readonly pageCount: number; readonly initialPageIndex?: number },
): ReaderPageData {
  const settings = { ...getDefaultReaderSettings(), ...patch };
  // No stored shapes, as on a first open: the loaded pages are no better known than the placeholder.
  const pages = Array.from({ length: options.pageCount }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.png` },
  }));
  return {
    chapter: {
      id: 'chapter-1',
      mangaId: 'manga-1',
      title: 'Chapter 1',
      pages,
      pageCount: pages.length,
    },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: 'chapter-1' as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: options.initialPageIndex ?? 0,
    settings,
    engineSettings: toReaderEngineSettings(settings, { pages }),
  };
}

interface Box {
  readonly width: string;
  readonly height: string;
  /**
   * Where the box sits, as far as jsdom can tell without layout: its own offset styles, its place
   * among its siblings, and every positioning ancestor up to the stage (classes, the zoom
   * transform, widths and offsets). Equal placements lay out at the same spot.
   */
  readonly placement: string;
}

const POSITION_STYLES = [
  'top',
  'left',
  'right',
  'transform',
  'transform-origin',
  'width',
  'margin',
  'padding-top',
  'padding-bottom',
];

function positionStyles(element: HTMLElement): string {
  return POSITION_STYLES.map((name) => element.style.getPropertyValue(name)).join(';');
}

function placement(element: HTMLElement): string {
  // A strip row's place on screen is its offset less the strip's scroll: a resumed chapter lays
  // the row further down and opens scrolled to it. A paged box's place is its slot in the spread.
  const scroller = element.closest<HTMLElement>('[data-testid="reader-scroll-view"]');
  const slot =
    scroller === null
      ? `slot ${[...(element.parentElement?.children ?? [])].indexOf(element)}`
      : `y ${Number.parseFloat(element.style.top || '0') - scroller.scrollTop}`;
  const own = `${slot}:${element.style.left}:${element.className.includes('left-1/2') ? 'centred' : 'start'}`;
  const chain: string[] = [];
  for (
    let node = element.parentElement;
    node !== null && !['reader-hydrating', 'reader-surface'].includes(node.dataset['testid'] ?? '');
    node = node.parentElement
  ) {
    chain.push(`${node.tagName}.${node.className}{${positionStyles(node)}}`);
  }
  return [own, ...chain].join(' < ');
}

const size = ({ width, height }: Box) => ({ width, height });

let mounted: { root: Root; container: HTMLElement } | undefined;

function render(element: ReactNode): HTMLElement {
  if (mounted === undefined) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    mounted = { root: createRoot(container), container };
  }
  const { root } = mounted;
  act(() => root.render(element));
  return mounted.container;
}

afterEach(async () => {
  images.length = 0;
  setInAppReducedMotionPreference(false);
  if (mounted === undefined) return;
  const { root, container } = mounted;
  mounted = undefined;
  await act(async () => {
    root.unmount();
    await Promise.resolve();
  });
  container.remove();
});

function screen(
  data: ReaderPageData,
  options: { readonly hydrating: boolean; readonly chromeVisible?: boolean } = {
    hydrating: false,
  },
) {
  return (
    <ReaderScreen
      data={data}
      isLoading={false}
      isError={false}
      isHydrating={options.hydrating}
      chromeVisible={options.chromeVisible ?? false}
      onToggleChrome={() => {}}
      onClose={() => {}}
    />
  );
}

function pagedBoxes(container: HTMLElement): Box[] {
  return [...container.querySelectorAll<HTMLElement>('[data-testid="reader-page-box"]')].map(
    (box) => ({ width: box.style.width, height: box.style.height, placement: placement(box) }),
  );
}

function stripRow(container: HTMLElement, index: number): Box {
  const row = container.querySelector<HTMLElement>(`[data-page-index="${index}"]`);
  if (row === null) throw new Error(`strip row ${index} did not render`);
  return { width: row.style.width, height: row.style.height, placement: placement(row) };
}

/**
 * Opens a chapter whose pages are still hydrating, then lets them land: the
 * boxes before and after, read from the same surface.
 */
function openChapter(
  patch: Partial<ReaderSettings>,
  options: {
    readonly viewport: { readonly width: number; readonly height: number };
    readonly initialPageIndex?: number;
    readonly chromeVisible?: boolean;
  },
): {
  readonly pending: Box[];
  readonly loaded: Box[];
  /** Whether the pending stage held the phone deck's spacer. */
  readonly pendingSpacer: boolean;
  readonly container: HTMLElement;
} {
  viewport.width = options.viewport.width;
  viewport.height = options.viewport.height;
  const initialPageIndex = options.initialPageIndex ?? 0;
  const empty = buildData(patch, { pageCount: 0, initialPageIndex });
  const full = buildData(patch, { pageCount: 12, initialPageIndex });
  const strip = patch.readingMode === 'vertical';
  const chromeVisible = options.chromeVisible ?? false;

  let container = render(screen(empty, { hydrating: true, chromeVisible }));
  const stage = container.querySelector('[data-testid="reader-hydrating"]');
  if (stage === null) throw new Error('the pending stage did not render');
  const pending = strip ? [stripRow(container, 0)] : pagedBoxes(container);
  const pendingSpacer = stage.querySelector('[data-testid="reader-deck-spacer"]') !== null;

  container = render(screen(full, { hydrating: false, chromeVisible }));
  expect(container.querySelector('[data-testid="reader-hydrating"]')).toBeNull();
  const loaded = strip ? [stripRow(container, initialPageIndex)] : pagedBoxes(container);
  return { pending, loaded, pendingSpacer, container };
}

describe('ReaderScreen page placeholder geometry', () => {
  it.each([
    ['width', LANDSCAPE],
    ['height', LANDSCAPE],
    ['contain', LANDSCAPE],
    ['cover', LANDSCAPE],
    ['original', LANDSCAPE],
    ['width', PORTRAIT],
    ['height', PORTRAIT],
    ['contain', PORTRAIT],
    ['cover', PORTRAIT],
    ['original', PORTRAIT],
  ] as const)(
    'Given single pages fit to %s in a %o viewport, When the pages land, Then the placeholder was the page box',
    (fitMode, size) => {
      const { pending, loaded } = openChapter(
        { readingMode: 'ltr', pageLayout: 'single', fitMode },
        { viewport: size },
      );
      expect(pending).toHaveLength(1);
      expect(pending).toEqual(loaded);
    },
  );

  it('Given Auto fit, When the placeholder renders, Then it is the fitted page, not a small centred box', () => {
    const { pending } = openChapter(
      { readingMode: 'ltr', pageLayout: 'single', fitMode: 'auto' },
      { viewport: LANDSCAPE },
    );
    // Contain: the 800px surface minus the 96 + 48 chrome insets, at 2:3.
    expect(pending.map(size)).toEqual([{ width: `${(656 * 2) / 3}px`, height: '656px' }]);
  });

  it.each([
    ['ltr', 'double', 1, 'contain', 2],
    ['rtl', 'double', 1, 'contain', 2],
    ['ltr', 'double', 1, 'width', 2],
    ['rtl', 'double', 1, 'cover', 2],
    // The default first page is a cover: it opens alone.
    ['ltr', 'double', 0, 'width', 1],
    ['rtl', 'double', 0, 'contain', 1],
    // Smart spreads never pair pages of unknown shape.
    ['ltr', 'smartSpread', 1, 'width', 1],
    // Auto layout is spreads in landscape.
    ['ltr', 'auto', 1, 'width', 2],
  ] as const)(
    'Given %s %s pages with spread offset %d fit to %s, When the pages land, Then the %d placeholder(s) were the page boxes',
    (readingMode, pageLayout, spreadOffset, fitMode, slots) => {
      const { pending, loaded } = openChapter(
        { readingMode, pageLayout, spreadOffset, fitMode },
        { viewport: LANDSCAPE },
      );
      expect(pending).toHaveLength(slots);
      expect(pending).toEqual(loaded);
    },
  );

  it('Given Auto layout in a portrait viewport, When the pages land, Then one placeholder was the single page box', () => {
    const { pending, loaded } = openChapter(
      { readingMode: 'ltr', pageLayout: 'auto', spreadOffset: 1, fitMode: 'width' },
      { viewport: PORTRAIT },
    );
    expect(pending).toHaveLength(1);
    expect(pending).toEqual(loaded);
  });

  it.each([
    ['single', 'contain'],
    ['double', 'width'],
  ] as const)(
    'Given %s pages fit to %s that landed still loading, When the reader zooms, Then the placeholders scale with the zoom layer and keep the pending size and slot',
    (pageLayout, fitMode) => {
      const { pending, container } = openChapter(
        { readingMode: 'ltr', pageLayout, spreadOffset: 1, fitMode },
        { viewport: LANDSCAPE },
      );
      const surface = container.querySelector<HTMLElement>('[data-testid="reader-surface"]');
      const layer = container.querySelector<HTMLElement>('[data-testid="reader-zoom-layer"]');
      if (surface === null || layer === null) throw new Error('the reader did not render');
      const rect = { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 };
      Object.defineProperty(surface, 'getBoundingClientRect', { value: () => rect });
      Object.defineProperty(layer, 'getBoundingClientRect', { value: () => rect });
      const tap = (pointerId: number) => {
        for (const type of ['pointerdown', 'pointerup'] as const) {
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.assign(event, { pointerId, clientX: 640, clientY: 400 });
          act(() => {
            layer.dispatchEvent(event);
          });
        }
      };
      tap(1);
      tap(2);
      expect(layer.style.transform).toContain('scale(1.5)');

      const zoomed = pagedBoxes(container);
      // The zoom is the layer's transform: every box keeps its unzoomed size and slot, so the
      // placeholder and the page that replaces it are still one box under the zoom.
      expect(zoomed.map(size)).toEqual(pending.map(size));
      const unzoom = (box: Box) => box.placement.replace(/translate\([^)]*\) scale\([^)]*\)/, '');
      expect(zoomed.map(unzoom)).toEqual(pending.map(unzoom));
      expect(zoomed[0]?.placement).toContain('scale(1.5)');
      for (const box of container.querySelectorAll('[data-testid="reader-page-box"]')) {
        expect(box.closest('[data-testid="reader-zoom-layer"]')).toBe(layer);
      }
    },
  );

  it('Given a double layout resuming mid-chapter, When the pages land, Then the placeholder spread was the resumed spread', () => {
    const { pending, loaded } = openChapter(
      { readingMode: 'ltr', pageLayout: 'double', spreadOffset: 0, fitMode: 'height' },
      { viewport: LANDSCAPE, initialPageIndex: 4 },
    );
    expect(pending).toHaveLength(2);
    expect(pending).toEqual(loaded);
  });

  it.each([
    ['auto', true],
    ['auto', false],
    ['always', true],
    ['hidden', false],
  ] as const)(
    'Given chrome visibility %s (chrome shown: %s), When the pages land, Then the placeholder was the page box',
    (chromeVisibility, chromeVisible) => {
      const { pending, loaded } = openChapter(
        { readingMode: 'ltr', pageLayout: 'double', spreadOffset: 1, chromeVisibility },
        { viewport: LANDSCAPE, chromeVisible },
      );
      expect(pending).toEqual(loaded);
      // The chrome never resizes the page: a centre tap must not move it.
      expect(pending.map(size)).toEqual([
        { width: `${(656 * 2) / 3}px`, height: '656px' },
        { width: `${(656 * 2) / 3}px`, height: '656px' },
      ]);
    },
  );

  it.each([
    // No layout: the default deck height stands in.
    ['always', 'auto', 196],
    // A home indicator or larger text makes the deck taller: its measured height wins.
    ['always', '230px', 230],
    // Scaled text leaves a fraction: rounded up, or the page would end under the deck.
    ['always', '291.25px', 292],
    ['auto', '230px', 112],
  ] as const)(
    'Given a phone with chrome %s and a deck %s tall, Then the page and its placeholder are laid out above %d px',
    (chromeVisibility, measured, reserved) => {
      // The deck and the spacer standing in for it share this class.
      const layout = document.createElement('style');
      layout.textContent = `.safe-area-bottom { height: ${measured}; }`;
      document.head.append(layout);
      onTestFinished(() => layout.remove());
      const { pending, loaded, pendingSpacer } = openChapter(
        { readingMode: 'ltr', pageLayout: 'single', fitMode: 'height', chromeVisibility },
        { viewport: PHONE, chromeVisible: true },
      );
      const layer = mounted!.container.querySelector<HTMLElement>(
        '[data-testid="reader-zoom-layer"]',
      )!;
      // Only a pinned deck moves the page's centre; an overlaying one leaves it on the stage's.
      const pinned = chromeVisibility === 'always';
      expect(layer.style.paddingBottom).toBe(pinned ? `${reserved}px` : '');
      expect(layer.style.paddingTop).toBe(pinned ? '64px' : '');
      expect(loaded.map((box) => box.height)).toEqual([`${844 - 64 - reserved}px`]);
      expect(pending).toEqual(loaded);
      // Only a pinned deck needs its height before it is there.
      expect(pendingSpacer).toBe(pinned);
    },
  );

  it.each([
    [100, LANDSCAPE, 'width'],
    [100, PORTRAIT, 'width'],
    [60, LANDSCAPE, 'width'],
    [60, PORTRAIT, 'width'],
    [100, LANDSCAPE, 'contain'],
    [60, PORTRAIT, 'height'],
  ] as const)(
    'Given a strip at %d%% width in a %o viewport fit to %s, When the pages land, Then the placeholder row was the page row',
    (maxStripWidthPercent, size, fitMode) => {
      const { pending, loaded } = openChapter(
        { readingMode: 'vertical', maxStripWidthPercent, fitMode },
        { viewport: size },
      );
      expect(pending).toEqual(loaded);
    },
  );

  it('Given an Auto-width strip on a desktop window, When the placeholder renders, Then it spans the bounded strip column', () => {
    const { pending } = openChapter(
      { readingMode: 'vertical', maxStripWidthPercent: 100, fitMode: 'auto' },
      { viewport: LANDSCAPE },
    );
    // Auto bounds the strip to 70% from 1024px up; the row is that column at 2:3.
    expect(pending.map(size)).toEqual([{ width: '896px', height: '1344px' }]);
  });

  it('Given a strip resuming mid-chapter, When the pages land, Then the placeholder row was the resumed page row', () => {
    const { pending, loaded } = openChapter(
      { readingMode: 'vertical', maxStripWidthPercent: 80, fitMode: 'width' },
      { viewport: PORTRAIT, initialPageIndex: 5 },
    );
    expect(pending).toEqual(loaded);
  });
});

describe('ReaderScreen page placeholder look', () => {
  const PLATE = ['bg-stage-ink/5', 'border-stage-ink/15'];

  function plates(container: HTMLElement): HTMLElement[] {
    return [
      ...container.querySelectorAll<HTMLElement>(
        '[data-testid="reader-page-box"], [data-page-tile] > div > div',
      ),
    ];
  }

  function sketches(container: HTMLElement) {
    return [...container.querySelectorAll<HTMLElement>('[data-panel-sketch]')].map((node) => ({
      seed: node.dataset['sketchSeed'],
      animate: node.dataset['sketchAnimate'] === '' ? 'true' : 'false',
      revealed: node.dataset['sketchRevealed'] === '' ? 'true' : 'false',
    }));
  }

  /** What each still-loading page image draws over itself, before and once its source arrives. */
  function imageSketches(): { pending: Record<string, unknown>; ready: Record<string, unknown> }[] {
    // Each page's latest render: the mock records every render.
    const latest = new Map(images.map((image) => [image.pageIndex, image]));
    return [...latest.values()].map((image) => {
      const pending = image.renderPlaceholder?.(false) as { props: Record<string, unknown> };
      const ready = image.renderPlaceholder?.(true) as { props: Record<string, unknown> };
      return { pending: pending.props, ready: ready.props };
    });
  }

  it.each(['ltr', 'vertical'] as const)(
    'Given %s pages pending, Then each page slot is the still stage plate with the page sketched over it',
    (readingMode) => {
      viewport.width = LANDSCAPE.width;
      viewport.height = LANDSCAPE.height;
      const container = render(
        screen(buildData({ readingMode, pageLayout: 'single' }, { pageCount: 0 }), {
          hydrating: true,
        }),
      );
      const slots = plates(container);
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) {
        for (const token of PLATE) expect(slot.className).toContain(token);
        // The plate never pulses: the sketch is the only motion.
        expect(slot.className).not.toMatch(/animate-/);
      }
      expect(sketches(container)).toEqual([
        { seed: 'chapter-1:0', animate: 'true', revealed: 'false' },
      ]);
    },
  );

  it.each(['ltr', 'vertical'] as const)(
    'Given %s pages pending and landed, Then every sketch fills a positioned page box, never the whole stage',
    (readingMode) => {
      viewport.width = LANDSCAPE.width;
      viewport.height = LANDSCAPE.height;
      const patch = { readingMode, pageLayout: 'single' } as const;
      for (const data of [
        buildData(patch, { pageCount: 0 }),
        buildData(patch, { pageCount: 12 }),
      ]) {
        const container = render(screen(data, { hydrating: data.chapter.pageCount === 0 }));
        const nodes = [...container.querySelectorAll<HTMLElement>('[data-panel-sketch]')];
        for (const node of nodes) {
          // `absolute inset-0` resolves against the nearest positioned box: it must be the page's.
          expect(node.parentElement?.className).toMatch(/(^|\s)(relative|absolute)(\s|$)/);
          expect(
            node.parentElement?.closest('[data-testid="reader-page-box"], [data-page-index]'),
          ).not.toBeNull();
        }
        // Loaded images draw theirs inside the page box (or the strip tile), which is positioned too.
        const boxes = container.querySelectorAll<HTMLElement>(
          '[data-testid="reader-page-box"], [data-page-tile] > div',
        );
        for (const box of boxes) expect(box.className).toMatch(/(^|\s)(relative|absolute)(\s|$)/);
      }
    },
  );

  it('Given a spread pending, Then its two pages sketch different layouts', () => {
    viewport.width = LANDSCAPE.width;
    viewport.height = LANDSCAPE.height;
    const container = render(
      screen(
        buildData({ readingMode: 'rtl', pageLayout: 'double', spreadOffset: 1 }, { pageCount: 0 }),
        { hydrating: true },
      ),
    );
    const seeds = sketches(container).map((sketch) => sketch.seed);
    expect(seeds).toHaveLength(2);
    expect(new Set(seeds).size).toBe(2);
  });

  it.each(['ltr', 'vertical'] as const)(
    'Given %s pages that land, Then each image keeps sketching the same page until its source arrives, then dissolves into it',
    (readingMode) => {
      viewport.width = LANDSCAPE.width;
      viewport.height = LANDSCAPE.height;
      const patch = { readingMode, pageLayout: 'single' } as const;
      let container = render(screen(buildData(patch, { pageCount: 0 }), { hydrating: true }));
      const pendingSeed = sketches(container)[0]?.seed;

      container = render(screen(buildData(patch, { pageCount: 12 })));
      expect(images.length).toBeGreaterThan(0);
      const first = imageSketches().find((sketch) => sketch.pending['seed'] === pendingSeed);
      // The same seed: the drawing carries on across the hand-over instead of changing page.
      expect(first?.pending).toMatchObject({ revealed: false });
      expect(first?.ready).toMatchObject({ revealed: true });
      for (const image of images) {
        for (const token of PLATE) expect(image.placeholderClassName).toContain(token);
        expect(image.placeholderClassName).not.toMatch(/animate-/);
      }
      expect(container.querySelector('[class*="animate-"]')).toBeNull();
    },
  );

  it('Given a strip with rows above and below the viewport, Then only the rows on screen draw', () => {
    viewport.width = LANDSCAPE.width;
    viewport.height = LANDSCAPE.height;
    const container = render(
      screen(buildData({ readingMode: 'vertical', fitMode: 'width' }, { pageCount: 12 })),
    );
    // The first row (896 x 1344) fills the 800px viewport; the rest are below it.
    const onScreen = imageSketches().filter((sketch) => sketch.pending['animate'] === true);
    const offScreen = imageSketches().filter((sketch) => sketch.pending['animate'] === false);
    expect(onScreen.map((sketch) => sketch.pending['seed'])).toEqual(['chapter-1:0']);
    expect(offScreen.length).toBeGreaterThan(0);
    for (const sketch of sketches(container)) expect(sketch.animate).toBe('false');
  });

  it.each([
    ['#000000', 'dark'],
    ['#f5f2eb', 'light'],
  ] as const)(
    'Given a %s stage, Then the stage is marked %s so the ink reads on it, pending and loaded',
    (backgroundColor, tone) => {
      const patch = { readingMode: 'ltr', backgroundColor } as const;
      let container = render(screen(buildData(patch, { pageCount: 0 }), { hydrating: true }));
      expect(
        container
          .querySelector('[data-testid="reader-hydrating"]')
          ?.getAttribute('data-stage-tone'),
      ).toBe(tone);
      container = render(screen(buildData(patch, { pageCount: 12 })));
      expect(
        container.querySelector('[data-testid="reader-surface"]')?.getAttribute('data-stage-tone'),
      ).toBe(tone);
    },
  );

  it('Given pages pending, When the stage renders, Then it is busy with a quiet screen-reader message and the title', () => {
    const container = render(
      screen(buildData({ readingMode: 'ltr' }, { pageCount: 0 }), { hydrating: true }),
    );
    const stage = container.querySelector('[data-testid="reader-hydrating"]');
    expect(stage?.getAttribute('aria-busy')).toBe('true');
    const message = stage?.querySelector('output');
    expect(message?.textContent).toBe('Loading chapter pages…');
    expect(message?.className).toBe('sr-only');
    expect(stage?.textContent).toContain('Chapter 1');
    // The placeholder is decoration: nothing to announce or focus.
    for (const box of stage?.querySelectorAll('[data-testid="reader-page-box"]') ?? []) {
      expect(box.getAttribute('aria-hidden')).toBe('true');
    }
    for (const sketch of stage?.querySelectorAll('[data-panel-sketch]') ?? []) {
      expect(sketch.getAttribute('aria-hidden')).toBe('true');
    }
  });
});

describe('ReaderScreen input around the page placeholder', () => {
  function tap(target: Element, clientX: number, clientY: number) {
    for (const type of ['pointerdown', 'pointerup'] as const) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { pointerId: 1, clientX, clientY });
      act(() => {
        target.dispatchEvent(event);
      });
    }
  }

  function key(name: string) {
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      );
    });
  }

  function currentPage(container: HTMLElement): string | null | undefined {
    return container
      .querySelector('[data-testid="reader-page-number"]')
      ?.textContent?.split('/')[0]
      ?.trim();
  }

  it('Given pages pending, When the reader taps and presses keys, Then nothing navigates and the loaded chapter opens on its resume page', () => {
    viewport.width = LANDSCAPE.width;
    viewport.height = LANDSCAPE.height;
    const onToggleChrome = vi.fn<() => void>();
    const patch = { readingMode: 'ltr', pageLayout: 'single', fitMode: 'contain' } as const;
    const pendingScreen = (data: ReaderPageData, hydrating: boolean) => (
      <ReaderScreen
        data={data}
        isLoading={false}
        isError={false}
        isHydrating={hydrating}
        chromeVisible={true}
        onToggleChrome={onToggleChrome}
      />
    );
    let container = render(
      pendingScreen(buildData(patch, { pageCount: 0, initialPageIndex: 3 }), true),
    );
    const stage = container.querySelector('[data-testid="reader-hydrating"]');
    if (stage === null) throw new Error('the pending stage did not render');
    tap(stage, 1200, 400);
    tap(stage, 640, 400);
    key('ArrowRight');
    key(' ');
    expect(onToggleChrome).not.toHaveBeenCalled();

    container = render(
      pendingScreen(buildData(patch, { pageCount: 12, initialPageIndex: 3 }), false),
    );
    expect(currentPage(container)).toBe('4');
  });

  it('Given pages landed but their images are still loading, When the reader taps the right zone and presses ArrowRight, Then the pages turn', () => {
    viewport.width = LANDSCAPE.width;
    viewport.height = LANDSCAPE.height;
    const onToggleChrome = vi.fn<() => void>();
    const patch = { readingMode: 'ltr', pageLayout: 'single', fitMode: 'contain' } as const;
    render(
      <ReaderScreen
        data={buildData(patch, { pageCount: 0 })}
        isLoading={false}
        isError={false}
        isHydrating={true}
        chromeVisible={true}
        onToggleChrome={onToggleChrome}
      />,
    );
    const container = render(
      <ReaderScreen
        data={buildData(patch, { pageCount: 12 })}
        isLoading={false}
        isError={false}
        chromeVisible={true}
        onToggleChrome={onToggleChrome}
      />,
    );
    const surface = container.querySelector<HTMLElement>('[data-testid="reader-surface"]');
    if (surface === null) throw new Error('reader surface did not render');
    Object.defineProperty(surface, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 }),
    });
    expect(currentPage(container)).toBe('1');

    tap(surface, 1200, 400);
    expect(currentPage(container)).toBe('2');
    key('ArrowRight');
    expect(currentPage(container)).toBe('3');
    tap(surface, 640, 400);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
  });
});

describe('ReaderScreen top controls and the desktop title bar', () => {
  // `below-title-bar` is `top: var(--title-bar-height)`: under the desktop strip, 0 on the web and
  // in fullscreen. A viewport-relative `top-*` would put the control under the strip.
  const VIEWPORT_TOP = /(^|\s)top-\d/;

  /** What a button says it does: the text its aria-describedby points at. */
  function describedText(button: HTMLButtonElement, container: HTMLElement): string | null {
    const id = button.getAttribute('aria-describedby');
    if (id === null) return null;
    return container.querySelector(`[id="${id}"]`)?.textContent ?? null;
  }

  function closeButtons(container: HTMLElement): HTMLButtonElement[] {
    return [...container.querySelectorAll('button')].filter(
      (button) =>
        // A hidden chrome keeps its pill in the DOM; it is not an available control.
        button.closest('[aria-hidden="true"]') === null &&
        (describedText(button, container) === 'Closes the reader' ||
          button.getAttribute('aria-label') === 'Close reader'),
    );
  }

  it.each([
    ['hydrating', true, false],
    ['hydration-error', false, true],
  ] as const)(
    'Given the %s stage, When it renders, Then one back pill in the header carries the title, so nothing overlaps',
    (_stage, isHydrating, isHydrationError) => {
      const container = render(
        <ReaderScreen
          data={buildData({ readingMode: 'ltr' }, { pageCount: 0 })}
          isLoading={false}
          isError={false}
          isHydrating={isHydrating}
          isHydrationError={isHydrationError}
          chromeVisible={false}
          onToggleChrome={() => {}}
          onClose={() => {}}
        />,
      );
      const [close, ...others] = closeButtons(container);
      expect(others).toHaveLength(0);
      const header = container.querySelector('[data-testid="reader-stage-header"]');
      // In the header, inside the pill's own wrapper: the title is not a sibling control.
      expect(close?.closest('[data-testid="reader-stage-header"]')).toBe(header);
      expect(header?.className).toContain('safe-area-top');
      expect(header?.className).toContain('mt-1.5');
      // The title lives inside the pill (which truncates it), not beside it.
      expect(close?.getAttribute('data-variant')).toBe('pill');
      expect(close?.textContent).toBe('Chapter 1');
      // Its name is the visible title; what it does is the description.
      expect(close?.hasAttribute('aria-label')).toBe(false);
      expect(close && describedText(close, container)).toBe('Closes the reader');
      expect(header?.children).toHaveLength(1);
      expect(header?.className).not.toMatch(/(^|\s)fixed(\s|$)/);
    },
  );

  it('Given no chapter data yet, When the stage renders, Then Close sits in its header, not floated over the window edge', () => {
    const container = render(
      <ReaderScreen
        data={undefined}
        isLoading={true}
        isError={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );
    const [close] = closeButtons(container);
    expect(close?.closest('[data-testid="reader-stage-header"]')).not.toBeNull();
  });

  it('Given a gate with no header, When it renders, Then the round back button floats below the title bar', () => {
    const container = render(
      <ReaderScreen
        data={undefined}
        isLoading={false}
        isError={true}
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
      />,
    );
    const [close] = closeButtons(container);
    expect(close?.getAttribute('data-variant')).toBe('round');
    const anchor = close?.closest('[data-testid="reader-exit"]');
    expect(anchor).not.toBeNull();
    expect(anchor?.className).toContain('below-title-bar');
    expect(anchor?.className).toContain('fixed');
    expect(anchor?.className).toContain('safe-area-top');
    expect(anchor?.className).toContain('mt-1.5');
    expect(anchor?.className).not.toMatch(VIEWPORT_TOP);
  });

  it('Given the chrome hidden after the pages land, When the intro peek ends, Then the back pill morphs to the round button below the title bar where the pending pill was', () => {
    vi.useFakeTimers();
    try {
      const container = render(
        <ReaderScreen
          data={buildData({ readingMode: 'ltr' }, { pageCount: 12 })}
          isLoading={false}
          isError={false}
          chromeVisible={false}
          onToggleChrome={() => {}}
          onClose={() => {}}
        />,
      );
      const [close] = closeButtons(container);
      // Starts expanded as a brief intro peek right after opening, then settles to round.
      expect(close?.getAttribute('data-variant')).toBe('pill');
      act(() => {
        vi.advanceTimersByTime(BACK_PILL_INTRO_PEEK_MS);
      });
      const [settled] = closeButtons(container);
      expect(settled).toBe(close);
      expect(settled?.getAttribute('data-variant')).toBe('round');
      const anchor = settled?.closest('[data-testid="reader-exit"]');
      expect(anchor).not.toBeNull();
      expect(anchor?.className).toContain('below-title-bar');
      expect(anchor?.className).not.toMatch(VIEWPORT_TOP);
      // The pending header's row: 1rem in and 18px down from the surface top (safe-area-top's 12px
      // plus mt-1.5's 6px, matching the chrome title control), aligned on `max-w-page` and adding
      // device insets on a phone.
      expect(anchor?.className).toContain('inset-x-0');
      expect(anchor?.className).toContain('safe-area-x safe-area-top');
      expect(anchor?.className).toContain('mt-1.5');
      expect(anchor?.querySelector('.max-w-page')).not.toBeNull();
      // The padded row passes taps to the page zones; only the button takes them.
      expect(anchor?.className).toContain('pointer-events-none');
      expect(settled?.className).toContain('pointer-events-auto');
    } finally {
      vi.useRealTimers();
    }
  });
});
