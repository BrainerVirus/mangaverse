// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { getDefaultReaderSettings, toChapterPageId } from '@app/shared';
import { useReaderSession } from './use-reader-session.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import type { ReaderViewport, ZoomStateSummary } from '../core/types.js';

const VIEWPORT = { width: 800, height: 600, orientation: 'portrait' } as const;

function buildData(pageCount: number, initialPageIndex: number): ReaderPageData {
  const settings = getDefaultReaderSettings();
  const pages = Array.from({ length: pageCount }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg` },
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
    initialPageIndex,
    settings,
    engineSettings: toReaderEngineSettings(settings),
  };
}

function Probe({ data }: { readonly data: ReaderPageData }) {
  const { readerState } = useReaderSession(data, VIEWPORT);
  return <span data-testid="index">{readerState?.activePageIndex ?? 'none'}</span>;
}

describe('useReaderSession provider page hydration', () => {
  it('Given a chapter that was empty while hydrating, When pages arrive, Then it resumes at the saved page', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(<Probe data={buildData(0, 0)} />);
    });
    expect(container.querySelector('[data-testid="index"]')?.textContent).toBe('0');

    act(() => {
      root.render(<Probe data={buildData(37, 4)} />);
    });
    expect(container.querySelector('[data-testid="index"]')?.textContent).toBe('4');

    act(() => root.unmount());
    container.remove();
  });

  it('Given a chapter with pages, When data refreshes for the same chapter, Then the current page is kept', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(<Probe data={buildData(37, 0)} />);
    });
    act(() => {
      root.render(<Probe data={buildData(37, 4)} />);
    });
    expect(container.querySelector('[data-testid="index"]')?.textContent).toBe('0');

    act(() => root.unmount());
    container.remove();
  });
});

function ModeProbe({ data }: { readonly data: ReaderPageData }) {
  const { readerState } = useReaderSession(data, VIEWPORT);
  return <span data-testid="mode">{readerState?.settings.readingMode ?? 'none'}</span>;
}

describe('useReaderSession auto mode', () => {
  it('Given a title Auto over a concrete global RTL, When the session builds, Then it reads RTL', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const base = buildData(3, 0);
    const globalSettings = { ...getDefaultReaderSettings(), readingMode: 'rtl' as const };
    const data: ReaderPageData = {
      ...base,
      globalSettings,
      settings: { ...globalSettings, readingMode: 'auto' },
      titleOverrides: { readingMode: 'auto' },
    };
    act(() => {
      root.render(<ModeProbe data={data} />);
    });
    expect(container.querySelector('[data-testid="mode"]')?.textContent).toBe('rtl');

    act(() => root.unmount());
    container.remove();
  });
});

function LayoutProbe({
  data,
  viewport,
}: {
  readonly data: ReaderPageData;
  readonly viewport: { width: number; height: number; orientation: 'portrait' | 'landscape' };
}) {
  const { readerState } = useReaderSession(data, viewport);
  return (
    <span data-testid="layout" data-mode={readerState?.mode}>
      {readerState?.layout}
    </span>
  );
}

describe('useReaderSession Auto resolution', () => {
  it('Given Auto layout, When the viewport turns landscape, Then the session shows spreads on the same page', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const data = buildData(10, 3);

    act(() => root.render(<LayoutProbe data={data} viewport={VIEWPORT} />));
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('single');

    act(() =>
      root.render(
        <LayoutProbe
          data={data}
          viewport={{ width: 1200, height: 800, orientation: 'landscape' }}
        />,
      ),
    );
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('double');

    act(() => root.unmount());
    container.remove();
  });

  it('Given Auto mode and long strip tags, When the session builds, Then it is a scroll session', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() =>
      root.render(
        <LayoutProbe
          data={{ ...buildData(10, 0), titleTags: ['Long Strip'] }}
          viewport={VIEWPORT}
        />,
      ),
    );
    expect(container.querySelector<HTMLElement>('[data-testid="layout"]')?.dataset.mode).toBe(
      'scroll',
    );

    act(() => root.unmount());
    container.remove();
  });
});

function FitProbe({ data }: { readonly data: ReaderPageData }) {
  const { readerState } = useReaderSession(data, VIEWPORT);
  return (
    <span data-testid="fit" data-mode={readerState?.settings.readingMode}>
      {readerState?.settings.fitMode}
    </span>
  );
}

describe('useReaderSession retained strip decision', () => {
  it('Given a strip decision over a concrete global RTL, When the session builds, Then it is the strip, fit-width for an Auto fit and the saved fit otherwise', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const globalSettings = { ...getDefaultReaderSettings(), readingMode: 'rtl' as const };
    const fit = () => container.querySelector<HTMLElement>('[data-testid="fit"]');

    for (const [fitMode, expected] of [
      ['auto', 'width'],
      ['contain', 'contain'],
      ['cover', 'cover'],
    ] as const) {
      const data: ReaderPageData = {
        ...buildData(3, 0),
        globalSettings,
        settings: { ...globalSettings, fitMode },
        autoStripDecision: 'strip',
      };
      act(() => root.render(<FitProbe data={data} />));
      expect(fit()?.dataset.mode).toBe('vertical');
      expect(fit()?.textContent).toBe(expected);
    }

    act(() => root.unmount());
    container.remove();
  });
});

type ZoomTransform = Pick<ZoomStateSummary, 'scale' | 'translateX' | 'translateY'>;

function ZoomProbe({
  data,
  viewport,
  zoom,
}: {
  readonly data: ReaderPageData;
  readonly viewport: ReaderViewport;
  readonly zoom: ZoomTransform;
}) {
  const { readerState, setReaderState } = useReaderSession(data, viewport);
  return (
    <>
      <button
        type="button"
        onClick={() =>
          setReaderState((state) =>
            state === null ? state : { ...state, zoom: { ...state.zoom, ...zoom } },
          )
        }
      >
        Zoom
      </button>
      <output>{JSON.stringify(readerState?.zoom)}</output>
    </>
  );
}

describe('useReaderSession zoom across rebuilds', () => {
  interface SessionInputs {
    readonly data?: ReaderPageData;
    readonly viewport?: ReaderViewport;
  }

  const SPREAD_VIEWPORT = { width: 800, height: 600, orientation: 'landscape' } as const;

  /** Zooms a session, rebuilds it with new inputs and returns the zoom it ends with. */
  function zoomAfterRebuild(
    zoom: ZoomTransform,
    next: SessionInputs,
    start: SessionInputs = {},
  ): unknown {
    const container = document.createElement('div');
    const root = createRoot(container);
    const render = (data: ReaderPageData, viewport: ReaderViewport) =>
      act(() => root.render(<ZoomProbe data={data} viewport={viewport} zoom={zoom} />));
    document.body.appendChild(container);
    render(start.data ?? buildData(5, 0), start.viewport ?? VIEWPORT);
    act(() => container.querySelector('button')?.click());
    render(next.data ?? buildData(5, 0), next.viewport ?? VIEWPORT);
    const result: unknown = JSON.parse(container.querySelector('output')?.textContent ?? 'null');
    act(() => root.unmount());
    container.remove();
    return result;
  }

  function withSettings(patch: Partial<ReaderPageData['settings']>): ReaderPageData {
    const data = buildData(5, 0);
    return { ...data, settings: { ...data.settings, ...patch } };
  }

  const ZOOMED = { scale: 2, translateX: -700, translateY: -500 };

  it('Given a zoomed page, When the same chapter refreshes, Then the zoom is kept', () => {
    expect(zoomAfterRebuild(ZOOMED, {})).toMatchObject(ZOOMED);
  });

  it('Given a zoomed page, When the reader shrinks, Then the scale is kept and the pan stays on the page', () => {
    expect(
      zoomAfterRebuild(ZOOMED, { viewport: { width: 400, height: 500, orientation: 'portrait' } }),
    ).toMatchObject({ scale: 2, translateX: -400, translateY: -500 });
  });

  it('Given a zoomed page, When the zoom limit drops below it, Then the scale follows the limit', () => {
    expect(zoomAfterRebuild(ZOOMED, { data: withSettings({ maxZoom: 1.5 }) })).toMatchObject({
      scale: 1.5,
      maxZoom: 1.5,
    });
  });

  it.each([
    ['another chapter opens', { data: otherChapter() }],
    ['the fit changes', { data: withSettings({ fitMode: 'cover' }) }],
    ['the layout changes to spreads', { viewport: SPREAD_VIEWPORT }],
  ])('Given a zoomed page, When %s, Then the zoom resets', (_name, next) => {
    expect(zoomAfterRebuild(ZOOMED, next)).toMatchObject({
      scale: 1,
      translateX: 0,
      translateY: 0,
    });
  });

  // The fit and the layout are explicit, so only the mode tells the two views apart.
  it('Given a zoomed page, When the mode changes to the strip under the same fit, Then the zoom resets', () => {
    const view = { fitMode: 'width', pageLayout: 'single' } as const;
    expect(
      zoomAfterRebuild(
        ZOOMED,
        { data: withSettings({ ...view, readingMode: 'vertical' }) },
        { data: withSettings({ ...view, readingMode: 'rtl' }) },
      ),
    ).toMatchObject({ scale: 1, translateX: 0, translateY: 0 });
  });

  it('Given a zoomed two-page spread, When its second page decodes wide, Then the zoom resets with the new pairing', () => {
    const data = withSettings({ fitMode: 'contain', pageLayout: 'double', spreadOffset: 1 });
    const pages = data.chapter.pages.map((page, index) =>
      index === 1 ? { ...page, image: { ...page.image, width: 1600, height: 1200 } } : page,
    );
    const viewport = SPREAD_VIEWPORT;
    // The same spread keeps its zoom, so the reset below comes from the pairing.
    expect(zoomAfterRebuild(ZOOMED, { data, viewport }, { data, viewport })).toMatchObject(ZOOMED);
    expect(
      zoomAfterRebuild(
        ZOOMED,
        { data: { ...data, chapter: { ...data.chapter, pages } }, viewport },
        { data, viewport },
      ),
    ).toMatchObject({ scale: 1, translateX: 0, translateY: 0 });
  });
});

function otherChapter(): ReaderPageData {
  const data = buildData(5, 0);
  return { ...data, chapter: { ...data.chapter, id: 'chapter-2' } };
}
