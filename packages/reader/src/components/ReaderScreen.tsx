import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { EmptyState, ErrorState, GlassSurface, useStateReducer } from '@app/design-system';
import { ReaderBackPill } from '../ui/reader-back-pill.js';
import { useReducedMotion } from '@app/design-system/motion';
import { defaultKeyboardShortcuts, type ReaderSettings } from '@app/shared';
import { useCoverCacheContext } from '@app/cache';
import { CachedPageImage } from '../ui/CachedPageImage.js';
import type { ReaderPageMeasurement } from '../core/measured-page-shape.js';
import {
  isPhoneViewportWidth,
  resolvePagedFitInput,
  resolveReaderChromeInsets,
} from '../core/page-fit.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { withPagedDirectionOnLeavingStrip } from '../core/reader-settings-change.js';
import { ReaderOverlays } from './ReaderOverlays.js';
import {
  ReaderPendingStage,
  ReaderStageHeader,
  type ReaderPendingSession,
} from './ReaderPendingStage.js';
import type { ReaderSettingsChangeHandler } from './reader-settings-sheet.js';
import { ReaderStage } from './ReaderStage.js';
import type { ReaderScrollViewHandle } from './ReaderScrollView.js';
import { useChapterPrefetch, useOfflinePagesNote } from './use-chapter-cache.js';
import { useDecodeAhead } from './use-decode-ahead.js';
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
import { useReaderViewport } from './use-reader-viewport.js';
import { useReaderZoom } from './use-reader-zoom.js';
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

const PAGED_DIRECTION_LABEL = {
  rtl: 'right to left',
  ltr: 'left to right',
} as const;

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

/** The bindings the reader honours: the saved set, or the direction-aware defaults. */
function resolveEffectiveShortcuts(
  settings: ReaderSettings,
  engine: ReaderState['settings'],
): ReaderSettings['keyboardShortcuts'] {
  return settings.keyboardShortcuts.length > 0
    ? settings.keyboardShortcuts
    : defaultKeyboardShortcuts(engine.readingMode, engine.navigationDirection);
}

