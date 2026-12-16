import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type {
  FitMode,
  KeyboardShortcutAction,
  PageLayoutMode,
  ReaderSettings,
  ReadingMode,
} from '@app/shared';

/**
 * Reader vocabulary as catalog descriptors, keyed by the stored enum or setting
 * key. The presentation metadata (tier, section, scope, applicability) still
 * lives in `@app/shared`; the English label tables there remain the reader
 * package's fallback until that package has its own locale seam.
 */
export const READER_SETTING_LABEL_DESCRIPTORS = {
  readingMode: msg({ id: 'readerSettings.setting.readingMode.label', message: `Reading mode` }),
  pageLayout: msg({ id: 'readerSettings.setting.pageLayout.label', message: `Page layout` }),
  fitMode: msg({ id: 'readerSettings.setting.fitMode.label', message: `Page fit` }),
  verticalGapPx: msg({ id: 'readerSettings.setting.verticalGapPx.label', message: `Strip gap` }),
  backgroundColor: msg({
    id: 'readerSettings.setting.backgroundColor.label',
    message: `Background color`,
  }),
  spreadOffset: msg({
    id: 'readerSettings.setting.spreadOffset.label',
    message: `Spread offset`,
  }),
  widePageMode: msg({ id: 'readerSettings.setting.widePageMode.label', message: `Wide pages` }),
  maxStripWidthPercent: msg({
    id: 'readerSettings.setting.maxStripWidthPercent.label',
    message: `Max strip width`,
  }),
  tapZoneLayout: msg({ id: 'readerSettings.setting.tapZoneLayout.label', message: `Tap zones` }),
  navigationDirection: msg({
    id: 'readerSettings.setting.navigationDirection.label',
    message: `Navigation direction`,
  }),
  wheelBehavior: msg({ id: 'readerSettings.setting.wheelBehavior.label', message: `Mouse wheel` }),
  keyboardShortcuts: msg({
    id: 'readerSettings.setting.keyboardShortcuts.label',
    message: `Keyboard shortcuts`,
  }),
  pageTransition: msg({
    id: 'readerSettings.setting.pageTransition.label',
    message: `Page transition`,
  }),
  chromeVisibility: msg({
    id: 'readerSettings.setting.chromeVisibility.label',
    message: `Reader chrome`,
  }),
  showPageNumber: msg({
    id: 'readerSettings.setting.showPageNumber.label',
    message: `Show page number`,
  }),
  showChapterTransition: msg({
    id: 'readerSettings.setting.showChapterTransition.label',
    message: `Chapter transition screen`,
  }),
  keepScreenOn: msg({ id: 'readerSettings.setting.keepScreenOn.label', message: `Keep screen on` }),
  fullscreenOnOpen: msg({
    id: 'readerSettings.setting.fullscreenOnOpen.label',
    message: `Fullscreen on open`,
  }),
  preloadAhead: msg({ id: 'readerSettings.setting.preloadAhead.label', message: `Preload ahead` }),
  preloadBehind: msg({
    id: 'readerSettings.setting.preloadBehind.label',
    message: `Preload behind`,
  }),
  dataSaver: msg({ id: 'readerSettings.setting.dataSaver.label', message: `Data saver` }),
  prefetchBudgetBytes: msg({
    id: 'readerSettings.setting.prefetchBudgetBytes.label',
    message: `Prefetch budget`,
  }),
  displayDownscale: msg({
    id: 'readerSettings.setting.displayDownscale.label',
    message: `Display downscale`,
  }),
  lowMemoryMode: msg({
    id: 'readerSettings.setting.lowMemoryMode.label',
    message: `Low-memory mode`,
  }),
  longStripOptimization: msg({
    id: 'readerSettings.setting.longStripOptimization.label',
    message: `Long-strip optimization`,
  }),
  tilingThreshold: msg({
    id: 'readerSettings.setting.tilingThreshold.label',
    message: `Tall-page tiling threshold`,
  }),
  nextChapterThresholdPercent: msg({
    id: 'readerSettings.setting.nextChapterThresholdPercent.label',
    message: `Next-chapter threshold`,
  }),
  imageSmoothing: msg({
    id: 'readerSettings.setting.imageSmoothing.label',
    message: `Image smoothing`,
  }),
  gestureSensitivity: msg({
    id: 'readerSettings.setting.gestureSensitivity.label',
    message: `Gesture sensitivity`,
  }),
  pinchSensitivity: msg({
    id: 'readerSettings.setting.pinchSensitivity.label',
    message: `Pinch sensitivity`,
  }),
  doubleTapZoom: msg({
    id: 'readerSettings.setting.doubleTapZoom.label',
    message: `Double-tap zoom`,
  }),
  minZoom: msg({ id: 'readerSettings.setting.minZoom.label', message: `Minimum zoom` }),
  maxZoom: msg({ id: 'readerSettings.setting.maxZoom.label', message: `Maximum zoom` }),
  diagnosticsEnabled: msg({
    id: 'readerSettings.setting.diagnosticsEnabled.label',
    message: `Reader diagnostics`,
  }),
  tapZoneDebugOverlay: msg({
    id: 'readerSettings.setting.tapZoneDebugOverlay.label',
    message: `Tap zone overlay`,
  }),
} as const satisfies Record<keyof ReaderSettings, MessageDescriptor>;

