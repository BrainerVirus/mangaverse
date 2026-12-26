import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { KeyboardShortcutAction } from '@app/shared';
import type { ReaderScreenLabels } from '@app/reader/react';
import type { PageImageFormatFailureCode } from '@app/reader/ui';
import {
  KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS,
  READER_FIT_DESCRIPTORS,
  READER_LAYOUT_DESCRIPTORS,
  READER_MODE_DESCRIPTORS,
  READER_SETTING_DESCRIPTION_DESCRIPTORS,
  READER_SETTING_LABEL_DESCRIPTORS,
} from '@/features/settings/reader-vocabulary';

/**
 * Reader package copy as catalog descriptors. `@app/reader` keeps English
 * defaults and has no Lingui dependency; the web wrapper resolves this table
 * once per locale and passes the strings down as its `labels` prop. Keys in
 * the vocabulary maps stay the stored enums, never display names.
 */
const CLOSE = msg({ id: 'chrome.close', message: 'Close' });
const RETRY = msg({ id: 'state.error.retry', message: 'Retry' });
const READER_SETTINGS_TITLE = msg({ id: 'readerSettings.title', message: 'Reader settings' });
const BACK_TO_LIBRARY = msg({ id: 'status.backToLibrary', message: 'Back to library' });
const CHAPTER_NOT_FOUND_TITLE = msg({
  id: 'state.empty.chapterNotFound.title',
  message: 'Chapter not found',
});
const CHAPTER_NOT_FOUND_DESCRIPTION = msg({
  id: 'state.empty.chapterNotFound.description',
  message:
    'This chapter is not saved on this device. It may have been removed, or the link is wrong.',
});
const NO_CHAPTERS_TITLE = msg({
  id: 'state.empty.noChapters.title',
  message: 'No chapters available',
});
const NO_CHAPTERS_DESCRIPTION = msg({
  id: 'state.empty.noChapters.description',
  message: "This manga doesn't have any chapters from this provider yet.",
});