/** One chapter action, one status line: persistence failures must never be silent. */
async function runReaderAction(
  action: (() => void | Promise<void>) | undefined,
  success: string,
  setStatus: (message: string) => void,
  onSuccess?: () => void,
): Promise<void> {
  if (action === undefined) return;
  try {
    await action();
    onSuccess?.();
    setStatus(success);
  } catch {
    setStatus('Could not update read state. Try again.');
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
}: {
  readonly gate: Exclude<ReaderGate, null>;
  readonly title: string;
  readonly seriesTitle: string | undefined;
  readonly onRetry: (() => void) | undefined;
  readonly onClose: (() => void) | undefined;
  readonly pendingSession: ReaderPendingSession | null;
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly reducedMotion: boolean;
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
        />
      );
    case 'error':
      return (
        <ErrorState
          title="Could not load chapter"
          message="Local chapter data failed to load. Try again in a moment."
          {...retryProps(onRetry)}
        />
      );
    case 'not-found':
      return (
        <EmptyState
          type="chapter-not-found"
          {...(onClose === undefined
            ? {}
            : { action: { label: 'Back to library', onClick: onClose } })}
        />
      );
    case 'hydration-error':
      return (
        <ReaderHydrationErrorStage title={title} seriesTitle={seriesTitle} onClose={onClose}>
          <ErrorState
            title="Could not load chapter"
            message="The chapter is saved locally, but its pages could not be fetched from the provider."
            {...retryProps(onRetry)}
          />
        </ReaderHydrationErrorStage>
      );
    case 'offline':
      return (
        <ErrorState
          title="You are offline"
          message="This chapter is not saved locally yet. Reconnect and retry."
          {...retryProps(onRetry)}
        />
      );
    case 'empty':
      return <EmptyState type="no-chapters" />;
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
  /** A page's natural size once its image decodes, from the paged layer or the strip. */
  onPageMeasured?: ((measurement: ReaderPageMeasurement) => void) | undefined;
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
  const [chapterEndOpen, setChapterEndOpen] = useState(false);
  // With the transition screen off, the chapter end is a no-op: the reader
  // stays on the last page and the chapter buttons and shortcuts still work.
  const showChapterTransition = data?.settings.showChapterTransition !== false;
  const handleChapterEnd = useCallback(() => {
    if (showChapterTransition) setChapterEndOpen(true);
  }, [showChapterTransition]);
  const reducedMotion = useReducedMotion();
  const { containerRef, surface, viewport } = useReaderViewport();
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
      ? { data, readerState, sessionInput }
      : null;
  if (gate !== null || session === null) {
    const shownGate = gate ?? 'loading';
    return (
      <>
        {/* The stages with a header row carry Close in it; the others float it below the title bar. */}
        {onClose && !GATES_WITH_HEADER.has(shownGate) ? (
          <div data-testid="reader-exit" className="below-title-bar fixed left-4 z-50 mt-3">
            <ReaderBackPill variant="round" onClick={onClose} />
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
      surface={surface}
      containerRef={containerRef}
      reducedMotion={reducedMotion}
      chapterEndOpen={chapterEndOpen}
      onChapterEndOpenChange={setChapterEndOpen}
      onChapterEnd={handleChapterEnd}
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
  readonly surface: HTMLDivElement | null;
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly reducedMotion: boolean;
  readonly chapterEndOpen: boolean;
  readonly onChapterEndOpenChange: (open: boolean) => void;
  /** Offers the chapter transition, which honours the transition setting. */
  readonly onChapterEnd: () => void;
};

function ReaderReadyView({
  data,
  readerState,
  sessionInput,
  setReaderState,
  navigate,
  viewport,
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
  onPageMeasured,
}: ReaderReadyProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chapterActionsOpen, setChapterActionsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useStateReducer<boolean, boolean>(
    (_current, next) => next,
    false,
  );
  const [status, setStatus] = useState<string | null>(null);
  const modalOpen = settingsOpen || chapterEndOpen || chapterActionsOpen || shortcutsOpen;
  // From the settings sheet the help opens after the sheet closes: the sheet
  // popup lives in the top layer, so a stacked dialog would paint under it.
  const handleOpenShortcuts = useCallback(() => {
    setSettingsOpen(false);
    setShortcutsOpen(true);
  }, [setSettingsOpen, setShortcutsOpen]);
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
  );
  useScreenWakeLock(data.settings.keepScreenOn);
  const { toggleFullscreen } = useReaderFullscreen({
    openOnEnter: data.settings.fullscreenOnOpen,
    reducedMotion,
  });
  const offlineNote = useOfflinePagesNote(data, cacheContext, isOffline);

  const handlePageMetric = useReaderChapterTiming({ data, readerState, diagnostics });

  // Zoom lives in a ref between gestures: pointer frames write the layer style
  // directly and only the gesture's final value becomes React state.
  const zoom = useReaderZoom({ readerState, setReaderState });
  // The chrome band follows the viewport class (phone bottom rows vs the `md`
  // top bars); it is the same whether the chrome shows, so a toggle never
  // resizes the page under the finger.
  const chromeInsets = resolveReaderChromeInsets(viewport.width);
  const { handleZoomPointerDown, handleZoomPointerMove, handleZoomPointerUp, handlePointerUp } =
    useReaderGestures({
      sessionInput,
      readerState,
      surface,
      overlayInsets: chromeInsets,
      navigate,
      onToggleChrome,
      zoom,
    });
  useReaderWheelZoom({ sessionInput, surface, zoom });
  const setPageTransitionLayer = useCallback((node: HTMLDivElement | null) => {
    pageTransitionLayerRef.current = node;
  }, []);
  useReaderKeyboard({
    sessionInput,
    navigate,
    reducedMotion,
    scrollHandle: scrollHandleRef,
    verticalTarget: verticalTargetRef,
    verticalTargetPending: verticalTargetPendingRef,
    disabled: modalOpen,
    onClose,
    onToggleChrome,
    onToggleFullscreen: toggleFullscreen,
    onPreviousChapter,
    onNextChapter,
    onShowShortcuts: handleOpenShortcuts,
  });
  useReaderPageTransition({
    pageLayer: pageTransitionLayerRef,
    activePageIndex: readerState.activePageIndex,
    mode: data.engineSettings.pageTransition ?? 'none',
    rtl: readerState.settings.readingMode === 'rtl',
    reducedMotion,
  });

  const settings = data.settings;
  const effectiveShortcuts = resolveEffectiveShortcuts(settings, readerState.settings);
  const isScrollMode = readerState.mode === 'scroll';
  const chromeMode = resolveChromeMode(readerState);
  const { handleChangeSettings, handleResetTitleSettings, handleModeChange } =
    useReaderSettingsChange({
      data,
      readerState,
      onChangeSettings,
      onResetTitleSettings,
      setStatus,
    });
  const handleMarkRead = useCallback(
    (completed: boolean) =>
      runReaderAction(
        onMarkRead === undefined ? undefined : () => onMarkRead(completed),
        completed ? 'Chapter marked read' : 'Chapter marked unread',
        setStatus,
        progress.cancelPendingCheckpoint,
      ),
    [onMarkRead, progress.cancelPendingCheckpoint],
  );
  const handleMarkPreviousRead = useCallback(
    () =>
      runReaderAction(
        onMarkPreviousRead,
        'Previous chapters marked read',
        setStatus,
        progress.cancelPendingCheckpoint,
      ),
    [onMarkPreviousRead, progress.cancelPendingCheckpoint],
  );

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
        containerRef={containerRef}
        scrollHandleRef={scrollHandleRef}
        verticalTargetRef={verticalTargetRef}
        verticalTargetPendingRef={verticalTargetPendingRef}
        setReaderState={setReaderState}
        navigate={navigate}
        onClose={onClose}
        onToggleChrome={onToggleChrome}
        onScrollChapterEnd={modalOpen ? undefined : onChapterEnd}
        onPointerUp={handlePointerUp}
        onZoomPointerDown={handleZoomPointerDown}
        onZoomPointerMove={handleZoomPointerMove}
        onZoomPointerUp={handleZoomPointerUp}
        setPagedLayer={zoom.setZoomLayer}
        setPageTransitionLayer={setPageTransitionLayer}
        onPageMetric={handlePageMetric}
        onPageMeasured={onPageMeasured}
      />

      <OfflineNote note={offlineNote} />

      <ReaderOverlays
        chapterTitle={data.chapter.title}
        seriesTitle={data.seriesTitle}
        sourceName={data.sourceName}
        currentPage={readerState.activePageIndex + 1}
        totalPages={data.chapter.pageCount}
        visible={resolveChromeVisible(settings, chromeVisible)}
        phoneLayout={isPhoneViewportWidth(viewport.width)}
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
        onPageChange={(page) =>
          isScrollMode
            ? scrollHandleRef.current?.scrollToPage(page - 1)
            : navigate({ type: 'goToPage', pageIndex: page - 1 })
        }
        renderPagePreview={(page) => (
          <PagePreview data={data} page={page} cacheReady={cacheContext !== null} />
        )}
        onModeChange={handleModeChange}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenChapterActions={() => setChapterActionsOpen(true)}
        onToggleFullscreen={toggleFullscreen}
        shortcuts={effectiveShortcuts}
        onCloseSettings={() => setSettingsOpen(false)}
        onShortcutsOpenChange={setShortcutsOpen}
        onOpenShortcuts={handleOpenShortcuts}
        onChangeSettings={onChangeSettings === undefined ? undefined : handleChangeSettings}
        onResetTitleSettings={
          onResetTitleSettings === undefined ? undefined : handleResetTitleSettings
        }
        onClearDiagnostics={diagnostics.clear}
        onChapterEndOpenChange={onChapterEndOpenChange}
        onChapterActionsOpenChange={setChapterActionsOpen}
        onNextChapter={onNextChapter}
        onPreviousChapter={onPreviousChapter}
        onMarkRead={onMarkRead === undefined ? undefined : handleMarkRead}
        onMarkPreviousRead={onMarkPreviousRead === undefined ? undefined : handleMarkPreviousRead}
      />
    </>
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
  setStatus,
}: {
  readonly data: ReaderPageData;
  readonly readerState: ReaderState;
  readonly onChangeSettings: ReaderSettingsChangeHandler | undefined;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly setStatus: (message: string) => void;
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
        setStatus(
          `Page layout starts paged reading, ${PAGED_DIRECTION_LABEL[next.readingMode]}. Strip is still available in Reading mode.`,
        );
      }
    },
    [data.globalSettings, data.settings, onChangeSettings, setStatus, shownMode],
  );
  const handleResetTitleSettings = useCallback(() => {
    if (!onResetTitleSettings) return;
    onResetTitleSettings();
    setStatus('This title now uses your default settings.');
  }, [onResetTitleSettings, setStatus]);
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

function PagePreview({
  data,
  page,
  cacheReady,
}: {
  data: ReaderPageData;
  page: number;
  cacheReady: boolean;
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
}: {
  readonly title: string;
  readonly seriesTitle: string | undefined;
  readonly onClose: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex h-full w-full flex-col bg-black" data-testid="reader-hydration-error">
      <ReaderStageHeader title={title} seriesTitle={seriesTitle} onClose={onClose} />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-12">
        {children}
      </div>
    </div>
  );
}
