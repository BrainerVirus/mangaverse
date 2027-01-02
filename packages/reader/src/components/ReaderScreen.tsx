import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { withLabelDefaults } from '../ui/label-defaults.js';
import { EmptyState, ErrorState, GlassSurface, useStateReducer } from '@app/design-system';
import { TriangleAlert } from '@app/design-system/icons';
import { ReaderBackPill } from '../ui/reader-back-pill.js';
import { READER_STAGE_FILLED_BUTTON_CLASS } from '../ui/stage-button.js';
import { useReducedMotion } from '@app/design-system/motion';
import {
  DISPLAY_DOWNSCALE_MIN_EDGE_PX,
  defaultKeyboardShortcuts,
  type ChapterId,
  type ReaderSettings,
} from '@app/shared';
import { useCoverCacheContext, usePageObjectUrl } from '@app/cache';
import { CachedPageImage } from '../ui/CachedPageImage.js';
import {
  DEFAULT_CACHED_PAGE_IMAGE_LABELS,
  type CachedPageImageLabels,
} from '../ui/page-image-labels.js';
import { tapZoneHintKey } from '../core/tap-zones.js';
import type { ReaderPageMeasurement } from '../core/measured-page-shape.js';
import { isPhoneViewportWidth, resolvePagedFitInput } from '../core/page-fit.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { withPagedDirectionOnLeavingStrip } from '../core/reader-settings-change.js';
import {
  ReaderOverlays,
  DEFAULT_READER_OVERLAYS_LABELS,
  type ReaderOverlaysLabels,
} from './ReaderOverlays.js';
import { ReaderPageColor } from './ReaderPageColor.js';
import {
  ReaderPendingStage,
  ReaderStageHeader,
  DEFAULT_READER_PENDING_STAGE_LABELS,
  type ReaderPendingSession,
  type ReaderPendingStageLabels,
} from './ReaderPendingStage.js';
import type { ReaderSettingsChangeHandler } from './reader-settings-sheet.js';
import { ReaderStage } from './ReaderStage.js';
import type { ReaderScrollViewHandle } from './ReaderScrollView.js';
import { TapZoneHint } from './TapZoneHint.js';
import {
  useCachedPageIndexes,
  useChapterPrefetch,
  useOfflinePagesNote,
} from './use-chapter-cache.js';
import { useDecodeAhead } from './use-decode-ahead.js';
import { useReaderChromeInsets, type ReaderChromeInsets } from './use-reader-chrome-insets.js';
import { useReaderDiagnostics } from './use-reader-diagnostics.js';
import { useReaderFullscreen } from './use-reader-fullscreen.js';
import { useReaderGestures } from './use-reader-gestures.js';
import { useReaderKeyboard, useReaderWheelZoom } from './use-reader-listeners.js';
import { useReaderPageTransition } from './use-reader-page-transition.js';
import {
  endReaderChapterOpen,
  endReaderPageTurn,
  markReaderChapterOpen,
} from '../reader-timing.js';
import { useReaderProgress } from './use-reader-progress.js';
import { useReaderSession } from './use-reader-session.js';
import { useReaderStatus, type ReaderStatusShowOptions } from './use-reader-status.js';
import { useReaderViewport } from './use-reader-viewport.js';
import { useReaderZoom } from './use-reader-zoom.js';
import { useTapZoneHint, type TapZoneHintMemory } from './use-tap-zone-hint.js';
import { useIntroPeekActions } from './use-back-pill-intro-peek.js';
import { useScreenWakeLock } from './use-screen-wake-lock.js';
import type {
  ReaderNavigationAction,
  ReaderOverlayInsets,
  ReaderPage,
  ReaderProgressEvent,
  ReaderSessionInput,
  ReaderState,
  ReaderViewport,
} from '../core/types.js';

type ChromeMode = 'single' | 'double' | 'scroll';

function resolveChromeVisible(settings: ReaderSettings | undefined, visible: boolean): boolean {
  return (
    settings?.chromeVisibility === 'always' || (settings?.chromeVisibility !== 'hidden' && visible)
  );
}

function resolveChromeMode(readerState: ReaderState): ChromeMode {
  if (readerState.mode === 'scroll') return 'scroll';
  // Smart spread is a two-page layout; the chrome's two-page control must show
  // it rather than fall back to Single.
  return readerState.layout === 'double' || readerState.layout === 'smartSpread'
    ? 'double'
    : 'single';
}

export interface ReaderScreenLabels
  extends ReaderOverlaysLabels, ReaderPendingStageLabels, CachedPageImageLabels {
  readonly errorLoadTitle: string;
  readonly errorLoadLocalMessage: string;
  readonly errorHydrationMessage: string;
  readonly notFoundTitle: string;
  readonly notFoundDescription: string;
  readonly backToLibrary: string;
  readonly offlineTitle: string;
  readonly offlineMessage: string;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly markedRead: string;
  readonly markedUnread: string;
  readonly previousMarkedRead: string;
  readonly updateReadStateFailed: string;
  readonly incognitoEnabled: string;
  readonly incognitoDisabled: string;
  readonly pagedDirectionRtl: string;
  readonly pagedDirectionLtr: string;
  readonly layoutStartsPaged: (direction: string) => string;
  readonly resetTitleSettingsStatus: string;
  /** The offline note, with the missing 1-based page numbers in order. */
  readonly offlinePages: (missingPages: readonly number[]) => string;
}