const READER_COPY = {
  chromeControls: msg({ id: 'reader.chrome.controls', message: 'Reader controls' }),
  chromeSettings: msg({ id: 'reader.chrome.settings', message: 'Settings' }),
  chromeChapters: msg({
    id: 'reader.chrome.chaptersAndLanguage',
    message: 'Chapters and language',
  }),
  chromePages: msg({ id: 'reader.chrome.pages', message: 'Pages' }),
  hintPrevious: msg({ id: 'reader.tapHint.previous', message: 'Previous' }),
  hintNext: msg({ id: 'reader.tapHint.next', message: 'Next' }),
  hintMenu: msg({ id: 'reader.tapHint.menu', message: 'Controls' }),
  hintStrip: msg({
    id: 'reader.tapHint.strip',
    message: 'Swipe to read · tap the centre',
  }),
  chromeMoreControls: msg({
    id: 'reader.chrome.moreControls',
    message: 'More reader controls',
  }),
  chromeMaximize: msg({ id: 'reader.chrome.maximize', message: 'Maximize' }),
  modeSingle: msg({ id: 'reader.chrome.mode.single', message: 'Single' }),
  modeDouble: msg({ id: 'reader.chrome.mode.double', message: 'Double' }),
  modeScroll: msg({ id: 'reader.chrome.mode.scroll', message: 'Strip' }),
  chromeView: msg({ id: 'reader.chrome.view', message: 'View' }),
  closeReader: msg({ id: 'reader.closeReader', message: 'Close reader' }),
  closesReader: msg({ id: 'reader.closesReader', message: 'Closes the reader' }),
  progressSlider: msg({ id: 'reader.progress.slider', message: 'Page slider' }),
  pendingLoading: msg({ id: 'reader.pending.loading', message: 'Loading chapter…' }),
  pendingHydrating: msg({ id: 'reader.pending.hydrating', message: 'Loading chapter pages…' }),
  scopeTitle: msg({ id: 'reader.settings.scope.title', message: 'This title' }),
  scopeGlobal: msg({ id: 'reader.settings.scope.global', message: 'All titles' }),
  appliesTo: msg({ id: 'reader.settings.appliesTo', message: 'Applies to' }),
  scopeTitleHelp: msg({
    id: 'reader.settings.scopeTitleHelp',
    message: 'Changes apply to this title only.',
  }),
  scopeGlobalHelp: msg({
    id: 'reader.settings.scopeGlobalHelp',
    message: 'Changes your defaults for every title. Title overrides still win.',
  }),
  resetTitleSettings: msg({
    id: 'reader.settings.resetTitleSettings',
    message: 'Reset title settings',
  }),
  readingSection: msg({ id: 'reader.settings.section.reading', message: 'Reading' }),
  keyboardSection: msg({ id: 'reader.settings.section.keyboard', message: 'Keyboard' }),
  turnPage: msg({ id: 'reader.settings.turnPage', message: 'Turn page' }),
  allShortcuts: msg({ id: 'reader.settings.allShortcuts', message: 'All shortcuts' }),
  layoutStripHint: msg({
    id: 'reader.settings.layoutStripHint',
    message: 'Layout applies to paged reading. The strip shows one page after another.',
  }),
  backgroundBlack: msg({ id: 'reader.settings.background.black', message: 'Black' }),
  backgroundStage: msg({ id: 'reader.settings.background.stage', message: 'Stage' }),
  backgroundGraphite: msg({ id: 'reader.settings.background.graphite', message: 'Graphite' }),
  backgroundPaper: msg({ id: 'reader.settings.background.paper', message: 'Paper' }),
  backgroundWhite: msg({ id: 'reader.settings.background.white', message: 'White' }),
  backgroundCustom: msg({ id: 'reader.settings.background.custom', message: 'Custom' }),
  settingsDone: msg({ id: 'reader.settings.done', message: 'Done' }),
  diagnosticsTitle: msg({ id: 'reader.diagnostics.title', message: 'Reader diagnostics' }),
  diagnosticsDescription: msg({
    id: 'reader.diagnostics.description',
    message: 'Page, cache, and prefetch timings for this reading session.',
  }),
  pagesLoaded: msg({ id: 'reader.diagnostics.pagesLoaded', message: 'Pages loaded' }),
  pageFailures: msg({ id: 'reader.diagnostics.pageFailures', message: 'Page failures' }),
  cacheHits: msg({ id: 'reader.diagnostics.cacheHits', message: 'Cache hits' }),
  cacheMisses: msg({ id: 'reader.diagnostics.cacheMisses', message: 'Cache misses' }),
  lastPageLoad: msg({ id: 'reader.diagnostics.lastPageLoad', message: 'Last page load' }),
  slowestPageLoad: msg({
    id: 'reader.diagnostics.slowestPageLoad',
    message: 'Slowest page load',
  }),
  prefetchRuns: msg({ id: 'reader.diagnostics.prefetchRuns', message: 'Prefetch runs' }),
  prefetchedPages: msg({
    id: 'reader.diagnostics.prefetchedPages',
    message: 'Prefetched pages',
  }),
  prefetchFailures: msg({
    id: 'reader.diagnostics.prefetchFailures',
    message: 'Prefetch failures',
  }),
  prefetchedBytes: msg({
    id: 'reader.diagnostics.prefetchedBytes',
    message: 'Prefetched bytes',
  }),
  lastPrefetch: msg({ id: 'reader.diagnostics.lastPrefetch', message: 'Last prefetch' }),
  recentEvents: msg({ id: 'reader.diagnostics.recentEvents', message: 'Recent events' }),
  statusLoaded: msg({ id: 'reader.diagnostics.eventStatus.loaded', message: 'loaded' }),
  statusCached: msg({ id: 'reader.diagnostics.eventStatus.cached', message: 'cached' }),
  statusFailed: msg({ id: 'reader.diagnostics.eventStatus.failed', message: 'failed' }),
  clearDiagnostics: msg({
    id: 'reader.diagnostics.clear',
    message: 'Clear diagnostics',
  }),
  shortcutsDescription: msg({
    id: 'reader.shortcuts.description',
    message: 'Your configured reader keys. Press ? or Escape to close.',
  }),
  navigationGroup: msg({ id: 'reader.shortcuts.group.navigation', message: 'Navigation' }),
  chromeGroup: msg({ id: 'reader.shortcuts.group.chrome', message: 'Chrome' }),
  chapterGroup: msg({ id: 'reader.shortcuts.group.chapter', message: 'Chapter' }),
  chapterActionsTitle: msg({ id: 'reader.actions.title', message: 'Chapter actions' }),
  markChapterRead: msg({ id: 'reader.actions.markRead', message: 'Mark chapter read' }),
  markChapterUnread: msg({ id: 'reader.actions.markUnread', message: 'Mark chapter unread' }),
  markPreviousChaptersRead: msg({
    id: 'reader.actions.markPreviousRead',
    message: 'Mark previous chapters read',
  }),
  cancel: msg({ id: 'reader.actions.cancel', message: 'Cancel' }),
  progressGroup: msg({ id: 'reader.actions.progressGroup', message: 'Progress' }),
  caughtUp: msg({ id: 'reader.transition.caughtUp', message: 'You’re caught up' }),
  chapterComplete: msg({ id: 'reader.transition.title', message: 'Chapter complete' }),
  readyForNextChapter: msg({
    id: 'reader.transition.ready',
    message: 'Ready for the next chapter?',
  }),
  lastAvailableChapter: msg({
    id: 'reader.transition.lastChapter',
    message: 'You reached the last available chapter.',
  }),
  markReadAndClose: msg({
    id: 'reader.transition.markReadAndClose',
    message: 'Mark read & close',
  }),
  backToChapter: msg({ id: 'reader.transition.backToChapter', message: 'Back to chapter' }),
  readNextChapter: msg({
    id: 'reader.transition.readNextChapter',
    message: 'Read next chapter',
  }),
  loadFailedReason: msg({
    id: 'reader.pageImage.loadFailedReason',
    message: 'The page image could not be loaded. Try again.',
  }),
  nextUp: msg({ id: 'reader.transition.nextUp', message: 'Next up' }),
  errorLoadTitle: msg({ id: 'reader.gate.error.title', message: 'Could not load chapter' }),
  errorLoadLocalMessage: msg({
    id: 'reader.gate.error.localMessage',
    message: 'Local chapter data failed to load. Try again in a moment.',
  }),
  errorHydrationMessage: msg({
    id: 'reader.gate.error.hydrationMessage',
    message: 'The chapter is saved locally, but its pages could not be fetched from the provider.',
  }),
  offlineTitle: msg({ id: 'reader.gate.offline.title', message: 'You are offline' }),
  offlineMessage: msg({
    id: 'reader.gate.offline.message',
    message: 'This chapter is not saved locally yet. Reconnect and retry.',
  }),
  markedRead: msg({ id: 'reader.status.markedRead', message: 'Chapter marked read' }),
  markedUnread: msg({ id: 'reader.status.markedUnread', message: 'Chapter marked unread' }),
  previousMarkedRead: msg({
    id: 'reader.status.previousMarkedRead',
    message: 'Previous chapters marked read',
  }),
  updateReadStateFailed: msg({
    id: 'reader.status.updateReadStateFailed',
    message: 'Could not update read state. Try again.',
  }),
  pagedDirectionRtl: msg({
    id: 'reader.status.pagedDirection.rtl',
    message: 'right to left',
  }),
  pagedDirectionLtr: msg({
    id: 'reader.status.pagedDirection.ltr',
    message: 'left to right',
  }),
  resetTitleSettingsStatus: msg({
    id: 'reader.status.resetTitleSettings',
    message: 'This title now uses your default settings.',
  }),
  skipPage: msg({ id: 'reader.pageImage.skipPage', message: 'Skip page' }),
  pageBack: msg({ id: 'reader.pageImage.back', message: 'Back' }),
  cannotDisplayPage: msg({
    id: 'reader.pageImage.cannotDisplay',
    message: 'This page can’t be displayed',
  }),
  formatUnsupported: msg({
    id: 'reader.pageImage.format.unsupported',
    message: "This image uses a format this device can't display.",
  }),
  formatUnrecognized: msg({
    id: 'reader.pageImage.format.unrecognized',
    message: "This image isn't in a format MangaVerse can display.",
  }),
  formatMismatch: msg({
    id: 'reader.pageImage.format.mismatch',
    message: "This image doesn't match the type its source declared.",
  }),
  offlineAnd: msg({ id: 'reader.offline.and', message: 'and' }),
  offlineDownloaded: msg({
    id: 'reader.offline.downloaded',
    message: 'Downloaded · Offline',
  }),
  incognitoActive: msg({ id: 'reader.incognito.active', message: 'Incognito' }),
  privacyGroup: msg({ id: 'reader.actions.privacyGroup', message: 'Privacy' }),
  incognitoMode: msg({ id: 'reader.actions.incognitoMode', message: 'Incognito mode' }),
  incognitoOn: msg({ id: 'reader.actions.incognitoOn', message: 'On' }),
  incognitoOff: msg({ id: 'reader.actions.incognitoOff', message: 'Off' }),
  incognitoEnabled: msg({
    id: 'reader.status.incognitoEnabled',
    message: 'Incognito on — progress and history paused',
  }),
  incognitoDisabled: msg({
    id: 'reader.status.incognitoDisabled',
    message: 'Incognito off — recording reading history',
  }),
} as const satisfies Record<string, MessageDescriptor>;

