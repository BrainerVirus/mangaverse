import { describe, it, expect } from 'vitest';
import { toChapterPageId } from '@app/shared';
import {
  resolveNavigationAction,
  applyNavigationAction,
  builtinKeyboardShortcuts,
  resolveWheelAction,
} from './navigation';
import type { ReaderEngineSettings, ReaderPage, ReaderState, ZoomStateSummary } from './types';

const mockPages: readonly ReaderPage[] = [
  { id: toChapterPageId('p1'), index: 0, image: { url: 'http://example.com/1.jpg' } },
  { id: toChapterPageId('p2'), index: 1, image: { url: 'http://example.com/2.jpg' } },
  { id: toChapterPageId('p3'), index: 2, image: { url: 'http://example.com/3.jpg' } },
  { id: toChapterPageId('p4'), index: 3, image: { url: 'http://example.com/4.jpg' } },
  { id: toChapterPageId('p5'), index: 4, image: { url: 'http://example.com/5.jpg' } },
];

const defaultSettings: ReaderEngineSettings = {
  readingMode: 'ltr',
  pageLayout: 'single',
  tapZoneLayout: 'leftRight',
  fitMode: 'width',
  navigationDirection: 'default',
  tapZoneDebugOverlay: false,
  minZoom: 1,
  maxZoom: 3,
  doubleTapZoom: 1.5,
  gestureSensitivity: 1,
  treatFirstPageAsCover: false,
  preloadAhead: 2,
  lowMemoryMode: false,
  wheelBehavior: 'scroll',
  verticalGapPx: 0,
};

const defaultZoom: ZoomStateSummary = {
  scale: 1,
  translateX: 0,
  translateY: 0,
  minZoom: 1,
  maxZoom: 3,
};

function makeState(
  overrides: Partial<Omit<ReaderState, 'settings'>> & {
    settings?: Partial<ReaderEngineSettings>;
  } = {},
): ReaderState {
  const { settings: settingsOverrides, ...stateOverrides } = overrides;
  const settings: ReaderEngineSettings = { ...defaultSettings, ...settingsOverrides };
  return {
    chapterId: 'ch1',
    pages: mockPages,
    settings,
    mode: 'page',
    activePageIndex: 0,
    visiblePageIndexes: [0],
    layout: 'single',
    zoom: defaultZoom,
    chromeVisible: false,
    failedPages: [],
    preloadQueue: [],
    diagnostics: {
      timestamp: new Date().toISOString(),
      chapterId: 'ch1',
      activePageIndex: 0,
      totalPages: 5,
      visiblePageIndexes: [0],
      settings,
      zoom: defaultZoom,
      chromeVisible: false,
      failedPageCount: 0,
      preloadQueueLength: 0,
      lowMemoryMode: false,
      events: [],
    },
    ...stateOverrides,
  };
}

describe('resolveNavigationAction', () => {
  it.each(['rtl', 'ltr'] as const)(
    'keeps logical next/previous independent of %s input mapping',
    (readingMode) => {
      const state = makeState({ activePageIndex: 1, settings: { readingMode } });
      expect(resolveNavigationAction(state, { type: 'nextPage' })).toEqual({
        type: 'goToPage',
        pageIndex: 2,
      });
      expect(resolveNavigationAction(state, { type: 'prevPage' })).toEqual({
        type: 'goToPage',
        pageIndex: 0,
      });
    },
  );
  it('should resolve prevPage action in LTR', () => {
    const state = makeState({ activePageIndex: 2 });
    const action = resolveNavigationAction(state, { type: 'prevPage' });

    expect(action.type).toBe('goToPage');
    expect(action.pageIndex).toBe(1);
  });

  it('should resolve nextPage action in LTR', () => {
    const state = makeState({ activePageIndex: 2 });
    const action = resolveNavigationAction(state, { type: 'nextPage' });

    expect(action.type).toBe('goToPage');
    expect(action.pageIndex).toBe(3);
  });

  it('should clamp to first page for prevPage at start', () => {
    const state = makeState({ activePageIndex: 0 });
    const action = resolveNavigationAction(state, { type: 'prevPage' });

    expect(action.type).toBe('goToPage');
    expect(action.pageIndex).toBe(0);
  });

  it('should clamp to last page for nextPage at end', () => {
    const state = makeState({ activePageIndex: 4 });
    const action = resolveNavigationAction(state, { type: 'nextPage' });

    expect(action.type).toBe('goToPage');
    expect(action.pageIndex).toBe(4);
  });

  it('should resolve goToPage with exact index', () => {
    const state = makeState({ activePageIndex: 2 });
    const action = resolveNavigationAction(state, { type: 'goToPage', pageIndex: 4 });

    expect(action.type).toBe('goToPage');
    expect(action.pageIndex).toBe(4);
  });

  it('should resolve firstPage action', () => {
    const state = makeState({ activePageIndex: 3 });
    const action = resolveNavigationAction(state, { type: 'firstPage' });

    expect(action.type).toBe('goToPage');
    expect(action.pageIndex).toBe(0);
  });

  it('should resolve lastPage action', () => {
    const state = makeState({ activePageIndex: 1 });
    const action = resolveNavigationAction(state, { type: 'lastPage' });

    expect(action.type).toBe('goToPage');
    expect(action.pageIndex).toBe(4);
  });
});

