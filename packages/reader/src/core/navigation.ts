import type { KeyboardShortcut } from '@app/shared';
import type { ReaderState, ReaderNavigationAction, ReaderEngineSettings } from './types.js';

export function isChapterEndNavigation(
  state: { readonly activePageIndex: number; readonly pages: readonly unknown[] } | null,
  action: ReaderNavigationAction,
): boolean {
  return (
    action.type === 'nextPage' && state !== null && state.activePageIndex >= state.pages.length - 1
  );
}

export function resolveNavigationAction(
  state: ReaderState,
  action: ReaderNavigationAction,
): ReaderNavigationAction {
  const { activePageIndex } = state;
  const pageCount = state.pages.length;

  switch (action.type) {
    case 'prevPage': {
      return { type: 'goToPage', pageIndex: Math.max(activePageIndex - 1, 0) };
    }

    case 'nextPage': {
      return { type: 'goToPage', pageIndex: Math.min(activePageIndex + 1, pageCount - 1) };
    }

    case 'goToPage':
      return action;

    case 'firstPage':
      return { type: 'goToPage', pageIndex: 0 };

    case 'lastPage':
      return { type: 'goToPage', pageIndex: pageCount - 1 };

    case 'prevChapter':
    case 'nextChapter':
    case 'none':
    default:
      return { type: 'none' };
  }
}

export function applyNavigationAction(
  state: ReaderState,
  action: ReaderNavigationAction,
): ReaderState {
  if (
    action.type === 'none' ||
    action.type === 'prevChapter' ||
    action.type === 'nextChapter' ||
    action.type === 'toggleChrome' ||
    action.type === 'toggleFullscreen'
  ) {
    return state;
  }

  const newPageIndex =
    action.type === 'goToPage' && action.pageIndex !== undefined
      ? action.pageIndex
      : state.activePageIndex;

  return {
    ...state,
    activePageIndex: newPageIndex,
    zoom: {
      scale: 1,
      translateX: 0,
      translateY: 0,
      minZoom: state.zoom.minZoom,
      maxZoom: state.zoom.maxZoom,
    },
    visiblePageIndexes: [newPageIndex],
  };
}

/**
 * The reader's wider built-in keyboard fallbacks behind the editor bindings.
 * Custom/saved bindings win over these; the seam converts them to TanStack
 * Hotkeys chords and applies the modifier gate. Plain Shift is not a gate:
 * the fallback map responds to the base key with Shift held too, as it always
 * has, which is why the seam registers a Shift variant for each fallback.
 */
export function builtinKeyboardShortcuts(
  settings: Pick<ReaderEngineSettings, 'readingMode' | 'navigationDirection'>,
): readonly KeyboardShortcut[] {
  const { readingMode, navigationDirection } = settings;
  const rtl = readingMode === 'rtl';
  const inverted = navigationDirection === 'inverted';
  const nextKey = inverted !== rtl ? 'ArrowLeft' : 'ArrowRight';
  const prevKey = inverted !== rtl ? 'ArrowRight' : 'ArrowLeft';

  return [
    { action: 'nextPage', key: nextKey },
    { action: 'prevPage', key: prevKey },
    { action: 'nextPage', key: 'ArrowDown' },
    { action: 'nextPage', key: 'PageDown' },
    { action: 'prevPage', key: 'ArrowUp' },
    { action: 'prevPage', key: 'PageUp' },
    { action: 'firstPage', key: 'Home' },
    { action: 'lastPage', key: 'End' },
    { action: 'nextPage', key: 'Space' },
  ];
}

export function resolveWheelAction(
  event: { deltaX: number; deltaY: number; ctrlKey?: boolean },
  settings: ReaderEngineSettings,
): { type: 'scroll' | 'zoom' | 'none'; delta?: number } {
  const { wheelBehavior, readingMode } = settings;
  const isVertical = readingMode === 'vertical';

  if (wheelBehavior === 'none') {
    return { type: 'none' };
  }

  if (wheelBehavior === 'zoom' && event.ctrlKey) {
    return { type: 'zoom', delta: event.deltaY };
  }

  if (isVertical && wheelBehavior === 'scroll') {
    return { type: 'scroll' };
  }

  if (event.deltaX !== 0 || !isVertical) {
    return { type: 'scroll' };
  }

  return { type: 'none' };
}
