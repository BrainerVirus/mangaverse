import { getDefaultProviderId, useCoverObjectUrl } from '@app/cache';
import { cn } from '@app/design-system';
import { getMangaCoverUrl, type MangaId, type MangaIdentity, type ProviderId } from '@app/shared';

export interface CachedCoverImageProps {
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly remoteUrl: string;
  readonly alt: string;
  readonly className?: string;
  /** The URL is a user custom cover: main stores it without the provider allowlist. */
  readonly userProvided?: boolean;
}

export function CachedCoverImage({
  providerId,
  mangaId,
  remoteUrl,
  alt,
  className,
  userProvided = false,
}: CachedCoverImageProps) {
  const { src, failed, cacheReady } = useCoverObjectUrl({
    providerId,
    mangaId,
    remoteUrl,
    userProvided,
  });
  if (!cacheReady || failed || src === undefined) {
    return (
      <div
        className={cn(
          'bg-muted',
          !cacheReady || failed ? 'animate-none' : 'animate-pulse',
          className,
        )}
        aria-hidden
      />
    );
  }

  return (
    <img src={src} alt={alt} className={className} loading="lazy" data-cover-url={remoteUrl} />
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