describe('applyNavigationAction', () => {
  it('should apply goToPage and update state', () => {
    const state = makeState({ activePageIndex: 0 });
    const action = { type: 'goToPage' as const, pageIndex: 3 };

    const newState = applyNavigationAction(state, action);

    expect(newState.activePageIndex).toBe(3);
  });

  it('should reset zoom on page navigation', () => {
    const base = makeState({ activePageIndex: 0 });
    const state = { ...base, zoom: { ...base.zoom, scale: 2 } };

    const newState = applyNavigationAction(state, { type: 'goToPage', pageIndex: 1 });

    expect(newState.zoom.scale).toBe(1);
    expect(newState.zoom.translateX).toBe(0);
  });
});

describe('builtinKeyboardShortcuts', () => {
  function actionsByKey(settings: ReaderEngineSettings): Readonly<Record<string, string>> {
    return Object.fromEntries(
      builtinKeyboardShortcuts(settings).map((shortcut) => [shortcut.key, shortcut.action]),
    );
  }

  it('maps the direction-aware arrows and the wider built-in fallbacks in LTR', () => {
    expect(actionsByKey(defaultSettings)).toEqual({
      ArrowRight: 'nextPage',
      ArrowLeft: 'prevPage',
      ArrowDown: 'nextPage',
      PageDown: 'nextPage',
      ArrowUp: 'prevPage',
      PageUp: 'prevPage',
      Home: 'firstPage',
      End: 'lastPage',
      Space: 'nextPage',
    });
  });

  it('inverts the arrows for RTL without changing the wider fallbacks', () => {
    const rtlSettings = { ...defaultSettings, readingMode: 'rtl' as const };
    const actions = actionsByKey(rtlSettings);
    expect(actions['ArrowLeft']).toBe('nextPage');
    expect(actions['ArrowRight']).toBe('prevPage');
    expect(actions['PageDown']).toBe('nextPage');
    expect(actions['PageUp']).toBe('prevPage');
  });

  const cases = [
    { readingMode: 'ltr', navigationDirection: 'default', next: 'ArrowRight', prev: 'ArrowLeft' },
    { readingMode: 'ltr', navigationDirection: 'inverted', next: 'ArrowLeft', prev: 'ArrowRight' },
    { readingMode: 'rtl', navigationDirection: 'default', next: 'ArrowLeft', prev: 'ArrowRight' },
    { readingMode: 'rtl', navigationDirection: 'inverted', next: 'ArrowRight', prev: 'ArrowLeft' },
  ] as const;

  for (const { readingMode, navigationDirection, next, prev } of cases) {
    it(`Given ${readingMode}/${navigationDirection}, Then the arrows follow the tap zones`, () => {
      const settings: ReaderEngineSettings = {
        ...defaultSettings,
        readingMode,
        navigationDirection,
      };
      const actions = actionsByKey(settings);
      expect(actions[next]).toBe('nextPage');
      expect(actions[prev]).toBe('prevPage');
    });
  }
});

describe('resolveWheelAction', () => {
  it('should return scroll action for wheel events in vertical mode', () => {
    const settings = {
      ...defaultSettings,
      wheelBehavior: 'scroll' as const,
      readingMode: 'vertical' as const,
    };
    const action = resolveWheelAction({ deltaY: 100, deltaX: 0 }, settings);

    expect(action.type).toBe('scroll');
  });

  it('should return zoom action for wheel with Ctrl', () => {
    const settings = { ...defaultSettings, wheelBehavior: 'zoom' as const };
    const action = resolveWheelAction({ deltaY: -100, deltaX: 0, ctrlKey: true }, settings);

    expect(action.type).toBe('zoom');
  });

  it('should return none when wheelBehavior is none', () => {
    const settings = { ...defaultSettings, wheelBehavior: 'none' as const };
    const action = resolveWheelAction({ deltaY: 100, deltaX: 0 }, settings);

    expect(action.type).toBe('none');
  });
});
