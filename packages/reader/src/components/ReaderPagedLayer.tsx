/* oxlint-disable shadcn/no-inline-styles -- the zoom transform and fitted page box are per-frame numeric values; they cannot be expressed as static classes. */
import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CoverCacheContextValue } from '@app/cache';
import { CachedPageImage } from '../ui/CachedPageImage.js';
import type { CachedPageImageLabels } from '../ui/page-image-labels.js';
import { PanelSketch, useStateReducer } from '@app/design-system';
import { resolvePageFit, type PageFitInput } from '../core/page-fit.js';
import type { ReaderPageMeasurement } from '../core/measured-page-shape.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { isWidePage } from '../core/spreads.js';
import type { ReaderOverlayInsets, ReaderPage, ReaderState } from '../core/types.js';
import { pageSketchSeed, READER_PAGE_PLATE_CLASS } from './page-placeholder.js';

const OBJECT_FIT_CLASS = {
  contain: 'object-contain',
  cover: 'object-cover',
  none: 'object-none',
} as const;

export interface ReaderPagedLayerProps {
  readonly readerState: ReaderState;
  readonly visiblePages: readonly ReaderPage[];
  readonly data: ReaderPageData;
  readonly fitInput: PageFitInput;
  /** Bands the page is centred and scrolled between; absent centres it on the whole stage. */
  readonly reservedInsets?: ReaderOverlayInsets | undefined;
  readonly cacheContext: CoverCacheContextValue | null;
  readonly imageSmoothing: boolean;
  readonly setPagedLayer: (node: HTMLDivElement | null) => void;
  readonly setPageTransitionLayer: (node: HTMLDivElement | null) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onSkip: () => void;
  readonly onBack: (() => void) | undefined;
  readonly onPageMetric: (metric: {
    pageIndex: number;
    status: 'loaded' | 'failed';
    fromCache: boolean;
    durationMs: number;
  }) => void;
  readonly onPageMeasured?: ((measurement: ReaderPageMeasurement) => void) | undefined;
  /** Caller-supplied copy for the page images' failure states. */
  readonly labels?: Partial<CachedPageImageLabels> | undefined;
}