const FORMAT_FAILURE_DESCRIPTORS: Readonly<Record<PageImageFormatFailureCode, MessageDescriptor>> =
  {
    'unsupported-format': READER_COPY.formatUnsupported,
    'unrecognized-format': READER_COPY.formatUnrecognized,
    'mime-mismatch': READER_COPY.formatMismatch,
  };

const labelsByLocale = new Map<string, ReaderScreenLabels>();

/** Resolves every reader package label from the active catalog, once per locale. */
export function readerScreenLabels(i18n: I18n): ReaderScreenLabels {
  const t = (descriptor: MessageDescriptor): string => i18n._(descriptor);
  const listConjunction = t(READER_COPY.offlineAnd);
  const formatList = (values: readonly number[]): string => {
    if (values.length === 0) return '';
    if (values.length === 1) return String(values[0]);
    if (values.length === 2) return `${values[0]} ${listConjunction} ${values[1]}`;
    return `${values.slice(0, -1).join(', ')} ${listConjunction} ${values[values.length - 1]}`;
  };
  const shortcutActions: Readonly<Record<KeyboardShortcutAction, string>> = {
    nextPage: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.nextPage),
    prevPage: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.prevPage),
    firstPage: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.firstPage),
    lastPage: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.lastPage),
    nextChapter: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.nextChapter),
    prevChapter: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.prevChapter),
    toggleChrome: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.toggleChrome),
    toggleFullscreen: t(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS.toggleFullscreen),
  };

  return {
    controls: t(READER_COPY.chromeControls),
    previousChapter: shortcutActions.prevChapter,
    settings: t(READER_COPY.chromeSettings),
    chapters: t(READER_COPY.chromeChapters),
    pages: t(READER_COPY.chromePages),
    pageNumber: (page) => i18n._(msg({ id: 'reader.chrome.pageNumber', message: `Page ${page}` })),
    moreControls: t(READER_COPY.chromeMoreControls),
    keyboardShortcuts: t(READER_SETTING_LABEL_DESCRIPTORS.keyboardShortcuts),
    maximize: t(READER_COPY.chromeMaximize),
    nextChapter: shortcutActions.nextChapter,
    previousPage: shortcutActions.prevPage,
    nextPage: shortcutActions.nextPage,
    view: t(READER_COPY.chromeView),
    pageLayout: t(READER_SETTING_LABEL_DESCRIPTORS.pageLayout),
    modes: {
      single: t(READER_COPY.modeSingle),
      double: t(READER_COPY.modeDouble),
      scroll: t(READER_COPY.modeScroll),
    },
    chapterNumber: (number) =>
      i18n._(msg({ id: 'reader.chapterNumber', message: `Ch. ${number}` })),
    closeReader: t(READER_COPY.closeReader),
    closesReader: t(READER_COPY.closesReader),
    slider: t(READER_COPY.progressSlider),
    pageOf: (value, max) =>
      i18n._(msg({ id: 'reader.progress.pageOf', message: `Page ${value} of ${max}` })),
    pendingLoading: t(READER_COPY.pendingLoading),
    pendingHydrating: t(READER_COPY.pendingHydrating),
    close: t(CLOSE),
    settingsTitle: t(READER_SETTINGS_TITLE),
    readingMode: t(READER_SETTING_LABEL_DESCRIPTORS.readingMode),
    fitMode: t(READER_SETTING_LABEL_DESCRIPTORS.fitMode),
    stripGap: t(READER_SETTING_LABEL_DESCRIPTORS.verticalGapPx),
    backgroundColor: t(READER_SETTING_LABEL_DESCRIPTORS.backgroundColor),
    backgroundColorHint: t(READER_SETTING_DESCRIPTION_DESCRIPTORS.backgroundColor),
    readingModes: {
      auto: t(READER_MODE_DESCRIPTORS.auto),
      rtl: t(READER_MODE_DESCRIPTORS.rtl),
      ltr: t(READER_MODE_DESCRIPTORS.ltr),
      vertical: t(READER_MODE_DESCRIPTORS.vertical),
    },
    pageLayouts: {
      auto: t(READER_LAYOUT_DESCRIPTORS.auto),
      single: t(READER_LAYOUT_DESCRIPTORS.single),
      double: t(READER_LAYOUT_DESCRIPTORS.double),
      smartSpread: t(READER_LAYOUT_DESCRIPTORS.smartSpread),
    },
    fitModes: {
      auto: t(READER_FIT_DESCRIPTORS.auto),
      width: t(READER_FIT_DESCRIPTORS.width),
      height: t(READER_FIT_DESCRIPTORS.height),
      contain: t(READER_FIT_DESCRIPTORS.contain),
      cover: t(READER_FIT_DESCRIPTORS.cover),
      original: t(READER_FIT_DESCRIPTORS.original),
    },
    currentChoice: (choice) =>
      i18n._(msg({ id: 'reader.settings.currentChoice', message: `Current choice: ${choice}` })),
    scopeTitle: t(READER_COPY.scopeTitle),
    scopeGlobal: t(READER_COPY.scopeGlobal),
    appliesTo: t(READER_COPY.appliesTo),
    layoutTiles: {
      auto: t(READER_LAYOUT_DESCRIPTORS.auto),
      single: t(READER_COPY.modeSingle),
      double: t(READER_COPY.modeDouble),
    },
    keyboardSection: t(READER_COPY.keyboardSection),
    turnPage: t(READER_COPY.turnPage),
    allShortcuts: t(READER_COPY.allShortcuts),
    scopeTitleHelp: t(READER_COPY.scopeTitleHelp),
    scopeTitleHelpFor: (title) =>
      i18n._(
        msg({
          id: 'reader.settings.scopeTitleHelpFor',
          message: `Changes apply to ${title} only.`,
        }),
      ),
    readingSection: t(READER_COPY.readingSection),
    layoutStripHint: t(READER_COPY.layoutStripHint),
    backgrounds: {
      black: t(READER_COPY.backgroundBlack),
      stage: t(READER_COPY.backgroundStage),
      graphite: t(READER_COPY.backgroundGraphite),
      paper: t(READER_COPY.backgroundPaper),
      white: t(READER_COPY.backgroundWhite),
      custom: t(READER_COPY.backgroundCustom),
    },
    done: t(READER_COPY.settingsDone),
    scopeGlobalHelp: t(READER_COPY.scopeGlobalHelp),
    resetTitleSettings: t(READER_COPY.resetTitleSettings),
    diagnosticsTitle: t(READER_COPY.diagnosticsTitle),
    diagnosticsDescription: t(READER_COPY.diagnosticsDescription),
    pagesLoaded: t(READER_COPY.pagesLoaded),
    pageFailures: t(READER_COPY.pageFailures),
    cacheHits: t(READER_COPY.cacheHits),
    cacheMisses: t(READER_COPY.cacheMisses),
    lastPageLoad: t(READER_COPY.lastPageLoad),
    slowestPageLoad: t(READER_COPY.slowestPageLoad),
    prefetchRuns: t(READER_COPY.prefetchRuns),
    prefetchedPages: t(READER_COPY.prefetchedPages),
    prefetchFailures: t(READER_COPY.prefetchFailures),
    prefetchedBytes: t(READER_COPY.prefetchedBytes),
    lastPrefetch: t(READER_COPY.lastPrefetch),
    recentEvents: t(READER_COPY.recentEvents),
    pageEvent: (pageNumber) =>
      i18n._(
        msg({
          id: 'reader.diagnostics.pageEvent',
          message: `Page ${pageNumber ?? '?'}`,
        }),
      ),
    prefetchEvent: (pages) =>
      i18n._(msg({ id: 'reader.diagnostics.prefetchEvent', message: `Prefetch ${pages}` })),
    eventStatuses: {
      loaded: t(READER_COPY.statusLoaded),
      cached: t(READER_COPY.statusCached),
      failed: t(READER_COPY.statusFailed),
    },
    clearDiagnostics: t(READER_COPY.clearDiagnostics),
    shortcutsTitle: t(READER_SETTING_LABEL_DESCRIPTORS.keyboardShortcuts),
    shortcutsDescription: t(READER_COPY.shortcutsDescription),
    navigationGroup: t(READER_COPY.navigationGroup),
    chromeGroup: t(READER_COPY.chromeGroup),
    chapterGroup: t(READER_COPY.chapterGroup),
    shortcutsRow: t(READER_SETTING_LABEL_DESCRIPTORS.keyboardShortcuts),
    shortcutActions,
    chapterActionsTitle: t(READER_COPY.chapterActionsTitle),
    markChapterRead: t(READER_COPY.markChapterRead),
    markChapterUnread: t(READER_COPY.markChapterUnread),
    markPreviousChaptersRead: t(READER_COPY.markPreviousChaptersRead),
    cancel: t(READER_COPY.cancel),
    hintPrevious: t(READER_COPY.hintPrevious),
    hintNext: t(READER_COPY.hintNext),
    hintMenu: t(READER_COPY.hintMenu),
    hintStrip: t(READER_COPY.hintStrip),
    progressGroup: t(READER_COPY.progressGroup),
    privacyGroup: t(READER_COPY.privacyGroup),
    incognitoMode: t(READER_COPY.incognitoMode),
    incognitoOn: t(READER_COPY.incognitoOn),
    incognitoOff: t(READER_COPY.incognitoOff),
    caughtUp: t(READER_COPY.caughtUp),
    chapterComplete: t(READER_COPY.chapterComplete),
    readyForNextChapter: t(READER_COPY.readyForNextChapter),
    lastAvailableChapter: t(READER_COPY.lastAvailableChapter),
    markReadAndClose: t(READER_COPY.markReadAndClose),
    backToChapter: t(READER_COPY.backToChapter),
    readNextChapter: t(READER_COPY.readNextChapter),
    chapterCompleteEyebrow: (chapterNumber) =>
      i18n._(
        msg({
          id: 'reader.transition.chapterCompleteEyebrow',
          message: `CHAPTER ${chapterNumber} COMPLETE`,
        }),
      ),
    readChapterNumber: (chapterNumber) =>
      i18n._(
        msg({
          id: 'reader.transition.readChapterNumber',
          message: `Read Ch. ${chapterNumber}`,
        }),
      ),
    pagesRead: (pageCount) =>
      pageCount === 1
        ? i18n._(msg({ id: 'reader.transition.pagesRead.one', message: '1 page · read' }))
        : i18n._(
            msg({
              id: 'reader.transition.pagesRead.other',
              message: `${pageCount} pages · read`,
            }),
          ),
    nextUp: t(READER_COPY.nextUp),
    errorLoadTitle: t(READER_COPY.errorLoadTitle),
    errorLoadLocalMessage: t(READER_COPY.errorLoadLocalMessage),
    errorHydrationMessage: t(READER_COPY.errorHydrationMessage),
    notFoundTitle: t(CHAPTER_NOT_FOUND_TITLE),
    notFoundDescription: t(CHAPTER_NOT_FOUND_DESCRIPTION),
    backToLibrary: t(BACK_TO_LIBRARY),
    offlineTitle: t(READER_COPY.offlineTitle),
    offlineMessage: t(READER_COPY.offlineMessage),
    emptyTitle: t(NO_CHAPTERS_TITLE),
    emptyDescription: t(NO_CHAPTERS_DESCRIPTION),
    markedRead: t(READER_COPY.markedRead),
    markedUnread: t(READER_COPY.markedUnread),
    previousMarkedRead: t(READER_COPY.previousMarkedRead),
    updateReadStateFailed: t(READER_COPY.updateReadStateFailed),
    incognitoEnabled: t(READER_COPY.incognitoEnabled),
    incognitoDisabled: t(READER_COPY.incognitoDisabled),
    pagedDirectionRtl: t(READER_COPY.pagedDirectionRtl),
    pagedDirectionLtr: t(READER_COPY.pagedDirectionLtr),
    layoutStartsPaged: (direction) =>
      i18n._(
        msg({
          id: 'reader.status.layoutStartsPaged',
          message: `Page layout starts paged reading, ${direction}. Strip is still available in Reading mode.`,
        }),
      ),
    resetTitleSettingsStatus: t(READER_COPY.resetTitleSettingsStatus),
    offlineDownloaded: t(READER_COPY.offlineDownloaded),
    incognitoActive: t(READER_COPY.incognitoActive),
    offlinePages: (missingPages) => {
      if (missingPages.length === 0) return '';
      const list = formatList(missingPages);
      return missingPages.length === 1
        ? i18n._(
            msg({
              id: 'reader.offline.pageOne',
              message: `Offline: page ${list} is not saved locally.`,
            }),
          )
        : i18n._(
            msg({
              id: 'reader.offline.pageMany',
              message: `Offline: pages ${list} are not saved locally.`,
            }),
          );
    },
    loadFailed: (pageNumber) =>
      i18n._(
        msg({
          id: 'reader.pageImage.loadFailed',
          message: `Page ${pageNumber} didn't load`,
        }),
      ),
    loadFailedReason: t(READER_COPY.loadFailedReason),
    retry: t(RETRY),
    skipPage: t(READER_COPY.skipPage),
    back: t(READER_COPY.pageBack),
    cannotDisplay: t(READER_COPY.cannotDisplayPage),
    formatFailure: (code) => t(FORMAT_FAILURE_DESCRIPTORS[code]),
  };
}

/**
 * The label object for the active locale. The cache keeps its identity stable
 * across route rerenders so memoized rows never re-render for a fresh object,
 * and returns the next locale's object after a language switch.
 */
export function readerScreenLabelsForLocale(i18n: I18n): ReaderScreenLabels {
  const cached = labelsByLocale.get(i18n.locale);
  if (cached !== undefined) return cached;
  const labels = readerScreenLabels(i18n);
  labelsByLocale.set(i18n.locale, labels);
  return labels;
}

/**
 * The localized image-format failure sentence keyed by the shared codec code;
 * an unknown code keeps the shared English fallback.
 */
export function readerFormatFailureText(code: string, fallback: string, i18n: I18n): string {
  const descriptor = FORMAT_FAILURE_DESCRIPTORS[code as PageImageFormatFailureCode] as
    | MessageDescriptor
    | undefined;
  return descriptor === undefined ? fallback : i18n._(descriptor);
}
