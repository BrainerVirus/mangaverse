import { useCallback, useEffect, useReducer, useRef } from 'react';
import {
  getDefaultProviderId,
  hasCachedCoverMemoryUrl,
  isImageFormatFailureCode,
  useCoverCacheContext,
  useCoverObjectUrl,
} from '@app/cache';
import { Alert, AlertDescription, cn, StateFrame } from '@app/design-system';
import { getMangaCoverUrl, type MangaId, type MangaIdentity, type ProviderId } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import { readerFormatFailureText } from '@/features/reader/reader-labels';
import { CoverInitial } from './CoverInitial.js';

export interface CachedCoverImageProps {
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly remoteUrl: string;
  /** The title: the cover's name, and the letter that stands in for a failed cover. */
  readonly alt: string;
  /** The title is written beside the cover, so the art does not say it again. */
  readonly decorative?: boolean;
  readonly className?: string;
  /** The URL is a user custom cover: main stores it without the provider allowlist. */
  readonly userProvided?: boolean;
  /**
   * How an unsupported or refused cover image format renders: `'alert'` (default) shows
   * the typed format notice; `'initial'` keeps the calm cover-initial placeholder so a
   * failed detail hero cover never shows a red alert box behind the title.
   */
  readonly formatFailureFallback?: 'alert' | 'initial';
}

/** Cards this close to the viewport start fetching; further ones wait. */
const COVER_VIEWPORT_ROOT_MARGIN = '200px';

/**
 * Gates the cover byte fetch on viewport visibility. `loading="lazy"` only
 * defers painting, so without this a cold Discover rail fetches every offscreen
 * cover on mount. Without IntersectionObserver (SSR/jsdom) the card stays eager.
 */
