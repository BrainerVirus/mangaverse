import { MangaCard, type MangaCardProps } from './manga-card.js';
import { cn } from '@app/design-system';

import { CachedMangaCardCover } from './CachedCoverImage.js';
import { useCoverCacheContext } from '@app/cache';
import { getMangaCoverUrl } from '@app/shared';

export function CachedMangaCard(props: MangaCardProps) {
  const context = useCoverCacheContext();
  const { manga, variant = 'grid' } = props;
  const fillsCard = variant !== 'list' && variant !== 'compact';
  const isCompact = variant === 'compact';
  const hasCover = getMangaCoverUrl(manga) !== undefined;

  const coverSlot = (
    <div
      data-cached-cover
      className={cn(
        'overflow-hidden bg-muted',
        fillsCard ? 'h-full min-h-0 w-full' : 'h-20 w-14 shrink-0 rounded-control',
        // Only these two write the title over the art; elsewhere the letter sits in the middle.
        (variant === 'grid' || variant === 'rail') && 'cover-initial-rise-60',
        isCompact && 'h-16 w-12',
      )}
    >
      {context !== null ? (
        <CachedMangaCardCover manga={manga} className="h-full w-full object-cover" />
      ) : (
        // Static, like the cached cover's own placeholder: the slot never pulses.
        <div data-cover-placeholder className="texture-cover h-full w-full bg-muted" aria-hidden />
      )}
    </div>
  );

  const peekArt =
    context === null ? undefined : (
      <div className="contents cover-initial-rise-40">
        <CachedMangaCardCover manga={manga} className="size-full object-cover" />
      </div>
    );

  return <MangaCard {...props} {...(hasCover ? { coverSlot, peekArt } : {})} />;
}
