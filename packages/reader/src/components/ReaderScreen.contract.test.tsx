// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, type ComponentProps, type ReactElement } from 'react';
import { getDefaultReaderSettings, toChapterPageId } from '@app/shared';

/**
 * The reader's shell defects were invisible to the suite because every
 * ReaderScreen test replaced `@app/design-system` with plain markup. These
 * contract tests render the real Sheet, EmptyState and ReaderChrome, so a
 * regression in the shared components reaches the reader tests.
 */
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
  prefetchChapterPages: vi.fn<() => Promise<void>>(async () => {}),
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

import { ReaderScreen } from './ReaderScreen.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';

let root: Root | null = null;
let container: HTMLElement | null = null;

function render(element: ReactElement): HTMLElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

beforeEach(() => {
  document.body.innerHTML = '';
});

function buildData(): ReaderPageData {
  // Pin the paged layout so the chrome mode switch has a stable pressed option.
  const settings = { ...getDefaultReaderSettings(), pageLayout: 'single' as const };
  const pages = Array.from({ length: 5 }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg` },
  }));
  return {
    chapter: { id: 'chapter-1', mangaId: 'manga-1', title: 'Chapter 1', pages, pageCount: 5 },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: 'chapter-1' as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: 0,
    settings,
    globalSettings: settings,
    titleOverrides: {},
    engineSettings: toReaderEngineSettings(settings, { titleOverrides: {} }),
  };
}

function buttonNamed(scope: ParentNode, name: string): HTMLButtonElement {
  const button = [...scope.querySelectorAll('button')].find(
    (element) =>
      element.textContent?.trim() === name || element.getAttribute('aria-label') === name,
  );
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button: ${name}`);
  return button;
}

function readerScreen(overrides: Partial<ComponentProps<typeof ReaderScreen>> = {}) {
  return (
    <ReaderScreen
      data={buildData()}
      isLoading={false}
      isError={false}
      chromeVisible={true}
      onToggleChrome={() => {}}
      {...overrides}
    />
  );
}

describe('ReaderScreen shell contract', () => {
  it('Given a chapter that is not on this device, Then it is a not-found state, not a retryable error', () => {
    const onClose = vi.fn<() => void>();
    const view = render(
      readerScreen({ data: undefined, isChapterMissing: true, onClose, chromeVisible: false }),
    );

    expect(view.textContent).toContain('Chapter not found');
    expect(view.textContent).not.toContain('Could not load chapter');
    const retry = [...view.querySelectorAll('button')].find((button) =>
      (button.textContent ?? '').includes('Retry'),
    );
    expect(retry).toBeUndefined();

    act(() => buttonNamed(view, 'Back to library').click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Given the chrome mode switch, Then it exposes one real pressed option to assistive tech', () => {
    const onChangeSettings = vi.fn<(...args: unknown[]) => void>();
    const view = render(readerScreen({ onChangeSettings }));

    const toolbar = view.querySelector('[role="toolbar"]');
    expect(toolbar).not.toBeNull();
    const pressed = ['Single', 'Double', 'Strip'].map((name) => ({
      name,
      value: buttonNamed(toolbar!, name).getAttribute('aria-pressed'),
    }));
    expect(pressed).toEqual([
      { name: 'Single', value: 'true' },
      { name: 'Double', value: 'false' },
      { name: 'Strip', value: 'false' },
    ]);

    act(() => buttonNamed(toolbar!, 'Double').click());
    expect(onChangeSettings).toHaveBeenCalledWith({ pageLayout: 'double' }, 'title');
  });

  it('Given the reader settings sheet, When it closes, Then the exit transition runs before it unmounts', async () => {
    const view = render(readerScreen());

    act(() => buttonNamed(view.querySelector('[role="toolbar"]')!, 'Settings').click());
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Reader settings"]',
    );
    expect(dialog).not.toBeNull();

    act(() => {
      const close = dialog!.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
      expect(close).not.toBeNull();
      close!.click();
    });

    // The defect: the popup is gone in the same commit, so no exit frame paints. The reader sheet
    // fades with opacity only, so the live element is still mounted and fading out.
    expect(document.querySelector('[role="dialog"][aria-label="Reader settings"]')).not.toBeNull();
    await vi.waitFor(() => expect(Number(dialog!.style.opacity)).toBeLessThan(1), {
      timeout: 1_000,
    });

    await vi.waitFor(
      () => {
        expect(document.querySelector('[role="dialog"][aria-label="Reader settings"]')).toBeNull();
      },
      { timeout: 2_000 },
    );

    // Reopening must arm a fresh close: the exit latch cannot outlive one open.
    act(() => buttonNamed(view.querySelector('[role="toolbar"]')!, 'Settings').click());
    const reopened = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Reader settings"]',
    );
    expect(reopened).not.toBeNull();
    act(() => {
      reopened!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    });
    expect(document.querySelector('[role="dialog"][aria-label="Reader settings"]')).not.toBeNull();
    await vi.waitFor(
      () => {
        expect(document.querySelector('[role="dialog"][aria-label="Reader settings"]')).toBeNull();
      },
      { timeout: 2_000 },
    );
  });
});
