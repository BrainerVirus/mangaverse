// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, useState } from 'react';
import {
  getDefaultReaderSettings,
  toChapterPageId,
  type ReaderSettings,
  type ReaderSettingsOverride,
} from '@app/shared';

vi.mock('../ui/CachedPageImage.js', () => ({ CachedPageImage: () => null }));
vi.mock('@app/cache', () => ({
  createPageDecodePool: () => ({
    setPlan: () => {},
    snapshot: () => ({ decoded: 0, pending: 0, released: 0, failures: 0 }),
    dispose: () => {},
  }),
  holdReaderLocks: vi.fn<(chapter: unknown) => () => void>(() => () => {}),
  evictCacheToLimit: vi.fn<() => Promise<{ evictedCount: number }>>(async () => ({
    evictedCount: 0,
  })),
  listCachedChapterPageIndexes: vi.fn<() => Promise<number[]>>(async () => []),
  markChapterPagesAsRead: vi.fn<() => Promise<void>>(async () => {}),
  prefetchChapterPages: vi.fn<() => Promise<unknown>>(async () => ({})),
  useCoverCacheContext: () => null,
}));

vi.mock('@app/design-system/motion', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@app/design-system/motion')),
  useReducedMotion: () => true,
  useGsapContext: () => {},
  readerPageEnter: vi.fn<() => void>(),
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
  applyReaderSettingsChange,
  resetReaderTitleSettings,
} from '../core/reader-settings-change.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import type { ReaderSettingsScope } from '../core/types.js';

type Change = { readonly patch: Partial<ReaderSettings>; readonly scope: ReaderSettingsScope };

function buildData(
  global: Partial<ReaderSettings>,
  titleOverrides: ReaderSettingsOverride = {},
  chapterId = 'chapter-1',
): ReaderPageData {
  const globalSettings = { ...getDefaultReaderSettings(), ...global };
  const settings = { ...globalSettings, ...titleOverrides };
  const pages = Array.from({ length: 5 }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg` },
  }));
  return {
    chapter: { id: chapterId, mangaId: 'manga-1', title: 'Chapter 1', pages, pageCount: 5 },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: chapterId as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: 0,
    settings,
    globalSettings,
    titleOverrides,
    engineSettings: toReaderEngineSettings(settings, { titleOverrides }),
  };
}

/** Plays the route's part: every change lands in the data the reader renders next. */
function Harness({
  initial,
  changes,
  resets,
}: {
  initial: ReaderPageData;
  changes: Change[];
  resets: 'title'[];
}) {
  const [data, setData] = useState(initial);
  return (
    <ReaderScreen
      data={data}
      isLoading={false}
      isError={false}
      chromeVisible
      onToggleChrome={() => {}}
      moreSettingsLink={<a href="/settings/reader?title=manga-1">More settings</a>}
      onChangeSettings={(patch, scope) => {
        changes.push({ patch, scope });
        setData((current) => applyReaderSettingsChange(current, patch, scope));
      }}
      onResetTitleSettings={() => {
        resets.push('title');
        setData(resetReaderTitleSettings);
      }}
    />
  );
}

/** Plays the route's part while a chapter switch replaces the open chapter. */
function ChapterHarness() {
  const [data, setData] = useState<ReaderPageData>(() => buildData({ readingMode: 'rtl' }));
  return (
    <>
      <button
        type="button"
        onClick={() =>
          setData((current) =>
            current.chapter.id === 'chapter-1'
              ? buildData({ readingMode: 'rtl' }, {}, 'chapter-2')
              : buildData({ readingMode: 'rtl' }),
          )
        }
      >
        Toggle chapter
      </button>
      <ReaderScreen
        data={data}
        isLoading={false}
        isError={false}
        chromeVisible
        onToggleChrome={() => {}}
        onChangeSettings={(patch, scope) =>
          setData((current) => applyReaderSettingsChange(current, patch, scope))
        }
      />
    </>
  );
}

function renderReader(initial: ReaderPageData): {
  root: Root;
  container: HTMLElement;
  changes: Change[];
  resets: 'title'[];
} {
  const changes: Change[] = [];
  const resets: 'title'[] = [];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<Harness initial={initial} changes={changes} resets={resets} />));
  return { root, container, changes, resets };
}

/** A labelled choice group: a toggle group, a radio group, or a fieldset named by its legend. */
function group(container: ParentNode, label: string): HTMLElement {
  const element = [
    ...container.querySelectorAll('[role="group"], [role="radiogroup"], fieldset'),
  ].find((candidate) => {
    if (candidate.getAttribute('aria-label') === label) return true;
    const labelledBy = candidate.getAttribute('aria-labelledby');
    if (
      labelledBy !== null &&
      candidate.ownerDocument.getElementById(labelledBy)?.textContent === label
    ) {
      return true;
    }
    return candidate.querySelector('legend')?.textContent === label;
  });
  if (!(element instanceof HTMLElement)) throw new Error(`Missing group: ${label}`);
  return element;
}

/** A button or radio by its name: its text, its `aria-label`, or the label that wraps it. */
function buttonNamed(scope: ParentNode, name: string): HTMLButtonElement {
  const button = [...scope.querySelectorAll('button')].find(
    (element) =>
      element.textContent?.trim() === name ||
      element.getAttribute('aria-label') === name ||
      (element.getAttribute('role') === 'radio' &&
        element.closest('label')?.textContent?.trim() === name),
  );
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button: ${name}`);
  return button;
}

