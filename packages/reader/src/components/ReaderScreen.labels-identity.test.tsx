// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { getDefaultReaderSettings, toChapterPageId } from '@app/shared';
import type * as ReaderStageModule from './ReaderStage.js';
import type { ReaderStageProps } from './ReaderStage.js';

const captured = vi.hoisted(() => ({ labels: [] as unknown[] }));
const cacheContext = vi.hoisted(() => ({ db: {}, adapter: {}, cacheLimitBytes: 1024 }));

vi.mock('../ui/CachedPageImage.js', () => ({
  CachedPageImage: () => null,
}));
vi.mock('@app/cache', () => ({
  createPageDecodePool: () => ({
    setPlan: () => {},
    snapshot: () => ({ decoded: 0, pending: 0, released: 0, failures: 0 }),
    dispose: () => {},
  }),
  holdReaderLocks: vi.fn<(chapter: unknown) => () => void>(() => () => {}),
  evictCacheToLimit: vi.fn<() => Promise<{ evictedCount: number; failedBlobKeys: string[] }>>(
    async () => ({ evictedCount: 0, failedBlobKeys: [] }),
  ),
  listCachedChapterPageIndexes: vi.fn<() => Promise<number[]>>(async () => []),
  markChapterPagesAsRead: vi.fn<() => Promise<void>>(async () => {}),
  prefetchChapterPages: vi.fn<() => Promise<unknown>>(async () => ({})),
  useCoverCacheContext: () => cacheContext,
}));

vi.mock('@app/design-system/motion', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@app/design-system/motion');
  return {
    ...actual,
    useReducedMotion: () => true,
    useGsapContext: () => {},
    settingsDrawerTransition: vi.fn<() => { eventCallback: () => void }>(() => ({
      eventCallback: () => {},
    })),
  };
});

vi.mock('@gsap/react', () => ({
  useGSAP: vi.fn<(callback: () => void, config?: { scope?: { current?: unknown } }) => () => void>(
    (callback, config) => {
      if (config?.scope?.current) callback();
      return () => {};
    },
  ),
}));

vi.mock('./ReaderStage.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ReaderStageModule>();
  return {
    ...actual,
    ReaderStage: (props: ReaderStageProps) => {
      captured.labels.push(props.labels);
      return actual.ReaderStage(props);
    },
  };
});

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
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';

function buildData(): ReaderPageData {
  const settings = { ...getDefaultReaderSettings(), readingMode: 'vertical' as const };
  const pages = Array.from({ length: 8 }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg`, width: 800, height: 1200 },
  }));
  return {
    chapter: { id: 'chapter-1', mangaId: 'manga-1', title: 'Chapter 1', pages, pageCount: 8 },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: 'chapter-1' as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: 0,
    settings,
    engineSettings: toReaderEngineSettings(settings, { titleOverrides: {} }),
  };
}

interface Mounted {
  readonly root: Root;
  readonly container: HTMLElement;
  readonly data: ReaderPageData;
}

function mount(labels: Parameters<typeof ReaderScreen>[0]['labels']): Mounted {
  const data = buildData();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ReaderScreen
        data={data}
        isLoading={false}
        isError={false}
        chromeVisible
        onToggleChrome={() => {}}
        labels={labels}
      />,
    );
  });
  return { root, container, data };
}

afterEach(() => {
  captured.labels = [];
  document.body.innerHTML = '';
});

describe('ReaderScreen label identity', () => {
  it('keeps the merged labels object stable for the same labels prop and changes it for a new labels object', () => {
    const stableLabels = { controls: 'Controles del lector' };
    const mounted = mount(stableLabels);
    const first = captured.labels.at(-1) as Record<string, unknown>;
    expect(first.controls).toBe('Controles del lector');
    // Partial overrides still fall back to the English default.
    expect(first.settingsTitle).toBe('Reader settings');

    // A chrome toggle re-renders ReaderScreen but not the merged labels object.
    act(() => {
      mounted.root.render(
        <ReaderScreen
          data={mounted.data}
          isLoading={false}
          isError={false}
          chromeVisible={false}
          onToggleChrome={() => {}}
          labels={stableLabels}
        />,
      );
    });
    expect(captured.labels.at(-1)).toBe(first);

    // A locale switch brings a new labels object; the merged copy follows it.
    act(() => {
      mounted.root.render(
        <ReaderScreen
          data={mounted.data}
          isLoading={false}
          isError={false}
          chromeVisible={false}
          onToggleChrome={() => {}}
          labels={{ controls: 'Controles del lector' }}
        />,
      );
    });
    const next = captured.labels.at(-1);
    expect(next).not.toBe(first);
    expect(next).toEqual(first);

    act(() => mounted.root.unmount());
    mounted.container.remove();
  });
});
