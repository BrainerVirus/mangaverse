import type { ReaderState, ReaderViewport, ZoomStateSummary } from './types';

export interface ZoomSettings {
  minZoom: number;
  maxZoom: number;
  doubleTapZoom: number;
  gestureSensitivity: number;
}

export function createZoomState(settings: ZoomSettings): ZoomStateSummary {
  return {
    scale: 1,
    translateX: 0,
    translateY: 0,
    minZoom: settings.minZoom,
    maxZoom: settings.maxZoom,
  };
}

export function applyDoubleTapZoom(
  state: ZoomStateSummary,
  tapPosition: { x: number; y: number },
  _viewportWidth: number,
  _viewportHeight: number,
  doubleTapZoom: number,
): ZoomStateSummary {
  // The reset target is the base zoom, which is minZoom when the user configured
  // a floor above 1; without the clamp a second double tap dips below it.
  const targetScale = state.scale === 1 ? doubleTapZoom : 1;
  const scale = clampZoomScale(state, targetScale);

  const centerX = tapPosition.x;
  const centerY = tapPosition.y;

  const originX = (centerX - state.translateX) / state.scale;
  const originY = (centerY - state.translateY) / state.scale;

  const newTranslateX = centerX - originX * scale;
  const newTranslateY = centerY - originY * scale;

  return {
    ...state,
    scale,
    translateX: newTranslateX,
    translateY: newTranslateY,
  };
}

export function applyPinchZoom(
  state: ZoomStateSummary,
  _currentScale: number,
  targetScale: number,
  center: { centerX: number; centerY: number },
): ZoomStateSummary {
  const scale = Math.min(Math.max(targetScale, state.minZoom), state.maxZoom);

  const originX = (center.centerX - state.translateX) / state.scale;
  const originY = (center.centerY - state.translateY) / state.scale;

  const newTranslateX = center.centerX - originX * scale;
  const newTranslateY = center.centerY - originY * scale;

  return {
    ...state,
    scale,
    translateX: newTranslateX,
    translateY: newTranslateY,
  };
}

export function applyPan(
  state: ZoomStateSummary,
  deltaX: number,
  deltaY: number,
): ZoomStateSummary {
  return {
    ...state,
    translateX: state.translateX + deltaX,
    translateY: state.translateY + deltaY,
  };
}

export function clampZoomScale(state: ZoomStateSummary, scale: number): number {
  return Math.min(Math.max(scale, state.minZoom), state.maxZoom);
}

export function clampZoomTransform(
  state: ZoomStateSummary,
  pageWidth: number,
  pageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): ZoomStateSummary {
  if (state.scale <= 1) {
    return { ...state, translateX: 0, translateY: 0 };
  }

  const scaledWidth = pageWidth * state.scale;
  const scaledHeight = pageHeight * state.scale;

  const minTranslateX = Math.min(0, viewportWidth - scaledWidth);
  const maxTranslateX = 0;
  const minTranslateY = Math.min(0, viewportHeight - scaledHeight);
  const maxTranslateY = 0;

  const translateX = Math.max(minTranslateX, Math.min(maxTranslateX, state.translateX));
  const translateY = Math.max(minTranslateY, Math.min(maxTranslateY, state.translateY));

  return {
    ...state,
    translateX,
    translateY,
  };
}

function showsSameView(current: ReaderState, next: ReaderState): boolean {
  return (
    current.mode === 'page' &&
    next.mode === 'page' &&
    current.layout === next.layout &&
    current.settings.fitMode === next.settings.fitMode &&
    current.visiblePageIndexes.length === next.visiblePageIndexes.length &&
    current.visiblePageIndexes.every((page, index) => page === next.visiblePageIndexes[index])
  );
}

/**
 * Carries the reader's zoom into a state rebuilt for the same chapter. Page data
 * and the viewport change under an open page (a decoded size, a refetch, a
 * resize), and none of that is the reader zooming out. A different view (page,
 * mode, layout or fit) starts unzoomed. An unchanged zoom keeps its identity,
 * so a gesture still in progress is not overwritten.
 */
export function carryZoom(
  current: ReaderState,
  next: ReaderState,
  viewport: ReaderViewport,
): ReaderState {
  if (!showsSameView(current, next)) return next;
  const { zoom } = current;
  const { minZoom, maxZoom } = next.zoom;
  const bounded = { ...zoom, minZoom, maxZoom };
  const { width, height } = viewport;
  const carried = clampZoomTransform(
    // Scale 1 is the resting view, even under a minimum zoom above it.
    zoom.scale === 1 ? bounded : { ...bounded, scale: clampZoomScale(bounded, zoom.scale) },
    width,
    height,
    width,
    height,
  );
  const unchanged =
    carried.scale === zoom.scale &&
    carried.translateX === zoom.translateX &&
    carried.translateY === zoom.translateY &&
    minZoom === zoom.minZoom &&
    maxZoom === zoom.maxZoom;
  return { ...next, zoom: unchanged ? zoom : carried };
}
