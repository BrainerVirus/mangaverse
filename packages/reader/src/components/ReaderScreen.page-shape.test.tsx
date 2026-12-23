// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, useState } from 'react';
import type { CachedPageImageProps } from '../ui/CachedPageImage.js';
import { getDefaultReaderSettings, toChapterPageId, type ReaderSettings } from '@app/shared';

const images = vi.hoisted(() => new Map<number, CachedPageImageProps>());
// One identity for the whole file: the prefetch effect keys on the context.
const cacheContext = vi.hoisted(() => ({ db: {}, adapter: {}, cacheLimitBytes: 1024 }));

vi.mock('../ui/CachedPageImage.js', () => ({
  CachedPageImage: (props: CachedPageImageProps) => {
    images.set(props.pageIndex, props);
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
import {
  applyPageShapeDecision,
  resolveAutoStripSwitch,
  type ReaderPageMeasurement,
} from '../core/measured-page-shape.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';

function buildData(
  patch: Partial<ReaderSettings> = {},
  titleOverrides?: ReaderPageData['titleOverrides'],
): ReaderPageData {
  const settings = { ...getDefaultReaderSettings(), ...patch };
  // No stored shapes: the first decode is the only evidence of the chapter's shape.
  const pages = Array.from({ length: 5 }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.png` },
  }));
  return {
    chapter: { id: 'chapter-1', mangaId: 'manga-1', title: 'Chapter 1', pages, pageCount: 5 },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: 'chapter-1' as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: 2,
    settings,
    ...(titleOverrides !== undefined ? { titleOverrides } : {}),
    engineSettings: toReaderEngineSettings(settings, { titleOverrides, pages }),
  };
}

const measured: ReaderPageMeasurement[] = [];

/** Stands in for the route: it owns the reader data and applies the Auto switch. */
function Host({ initial }: { initial: ReaderPageData }) {
  const [data, setData] = useState(initial);
  return (
    <ReaderScreen
      data={data}
      isLoading={false}
      isError={false}
      chromeVisible={true}
      onToggleChrome={() => {}}
      onPageMeasured={(measurement) => {
        measured.push(measurement);
        setData(
          (current) =>
            resolveAutoStripSwitch(current, measurement) ??
            // An ordinary page keeps the mode, but its size still joins the chapter data.
            applyPageShapeDecision(current, {
              decision: 'paged',
              measurements: new Map([[measurement.pageIndex, measurement]]),
            }),
        );
      }}
    />
  );
}

let mounted: { root: Root; container: HTMLElement } | undefined;

function mount(initial: ReaderPageData): HTMLElement {
  images.clear();
  measured.length = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<Host initial={initial} />));
  mounted = { root, container };
  return container;
}

afterEach(async () => {
  if (mounted === undefined) return;
  await act(async () => {
    mounted!.root.unmount();
  });
  mounted.container.remove();
  mounted = undefined;
});

async function decode(pageIndex: number, size: { width: number; height: number }) {
  const image = images.get(pageIndex);
  if (image?.onLoad === undefined) throw new Error(`page ${pageIndex + 1} has no image`);
  await act(async () => {
    image.onLoad!(size);
  });
}

function zoomLayer(container: HTMLElement): HTMLElement {
  const layer = container.querySelector<HTMLElement>('[data-testid="reader-zoom-layer"]');
  if (layer === null) throw new Error('the reader is not paged');
  return layer;
}

function pointer(
  target: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  pointerId: number,
  clientX: number,
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId, clientX, clientY: 300 });
  act(() => {
    target.dispatchEvent(event);
  });
}

function doubleTap(target: HTMLElement) {
  for (let count = 0; count < 2; count += 1) {
    pointer(target, 'pointerdown', 1, 400);
    pointer(target, 'pointerup', 1, 400);
  }
}

async function nextFrame() {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
}

/** jsdom has no layout: the surface reports the reader's default 800x600 viewport. */
function measureSurface(container: HTMLElement) {
  const surface = container.querySelector<HTMLElement>('[data-testid="reader-surface"]');
  if (surface === null) throw new Error('reader surface did not render');
  surface.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
}

function strip(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[data-testid="reader-scroll-view"]');
}

function shownPage(container: HTMLElement): string | null | undefined {
  return container
    .querySelector('[data-testid="reader-page-number"]')
    ?.textContent?.split('/')[0]
    ?.trim();
}

describe('ReaderScreen first-decode page shape (R6)', () => {
  it('Given Auto and no stored shapes, When the first page decodes as a long strip, Then the reader switches to the strip on the same page', async () => {
    const container = mount(buildData());
    expect(strip(container)).toBeNull();
    expect(shownPage(container)).toBe('3');

    await decode(2, { width: 800, height: 6000 });

    expect(measured).toEqual([{ pageIndex: 2, width: 800, height: 6000 }]);
    expect(strip(container)).not.toBeNull();
    expect(shownPage(container)).toBe('3');
  });

  it('Given Auto, When the first page decodes as an ordinary page, Then the reader stays paged', async () => {
    const container = mount(buildData());

    await decode(2, { width: 800, height: 1200 });

    expect(measured).toEqual([{ pageIndex: 2, width: 800, height: 1200 }]);
    expect(strip(container)).toBeNull();
  });

  it('Given a concrete title mode, When a long-strip page decodes, Then the reader stays paged', async () => {
    const container = mount(buildData({ readingMode: 'rtl' }, { readingMode: 'rtl' }));

    await decode(2, { width: 800, height: 6000 });

    expect(strip(container)).toBeNull();
  });

  it('Given the strip, When a page decodes, Then its size is reported once per new size', async () => {
    const container = mount(buildData({ readingMode: 'vertical' }, { readingMode: 'vertical' }));
    expect(strip(container)).not.toBeNull();

    await decode(2, { width: 800, height: 6000 });
    await decode(2, { width: 800, height: 6000 });

    expect(measured).toEqual([{ pageIndex: 2, width: 800, height: 6000 }]);
  });
});

describe('ReaderScreen zoom while pages decode (#819)', () => {
  it('Given a page still loading, When it is zoomed and then decodes, Then the zoom stays', async () => {
    const container = mount(buildData());
    measureSurface(container);
    doubleTap(zoomLayer(container));
    const zoomed = zoomLayer(container).style.transform;
    expect(zoomed).toContain('scale(1.5)');

    await decode(2, { width: 800, height: 1200 });

    expect(zoomLayer(container).style.transform).toBe(zoomed);
  });

  it('Given a pinch in progress, When the page decodes, Then the pinch is not undone', async () => {
    const container = mount(buildData());
    measureSurface(container);
    const layer = zoomLayer(container);
    pointer(layer, 'pointerdown', 1, 300);
    pointer(layer, 'pointerdown', 2, 500);
    pointer(layer, 'pointermove', 2, 700);
    await nextFrame();
    expect(layer.style.transform).toContain('scale(2)');

    await decode(2, { width: 800, height: 1200 });
    expect(zoomLayer(container).style.transform).toContain('scale(2)');

    pointer(layer, 'pointerup', 2, 700);
    expect(zoomLayer(container).style.transform).toContain('scale(2)');
  });
});

describe('ReaderScreen with a retained strip decision', () => {
  /** Page 1 decoded tall; the other four are stored ordinary pages and outvote it. */
  function outvotedStrip(
    patch: Partial<ReaderSettings> = {},
    titleOverrides?: ReaderPageData['titleOverrides'],
  ): ReaderPageData {
    const raw = buildData(patch, titleOverrides);
    const pages = raw.chapter.pages.map((page) =>
      page.index === 0 ? page : { ...page, image: { ...page.image, width: 800, height: 1200 } },
    );
    const data = {
      ...raw,
      chapter: { ...raw.chapter, pages },
      engineSettings: toReaderEngineSettings(raw.settings, { titleOverrides, pages }),
    };
    return applyPageShapeDecision(data, {
      decision: 'strip',
      measurements: new Map([[0, { pageIndex: 0, width: 800, height: 6000 }]]),
    });
  }

  it('Given Auto and a strip decision outvoted by stored ordinary pages, When the reader renders, Then it shows the strip on the saved page', () => {
    const container = mount(outvotedStrip());

    expect(strip(container)).not.toBeNull();
    expect(shownPage(container)).toBe('3');
  });

  it('Given a concrete title mode, When a strip decision exists, Then the reader stays paged', () => {
    const container = mount(outvotedStrip({ readingMode: 'rtl' }, { readingMode: 'rtl' }));

    expect(strip(container)).toBeNull();
  });
});
