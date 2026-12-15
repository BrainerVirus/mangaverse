import type { ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle, Button, cn, StateFrame } from '@app/design-system';
import type { ChapterId, MangaId, ProviderId } from '@app/shared';

import {
  isImageFormatFailureCode,
  useCoverCacheContext,
  usePageObjectUrl,
  type CachedPageImageMetric,
  type ImageCacheFailure,
} from '@app/cache';

export interface CachedPageImageProps {
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly chapterId: ChapterId | string;
  readonly pageIndex: number;
  readonly remoteUrl: string;
  readonly alt?: string;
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

function FailedPage({
  pageIndex,
  className,
  failure,
  retry,
  onSkip,
  onBack,
}: {
  readonly pageIndex: number;
  readonly className: string | undefined;
  readonly failure: ImageCacheFailure | undefined;
  readonly retry: () => void;
  readonly onSkip: (() => void) | undefined;
  readonly onBack: (() => void) | undefined;
}) {
  if (failure !== undefined && isImageFormatFailureCode(failure.code)) {
    return (
      <div
        className={cn(
          'flex min-h-40 flex-col items-center justify-center gap-3 bg-background p-4 text-foreground',
          className,
        )}
        role="alert"
        data-page-failure={failure.code}
        onPointerUp={(event) => event.stopPropagation()}
      >
        <StateFrame padding="none" align="center">
          <Alert variant="destructive" density="compact">
            <AlertTitle>This page can’t be displayed</AlertTitle>
            <AlertDescription>{failure.message}</AlertDescription>
          </Alert>
        </StateFrame>
        <div className="flex flex-wrap gap-2">
          {onSkip ? (
            <Button variant="outline" onClick={onSkip}>
              Skip page
            </Button>
          ) : null}
          {onBack ? (
            <Button variant="outline" onClick={onBack}>
              Back
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        'flex min-h-40 flex-col items-center justify-center gap-3 bg-background p-4 text-foreground',
        className,
      )}
      role="alert"
      onPointerUp={(event) => event.stopPropagation()}
    >
      <p>Could not load page {pageIndex + 1}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={retry}>Retry</Button>
        {onSkip ? (
          <Button variant="outline" onClick={onSkip}>
            Skip page
          </Button>
        ) : null}
        {onBack ? (
          <Button variant="outline" onClick={onBack}>
            Back
          </Button>
        ) : null}
      </div>
    </div>
  );
}
