import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import { EmptyNote, ErrorState, LoadingState, RELATED_GRID_CLASSES } from '@app/design-system';
import type { MangaId, MangaIdentity } from '@app/shared';

export interface MangaRelatedTitlesProps {
  readonly heading: string;
  readonly items?: readonly MangaIdentity[];
  readonly isLoading?: boolean;
  readonly error?: string;
  onRetry?: () => void;
  onOpenManga: (mangaId: MangaId) => void;
}

export function MangaRelatedTitles({
  heading,
  items,
  isLoading = false,
  error,
  onRetry,
  onOpenManga,
}: MangaRelatedTitlesProps) {
  return (
    <section aria-label={heading} className="flex flex-col gap-4">
      <h2 className="type-heading">{heading}</h2>

      {isLoading ? (
        <LoadingState type="grid" count={4} columns="related" />
      ) : error !== undefined ? (
        <ErrorState
          title={`Could not load ${heading.toLowerCase()}`}
          message={error}
          {...(onRetry !== undefined ? { onRetry } : {})}
        />
      ) : items === undefined ? null : items.length === 0 ? (
        <EmptyNote>No {heading.toLowerCase()} from this provider.</EmptyNote>
      ) : (
        <div className="@container w-full">
          <div className={RELATED_GRID_CLASSES}>
            {items.map((manga) => (
              <CachedMangaCard
                key={manga.id}
                manga={manga}
                variant="rail"
                showOverflow={false}
                onClick={() => onOpenManga(manga.id)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