function formatPageNumberList(values: readonly number[]): string {
  if (values.length === 0) return '';
  if (values.length === 1) return String(values[0]);
  return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`;
}

const defaultOfflinePagesNote = (missingPages: readonly number[]): string => {
  const plural = missingPages.length === 1;
  return `Offline: ${plural ? 'page' : 'pages'} ${formatPageNumberList(missingPages)} ${
    plural ? 'is' : 'are'
  } not saved locally.`;
};

export const DEFAULT_READER_SCREEN_LABELS: ReaderScreenLabels = {
  ...DEFAULT_READER_OVERLAYS_LABELS,
  ...DEFAULT_READER_PENDING_STAGE_LABELS,
  ...DEFAULT_CACHED_PAGE_IMAGE_LABELS,
  errorLoadTitle: 'Could not load chapter',
  errorLoadLocalMessage: 'Local chapter data failed to load. Try again in a moment.',
  errorHydrationMessage:
    'The chapter is saved locally, but its pages could not be fetched from the provider.',
  notFoundTitle: 'Chapter not found',
  notFoundDescription:
    'This chapter is not saved on this device. It may have been removed, or the link is wrong.',
  backToLibrary: 'Back to library',
  offlineTitle: 'You are offline',
  offlineMessage: 'This chapter is not saved locally yet. Reconnect and retry.',
  emptyTitle: 'No chapters available',
  emptyDescription: "This manga doesn't have any chapters from this provider yet.",
  markedRead: 'Chapter marked read',
  markedUnread: 'Chapter marked unread',
  previousMarkedRead: 'Previous chapters marked read',
  updateReadStateFailed: 'Could not update read state. Try again.',
  incognitoEnabled: 'Incognito on — progress and history paused',
  incognitoDisabled: 'Incognito off — recording reading history',
  pagedDirectionRtl: 'right to left',
  pagedDirectionLtr: 'left to right',
  layoutStartsPaged: (direction) =>
    `Page layout starts paged reading, ${direction}. Strip is still available in Reading mode.`,
  resetTitleSettingsStatus: 'This title now uses your default settings.',
  offlinePages: defaultOfflinePagesNote,
};

type ReaderGate =
  | 'loading'
  | 'error'
  | 'not-found'
  | 'hydrating'
  | 'hydration-error'
  | 'offline'
  | 'empty'
  | null;

/** The chrome's mode switch is a quick control: it changes this title (R7). */
function readingModeChangePatch(
  mode: 'single' | 'double' | 'scroll' | 'webtoon',
): Partial<ReaderSettings> {
  if (mode === 'scroll') return { readingMode: 'vertical' };
  return { pageLayout: mode === 'double' ? 'double' : 'single' };
}

/** Memoizes the active bindings so memoized chrome children bail out when shortcuts stay empty. */
function useEffectiveShortcuts(
  settings: ReaderSettings,
  engine: ReaderState['settings'],
): ReaderSettings['keyboardShortcuts'] {
  return useMemo(
    () =>
      settings.keyboardShortcuts.length > 0
        ? settings.keyboardShortcuts
        : defaultKeyboardShortcuts(engine.readingMode, engine.navigationDirection),
    [settings.keyboardShortcuts, engine.readingMode, engine.navigationDirection],
  );
}

/** One chapter action, one status line: persistence failures must never be silent. */
async function runReaderAction(
  action: (() => void | Promise<void>) | undefined,
  success: string,
  failure: string,
  showStatus: (message: string, options?: ReaderStatusShowOptions) => void,
  onSuccess?: () => void,
): Promise<boolean> {
  if (action === undefined) return false;
  try {
    await action();
    onSuccess?.();
    showStatus(success);
    return true;
  } catch {
    showStatus(failure, { tone: 'error' });
    return false;
  }
}
function readerGateView({
  gate,
  title,
  seriesTitle,
  onRetry,
  onClose,
  pendingSession,
  containerRef,
  reducedMotion,
  labels,
}: {
  readonly gate: Exclude<ReaderGate, null>;
  readonly title: string;
  readonly seriesTitle: string | undefined;
  readonly onRetry: (() => void) | undefined;
  readonly onClose: (() => void) | undefined;
  readonly pendingSession: ReaderPendingSession | null;
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly reducedMotion: boolean;
  readonly labels: ReaderScreenLabels;
}): ReactNode {
  switch (gate) {
    // Before the pages arrive the stage is already the reader's: once the local
    // read returns, the chapter's settings lay out placeholder pages exactly
    // where the loaded pages will be.
    case 'loading':
    case 'hydrating':
      return (
        <ReaderPendingStage
          kind={gate}
          session={gate === 'hydrating' ? pendingSession : null}
          containerRef={containerRef}
          reducedMotion={reducedMotion}
          onClose={onClose}
          labels={labels}
        />
      );
    case 'error':
      return (
        <ErrorState
          title={labels.errorLoadTitle}
          message={labels.errorLoadLocalMessage}
          labels={{ retry: labels.retry }}
          {...retryProps(onRetry)}
        />
      );
    case 'not-found':
      return (
        <EmptyState
          type="chapter-not-found"
          title={labels.notFoundTitle}
          description={labels.notFoundDescription}
          {...(onClose === undefined
            ? {}
            : { action: { label: labels.backToLibrary, onClick: onClose } })}
        />
      );
    case 'hydration-error':
      return (
        <ReaderHydrationErrorStage
          title={title}
          seriesTitle={seriesTitle}
          onClose={onClose}
          labels={labels}
        >
          <ReaderChapterErrorAlert
            title={labels.errorLoadTitle}
            message={labels.errorHydrationMessage}
            retryLabel={labels.retry}
            {...retryProps(onRetry)}
          />
        </ReaderHydrationErrorStage>
      );
    case 'offline':
      return (
        <ErrorState
          title={labels.offlineTitle}
          message={labels.offlineMessage}
          labels={{ retry: labels.retry }}
          {...retryProps(onRetry)}
        />
      );
    case 'empty':
      return (
        <EmptyState
          type="no-chapters"
          title={labels.emptyTitle}
          description={labels.emptyDescription}
        />
      );
    default:
      return null;
  }
}

const GATES_WITH_HEADER: ReadonlySet<ReaderGate> = new Set([
  'loading',
  'hydrating',
  'hydration-error',
]);

/** `exactOptionalPropertyTypes` forbids passing an absent callback explicitly. */
function retryProps(onRetry: (() => void) | undefined): { readonly onRetry?: () => void } {
  return onRetry === undefined ? {} : { onRetry };
}

/** What the surface shows before there is a chapter to read, in priority order. */
function resolveReaderGate(input: {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly isChapterMissing: boolean;
  readonly isOffline: boolean;
  readonly hasSession: boolean;
  readonly pageCount: number;
  readonly isHydrating: boolean;
  readonly isHydrationError: boolean;
}): ReaderGate {
  if (input.isLoading) return 'loading';
  // A chapter that is not on this device is not a failure to retry: the same
  // read will return the same answer until the link or the library changes.
  if (input.isChapterMissing) return 'not-found';
  if (input.isError) return 'error';
  // A locally empty chapter is hydrating before it is empty: the metadata is
  // already here, the pages are not, and 'No chapters' would be a lie.
  if (input.pageCount === 0 && input.hasSession) {
    if (input.isHydrationError) return 'hydration-error';
    if (input.isHydrating) return 'hydrating';
  }
  if (input.isOffline && !input.hasSession) return 'offline';
  // A pending or paused (unfocused/online) fetch with no data is still loading;
  // a genuinely empty chapter has data with pageCount 0 and is handled below.
  if (!input.hasSession) return 'loading';
  if (input.pageCount === 0) return 'empty';
  return null;
}

function resolveNaturalSize(
  page: ReaderPage | undefined,
): { readonly width: number; readonly height: number } | undefined {
  const width = page?.image.width ?? page?.width;
  const height = page?.image.height ?? page?.height;
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return undefined;
  return { width, height };
}

export interface ReaderScreenProps {
  data: ReaderPageData | undefined;
  isLoading: boolean;
  isError: boolean;
  /** True when the chapter is not in local data: a not-found state, never a retry. */
  isChapterMissing?: boolean;
  /** True while provider pages are being fetched for a locally empty chapter. */
  isHydrating?: boolean;
  /** True when provider hydration failed; the local chapter metadata still exists. */
  isHydrationError?: boolean;
  chromeVisible: boolean;
  onToggleChrome: () => void;
  onPersistProgress?: (event: ReaderProgressEvent) => void;
  /** A settings change and where it is written: this title or every title. */
  onChangeSettings?: ReaderSettingsChangeHandler;
  /**
   * Clears this title's own settings so it reads the defaults again. The host
   * owns the write (`patch: null` for the title scope) and drops queued title edits.
   */
  onResetTitleSettings?: (() => void) | undefined;
  /** App-owned link to the full settings for the open title. */
  moreSettingsLink?: ReactNode;
  onRetry?: () => void;
  /** True when the data fetch is paused because the browser is offline. */
  isOffline?: boolean;
  onClose?: (() => void) | undefined;
  onPreviousChapter?: (() => void) | undefined;
  onNextChapter?: (() => void) | undefined;
  /** Persists the current chapter's read/unread state; resolves once durable. */
  onMarkRead?: ((completed: boolean) => void | Promise<void>) | undefined;
  onMarkPreviousRead?: (() => void | Promise<void>) | undefined;
  /** Session-only private reading mode (pauses progress and history writes). */
  incognito?: boolean | undefined;
  onToggleIncognito?: (() => void) | undefined;
  /** A page's natural size once its image decodes, from the paged layer or the strip. */
  onPageMeasured?: ((measurement: ReaderPageMeasurement) => void) | undefined;
  /** Called once near the end of a chapter (~75%) so the host can warm N+1. */
  onWarmNextChapter?: ((nextChapterId: ChapterId) => void) | undefined;
  /**
   * The host's chapter list and language picker. The reader owns when it is open and hands focus
   * back; without one, the chrome shows no chapters button.
   */
  renderChapterPicker?: ((picker: ReaderChapterPickerSlot) => ReactNode) | undefined;
  /** Remembers which tap layouts were explained; without one the hint only shows on request. */
  tapHintMemory?: TapZoneHintMemory | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ReaderScreenLabels> | undefined;
}

export interface ReaderChapterPickerSlot {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Phones get a bottom sheet, wider stages a side sheet. */
  readonly phoneLayout: boolean;
  /** Puts focus back on the button that opened it. */
  readonly restoreFocus: () => void;
}

export function ReaderScreen(props: ReaderScreenProps) {
  const {
    data,
    isLoading,
    isError,
    isChapterMissing = false,
    isHydrating = false,
    isHydrationError = false,
    isOffline = false,
    onClose,
  } = props;
  const copy = withLabelDefaults(DEFAULT_READER_SCREEN_LABELS, props.labels);
  const [chapterEndOpen, setChapterEndOpen] = useState(false);
  // With the transition screen off, the chapter end is a no-op: the reader
  // stays on the last page and the chapter buttons and shortcuts still work.
  const showChapterTransition = data?.settings.showChapterTransition !== false;
  const handleChapterEnd = useCallback(() => {
    if (showChapterTransition) setChapterEndOpen(true);
  }, [showChapterTransition]);
  const reducedMotion = useReducedMotion();
  const { containerRef, surface, viewport } = useReaderViewport();
  const chrome = useReaderChromeInsets(viewport, data?.settings.chromeVisibility);
  const { sessionInput, readerState, setReaderState, navigate } = useReaderSession(
    data,
    viewport,
    handleChapterEnd,
  );

  const gate = resolveReaderGate({
    isLoading,
    isError,
    isChapterMissing,
    isOffline,
    hasSession: data !== undefined && readerState !== null,
    pageCount: data?.chapter.pageCount ?? 0,
    isHydrating,
    isHydrationError,
  });
  const session: ReaderPendingSession | null =
    data !== undefined && readerState !== null && sessionInput !== null
      ? { data, readerState, sessionInput, chrome }
      : null;
  if (gate !== null || session === null) {
    const shownGate = gate ?? 'loading';
    return (
      <>
        {/* The stages with a header row carry Close in it; the others float it below the title bar. */}
        {onClose && !GATES_WITH_HEADER.has(shownGate) ? (
          <div
            data-testid="reader-exit"
            className="below-title-bar safe-area-x safe-area-top pointer-events-none fixed inset-x-0 z-50 mt-1.5"
          >
            <div className="mx-auto flex w-full max-w-page">
              <ReaderBackPill variant="round" onClick={onClose} labels={copy} />
            </div>
          </div>
        ) : null}
        {readerGateView({
          gate: shownGate,
          title: data?.chapter.title ?? '',
          seriesTitle: data?.seriesTitle,
          onRetry: props.onRetry,
          onClose,
          pendingSession: session,
          containerRef,
          reducedMotion,
          labels: copy,
        })}
      </>
    );
  }

  return (
    <ReaderReadyView
      {...props}
      data={session.data}
      readerState={session.readerState}
      sessionInput={session.sessionInput}
      setReaderState={setReaderState}
      navigate={navigate}
      viewport={viewport}
      chrome={chrome}
      surface={surface}
      containerRef={containerRef}
      reducedMotion={reducedMotion}
      chapterEndOpen={chapterEndOpen}
      onChapterEndOpenChange={setChapterEndOpen}
      onChapterEnd={handleChapterEnd}
      labels={copy}
    />
  );
}

type ReaderReadyProps = ReaderScreenProps & {
  readonly data: ReaderPageData;
  readonly readerState: ReaderState;
  readonly sessionInput: ReaderSessionInput | null;
  readonly setReaderState: Dispatch<SetStateAction<ReaderState | null>>;
  readonly navigate: (action: ReaderNavigationAction) => void;
  readonly viewport: ReaderViewport;
  readonly chrome: ReaderChromeInsets;
  readonly surface: HTMLDivElement | null;
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly reducedMotion: boolean;
  readonly chapterEndOpen: boolean;
  readonly onChapterEndOpenChange: (open: boolean) => void;
  /** Offers the chapter transition, which honours the transition setting. */
  readonly onChapterEnd: () => void;
  readonly labels: ReaderScreenLabels;
};

function ReaderReadyView({
  data,
  readerState,
  sessionInput,
  setReaderState,
  navigate,
  viewport,
  chrome,
  surface,
  containerRef,
  reducedMotion,
  chapterEndOpen,
  onChapterEndOpenChange,
  onChapterEnd,
  chromeVisible,
  onToggleChrome,
  onPersistProgress,
  onChangeSettings,
  onResetTitleSettings,
  moreSettingsLink,
  isOffline = false,
  onClose,
  onPreviousChapter,
  onNextChapter,
  onMarkRead,
  onMarkPreviousRead,
  incognito = false,
  onToggleIncognito,
  onPageMeasured,
  onWarmNextChapter,
  renderChapterPicker,
  tapHintMemory,
  labels: copy,
}: ReaderReadyProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chapterActionsOpen, setChapterActionsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useStateReducer<boolean, boolean>(
    (_current, next) => next,
    false,
  );
  const phoneLayout = isPhoneViewportWidth(viewport.width);
  const chapterPicker = useChapterPicker(renderChapterPicker, phoneLayout);
  const { status, showStatus } = useChapterStatus(data.chapter.id);
  const modalOpen =
    settingsOpen || chapterEndOpen || chapterActionsOpen || shortcutsOpen || chapterPicker.open;
  const scrollHandleRef = useRef<ReaderScrollViewHandle | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const pageTransitionLayerRef = useRef<HTMLDivElement | null>(null);
  // Vertical navigation resolves from the last target, not the centre-based
  // active page: during a smooth scroll the active page lags behind and rapid
  // presses would otherwise all resolve to the same index. `verticalTargetPending`
  // keeps scroll-driven updates from overwriting a burst that is still landing.
  const verticalTargetRef = useRef(0);
  const verticalTargetPendingRef = useRef(false);
  const cacheContext = useCoverCacheContext();
  const overlayHandlers = useReaderOverlayHandlers({
    data,
    cacheContext,
    incognito,
    onToggleIncognito,
    showStatus,
    setSettingsOpen,
    setChapterActionsOpen,
    setShortcutsOpen,
    copy,
  });
  const diagnosticsEnabled = data.settings.diagnosticsEnabled;
  const diagnostics = useReaderDiagnostics(diagnosticsEnabled);
  const progress = useReaderProgress(data, readerState, onPersistProgress);
  // Decode-ahead warms already-cached pages; a sweep that cached new ones is
  // the signal to re-run its plan.
  const decodeAhead = useDecodeAhead({
    data,
    cacheContext,
    activePageIndex: readerState.activePageIndex,
  });
  useChapterPrefetch(
    data,
    cacheContext,
    readerState.activePageIndex,
    diagnostics.recordPrefetch,
    decodeAhead.warm,
    onWarmNextChapter,
  );
  useScreenWakeLock(data.settings.keepScreenOn);
  const { toggleFullscreen } = useReaderFullscreen({
    openOnEnter: data.settings.fullscreenOnOpen,
    reducedMotion,
  });
  const offlineNote = useOfflinePagesNote(data, cacheContext, isOffline, copy.offlinePages);

  const handlePageMetric = useReaderChapterTiming({ data, readerState, diagnostics });

  const introPeek = useIntroPeekActions({
    chapterId: data.chapter.id,
    navigate,
    onToggleChrome,
  });

  // Zoom lives in a ref between gestures: pointer frames write the layer style
  // directly and only the gesture's final value becomes React state.
  const zoom = useReaderZoom({ readerState, setReaderState });
  // The chrome band follows the viewport class (phone deck vs the `md` plates) and
  // is the same whether the chrome shows, so a toggle never resizes the page under
  // the finger. Only a deck that is always visible reserves its whole height.
  const chromeInsets = chrome.insets;
  const { handleZoomPointerDown, handleZoomPointerMove, handleZoomPointerUp, handlePointerUp } =
    useReaderGestures({
      sessionInput,
      readerState,
      surface,
      overlayInsets: chromeInsets,
      navigate: introPeek.navigate,
      onToggleChrome: introPeek.onToggleChrome,
      zoom,
    });
  useReaderWheelZoom({ sessionInput, surface, zoom });
  const setPageTransitionLayer = useCallback((node: HTMLDivElement | null) => {
    pageTransitionLayerRef.current = node;
  }, []);
  useReaderKeyboard({
    sessionInput,
    navigate: introPeek.navigate,
    reducedMotion,
    scrollHandleRef,
    verticalTargetRef,
    verticalTargetPendingRef,
    disabled: modalOpen,
    onClose,
    onToggleChrome: introPeek.onToggleChrome,
    onUserNavigate: introPeek.dismiss,
    onToggleFullscreen: toggleFullscreen,
    onPreviousChapter,
    onNextChapter,
    onShowShortcuts: overlayHandlers.onOpenShortcuts,
  });
  useReaderPageTransition({
    pageLayer: pageTransitionLayerRef,
    activePageIndex: readerState.activePageIndex,
    mode: data.engineSettings.pageTransition ?? 'none',
    rtl: readerState.settings.readingMode === 'rtl',
    reducedMotion,
  });

  const settings = data.settings;
  const chromeShown = resolveChromeVisible(settings, chromeVisible);
  const tapHint = useReaderTapHint({
    sessionInput,
    memory: tapHintMemory,
    reducedMotion,
    insets: chromeInsets,
    chromeVisibility: settings.chromeVisibility,
    blocked: modalOpen,
    aboveDeck: phoneLayout && chromeShown,
    zoomState: readerState.zoom,
    labels: copy,
  });
  const renderPageThumbnail = usePageThumbnails(
    data,
    readerState.activePageIndex,
    phoneLayout && chromeShown,
  );
  const effectiveShortcuts = useEffectiveShortcuts(settings, readerState.settings);
  const isScrollMode = readerState.mode === 'scroll';
  const handlePageChange = useCallback(
    (page: number) => {
      introPeek.dismiss();
      if (isScrollMode) scrollHandleRef.current?.scrollToPage(page - 1);
      else navigate({ type: 'goToPage', pageIndex: page - 1 });
    },
    [introPeek.dismiss, isScrollMode, navigate],
  );
  const chromeMode = resolveChromeMode(readerState);
  const { handleChangeSettings, handleResetTitleSettings, handleModeChange } =
    useReaderSettingsChange({
      data,
      readerState,
      onChangeSettings,
      onResetTitleSettings,
      showStatus,
      pagedDirectionRtl: copy.pagedDirectionRtl,
      pagedDirectionLtr: copy.pagedDirectionLtr,
      layoutStartsPaged: copy.layoutStartsPaged,
      resetTitleSettingsStatus: copy.resetTitleSettingsStatus,
    });
  const { handleMarkRead, handleMarkPreviousRead } = useReadStateActions({
    onMarkRead,
    onMarkPreviousRead,
    showStatus,
    cancelPendingCheckpoint: progress.cancelPendingCheckpoint,
    copy,
  });

  const { visiblePages, fitInput } = resolveVisibleFit(data, readerState, viewport, chromeInsets);

  return (
    <>
      {/*
        The tap handler lives on the surface alone: the chrome and the settings
        sheet are siblings, so their pointer events can never reach the tap-zone
        logic and skip a page while the user adjusts settings.
      */}
      <ReaderStage
        data={data}
        readerState={readerState}
        sessionInput={sessionInput}
        cacheContext={cacheContext}
        reducedMotion={reducedMotion}
        fitInput={fitInput}
        visiblePages={visiblePages}
        overlayInsets={chromeInsets}
        deckPinned={chrome.deckPinned}
        containerRef={containerRef}
        scrollHandleRef={scrollHandleRef}
        verticalTargetRef={verticalTargetRef}
        verticalTargetPendingRef={verticalTargetPendingRef}
        setReaderState={setReaderState}
        navigate={introPeek.navigate}
        onClose={onClose}
        onToggleChrome={introPeek.onToggleChrome}
        onScrollChapterEnd={modalOpen ? undefined : onChapterEnd}
        onPointerUp={(event) => {
          tapHint.onTap();
          introPeek.dismiss();
          handlePointerUp(event);
        }}
        onUserScroll={introPeek.onUserScroll}
        tapHint={tapHint.element}
        onZoomPointerDown={handleZoomPointerDown}
        onZoomPointerMove={handleZoomPointerMove}
        onZoomPointerUp={handleZoomPointerUp}
        setPagedLayer={zoom.setZoomLayer}
        setPageTransitionLayer={setPageTransitionLayer}
        onPageMetric={handlePageMetric}
        onPageMeasured={onPageMeasured}
        labels={copy}
      />

      <OfflineNote note={offlineNote} />

      <ReaderOverlays
        chapterTitle={data.chapter.title}
        seriesTitle={data.seriesTitle}
        sourceName={data.sourceName}
        offline={isOffline && offlineNote === null}
        currentPage={readerState.activePageIndex + 1}
        totalPages={data.chapter.pageCount}
        visible={chromeShown}
        backPillPeek={introPeek.active}
        phoneLayout={phoneLayout}
        phoneDeckRef={chrome.deckRef}
        mode={chromeMode}
        settingsOpen={settingsOpen}
        shortcutsOpen={shortcutsOpen}
        settings={settings}
        globalSettings={data.globalSettings}
        moreSettingsLink={moreSettingsLink}
        status={status}
        chapterEndOpen={chapterEndOpen}
        chapterActionsOpen={chapterActionsOpen}
        diagnostics={diagnosticsEnabled ? diagnostics.snapshot : undefined}
        settingsButtonRef={settingsButtonRef}
        onClose={onClose}
        onPageChange={handlePageChange}
        renderPageThumbnail={renderPageThumbnail}
        chapterLanguage={data.chapterLanguage}
        onOpenChapters={chapterPicker.onOpen}
        chaptersButtonRef={chapterPicker.buttonRef}
        renderPagePreview={overlayHandlers.renderPagePreview}
        onModeChange={handleModeChange}
        onOpenSettings={overlayHandlers.onOpenSettings}
        onOpenChapterActions={overlayHandlers.onOpenChapterActions}
        onToggleFullscreen={toggleFullscreen}
        shortcuts={effectiveShortcuts}
        onCloseSettings={overlayHandlers.onCloseSettings}
        onShortcutsOpenChange={setShortcutsOpen}
        onOpenShortcuts={overlayHandlers.onOpenShortcuts}
        onChangeSettings={onChangeSettings === undefined ? undefined : handleChangeSettings}
        onResetTitleSettings={
          onResetTitleSettings === undefined ? undefined : handleResetTitleSettings
        }
        onClearDiagnostics={diagnostics.clear}
        onChapterEndOpenChange={onChapterEndOpenChange}
        onChapterActionsOpenChange={setChapterActionsOpen}
        onNextChapter={onNextChapter}
        onPreviousChapter={onPreviousChapter}
        nextChapter={data.nextChapter}
        onMarkRead={onMarkRead === undefined ? undefined : handleMarkRead}
        onMarkPreviousRead={onMarkPreviousRead === undefined ? undefined : handleMarkPreviousRead}
        incognito={incognito}
        onToggleIncognito={overlayHandlers.onToggleIncognito}
        labels={copy}
      />
      {chapterPicker.element}
    </>
  );
}

/** Stable overlay callbacks so memoized chrome and filmstrip skip unrelated re-renders. */
function useReaderOverlayHandlers({
  data,
  cacheContext,
  incognito,
  onToggleIncognito,
  showStatus,
  setSettingsOpen,
  setChapterActionsOpen,
  setShortcutsOpen,
  copy,
}: {
  readonly data: ReaderPageData;
  readonly cacheContext: ReturnType<typeof useCoverCacheContext>;
  readonly incognito: boolean;
  readonly onToggleIncognito: (() => void) | undefined;
  readonly showStatus: (message: string, options?: ReaderStatusShowOptions) => void;
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  readonly setChapterActionsOpen: Dispatch<SetStateAction<boolean>>;
  readonly setShortcutsOpen: (open: boolean) => void;
  readonly copy: ReaderScreenLabels;
}) {
  const onOpenSettings = useCallback(() => setSettingsOpen(true), [setSettingsOpen]);
  const onCloseSettings = useCallback(() => setSettingsOpen(false), [setSettingsOpen]);
  const onOpenChapterActions = useCallback(
    () => setChapterActionsOpen(true),
    [setChapterActionsOpen],
  );
  // From the settings sheet the help opens after the sheet closes: the sheet
  // popup lives in the top layer, so a stacked dialog would paint under it.
  const onOpenShortcuts = useCallback(() => {
    setSettingsOpen(false);
    setShortcutsOpen(true);
  }, [setSettingsOpen, setShortcutsOpen]);
  const renderPagePreview = useCallback(
    (page: number) => (
      <PagePreview data={data} page={page} cacheReady={cacheContext !== null} labels={copy} />
    ),
    [cacheContext, copy, data],
  );
  const onToggleIncognitoWithStatus = useMemo(
    () => createIncognitoToggleHandler(incognito, onToggleIncognito, showStatus, copy),
    [copy, incognito, onToggleIncognito, showStatus],
  );
  return {
    onOpenSettings,
    onCloseSettings,
    onOpenChapterActions,
    onOpenShortcuts,
    renderPagePreview,
    onToggleIncognito: onToggleIncognitoWithStatus,
  };
}

/** Wraps the host's Incognito toggle with a quiet reader status announcement. */
function createIncognitoToggleHandler(
  incognito: boolean,
  onToggleIncognito: (() => void) | undefined,
  showStatus: (message: string, options?: ReaderStatusShowOptions) => void,
  copy: Pick<ReaderScreenLabels, 'incognitoEnabled' | 'incognitoDisabled'>,
): (() => void) | undefined {
  if (onToggleIncognito === undefined) return undefined;
  return () => {
    onToggleIncognito();
    showStatus(incognito ? copy.incognitoDisabled : copy.incognitoEnabled);
  };
}

/** Marks chapters read or unread and says how it went. */
function useReadStateActions({
  onMarkRead,
  onMarkPreviousRead,
  showStatus,
  cancelPendingCheckpoint,
  copy,
}: Pick<ReaderScreenProps, 'onMarkRead' | 'onMarkPreviousRead'> & {
  readonly showStatus: (message: string, options?: ReaderStatusShowOptions) => void;
  readonly cancelPendingCheckpoint: ReturnType<typeof useReaderProgress>['cancelPendingCheckpoint'];
  readonly copy: ReaderScreenLabels;
}) {
  const handleMarkRead = useCallback(
    (completed: boolean) =>
      runReaderAction(
        onMarkRead === undefined ? undefined : () => onMarkRead(completed),
        completed ? copy.markedRead : copy.markedUnread,
        copy.updateReadStateFailed,
        showStatus,
        cancelPendingCheckpoint,
      ),
    [
      copy.markedRead,
      copy.markedUnread,
      copy.updateReadStateFailed,
      onMarkRead,
      cancelPendingCheckpoint,
      showStatus,
    ],
  );
  const handleMarkPreviousRead = useCallback(
    () =>
      runReaderAction(
        onMarkPreviousRead,
        copy.previousMarkedRead,
        copy.updateReadStateFailed,
        showStatus,
        cancelPendingCheckpoint,
      ),
    [
      copy.previousMarkedRead,
      copy.updateReadStateFailed,
      onMarkPreviousRead,
      cancelPendingCheckpoint,
      showStatus,
    ],
  );

  return { handleMarkRead, handleMarkPreviousRead };
}

/** Reader feedback, cleared when another chapter opens. */
function useChapterStatus(chapterId: ReaderPageData['chapter']['id']) {
  const { status, show: showStatus, clear: clearStatus } = useReaderStatus();
  // Status belongs to the chapter that raised it: a new chapter starts clean.
  const chapterIdRef = useRef(chapterId);
  useLayoutEffect(() => {
    if (chapterIdRef.current === chapterId) return;
    chapterIdRef.current = chapterId;
    clearStatus();
  }, [chapterId, clearStatus]);
  return { status, showStatus };
}

/** The host's chapter picker: when it is open, and the button focus goes back to. */
function useChapterPicker(render: ReaderScreenProps['renderChapterPicker'], phoneLayout: boolean) {
  const [open, setOpen] = useStateReducer<boolean, boolean>((_current, next) => next, false);
  const [button, buttonRef] = useStateReducer<HTMLButtonElement | null, HTMLButtonElement | null>(
    (_current, next) => next,
    null,
  );
  const openPicker = useCallback(() => setOpen(true), [setOpen]);
  return {
    open,
    onOpen: render === undefined ? undefined : openPicker,
    buttonRef,
    element: render?.({
      open,
      onOpenChange: setOpen,
      phoneLayout,
      restoreFocus: () => button?.focus(),
    }),
  };
}

/** Pinned chrome (`always`, `hidden`) ignores a centre tap. */
function canToggleChrome(visibility: ReaderSettings['chromeVisibility']): boolean {
  return visibility !== 'always' && visibility !== 'hidden';
}

/** The tap hint over the stage, held back while a dialog is open. */
function useReaderTapHint({
  sessionInput,
  memory,
  reducedMotion,
  insets,
  chromeVisibility,
  blocked,
  aboveDeck,
  zoomState,
  labels,
}: {
  readonly sessionInput: ReaderSessionInput | null;
  readonly memory: TapZoneHintMemory | undefined;
  readonly reducedMotion: boolean;
  readonly insets: ReaderOverlayInsets;
  readonly chromeVisibility: ReaderSettings['chromeVisibility'];
  readonly blocked: boolean;
  readonly aboveDeck: boolean;
  readonly zoomState: ReaderState['zoom'];
  readonly labels: ReaderScreenLabels;
}) {
  const hint = useTapZoneHint({ sessionInput, memory, reducedMotion });
  return {
    /** Ends the hint; the caller still handles the tap, so the first one already turns a page. */
    onTap: () => {
      if (hint.phase === 'shown') hint.dismiss();
    },
    element:
      hint.phase === 'hidden' || blocked || sessionInput === null ? null : (
        <TapZoneHint
          key={tapZoneHintKey(sessionInput.settings)}
          input={sessionInput}
          insets={insets}
          zoom={zoomState}
          canToggleChrome={canToggleChrome(chromeVisibility)}
          aboveDeck={aboveDeck}
          leaving={hint.phase === 'leaving'}
          labels={labels}
          onShown={hint.markSeen}
          onTimeout={hint.dismiss}
          onGone={hint.remove}
        />
      ),
  };
}

/**
 * Tiny subscriber store so each filmstrip `PageThumbnail` subscribes only to its own boolean
 * cached membership (`has(pageIndex)`). Adding a cached page never invalidates `renderPageThumbnail`
 * or re-renders sibling `FilmFrame` buttons.
 */
class CachedPagesStore {
  private cached: ReadonlySet<number> = new Set();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  has(pageIndex: number): boolean {
    return this.cached.has(pageIndex);
  }

  update(next: ReadonlySet<number>): void {
    if (this.cached === next) return;
    this.cached = next;
    for (const listener of this.listeners) listener();
  }
}

/** Draws filmstrip pictures from the pages saved on this device with a stable renderer identity. */
function usePageThumbnails(data: ReaderPageData, activePageIndex: number, enabled: boolean) {
  const cacheContext = useCoverCacheContext();
  const cached = useCachedPageIndexes({ data, cacheContext, activePageIndex, enabled });
  const [store] = useStateReducer<CachedPagesStore, never>(
    (current) => current,
    () => new CachedPagesStore(),
  );

  useLayoutEffect(() => {
    store.update(cached);
  }, [cached, store]);

  const { providerId, mangaId, chapterId } = data;
  const pages = data.chapter.pages;
  return useCallback(
    (page: number) => {
      const target = pages[page - 1];
      if (target === undefined) return null;
      return (
        <PageThumbnail
          providerId={providerId}
          mangaId={mangaId}
          chapterId={chapterId}
          pageIndex={target.index}
          remoteUrl={target.image.url}
          store={store}
        />
      );
    },
    [chapterId, mangaId, pages, providerId, store],
  );
}

/** Budget clocks: a chapter opens once per chapter, a page turn once per
 * navigation, and both end on the frame after the page's image loads. */
function useReaderChapterTiming({
  data,
  readerState,
  diagnostics,
}: {
  readonly data: ReaderPageData;
  readonly readerState: ReaderState;
  readonly diagnostics: ReturnType<typeof useReaderDiagnostics>;
}) {
  const chapterOpenPendingRef = useRef(false);
  useLayoutEffect(() => {
    if (data.chapter.pageCount === 0) return;
    markReaderChapterOpen();
    chapterOpenPendingRef.current = true;
  }, [data.chapter.id, data.chapter.pageCount]);
  return useCallback(
    (metric: {
      readonly pageIndex: number;
      readonly status: 'loaded' | 'failed';
      readonly fromCache: boolean;
      readonly durationMs: number;
    }) => {
      diagnostics.recordPageLoad(metric);
      if (metric.status !== 'loaded') return;
      if (!readerState.visiblePageIndexes.includes(metric.pageIndex)) return;
      requestAnimationFrame(() => {
        if (chapterOpenPendingRef.current) {
          chapterOpenPendingRef.current = false;
          endReaderChapterOpen({ pageIndex: metric.pageIndex, fromCache: metric.fromCache });
        }
        endReaderPageTurn({ pageIndex: metric.pageIndex, fromCache: metric.fromCache });
      });
    },
    [diagnostics, readerState.visiblePageIndexes],
  );
}

/** The chrome's quick settings writes, with the strip-exit announcement. */
function useReaderSettingsChange({
  data,
  readerState,
  onChangeSettings,
  onResetTitleSettings,
  showStatus,
  pagedDirectionRtl,
  pagedDirectionLtr,
  layoutStartsPaged,
  resetTitleSettingsStatus,
}: {
  readonly data: ReaderPageData;
  readonly readerState: ReaderState;
  readonly onChangeSettings: ReaderSettingsChangeHandler | undefined;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly showStatus: (message: string, options?: ReaderStatusShowOptions) => void;
  readonly pagedDirectionRtl: string;
  readonly pagedDirectionLtr: string;
  readonly layoutStartsPaged: (direction: string) => string;
  readonly resetTitleSettingsStatus: string;
}) {
  // The paged direction shown before the strip, kept only for this session:
  // leaving the strip through a layout choice returns to it (#224).
  const lastPagedDirectionRef = useRef<'rtl' | 'ltr' | null>(null);
  const shownMode = readerState.settings.readingMode;
  const handleChangeSettings = useCallback<ReaderSettingsChangeHandler>(
    (patch, scope) => {
      if (!onChangeSettings) return;
      if (shownMode !== 'vertical') lastPagedDirectionRef.current = shownMode;
      // Editing defaults must not turn this title's current layout into
      // a global reading-direction choice.
      if (scope === 'global') {
        onChangeSettings(patch, scope);
        return;
      }
      // A concrete layout is the only change that leaves the strip; Auto keeps
      // it. Announce the transition instead of switching direction silently.
      const leavesStrip =
        shownMode === 'vertical' &&
        patch.pageLayout !== undefined &&
        patch.pageLayout !== 'auto' &&
        patch.readingMode === undefined;
      const next = withPagedDirectionOnLeavingStrip(patch, {
        shownMode,
        lastPagedDirection: lastPagedDirectionRef.current,
        globalSettings: data.globalSettings,
        settings: data.settings,
      });
      onChangeSettings(next, scope);
      if (leavesStrip && (next.readingMode === 'rtl' || next.readingMode === 'ltr')) {
        const direction = next.readingMode === 'rtl' ? pagedDirectionRtl : pagedDirectionLtr;
        showStatus(layoutStartsPaged(direction));
      }
    },
    [
      data.globalSettings,
      data.settings,
      layoutStartsPaged,
      onChangeSettings,
      pagedDirectionLtr,
      pagedDirectionRtl,
      showStatus,
      shownMode,
    ],
  );
  const handleResetTitleSettings = useCallback(() => {
    if (!onResetTitleSettings) return;
    onResetTitleSettings();
    showStatus(resetTitleSettingsStatus);
  }, [onResetTitleSettings, resetTitleSettingsStatus, showStatus]);
  const handleModeChange = useCallback(
    (mode: 'single' | 'double' | 'scroll' | 'webtoon') =>
      handleChangeSettings(readingModeChangePatch(mode), 'title'),
    [handleChangeSettings],
  );
  return { handleChangeSettings, handleResetTitleSettings, handleModeChange };
}

/** The visible pages and the paged fit input for the current viewport band. */
function resolveVisibleFit(
  data: ReaderPageData,
  readerState: ReaderState,
  viewport: ReaderViewport,
  chromeInsets: ReaderOverlayInsets,
) {
  const visiblePages = readerState.visiblePageIndexes
    .map((index) => data.chapter.pages[index])
    .filter((page) => page !== undefined);
  const fitInput = resolvePagedFitInput({
    viewport,
    fitMode: readerState.settings.fitMode,
    pageCount: visiblePages.length,
    naturalSize: resolveNaturalSize(data.chapter.pages[readerState.activePageIndex]),
    insets: chromeInsets,
  });
  return { visiblePages, fitInput };
}

function OfflineNote({ note }: { note: string | null }) {
  if (note === null) return null;
  return (
    <output
      data-testid="reader-offline-note"
      className="dark pointer-events-none fixed inset-x-0 bottom-3 z-50 mx-auto block w-fit"
    >
      <div className="relative isolate overflow-hidden rounded-full">
        <GlassSurface
          level="stage"
          tone="reader"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        />
        <span className="relative block px-3 py-1 text-xs text-white">{note}</span>
      </div>
    </output>
  );
}

/**
 * One filmstrip picture, from this device only: a page that is not saved yet keeps its numbered
 * frame, so opening the deck never downloads the chapter.
 */
const PageThumbnail = memo(function PageThumbnail({
  providerId,
  mangaId,
  chapterId,
  pageIndex,
  remoteUrl,
  store,
}: {
  readonly providerId: ReaderPageData['providerId'];
  readonly mangaId: ReaderPageData['mangaId'];
  readonly chapterId: ReaderPageData['chapterId'];
  readonly pageIndex: number;
  readonly remoteUrl: string;
  readonly store: CachedPagesStore;
}) {
  const isCached = useSyncExternalStore(
    store.subscribe,
    () => store.has(pageIndex),
    () => false,
  );
  if (!isCached) return null;
  return (
    <CachedThumbnail
      providerId={providerId}
      mangaId={mangaId}
      chapterId={chapterId}
      pageIndex={pageIndex}
      remoteUrl={remoteUrl}
    />
  );
});

const CachedThumbnail = memo(function CachedThumbnail({
  providerId,
  mangaId,
  chapterId,
  pageIndex,
  remoteUrl,
}: {
  readonly providerId: ReaderPageData['providerId'];
  readonly mangaId: ReaderPageData['mangaId'];
  readonly chapterId: ReaderPageData['chapterId'];
  readonly pageIndex: number;
  readonly remoteUrl: string;
}) {
  const { src, failed } = usePageObjectUrl({
    context: useCoverCacheContext(),
    providerId,
    mangaId,
    chapterId,
    pageIndex,
    remoteUrl,
    retention: 'read',
    maxDisplayEdge: DISPLAY_DOWNSCALE_MIN_EDGE_PX,
    cachedOnly: true,
  });
  if (failed || src === undefined) return null;
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      className="size-full object-cover"
    />
  );
});

function PagePreview({
  data,
  page,
  cacheReady,
  labels,
}: {
  data: ReaderPageData;
  page: number;
  cacheReady: boolean;
  labels: ReaderScreenLabels;
}) {
  const target = data.chapter.pages[page - 1];
  if (!target || !cacheReady) return <div className="h-24 w-16 bg-glass-plate" aria-hidden />;
  return (
    <CachedPageImage
      providerId={data.providerId}
      mangaId={data.mangaId}
      chapterId={data.chapterId}
      pageIndex={target.index}
      remoteUrl={target.image.url}
      className="h-24 w-auto select-none"
      retention="read"
      // The scrubber preview shares the page's URL, so it uses the reader's cap.
      maxDisplayEdge={data.engineSettings.displayMaxEdgePx}
      labels={labels}
    />
  );
}

/**
 * A failed provider hydration: the local chapter title stays visible above the
 * retryable error.
 */
function ReaderHydrationErrorStage({
  title,
  seriesTitle,
  onClose,
  children,
  labels,
}: {
  readonly title: string;
  readonly seriesTitle: string | undefined;
  readonly onClose: (() => void) | undefined;
  readonly children: ReactNode;
  readonly labels: ReaderScreenLabels;
}) {
  return (
    <div className="flex h-full w-full flex-col bg-black" data-testid="reader-hydration-error">
      <ReaderPageColor color="#000000" />
      <ReaderStageHeader
        title={title}
        seriesTitle={seriesTitle}
        onClose={onClose}
        labels={labels}
      />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-12">
        {children}
      </div>
    </div>
  );
}

/**
 * A chapter-level failure on the stage (§7.6): the stage's own dark panel, never the app theme.
 * The warning glyph aligns with the first title line; Retry is the white stage primary.
 */
function ReaderChapterErrorAlert({
  title,
  message,
  retryLabel,
  onRetry,
}: {
  readonly title: string;
  readonly message: string;
  readonly retryLabel: string;
  readonly onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="dark flex w-full max-w-sm items-start gap-3 rounded-control border border-stage-foreground/10 bg-black px-5 py-4 text-start text-stage-foreground"
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-stage-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="type-stage-chrome-title text-stage-foreground">{title}</p>
        <p className="type-meta text-stage-muted-foreground">{message}</p>
        {onRetry === undefined ? null : (
          <div className="mt-3">
            <button type="button" className={READER_STAGE_FILLED_BUTTON_CLASS} onClick={onRetry}>
              {retryLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
