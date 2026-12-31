import type { ReactNode } from 'react';
import { withLabelDefaults } from './label-defaults.js';
import { TriangleAlert } from '@app/design-system/icons';
import { cn, PanelSketch } from '@app/design-system';
import type { ChapterId, MangaId, ProviderId } from '@app/shared';

import {
  isImageFormatFailureCode,
  useCoverCacheContext,
  usePageObjectUrl,
  type CachedPageImageMetric,
  type ImageCacheFailure,
} from '@app/cache';

import {
  DEFAULT_CACHED_PAGE_IMAGE_LABELS,
  type CachedPageImageLabels,
} from './page-image-labels.js';
import {
  READER_STAGE_BUTTON_CLASS,
  READER_STAGE_FILLED_BUTTON_CLASS,
  READER_STAGE_OUTLINE_BUTTON_CLASS,
} from './stage-button.js';

export interface CachedPageImageProps {
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly chapterId: ChapterId | string;
  readonly pageIndex: number;
  readonly remoteUrl: string;
  readonly alt?: string;
  /** Caller-supplied failure copy; each key falls back to the English default. */
  readonly labels?: Partial<CachedPageImageLabels> | undefined;
  readonly className?: string;
  /**
   * The look of the box while the page has no image yet, and any motion it
   * carries: the caller knows the surface and the reduced-motion preference.
   * A still muted fill when absent.
   */
  readonly placeholderClassName?: string;
  /**
   * Drawn over the page until it arrives and while it settles in: `ready` turns true the moment
   * the image has a source, so the overlay can dissolve into it. It keeps its place across that
   * change (no remount) and is dropped if the page fails, so the Retry controls stay clear. The
   * caller's parent must be positioned.
   */
  readonly renderPlaceholder?: ((ready: boolean) => ReactNode) | undefined;
  readonly retention?: 'read' | 'normal';
  readonly imageRendering?: 'auto' | 'pixelated';
  /**
   * Display downscale: a page whose long edge exceeds this many pixels is shown
   * from a smaller copy, saving memory. The stored page is unchanged.
   */
  readonly maxDisplayEdge?: number | undefined;
  readonly onSkip?: (() => void) | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly onLoad?: ((size: { width: number; height: number }) => void) | undefined;
  /** Low-frequency load telemetry for the reader diagnostics panel. */
  readonly onMetric?: ((metric: CachedPageImageMetric) => void) | undefined;
}

export function CachedPageImage({
  providerId,
  mangaId,
  chapterId,
  pageIndex,
  remoteUrl,
  alt = '',
  labels,
  className,
  placeholderClassName = 'bg-muted/80',
  renderPlaceholder,
  retention = 'read',
  imageRendering,
  maxDisplayEdge,
  onSkip,
  onBack,
  onLoad,
  onMetric,
}: CachedPageImageProps) {
  const context = useCoverCacheContext();
  const { src, failed, failure, retry, reportLoaded, reportFailed } = usePageObjectUrl({
    context,
    providerId,
    mangaId,
    chapterId,
    pageIndex,
    remoteUrl,
    retention,
    maxDisplayEdge,
    ...(onMetric !== undefined ? { onMetric } : {}),
  });

  if (failed) {
    return (
      <FailedPage
        pageIndex={pageIndex}
        className={className}
        failure={failure}
        retry={retry}
        onSkip={onSkip}
        onBack={onBack}
        labels={labels}
      />
    );
  }

  const ready = context !== null && src !== undefined;
  // The same position in both branches, so the overlay survives the placeholder becoming the image.
  const overlay = renderPlaceholder?.(ready) ?? null;
  if (!ready) {
    return (
      <>
        <div
          className={cn(placeholderClassName, className)}
          aria-hidden={alt === ''}
          role={alt === '' ? undefined : 'img'}
          aria-label={alt === '' ? undefined : alt}
        />
        {overlay}
      </>
    );
  }

  return (
    <>
      <img
        src={src}
        alt={alt}
        // oxlint-disable-next-line shadcn/no-unknown-classes -- image-pixelated is declared with @utility in design-system globals.css; package lint misses @utility classes.
        className={cn(className, imageRendering === 'pixelated' && 'image-pixelated')}
        draggable={false}
        onError={reportFailed}
        onLoad={(event) => {
          onLoad?.({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          });
          reportLoaded();
        }}
      />
      {overlay}
    </>
  );
}

/**
 * A page that did not load (§7.6): the stage's own dark panel in the page's place, never the app
 * theme. A torn-panel halftone sketch (the same page sketch the loading placeholder draws) with a
 * warning glyph, the 15/600 title, the one-line reason, then Retry (white fill), Skip page
 * (outlined) and Back (text), each a 44px target with 8px gaps.
 */
function FailedPage({
  pageIndex,
  className,
  failure,
  retry,
  onSkip,
  onBack,
  labels,
}: {
  readonly pageIndex: number;
  readonly className: string | undefined;
  readonly failure: ImageCacheFailure | undefined;
  readonly retry: () => void;
  readonly onSkip: (() => void) | undefined;
  readonly onBack: (() => void) | undefined;
  readonly labels: Partial<CachedPageImageLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_CACHED_PAGE_IMAGE_LABELS, labels);
  const format = failure !== undefined && isImageFormatFailureCode(failure.code);
  const title = format ? copy.cannotDisplay : copy.loadFailed(pageIndex + 1);
  return (
    <div
      className={cn(
        'dark flex min-h-40 items-center justify-center p-4 text-stage-foreground',
        className,
      )}
      role="alert"
      {...(format ? { 'data-page-failure': failure.code } : {})}
      data-reader-page-failure=""
      onPointerUp={(event) => event.stopPropagation()}
    >
      <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-control border border-stage-foreground/10 bg-black px-5 py-6 text-center">
        <span
          aria-hidden="true"
          data-testid="reader-failed-page-art"
          className="relative block h-20 w-14 overflow-hidden rounded-control border border-stage-foreground/15 bg-stage-foreground/5"
        >
          <PanelSketch seed={`failed-page:${pageIndex}`} width={56} height={80} animate={false} />
          <span className="absolute inset-0 grid place-items-center bg-black/55">
            <TriangleAlert className="size-6 text-stage-foreground" aria-hidden="true" />
          </span>
        </span>
        <p className="type-stage-chrome-title text-stage-foreground">{title}</p>
        <p className="type-meta text-stage-muted-foreground">
          {format ? copy.formatFailure(failure.code) : copy.loadFailedReason}
        </p>
        <div className="flex w-full flex-wrap justify-center gap-2">
          {format ? null : (
            <button type="button" className={READER_STAGE_FILLED_BUTTON_CLASS} onClick={retry}>
              {copy.retry}
            </button>
          )}
          {onSkip ? (
            <button type="button" className={READER_STAGE_OUTLINE_BUTTON_CLASS} onClick={onSkip}>
              {copy.skipPage}
            </button>
          ) : null}
          {onBack ? (
            <button type="button" className={READER_STAGE_BUTTON_CLASS} onClick={onBack}>
              {copy.back}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