function useCoverInViewport(eager: boolean): {
  readonly containerRef: (node: HTMLElement | null) => void;
  readonly visible: boolean;
} {
  const [visible, reveal] = useReducer(
    (_current: boolean, intersecting: boolean) => intersecting,
    eager || typeof IntersectionObserver === 'undefined',
  );
  const effectiveVisible = visible || eager;
  const nodeRef = useRef<HTMLElement | null>(null);
  const containerRef = useCallback((node: HTMLElement | null) => {
    nodeRef.current = node;
  }, []);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: an IntersectionObserver gates the cover byte fetch until the card is near the viewport
  useEffect(() => {
    if (effectiveVisible) return;
    const node = nodeRef.current;
    if (node === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        reveal(true);
      },
      { rootMargin: COVER_VIEWPORT_ROOT_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [effectiveVisible]);

  return { containerRef, visible: effectiveVisible };
}

type CoverFailure = ReturnType<typeof useCoverObjectUrl>['failure'];

/** The failure, when the bytes came but their format is one the app refuses. */
function formatFailureOf(failure: CoverFailure): CoverFailure {
  return failure !== undefined && isImageFormatFailureCode(failure.code) ? failure : undefined;
}

/** Cover bytes the app refuses to show, with the reason in words. */
function CoverFormatFailure({
  containerRef,
  name,
  failure,
  className,
}: {
  readonly containerRef: (node: HTMLElement | null) => void;
  readonly name: string;
  readonly failure: { readonly code: string; readonly message: string };
  readonly className: string | undefined;
}) {
  const { i18n } = useLingui();
  const message = readerFormatFailureText(failure.code, failure.message, i18n);
  return (
    <figure
      ref={containerRef}
      className={cn('flex items-center justify-center overflow-hidden', className)}
      aria-label={name === '' ? message : `${name}: ${message}`}
      data-cover-failure={failure.code}
    >
      <StateFrame padding="none" align="center">
        <Alert variant="destructive" density="compact">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      </StateFrame>
    </figure>
  );
}

type CoverRenderMode =
  | { readonly kind: 'initial'; readonly recoveredSrc?: string }
  | { readonly kind: 'format-failure'; readonly failure: NonNullable<CoverFailure> }
  | { readonly kind: 'placeholder' }
  | { readonly kind: 'image'; readonly src: string };

function resolveCoverRenderMode(input: {
  readonly cacheReady: boolean;
  readonly failed: boolean;
  readonly recovered: boolean;
  readonly src: string | undefined;
  readonly formatFailure: CoverFailure | undefined;
}): CoverRenderMode {
  const showInitial = input.failed && input.formatFailure === undefined;
  if (input.cacheReady && showInitial) {
    return { kind: 'initial' };
  }
  if (input.cacheReady && input.recovered && input.src !== undefined) {
    return { kind: 'initial', recoveredSrc: input.src };
  }
  if (!input.cacheReady || input.failed || input.src === undefined) {
    return input.formatFailure !== undefined
      ? { kind: 'format-failure', failure: input.formatFailure }
      : { kind: 'placeholder' };
  }
  return { kind: 'image', src: input.src };
}

export function CachedCoverImage({
  providerId,
  mangaId,
  remoteUrl,
  alt,
  decorative = false,
  className,
  userProvided = false,
  formatFailureFallback = 'alert',
}: CachedCoverImageProps) {
  const name = decorative ? '' : alt;
  const cacheContext = useCoverCacheContext();
  const hotInMemory =
    cacheContext !== null &&
    hasCachedCoverMemoryUrl(cacheContext.adapter, providerId, mangaId, remoteUrl);
  const { containerRef, visible } = useCoverInViewport(hotInMemory);
  const { src, arrived, recovered, failed, failure, cacheReady } = useCoverObjectUrl({
    providerId,
    mangaId,
    remoteUrl,
    userProvided,
    enabled: visible,
  });
  const formatFailure = formatFailureFallback === 'initial' ? undefined : formatFailureOf(failure);
  // The placeholder is static: a pulse cut off mid-cycle when the cover resolves reads as an
  // opacity dip, and it would keep looping under reduced motion. An arriving image fades in over
  // the slot's own muted ground, so placeholder -> image never shows a bare frame. An unsupported
  // or mislabeled cover bytes refusal is surfaced as the typed format state instead. Any other
  // failure shows the title's initial, and a cover that comes back fades in over that same card.
  const mode = resolveCoverRenderMode({ cacheReady, failed, recovered, src, formatFailure });
  if (mode.kind === 'initial') {
    return (
      <CoverInitial
        title={alt}
        labelled={mode.recoveredSrc === undefined && !decorative}
        className={className}
      >
        {mode.recoveredSrc === undefined ? null : (
          <img
            src={mode.recoveredSrc}
            alt={name}
            className="cover-recovered motion-safe:image-arrive"
            decoding="async"
            data-cover-url={remoteUrl}
          />
        )}
      </CoverInitial>
    );
  }
  if (mode.kind === 'format-failure') {
    return (
      <CoverFormatFailure
        containerRef={containerRef}
        name={name}
        failure={mode.failure}
        className={className}
      />
    );
  }
  if (mode.kind === 'placeholder') {
    return <div ref={containerRef} className={cn('bg-muted', className)} aria-hidden />;
  }

  return (
    <img
      ref={containerRef}
      src={mode.src}
      alt={name}
      className={cn('bg-muted', arrived && 'motion-safe:image-arrive', className)}
      loading="lazy"
      decoding="async"
      data-cover-url={remoteUrl}
    />
  );
}

export interface CachedMangaCardCoverProps {
  readonly manga: MangaIdentity;
  readonly className?: string;
}

/** A title's cover for places that write the title beside it: cards, peek, quick look. */
export function CachedMangaCardCover({ manga, className }: CachedMangaCardCoverProps) {
  const coverImageUrl = getMangaCoverUrl(manga);
  if (coverImageUrl === undefined) {
    return <div className={cn('bg-muted', className)} aria-hidden />;
  }
  const userProvided =
    manga.userOverrides?.coverImageUrl !== undefined &&
    manga.userOverrides.coverImageUrl === coverImageUrl;

  return (
    <CachedCoverImage
      providerId={getDefaultProviderId(manga)}
      mangaId={manga.id}
      remoteUrl={coverImageUrl}
      alt={manga.canonicalTitle}
      decorative
      {...(className !== undefined ? { className } : {})}
      {...(userProvided ? { userProvided: true } : {})}
    />
  );
}