/** Whether a toggle (`aria-pressed`) or a radio (`aria-checked`) is on. */
function isOn(element: HTMLElement): boolean {
  return (
    element.getAttribute('aria-pressed') === 'true' ||
    element.getAttribute('aria-checked') === 'true'
  );
}

/** The reader chrome toolbar (the sheet also offers a "Strip" choice). */
function chrome(): HTMLElement {
  return document.querySelector<HTMLElement>('[role="toolbar"]')!;
}

function click(element: HTMLElement) {
  act(() => element.click());
}

/** The input named by its label, the way a screen reader finds it. */
function inputLabelled(container: ParentNode, label: string): HTMLInputElement {
  const element = [...container.querySelectorAll('label')].find(
    (candidate) => candidate.textContent === label,
  );
  const input = element?.htmlFor ? document.getElementById(element.htmlFor) : null;
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing input: ${label}`);
  return input;
}

/** Sets a controlled input the way the browser does, so React sees the change. */
function typeInto(input: HTMLInputElement, value: string) {
  // oxlint-disable-next-line typescript/unbound-method -- the native setter is invoked with the input as `this` on the next line.
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function stepSlider(slider: HTMLInputElement, key: string) {
  act(() => {
    slider.focus();
    slider.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    slider.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
  });
}

function chromeMode(): string | undefined {
  const button = document.querySelector<HTMLElement>(
    '[data-testid="reader-mode-switcher"] button[aria-pressed="true"]',
  );
  const label = button?.getAttribute('aria-label');
  if (label === 'Single') return 'single';
  if (label === 'Double') return 'double';
  if (label === 'Strip') return 'scroll';
  return undefined;
}

describe('ReaderScreen settings', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  describe('leaving the strip through a layout (#224 vertical-forces-LTR)', () => {
    it('Given RTL paged reading, When the chrome goes to the strip and back to single, Then RTL returns and the transition is announced', () => {
      const { root, container, changes } = renderReader(buildData({ readingMode: 'rtl' }));

      click(buttonNamed(chrome(), 'Strip'));
      expect(chromeMode()).toBe('scroll');
      click(buttonNamed(document, 'Single'));

      expect(changes.at(-1)?.patch).toEqual({ pageLayout: 'single', readingMode: 'rtl' });
      expect(chromeMode()).toBe('single');
      expect(container.querySelector('[data-testid="reader-status"]')?.textContent).toContain(
        'right to left',
      );
      act(() => root.unmount());
    });

    it('Given RTL paged reading, When the sheet picks the strip and the view toggle then a page layout, Then RTL returns', () => {
      const { root, changes } = renderReader(buildData({ readingMode: 'rtl' }));

      click(buttonNamed(document, 'Settings'));
      click(buttonNamed(group(document, 'Reading mode'), 'Strip'));
      click(buttonNamed(document, 'Done'));
      click(buttonNamed(chrome(), 'Double'));

      expect(changes.at(-1)?.patch).toEqual({ pageLayout: 'double', readingMode: 'rtl' });
      act(() => root.unmount());
    });

    it('Given a title opened in the strip and a global RTL row, When a page layout is chosen, Then RTL is used', () => {
      const { root, changes } = renderReader(
        buildData({ readingMode: 'rtl' }, { readingMode: 'vertical' }),
      );

      click(buttonNamed(document, 'Double'));

      expect(changes.at(-1)?.patch).toEqual({ pageLayout: 'double', readingMode: 'rtl' });
      act(() => root.unmount());
    });

    it('Given a strip with no paged direction anywhere, When a layout is chosen, Then paged LTR is the fallback', () => {
      const { root, changes } = renderReader(
        buildData({ readingMode: 'auto' }, { readingMode: 'vertical' }),
      );

      click(buttonNamed(document, 'Single'));

      expect(changes.at(-1)?.patch).toEqual({ pageLayout: 'single', readingMode: 'ltr' });
      act(() => root.unmount());
    });

    it('Given a strip, When the disabled Layout is clicked in the sheet, Then the strip stays and nothing is written', () => {
      const { root, changes } = renderReader(
        buildData({ readingMode: 'rtl', pageLayout: 'single' }, { readingMode: 'vertical' }),
      );

      click(buttonNamed(document, 'Settings'));
      const dialog = document.querySelector('[role="dialog"]')!;
      click(buttonNamed(group(dialog, 'Page layout'), 'Auto'));

      expect(changes).toEqual([]);
      expect(chromeMode()).toBe('scroll');
      act(() => root.unmount());
    });

    it('Given a strip whose merged settings hold RTL, When a layout is chosen, Then RTL is preserved', () => {
      const { root, changes } = renderReader(
        buildData({ readingMode: 'rtl' }, { readingMode: 'vertical' }),
      );

      click(buttonNamed(document, 'Double'));

      expect(changes.at(-1)?.patch).toEqual({ pageLayout: 'double', readingMode: 'rtl' });
      act(() => root.unmount());
    });

    it('Given Smart spread, When the chrome renders, Then it reports the two-page layout rather than single', () => {
      const { root } = renderReader(buildData({ pageLayout: 'smartSpread', readingMode: 'ltr' }));

      expect(chromeMode()).toBe('double');
      act(() => root.unmount());
    });

    it('Given the strip, When a direction is chosen deliberately, Then it is kept as chosen', () => {
      const { root, changes } = renderReader(buildData({ readingMode: 'vertical' }));

      click(buttonNamed(document, 'Settings'));
      click(buttonNamed(group(document, 'Reading mode'), 'Left to right'));

      expect(changes.at(-1)?.patch).toEqual({ readingMode: 'ltr' });
      act(() => root.unmount());
    });

    it('Given paged reading, When a layout is chosen, Then the direction is not touched', () => {
      const { root, changes } = renderReader(
        buildData({ readingMode: 'rtl', pageLayout: 'single' }),
      );

      click(buttonNamed(document, 'Double'));

      expect(changes.at(-1)?.patch).toEqual({ pageLayout: 'double' });
      act(() => root.unmount());
    });
  });

  describe('Applies to (R7)', () => {
    it('Given the quick panel opens, When a setting changes, Then it applies to this title by default', () => {
      const { root, changes } = renderReader(buildData({}));

      click(buttonNamed(document, 'Settings'));
      const scope = group(document, 'Applies to');
      expect(isOn(buttonNamed(scope, 'This title'))).toBe(true);
      expect(isOn(buttonNamed(scope, 'All titles'))).toBe(false);
      click(buttonNamed(group(document, 'Page fit'), 'Fit width'));

      expect(changes.at(-1)).toEqual({ patch: { fitMode: 'width' }, scope: 'title' });
      act(() => root.unmount());
    });

    it('Given This title inheriting a global mode, When the pressed choice is clicked, Then no title override is written', () => {
      const { root, changes } = renderReader(buildData({ readingMode: 'ltr' }));

      click(buttonNamed(document, 'Settings'));
      const leftToRight = buttonNamed(group(document, 'Reading mode'), 'Left to right');
      expect(isOn(leftToRight)).toBe(true);
      click(leftToRight);

      expect(changes).toEqual([]);
      act(() => root.unmount());
    });

    it('Given All titles is chosen, When a setting changes, Then it is written globally, and reopening resets the scope', () => {
      const { root, changes } = renderReader(buildData({}));

      click(buttonNamed(document, 'Settings'));
      click(buttonNamed(group(document, 'Applies to'), 'All titles'));
      expect(document.body.textContent).toContain('Changes update your defaults for every title.');
      click(buttonNamed(group(document, 'Reading mode'), 'Right to left'));
      expect(changes.at(-1)).toEqual({ patch: { readingMode: 'rtl' }, scope: 'global' });

      click(buttonNamed(document, 'Close'));
      click(buttonNamed(document, 'Settings'));

      expect(isOn(buttonNamed(group(document, 'Applies to'), 'This title'))).toBe(true);
      click(buttonNamed(group(document, 'Page fit'), 'Fit height'));
      expect(changes.at(-1)).toEqual({ patch: { fitMode: 'height' }, scope: 'title' });
      act(() => root.unmount());
    });

    it('Given the default scope in the strip, When the strip gap and background change, Then both apply to this title', () => {
      const { root, changes } = renderReader(buildData({ readingMode: 'vertical' }));

      click(buttonNamed(document, 'Settings'));
      const gap = inputLabelled(document, 'Strip gap');
      expect(gap.getAttribute('max')).toBe('64');
      expect(gap.getAttribute('aria-valuetext')).toBe('0px');
      stepSlider(gap, 'PageUp');
      typeInto(inputLabelled(document, 'Custom'), '#223344');

      expect(changes.slice(-2)).toEqual([
        { patch: { verticalGapPx: 10 }, scope: 'title' },
        { patch: { backgroundColor: '#223344' }, scope: 'title' },
      ]);
      expect(gap.getAttribute('aria-valuetext')).toBe('10px');
      act(() => root.unmount());
    });

    it('Given All titles in the strip, When the strip gap and a background swatch change, Then both are written globally', () => {
      const { root, changes } = renderReader(buildData({ readingMode: 'vertical' }));

      click(buttonNamed(document, 'Settings'));
      click(buttonNamed(group(document, 'Applies to'), 'All titles'));
      stepSlider(inputLabelled(document, 'Strip gap'), 'End');
      const white = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
        (input) => input.closest('label')?.textContent === 'White',
      )!;
      click(white);

      expect(changes.slice(-2)).toEqual([
        { patch: { verticalGapPx: 64 }, scope: 'global' },
        { patch: { backgroundColor: '#ffffff' }, scope: 'global' },
      ]);
      act(() => root.unmount());
    });

    it('Given paged reading, When the quick panel opens, Then the strip gap is not offered and Layout is enabled', () => {
      const { root } = renderReader(buildData({ readingMode: 'rtl' }));

      click(buttonNamed(document, 'Settings'));
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(dialog.textContent).not.toContain('Strip gap');
      expect(group(dialog, 'Page layout').hasAttribute('aria-disabled')).toBe(false);
      expect(dialog.textContent).not.toContain('Layout applies to paged reading.');
      act(() => root.unmount());
    });

    it('Given the strip, When the quick panel opens, Then Layout is disabled with its reason', () => {
      const { root } = renderReader(buildData({ readingMode: 'vertical' }));

      click(buttonNamed(document, 'Settings'));
      const dialog = document.querySelector('[role="dialog"]')!;
      const layout = group(dialog, 'Page layout');
      expect(
        [...layout.querySelectorAll('button')].every(
          (button) => button.disabled || button.hasAttribute('data-disabled'),
        ),
      ).toBe(true);
      expect(dialog.textContent).toContain(
        'Layout applies to paged reading. The strip shows one page after another.',
      );
      act(() => root.unmount());
    });

    it('Given a saved Smart spread and L-shaped tap zones, When the quick panel opens, Then only quick choices and a title settings link are offered', () => {
      const { root } = renderReader(
        buildData({ pageLayout: 'smartSpread', tapZoneLayout: 'lShaped' }),
      );

      click(buttonNamed(document, 'Settings'));
      const dialog = document.querySelector('[role="dialog"]')!;
      // The scope comes first and governs every section after it.
      expect(
        [...dialog.querySelectorAll('[role="radiogroup"]')].map((element) =>
          element.getAttribute('aria-label'),
        ),
      ).toEqual(['Applies to', 'Reading mode', 'Page layout', 'Page fit', 'Background color']);
      expect([...dialog.querySelectorAll('h3')].map((heading) => heading.textContent)).toEqual([
        'Reading',
        'Page fit',
        'Background color',
        'Keyboard shortcuts',
      ]);
      expect(group(dialog, 'Page layout').parentElement?.textContent).toContain(
        'Current choice: Smart spread',
      );
      expect(
        [...group(dialog, 'Page layout').querySelectorAll('[role="radio"]')].map(
          (el) => el.textContent,
        ),
      ).toEqual(['Auto', 'Single page', 'Double page']);
      expect(isOn(buttonNamed(group(document, 'Reading mode'), 'Auto'))).toBe(true);
      expect(isOn(buttonNamed(group(document, 'Page fit'), 'Auto'))).toBe(true);
      expect(dialog.querySelector('a')?.getAttribute('href')).toBe(
        '/settings/reader?title=manga-1',
      );
      expect(dialog.querySelector('a')?.textContent).toBe('More settings');
      act(() => root.unmount());
    });

    it('Given title choices, When Reset title settings is pressed in the quick panel, Then the title reads the defaults and the defaults are untouched', () => {
      const { root, changes, resets } = renderReader(
        buildData({ fitMode: 'contain' }, { fitMode: 'original', verticalGapPx: 24 }),
      );

      click(buttonNamed(document, 'Settings'));
      expect(isOn(buttonNamed(group(document, 'Page fit'), 'Original size'))).toBe(true);
      click(buttonNamed(document, 'Reset title settings'));

      expect(resets).toEqual(['title']);
      expect(isOn(buttonNamed(group(document, 'Page fit'), 'Fit screen'))).toBe(true);
      expect(document.querySelector('[data-testid="reader-status"]')?.textContent).toBe(
        'This title now uses your default settings.',
      );
      // The defaults row was never written and still shows its own value.
      click(buttonNamed(group(document, 'Applies to'), 'All titles'));
      expect(isOn(buttonNamed(group(document, 'Page fit'), 'Fit screen'))).toBe(true);
      expect(resets).toEqual(['title']);
      expect(changes).toEqual([]);
      act(() => root.unmount());
    });

    it('Given All titles, When the quick panel shows its scope, Then it offers no reset and points to More settings', () => {
      const { root } = renderReader(buildData({}, { fitMode: 'original' }));

      click(buttonNamed(document, 'Settings'));
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(dialog.textContent).toContain('Changes apply to this title only.');
      click(buttonNamed(group(dialog, 'Applies to'), 'All titles'));

      expect(
        [...dialog.querySelectorAll('button')].filter((button) =>
          /reset/i.test(button.textContent),
        ),
      ).toEqual([]);
      expect(dialog.textContent).toContain(
        'Changes update your defaults for every title. Title overrides still apply. To reset the defaults, open More settings.',
      );
      expect(dialog.querySelector('a')?.textContent).toBe('More settings');
      act(() => root.unmount());
    });

    it('Given different title and global fits, When the quick scope changes, Then the controls show values from that scope', () => {
      const { root } = renderReader(buildData({ fitMode: 'contain' }, { fitMode: 'original' }));

      click(buttonNamed(document, 'Settings'));
      const fit = group(document, 'Page fit');
      expect(isOn(buttonNamed(fit, 'Original size'))).toBe(true);
      click(buttonNamed(group(document, 'Applies to'), 'All titles'));
      expect(isOn(buttonNamed(fit, 'Fit screen'))).toBe(true);
      act(() => root.unmount());
    });
  });

  describe('transient status', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('Given a layout status, When the timeout elapses, Then the pill disappears and the live region stays', () => {
      vi.useFakeTimers();
      const { root, container } = renderReader(buildData({ readingMode: 'rtl' }));

      click(buttonNamed(chrome(), 'Strip'));
      click(buttonNamed(document, 'Single'));
      const live = container.querySelector<HTMLElement>('[data-testid="reader-status"]');
      expect(live?.getAttribute('aria-live')).toBe('polite');
      expect(live?.textContent).toContain('right to left');
      expect(live?.querySelector('[data-testid="reader-status-pill"]')).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      expect(live?.querySelector('[data-testid="reader-status-pill"]')).toBeNull();
      expect(live?.textContent).toBe('');
      expect(container.querySelector('[data-testid="reader-status"]')).toBe(live);
      act(() => root.unmount());
    });

    it('Given a status is showing, When the same status arrives again, Then the timer restarts and the pill remounts', () => {
      vi.useFakeTimers();
      const { root, container } = renderReader(buildData({ readingMode: 'rtl' }));

      click(buttonNamed(chrome(), 'Strip'));
      click(buttonNamed(document, 'Single'));
      const firstPill = container.querySelector('[data-testid="reader-status-pill"]');
      expect(firstPill).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(3_000);
      });
      click(buttonNamed(chrome(), 'Strip'));
      click(buttonNamed(document, 'Single'));
      const secondPill = container.querySelector('[data-testid="reader-status-pill"]');
      expect(secondPill).not.toBeNull();
      expect(secondPill).not.toBe(firstPill);

      act(() => {
        vi.advanceTimersByTime(3_999);
      });
      expect(container.querySelector('[data-testid="reader-status-pill"]')).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(container.querySelector('[data-testid="reader-status-pill"]')).toBeNull();
      act(() => root.unmount());
    });

    it('Given a layout status, When the chapter changes, Then the status clears', () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      act(() => root.render(<ChapterHarness />));

      click(buttonNamed(chrome(), 'Strip'));
      click(buttonNamed(document, 'Single'));
      expect(container.querySelector('[data-testid="reader-status"]')?.textContent).toContain(
        'right to left',
      );

      click(buttonNamed(document, 'Toggle chapter'));
      expect(container.querySelector('[data-testid="reader-status-pill"]')).toBeNull();
      expect(container.querySelector('[data-testid="reader-status"]')?.textContent).toBe('');
      act(() => root.unmount());
    });
  });
});