/** The paged reading layer: fixed-fit boxes inside the pan/zoom transform. */
export function ReaderPagedLayer({
  readerState,
  visiblePages,
  data,
  fitInput,
  reservedInsets,
  cacheContext,
  imageSmoothing,
  setPagedLayer,
  setPageTransitionLayer,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onSkip,
  onBack,
  onPageMetric,
  onPageMeasured,
  labels,
}: ReaderPagedLayerProps) {
  // A wide page alone in a double layout fills the spread as its two halves.
  const splitWide =
    readerState.layout !== 'single' &&
    readerState.settings.widePageMode === 'split' &&
    visiblePages.length === 1 &&
    visiblePages[0] !== undefined &&
    isWidePage(visiblePages[0]);
  return (
    <div
      ref={setPagedLayer}
      className="reader-page-scroll absolute inset-0 flex overflow-auto"
      data-testid="reader-zoom-layer"
      data-page-transition={data.engineSettings.pageTransition ?? 'none'}
      style={{
        transform: `translate(${readerState.zoom.translateX}px, ${readerState.zoom.translateY}px) scale(${readerState.zoom.scale})`,
        transformOrigin: 'top left',
        touchAction: readerState.zoom.scale > 1 ? 'none' : 'pan-x pan-y',
        paddingTop: reservedInsets?.top,
        paddingBottom: reservedInsets?.bottom,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/*
        GSAP animates this inner layer only. The zoom transform above is React's
        inline style; letting a transition tween share that element would make
        its revert restore a stale transform after a zoom or mode change.
      */}
      <div
        ref={setPageTransitionLayer}
        data-testid="reader-page-transition-layer"
        className="flex w-max shrink-0"
      >
        {visiblePages.map((page) => (
          <ReaderPageBox
            key={page.id}
            page={page}
            data={data}
            fitInput={fitInput}
            cacheContext={cacheContext}
            imageSmoothing={imageSmoothing}
            split={splitWide}
            onPageMetric={onPageMetric}
            onPageMeasured={onPageMeasured}
            onSkip={onSkip}
            onBack={onBack}
            labels={labels}
          />
        ))}
      </div>
    </div>
  );
}

function resolveNaturalSize(
  page: ReaderPage | undefined,
): { readonly width: number; readonly height: number } | undefined {
  const width = page?.image.width ?? page?.width;
  const height = page?.image.height ?? page?.height;
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return undefined;
  return { width, height };
}

/**
 * One fitted page box. Until its image arrives the box is the page plate with
 * the page sketched in ink over it (without a cache context there is nothing
 * to read from yet, so it stays that way); the sketch dissolves into the image
 * in the same box. Split, the
 * page renders as two half boxes; a failed load falls back to one box so its
 * retry controls stay whole.
 */
function ReaderPageBox({
  page,
  data,
  fitInput,
  cacheContext,
  imageSmoothing,
  split,
  onPageMetric,
  onPageMeasured,
  onSkip,
  onBack,
  labels,
}: {
  readonly page: ReaderPage;
  readonly data: ReaderPageData;
  readonly fitInput: PageFitInput;
  readonly cacheContext: CoverCacheContextValue | null;
  readonly imageSmoothing: boolean;
  readonly split: boolean;
  readonly onPageMetric: ReaderPagedLayerProps['onPageMetric'];
  readonly onPageMeasured: ReaderPagedLayerProps['onPageMeasured'];
  readonly onSkip: () => void;
  readonly onBack: (() => void) | undefined;
  readonly labels: Partial<CachedPageImageLabels> | undefined;
}) {
  const [natural, setNatural] = useState<{ width: number; height: number } | undefined>(undefined);
  const [failed, setFailed] = useStateReducer<boolean, boolean>((_current, next) => next, false);
  const fit = resolvePageFit({ ...fitInput, naturalSize: resolveNaturalSize(page) ?? natural });
  const sketch = (revealed: boolean) => (
    <PanelSketch
      seed={pageSketchSeed(data.chapterId, page.index)}
      width={fit.box.width}
      height={fit.box.height}
      revealed={revealed}
    />
  );
  if (cacheContext === null) {
    return (
      <div
        data-testid="reader-page-box"
        data-fit-mode={fitInput.fitMode}
        data-object-fit={fit.objectFit}
        style={{ width: `${fit.box.width}px`, height: `${fit.box.height}px`, flex: '0 0 auto' }}
        className={READER_PAGE_PLATE_CLASS}
        aria-hidden
      >
        {sketch(false)}
      </div>
    );
  }

  const image = (owner: boolean) => (
    <CachedPageImage
      providerId={data.providerId}
      mangaId={data.mangaId}
      chapterId={data.chapterId}
      pageIndex={page.index}
      remoteUrl={page.image.url}
      className={`h-full w-full select-none ${OBJECT_FIT_CLASS[fit.objectFit]}`}
      placeholderClassName={READER_PAGE_PLATE_CLASS}
      renderPlaceholder={sketch}
      retention="read"
      imageRendering={imageSmoothing ? 'auto' : 'pixelated'}
      maxDisplayEdge={data.engineSettings.displayMaxEdgePx}
      onLoad={
        owner
          ? (size) => {
              setNatural(size);
              onPageMeasured?.({ pageIndex: page.index, ...size });
            }
          : undefined
      }
      onMetric={(metric) => {
        // The owning half defines the page's state, so a successful retry
        // restores the split; a failing half falls back to one whole box.
        if (owner) {
          setFailed(metric.status === 'failed');
          onPageMetric({ pageIndex: page.index, ...metric });
        } else if (metric.status === 'failed') {
          setFailed(true);
        }
      }}
      onSkip={onSkip}
      onBack={onBack}
      labels={labels}
    />
  );

  if (split) {
    const half = fit.box.width / 2;
    // On failure the left box widens to the whole page in place: its image and
    // Retry state stay mounted, and a successful retry narrows it back and
    // brings the right half back. The right half repeats the image, so only the
    // left one is announced and measured.
    return (
      <>
        <div
          key="left"
          data-testid="reader-page-box"
          {...(failed ? {} : { 'data-split': 'left' })}
          data-fit-mode={fitInput.fitMode}
          data-object-fit={fit.objectFit}
          style={{
            width: `${failed ? fit.box.width : half}px`,
            height: `${fit.box.height}px`,
            flex: '0 0 auto',
            overflow: 'hidden',
          }}
        >
          <div
            data-testid="reader-page-half-image"
            className="relative"
            style={{
              width: `${fit.box.width}px`,
              height: `${fit.box.height}px`,
            }}
          >
            {image(true)}
          </div>
        </div>
        {failed ? null : (
          <div
            key="right"
            data-testid="reader-page-box"
            data-split="right"
            data-fit-mode={fitInput.fitMode}
            data-object-fit={fit.objectFit}
            aria-hidden
            style={{
              width: `${half}px`,
              height: `${fit.box.height}px`,
              flex: '0 0 auto',
              overflow: 'hidden',
            }}
          >
            <div
              data-testid="reader-page-half-image"
              className="relative"
              style={{
                width: `${fit.box.width}px`,
                height: `${fit.box.height}px`,
                transform: `translateX(${-half}px)`,
              }}
            >
              {image(false)}
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div
      data-testid="reader-page-box"
      data-fit-mode={fitInput.fitMode}
      data-object-fit={fit.objectFit}
      className="relative"
      style={{
        width: `${fit.box.width}px`,
        height: `${fit.box.height}px`,
        flex: '0 0 auto',
        overflow: 'hidden',
      }}
    >
      {image(true)}
    </div>
  );
}