export const READER_SETTING_DESCRIPTION_DESCRIPTORS = {
  readingMode: msg({
    id: 'readerSettings.setting.readingMode.description',
    message: `Auto uses the title choice, page shape, provider tags, then the global default.`,
  }),
  pageLayout: msg({
    id: 'readerSettings.setting.pageLayout.description',
    message: `Auto uses spreads in landscape and single pages in portrait.`,
  }),
  fitMode: msg({
    id: 'readerSettings.setting.fitMode.description',
    message: `Auto fits the screen when paged and the width in strips.`,
  }),
  verticalGapPx: msg({
    id: 'readerSettings.setting.verticalGapPx.description',
    message: `Space between pages in a continuous strip.`,
  }),
  backgroundColor: msg({
    id: 'readerSettings.setting.backgroundColor.description',
    message: `Color behind the page, independent of the app theme.`,
  }),
  spreadOffset: msg({
    id: 'readerSettings.setting.spreadOffset.description',
    message: `Show the cover alone or pair from the first page.`,
  }),
  widePageMode: msg({
    id: 'readerSettings.setting.widePageMode.description',
    message: `Show a landscape page alone or split it across the spread.`,
  }),
  maxStripWidthPercent: msg({
    id: 'readerSettings.setting.maxStripWidthPercent.description',
    message: `Auto uses full width on phones and about 70% on wide screens.`,
  }),
  tapZoneLayout: msg({
    id: 'readerSettings.setting.tapZoneLayout.description',
    message: `Choose which areas of the reader respond to a tap.`,
  }),
  navigationDirection: msg({
    id: 'readerSettings.setting.navigationDirection.description',
    message: `Invert the forward and back directions of the reader controls.`,
  }),
  wheelBehavior: msg({
    id: 'readerSettings.setting.wheelBehavior.description',
    message: `Choose what the mouse wheel does in the reader.`,
  }),
  keyboardShortcuts: msg({
    id: 'readerSettings.setting.keyboardShortcuts.description',
    message: `Customize the standard reader key bindings.`,
  }),
  pageTransition: msg({
    id: 'readerSettings.setting.pageTransition.description',
    message: `Animate page turns only when reduced motion is off.`,
  }),
  chromeVisibility: msg({
    id: 'readerSettings.setting.chromeVisibility.description',
    message: `Choose when the reader controls are visible.`,
  }),
  showPageNumber: msg({
    id: 'readerSettings.setting.showPageNumber.description',
    message: `Show the current and total pages in the reader controls.`,
  }),
  showChapterTransition: msg({
    id: 'readerSettings.setting.showChapterTransition.description',
    message: `Offer the next chapter at the end of the current one.`,
  }),
  keepScreenOn: msg({
    id: 'readerSettings.setting.keepScreenOn.description',
    message: `Keep the display awake while reading when supported.`,
  }),
  fullscreenOnOpen: msg({
    id: 'readerSettings.setting.fullscreenOnOpen.description',
    message: `Open chapters in fullscreen when supported.`,
  }),
  preloadAhead: msg({
    id: 'readerSettings.setting.preloadAhead.description',
    message: `Number of pages to warm ahead of the current page.`,
  }),
  preloadBehind: msg({
    id: 'readerSettings.setting.preloadBehind.description',
    message: `Number of pages to keep warm behind the current page.`,
  }),
  dataSaver: msg({
    id: 'readerSettings.setting.dataSaver.description',
    message: `Load only the page being read. Switch this on manually.`,
  }),
  prefetchBudgetBytes: msg({
    id: 'readerSettings.setting.prefetchBudgetBytes.description',
    message: `Maximum new bytes to download ahead per chapter.`,
  }),
  displayDownscale: msg({
    id: 'readerSettings.setting.displayDownscale.description',
    message: `Saves memory, not data. Stored pages keep their original bytes.`,
  }),
  lowMemoryMode: msg({
    id: 'readerSettings.setting.lowMemoryMode.description',
    message: `Reduce reader resource use on constrained devices.`,
  }),
  longStripOptimization: msg({
    id: 'readerSettings.setting.longStripOptimization.description',
    message: `Optimize very tall pages in continuous strips.`,
  }),
  tilingThreshold: msg({
    id: 'readerSettings.setting.tilingThreshold.description',
    message: `Split tall strip pages into smaller display tiles.`,
  }),
  nextChapterThresholdPercent: msg({
    id: 'readerSettings.setting.nextChapterThresholdPercent.description',
    message: `How far past the strip to scroll before offering the next chapter.`,
  }),
  imageSmoothing: msg({
    id: 'readerSettings.setting.imageSmoothing.description',
    message: `Smooth image pixels when scaling pages.`,
  }),
  gestureSensitivity: msg({
    id: 'readerSettings.setting.gestureSensitivity.description',
    message: `Adjust the sensitivity of reader gestures.`,
  }),
  pinchSensitivity: msg({
    id: 'readerSettings.setting.pinchSensitivity.description',
    message: `Adjust how quickly pinching zooms the page.`,
  }),
  doubleTapZoom: msg({
    id: 'readerSettings.setting.doubleTapZoom.description',
    message: `Zoom level after a double tap.`,
  }),
  minZoom: msg({
    id: 'readerSettings.setting.minZoom.description',
    message: `Lowest available zoom level.`,
  }),
  maxZoom: msg({
    id: 'readerSettings.setting.maxZoom.description',
    message: `Highest available zoom level.`,
  }),
  diagnosticsEnabled: msg({
    id: 'readerSettings.setting.diagnosticsEnabled.description',
    message: `Measure this reading session; see the results under Chapter actions.`,
  }),
  tapZoneDebugOverlay: msg({
    id: 'readerSettings.setting.tapZoneDebugOverlay.description',
    message: `Show the active tap zones over the page.`,
  }),
} as const satisfies Record<keyof ReaderSettings, MessageDescriptor>;

