import { useCallback, useEffect, useReducer, useRef } from 'react';
import { getDefaultProviderId, isImageFormatFailureCode, useCoverObjectUrl } from '@app/cache';
import { Alert, AlertDescription, cn, StateFrame } from '@app/design-system';
import { getMangaCoverUrl, type MangaId, type MangaIdentity, type ProviderId } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import { readerFormatFailureText } from '@/features/reader/reader-labels';
import { CoverInitial } from './CoverInitial.js';

export interface CachedCoverImageProps {
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly remoteUrl: string;
  readonly alt: string;
  readonly className?: string;
  /** The URL is a user custom cover: main stores it without the provider allowlist. */
  readonly userProvided?: boolean;
}

/** Cards this close to the viewport start fetching; further ones wait. */
const COVER_VIEWPORT_ROOT_MARGIN = '200px';

/**
 * Gates the cover byte fetch on viewport visibility. `loading="lazy"` only
 * defers painting, so without this a cold Discover rail fetches every offscreen
 * cover on mount. Without IntersectionObserver (SSR/jsdom) the card stays eager.
 */
function useCoverInViewport(): {
  readonly containerRef: (node: HTMLElement | null) => void;
  readonly visible: boolean;
} {
  const [visible, reveal] = useReducer(
    (_current: boolean, intersecting: boolean) => intersecting,
    typeof IntersectionObserver === 'undefined',
  );
  const nodeRef = useRef<HTMLElement | null>(null);
  const containerRef = useCallback((node: HTMLElement | null) => {
    nodeRef.current = node;
  }, []);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: an IntersectionObserver gates the cover byte fetch until the card is near the viewport
  useEffect(() => {
    if (visible) return;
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
  }, [visible]);

  return { containerRef, visible };
}

export function CachedCoverImage({
  providerId,
  mangaId,
  remoteUrl,
  alt,
  className,
  userProvided = false,
}: CachedCoverImageProps) {
  const { i18n } = useLingui();
  const { containerRef, visible } = useCoverInViewport();
  const { src, arrived, recovered, failed, failure, cacheReady } = useCoverObjectUrl({
    providerId,
    mangaId,
    remoteUrl,
    userProvided,
    enabled: visible,
  });
  const formatFailure =
    failure !== undefined && isImageFormatFailureCode(failure.code) ? failure : undefined;
  const formatMessage =
    formatFailure === undefined
      ? ''
      : readerFormatFailureText(formatFailure.code, formatFailure.message, i18n);
  // The placeholder is static: a pulse cut off mid-cycle when the cover resolves reads as an
  // opacity dip, and it would keep looping under reduced motion. An arriving image fades in over
  // the slot's own muted ground, so placeholder -> image never shows a bare frame. An unsupported
  // or mislabeled cover bytes refusal is surfaced as the typed format state instead. Any other
  // failure shows the title's initial, and a cover that comes back fades in over that same card.
  const showInitial = failed && formatFailure === undefined;
  if (cacheReady && (showInitial || (recovered && src !== undefined))) {
    return (
      <CoverInitial title={alt} labelled={showInitial} className={className}>
        {showInitial ? null : (
          <img
            src={src}
            alt={alt}
            className="cover-recovered motion-safe:image-arrive"
            decoding="async"
            data-cover-url={remoteUrl}
          />
        )}
      </CoverInitial>
    );
  }
  if (!cacheReady || failed || src === undefined) {
    if (formatFailure !== undefined) {
      return (
        <figure
          ref={containerRef}
          className={cn('flex items-center justify-center overflow-hidden', className)}
          aria-label={`${alt}: ${formatMessage}`}
          data-cover-failure={formatFailure.code}
        >
          <StateFrame padding="none" align="center">
            <Alert variant="destructive" density="compact">
              <AlertDescription>{formatMessage}</AlertDescription>
            </Alert>
          </StateFrame>
        </figure>
      );
    }
    return <div ref={containerRef} className={cn('bg-muted', className)} aria-hidden />;
  }

  return (
    <img
      ref={containerRef}
      src={src}
      alt={alt}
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
      {...(className !== undefined ? { className } : {})}
      {...(userProvided ? { userProvided: true } : {})}
    />
  );
}
