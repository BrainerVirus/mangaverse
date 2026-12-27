/* oxlint-disable shadcn/no-inline-styles -- the tap-zone debug overlay draws measured pixel rectangles, which cannot be static classes. */
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import type { CoverCacheContextValue } from '@app/cache';
import type { ReaderPageMeasurement } from '../core/measured-page-shape.js';
import { ReaderPageColor } from './ReaderPageColor.js';
import type { PageFitInput } from '../core/page-fit.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { readerStageTone } from '../stage-tone.js';
import { calculateTapZones } from '../core/tap-zones.js';
import type {
  ReaderNavigationAction,
  ReaderOverlayInsets,
  ReaderPage,
  ReaderSessionInput,
  ReaderState,
} from '../core/types.js';
import { ReaderPagedLayer } from './ReaderPagedLayer.js';
import type { CachedPageImageLabels } from '../ui/page-image-labels.js';
import type { ReaderScrollViewHandle } from './ReaderScrollView.js';
import { ReaderScrollLayer } from './ReaderScrollLayer.js';

export interface ReaderStageProps {
  readonly data: ReaderPageData;
  readonly readerState: ReaderState;
  readonly sessionInput: ReaderSessionInput | null;
  readonly cacheContext: CoverCacheContextValue | null;
  readonly reducedMotion: boolean;
  readonly fitInput: PageFitInput;
  readonly visiblePages: readonly ReaderPage[];
  readonly overlayInsets: ReaderOverlayInsets;
  /** The phone deck never hides: the paged view is laid out above it. */
  readonly deckPinned: boolean;
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly scrollHandleRef: RefObject<ReaderScrollViewHandle | null>;
  readonly verticalTargetRef: RefObject<number>;
  readonly verticalTargetPendingRef: RefObject<boolean>;
  readonly setReaderState: (updater: (previous: ReaderState | null) => ReaderState | null) => void;
  readonly navigate: (action: ReaderNavigationAction) => void;
  readonly onClose: (() => void) | undefined;
  readonly onToggleChrome: () => void;
  /** Called when the strip scrolls past its end threshold; absent while a dialog is open. */
  readonly onScrollChapterEnd?: (() => void) | undefined;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** Fired on direct user wheel or touch-scroll interaction on the reading surface. */
  readonly onUserScroll?: (() => void) | undefined;
  readonly onZoomPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onZoomPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onZoomPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly setPagedLayer: (node: HTMLDivElement | null) => void;
  readonly setPageTransitionLayer: (node: HTMLDivElement | null) => void;
  readonly onPageMetric: (metric: {
    pageIndex: number;
    status: 'loaded' | 'failed';
    fromCache: boolean;
    durationMs: number;
  }) => void;
  readonly onPageMeasured?: ((measurement: ReaderPageMeasurement) => void) | undefined;
  /** The tap hint, drawn in the surface's own coordinates: the ones taps are hit tested in. */
  readonly tapHint?: ReactNode;
  /** Caller-supplied copy for the page images' failure states. */
  readonly labels?: Partial<CachedPageImageLabels> | undefined;
}

/** The reading surface and its page layers. Chrome and sheets are siblings. */
export function ReaderStage({
  data,
  readerState,
  sessionInput,
  cacheContext,
  reducedMotion,
  fitInput,
  visiblePages,
  overlayInsets,
  deckPinned,
  containerRef,
  scrollHandleRef,
  verticalTargetRef,
  verticalTargetPendingRef,
  setReaderState,
  navigate,
  onClose,
  onScrollChapterEnd,
  onPointerUp,
  onUserScroll,
  onZoomPointerDown,
  onZoomPointerMove,
  onZoomPointerUp,
  setPagedLayer,
  setPageTransitionLayer,
  onPageMetric,
  onPageMeasured,
  tapHint,
  labels,
}: ReaderStageProps) {
  const isScrollMode = readerState.mode === 'scroll';

  return (
    <div
      ref={containerRef}
      className="reader-stage-background relative h-full w-full overflow-hidden"
      style={{ '--reader-stage-color': data.settings.backgroundColor } as CSSProperties}
      // Ink drawn on the stage itself (the page sketch) follows the stage colour.
      data-stage-tone={readerStageTone(data.settings.backgroundColor)}
      onPointerUp={onPointerUp}
      onWheel={onUserScroll}
      onTouchMove={onUserScroll}
      data-testid="reader-surface"
    >
      <ReaderPageColor color={data.settings.backgroundColor} />
      {isScrollMode ? (
        <ReaderScrollLayer
          data={data}
          readerState={readerState}
          cacheContext={cacheContext}
          reducedMotion={reducedMotion}
          onActivePageChange={(index) => {
            if (!verticalTargetPendingRef.current || index === verticalTargetRef.current) {
              verticalTargetRef.current = index;
              verticalTargetPendingRef.current = false;
            }
            setReaderState((previous) =>
              previous === null
                ? previous
                : { ...previous, activePageIndex: index, visiblePageIndexes: [index] },
            );
          }}
          onHandle={(handle) => {
            scrollHandleRef.current = handle;
          }}
          onBack={onClose}
          onChapterEnd={onScrollChapterEnd}
          onPageMetric={onPageMetric}
          onPageMeasured={onPageMeasured}
          labels={labels}
        />
      ) : (
        <ReaderPagedLayer
          readerState={readerState}
          visiblePages={visiblePages}
          data={data}
          fitInput={fitInput}
          reservedInsets={deckPinned ? overlayInsets : undefined}
          cacheContext={cacheContext}
          imageSmoothing={data.engineSettings.imageSmoothing !== false}
          setPagedLayer={setPagedLayer}
          setPageTransitionLayer={setPageTransitionLayer}
          onPointerDown={onZoomPointerDown}
          onPointerMove={onZoomPointerMove}
          onPointerUp={onZoomPointerUp}
          onSkip={() => navigate({ type: 'nextPage' })}
          onBack={onClose}
          onPageMetric={onPageMetric}
          onPageMeasured={onPageMeasured}
          labels={labels}
        />
      )}

      {data.engineSettings.tapZoneDebugOverlay && sessionInput ? (
        <TapZoneDebugOverlay input={sessionInput} zoom={readerState.zoom} insets={overlayInsets} />
      ) : null}
      {tapHint}
    </div>
  );
}

function TapZoneDebugOverlay({
  input,
  zoom,
  insets,
}: {
  input: ReaderSessionInput;
  zoom: ReaderState['zoom'];
  insets: ReaderOverlayInsets;
}) {
  const zones = calculateTapZones(input, insets, zoom);

  return (
    <div className="pointer-events-none absolute inset-0 z-40" aria-hidden="true">
      {zones.map((zone) => (
        <div
          key={zone.id}
          className="absolute border border-dashed border-primary/70 bg-primary/10"
          style={{ left: zone.x, top: zone.y, width: zone.width, height: zone.height }}
        />
      ))}
    </div>
  );
}