export const READER_MODE_DESCRIPTORS = {
  auto: msg({ id: 'readerSettings.vocabulary.mode.auto', message: `Auto` }),
  rtl: msg({ id: 'readerSettings.vocabulary.mode.rtl', message: `Right to left` }),
  ltr: msg({ id: 'readerSettings.vocabulary.mode.ltr', message: `Left to right` }),
  vertical: msg({ id: 'readerSettings.vocabulary.mode.vertical', message: `Strip` }),
} as const satisfies Record<ReadingMode, MessageDescriptor>;

export const READER_LAYOUT_DESCRIPTORS = {
  auto: msg({ id: 'readerSettings.vocabulary.layout.auto', message: `Auto` }),
  single: msg({ id: 'readerSettings.vocabulary.layout.single', message: `Single page` }),
  double: msg({ id: 'readerSettings.vocabulary.layout.double', message: `Double page` }),
  smartSpread: msg({ id: 'readerSettings.vocabulary.layout.smartSpread', message: `Smart spread` }),
} as const satisfies Record<PageLayoutMode, MessageDescriptor>;

export const READER_FIT_DESCRIPTORS = {
  auto: msg({ id: 'readerSettings.vocabulary.fit.auto', message: `Auto` }),
  width: msg({ id: 'readerSettings.vocabulary.fit.width', message: `Fit width` }),
  height: msg({ id: 'readerSettings.vocabulary.fit.height', message: `Fit height` }),
  contain: msg({ id: 'readerSettings.vocabulary.fit.contain', message: `Fit screen` }),
  cover: msg({ id: 'readerSettings.vocabulary.fit.cover', message: `Fill screen` }),
  original: msg({ id: 'readerSettings.vocabulary.fit.original', message: `Original size` }),
} as const satisfies Record<FitMode, MessageDescriptor>;

export const KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS = {
  nextPage: msg({ id: 'readerSettings.vocabulary.shortcutAction.nextPage', message: `Next page` }),
  prevPage: msg({
    id: 'readerSettings.vocabulary.shortcutAction.prevPage',
    message: `Previous page`,
  }),
  firstPage: msg({
    id: 'readerSettings.vocabulary.shortcutAction.firstPage',
    message: `First page`,
  }),
  lastPage: msg({ id: 'readerSettings.vocabulary.shortcutAction.lastPage', message: `Last page` }),
  nextChapter: msg({
    id: 'readerSettings.vocabulary.shortcutAction.nextChapter',
    message: `Next chapter`,
  }),
  prevChapter: msg({
    id: 'readerSettings.vocabulary.shortcutAction.prevChapter',
    message: `Previous chapter`,
  }),
  toggleChrome: msg({
    id: 'readerSettings.vocabulary.shortcutAction.toggleChrome',
    message: `Show or hide controls`,
  }),
  toggleFullscreen: msg({
    id: 'readerSettings.vocabulary.shortcutAction.toggleFullscreen',
    message: `Toggle fullscreen`,
  }),
} as const satisfies Record<KeyboardShortcutAction, MessageDescriptor>;
