// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getDefaultReaderSettings, toChapterPageId, type ReaderSettings } from '@app/shared';

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock('@app/design-system/motion', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@app/design-system/motion')),
  useReducedMotion: () => motion.reduced,
}));
vi.mock('../ui/CachedPageImage.js', () => ({ CachedPageImage: () => null }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub;

import { READER_CHROME_INSETS, READER_PHONE_CHROME_INSETS } from '../core/page-fit.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { calculateTapZones, findTapZone } from '../core/tap-zones.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderEngineSettings, ReaderSessionInput } from '../core/types.js';
import { ReaderScreen, type ReaderScreenProps } from './ReaderScreen.js';
import { DEFAULT_TAP_ZONE_HINT_LABELS, TAP_ZONE_HINT_MS, TapZoneHint } from './TapZoneHint.js';
import type { TapZoneHintMemory } from './use-tap-zone-hint.js';

const pages = Array.from({ length: 5 }, (_, index) => ({
  id: toChapterPageId(`p${index}`),
  index,
  image: { url: `https://example.com/${index}.jpg`, width: 800, height: 1200 },
}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  motion.reduced = false;
});

const MODES = ['ltr', 'rtl', 'vertical'] as const;
const DIRECTIONS = ['default', 'inverted'] as const;
const LAYOUTS = ['leftRight', 'grid', 'lShaped'] as const;
const STAGES = [
  { width: 361, height: 641, insets: READER_PHONE_CHROME_INSETS },
  { width: 1280, height: 803, insets: READER_CHROME_INSETS },
] as const;
const CASES = MODES.flatMap((readingMode) =>
  DIRECTIONS.flatMap((navigationDirection) =>
    LAYOUTS.flatMap((tapZoneLayout) =>
      STAGES.map((stage) => ({ readingMode, navigationDirection, tapZoneLayout, stage })),
    ),
  ),
);

const WORDS = /Swipe to read · tap the centre|Previous|Next|Controls/g;

function sessionInput(
  settings: Partial<ReaderEngineSettings>,
  size: { readonly width: number; readonly height: number },
): ReaderSessionInput {
  return {
    chapter: { id: 'c', mangaId: 'm', title: 'Chapter 1', pages, pageCount: pages.length },
    viewport: { ...size, orientation: size.width > size.height ? 'landscape' : 'portrait' },
    settings: { ...toReaderEngineSettings(getDefaultReaderSettings()), ...settings },
  };
}

function drawnActionAt(x: number, y: number): string {
  const zone = [...document.querySelectorAll<HTMLElement>('[data-hint-zone]')].find((element) => {
    const left = Number.parseFloat(element.style.left);
    const top = Number.parseFloat(element.style.top);
    return (
      x >= left &&
      x < left + Number.parseFloat(element.style.width) &&
      y >= top &&
      y < top + Number.parseFloat(element.style.height)
    );
  });
  return zone?.dataset['hintAction'] ?? 'none';
}

describe('TapZoneHint', () => {
  it.each(CASES)(
    'Given $readingMode, $navigationDirection, $tapZoneLayout at $stage.width px, Then what is drawn at a point is what a tap there does',
    ({ readingMode, navigationDirection, tapZoneLayout, stage }) => {
      const input = sessionInput({ readingMode, navigationDirection, tapZoneLayout }, stage);
      render(
        <TapZoneHint
          input={input}
          insets={stage.insets}
          canToggleChrome
          leaving={false}
          labels={DEFAULT_TAP_ZONE_HINT_LABELS}
          onShown={() => {}}
          onTimeout={() => {}}
          onGone={() => {}}
        />,
      );
      const zones = calculateTapZones(input, stage.insets);
      const seen = new Set<string>();
      const wrong: string[] = [];
      for (let x = 0; x < stage.width; x += 7) {
        for (let y = 0; y < stage.height; y += 7) {
          const real = findTapZone(zones, x, y)?.action.type ?? 'none';
          seen.add(real);
          // The strip names its one zone in the caption instead of drawing a box.
          if (readingMode === 'vertical' && real === 'toggleChrome') continue;
          if (drawnActionAt(x, y) !== real) {
            wrong.push(`${x},${y}: drawn ${drawnActionAt(x, y)}, a tap does ${real}`);
          }
        }
      }
      // Every layout keeps a way back to the controls.
      expect(seen.has('toggleChrome')).toBe(true);
      expect(wrong).toEqual([]);
      // Each action is named once; the strip says it all in its caption.
      expect(
        [...screen.getByTestId('reader-tap-hint').textContent.matchAll(WORDS)].map(String).sort(),
      ).toEqual(
        readingMode === 'vertical'
          ? ['Swipe to read · tap the centre']
          : ['Controls', 'Next', 'Previous'],
      );
    },
  );
});

function memory(): TapZoneHintMemory & { readonly keys: Set<string> } {
  const keys = new Set<string>();
  return { keys, isSeen: (key) => keys.has(key), markSeen: (key) => void keys.add(key) };
}

function screenFor(settings: Partial<ReaderSettings> = {}, props: Partial<ReaderScreenProps> = {}) {
  const reader = { ...getDefaultReaderSettings(), readingMode: 'ltr' as const, ...settings };
  const data: ReaderPageData = {
    chapter: { id: 'c1', mangaId: 'm1', title: 'Chapter 1', pages, pageCount: pages.length },
    mangaId: 'm1' as ReaderPageData['mangaId'],
    chapterId: 'c1' as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: 0,
    settings: reader,
    engineSettings: toReaderEngineSettings(reader),
  };
  return (
    <ReaderScreen
      data={data}
      isLoading={false}
      isError={false}
      chromeVisible={false}
      onToggleChrome={() => {}}
      {...props}
    />
  );
}

/** jsdom has no layout: the surface is at 0,0 and the session keeps its 800x600 default. */
function tap(x: number, y: number) {
  const surface = screen.getByTestId('reader-surface');
  fireEvent(surface, new MouseEvent('pointerup', { bubbles: true, clientX: x, clientY: y }));
}

const hint = () => screen.queryByTestId('reader-tap-hint');
const pageCount = () => screen.getByTestId('reader-hidden-page-count').textContent;

describe('the first-open tap hint', () => {
  it('Given a first open, When the right side is tapped, Then the page turns and the hint goes', () => {
    render(screenFor({}, { tapHintMemory: memory() }));
    expect(hint()).toBeInTheDocument();
    expect(hint()).toHaveClass('pointer-events-none');

    tap(780, 300);
    expect(pageCount()).toBe('2 / 5');
    expect(hint()).toHaveAttribute('data-leaving');
    fireEvent.transitionEnd(hint()!);
    expect(hint()).toBeNull();
  });

  it('Given nobody taps, When four seconds pass, Then the hint goes on its own', () => {
    motion.reduced = true;
    render(screenFor({}, { tapHintMemory: memory() }));
    act(() => void vi.advanceTimersByTime(TAP_ZONE_HINT_MS - 1));
    expect(hint()).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(1));
    // Reduced motion: gone at once, no fade.
    expect(hint()).toBeNull();
  });

  it('Given a layout already explained, Then it stays quiet until the mode, direction or layout is new', () => {
    motion.reduced = true;
    const seen = memory();
    const { unmount } = render(screenFor({}, { tapHintMemory: seen }));
    expect(hint()).toBeInTheDocument();
    unmount();

    const again = render(screenFor({}, { tapHintMemory: seen }));
    expect(hint()).toBeNull();
    for (const change of [
      { readingMode: 'rtl' },
      { navigationDirection: 'inverted' },
      { tapZoneLayout: 'lShaped' },
    ] as const) {
      again.rerender(screenFor(change, { tapHintMemory: seen }));
      expect(hint()).toBeInTheDocument();
      tap(400, 300);
      expect(hint()).toBeNull();
    }
  });

  it('Given no memory, Then the hint waits to be asked for', () => {
    render(screenFor());
    expect(hint()).toBeNull();
  });

  it('Given the settings sheet, When the tap zones are asked for, Then the sheet and the chrome make way for them', () => {
    motion.reduced = true;
    const onToggleChrome = vi.fn<() => void>();
    render(screenFor({}, { chromeVisible: true, onToggleChrome }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show tap zones' }));
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Reader settings' })).toBeNull();
    expect(hint()).toBeInTheDocument();
  });

  it('Given a page zoomed by a double tap, When the tap zones are asked for, Then the zoom resets and the zones work', () => {
    motion.reduced = true;
    render(screenFor({}, { chromeVisible: true }));
    tap(400, 300);
    tap(400, 300);
    const layer = screen.getByTestId('reader-zoom-layer');
    expect(layer.style.transform).not.toContain('scale(1)');

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show tap zones' }));
    expect(layer.style.transform).toContain('scale(1)');
    expect(hint()).toHaveTextContent('Next');
    act(() => void vi.advanceTimersByTime(1000));
    tap(780, 300);
    expect(screen.getByRole('slider', { name: 'Page slider' })).toHaveAttribute(
      'aria-valuenow',
      '2',
    );
  });

  it('Given a zoomed page, Then no zone is drawn that a tap would not use', () => {
    const input = sessionInput({ readingMode: 'ltr' }, STAGES[0]);
    render(
      <TapZoneHint
        input={input}
        insets={READER_PHONE_CHROME_INSETS}
        zoom={{ scale: 2, translateX: 0, translateY: 0, minZoom: 1, maxZoom: 4 }}
        canToggleChrome
        leaving={false}
        labels={DEFAULT_TAP_ZONE_HINT_LABELS}
        onShown={() => {}}
        onTimeout={() => {}}
        onGone={() => {}}
      />,
    );
    expect(hint()!.querySelectorAll('[data-hint-action="nextPage"]')).toHaveLength(0);
  });

  it('Given controls that never open, Then the hint does not promise them', () => {
    render(screenFor({ chromeVisibility: 'hidden' }, { tapHintMemory: memory() }));
    expect(hint()).toHaveTextContent('PreviousNext');
    expect(screen.queryByText('Controls')).toBeNull();
  });
});
