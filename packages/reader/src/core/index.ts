// @app/reader/core
export { READER_ERROR_CODES } from './types.js';

// Types
export type {
  ReaderPage,
  ReaderChapter,
  ReaderViewport,
  ReaderOverlayInsets,
  ReaderSessionInput,
  ReaderProgressEvent,
  ReaderNavigationAction,
  ReaderDiagnosticsSnapshot,
  PageSlot,
  SpreadLayout,
  TapZoneRegion,
  TapZoneAction,
  TapZoneDebugModel,
  ZoomStateSummary,
  ReaderEngineSettings,
  ReaderSettingsScope,
  NavigationActionType,
  ReaderState,
  PageLayoutMode,
  PreloadItem,
  PreloadPlan,
  PreloadRetryState,
  PageLoadResult,
  DiagnosticEvent,
} from './types.js';

// Layout/spread functions (from state.ts - includes createReaderState)
export { createReaderState } from './state.js';
// Spread calculation functions
export { calculatePageSlots, calculateSpreadPlan, resolveInitialPageIndex } from './spreads.js';

// Tap zone functions
export {
  calculateTapZones,
  createTapZoneDebugModel,
  findTapZone,
  resolveTapZoneAction,
  tapZoneHintKey,
} from './tap-zones.js';

// Navigation functions
export {
  resolveNavigationAction,
  applyNavigationAction,
  builtinKeyboardShortcuts,
  resolveWheelAction,
} from './navigation.js';

// Zoom/pan functions
export {
  createZoomState,
  applyDoubleTapZoom,
  applyPinchZoom,
  applyPan,
  clampZoomScale,
  clampZoomTransform,
} from './zoom.js';

// Page fit + vertical scroll navigation
export { resolvePageFit } from './page-fit.js';
export type { PageFit, PageFitInput } from './page-fit.js';
export { computeScrollTargetTop, resolveVerticalNavigationTarget } from './scroll-navigation.js';
export {
  isDoubleTap,
  pinchScale,
  pointerDistance,
  resolveGestureThresholds,
  clampGestureSensitivity,
  GESTURE_SENSITIVITY_MAX,
  GESTURE_SENSITIVITY_MIN,
} from './gestures.js';
export {
  isLongStripPage,
  resolveScrollPreloadAhead,
  LONG_STRIP_ASPECT_RATIO,
} from './scroll-layout.js';

// Webtoon functions
export { calculateWebtoonWindow, estimateWebtoonLayout } from './webtoon.js';

// Preload functions
export { createPreloadPlan, recordPageLoadResult, type PreloadPlanOptions } from './preload.js';

// Progress functions
export {
  buildProgressEvent,
  createProgressEvent,
  shouldCheckpointOnUnmount,
  shouldPersistProgress,
} from './progress.js';

// Diagnostics
export { createReaderDiagnostics } from './diagnostics.js';
export {
  createReaderMetricsCollector,
  EMPTY_READER_METRICS,
  type ReaderMetricEvent,
  type ReaderMetricsCollector,
  type ReaderMetricsSnapshot,
} from './reader-metrics.js';

export type { PageSource, ProgressStore } from './data-ports.js';
export { mapChapterToReaderChapter } from './map-chapter.js';
export { formatUnavailableOfflinePages } from './offline-pages.js';
export { readerQueryKeys } from './query-keys.js';
export {
  toReaderEngineSettings,
  type ReaderResolutionContext,
} from './to-reader-engine-settings.js';
export { resolveReaderPresentation, type ReaderPresentation } from './resolve-reader-settings.js';
export { applyReaderSettingsChange, resetReaderTitleSettings } from './reader-settings-change.js';
export {
  applyPageShapeDecision,
  isUsableMeasurement,
  pageHasSize,
  resolveAutoStripSwitch,
  type PageShapeDecision,
  type ReaderPageMeasurement,
} from './measured-page-shape.js';
export type { ReaderPageData } from './reader-page-data.js';
export {
  READER_BACKGROUND_SWATCHES,
  readerBackgroundSwatch,
  type ReaderBackgroundSwatch,
} from './background-swatches.js';
