import { getMangaCoverUrl, type MangaIdentity } from '@app/shared';
import { Badge, cn } from '@app/design-system';

export interface MangaCardProps {
  manga: MangaIdentity;
  onClick?: () => void;
  variant?: 'grid' | 'list' | 'compact';
  coverSlot?: React.ReactNode;
  /** Unread chapter count shown as a badge; omitted or zero renders nothing. */
  unreadCount?: number;
  /**
   * Provider display name for the card's source line. Resolved by the caller:
   * the design system cannot reach the extension registry, so a raw provider id
   * is never printed here.
   */
  sourceLabel?: string;
}

interface CoverProps {
  manga: MangaIdentity;
  variant: 'grid' | 'list' | 'compact';
  coverSlot?: React.ReactNode;
}

function CardCover({ manga, variant, coverSlot }: CoverProps) {
  const isGrid = variant === 'grid';
  const isCompact = variant === 'compact';

  // `??` semantics: a null coverSlot falls through to the built-in cover.
  if (coverSlot !== undefined && coverSlot !== null) return <>{coverSlot}</>;

  const coverImageUrl = getMangaCoverUrl(manga);
  if (coverImageUrl) {
    return (
      <div
        className={cn(
          'overflow-hidden rounded-control bg-muted',
          isGrid ? 'min-h-0 w-full flex-1' : 'h-20 w-14 shrink-0',
          isCompact && 'h-16 w-12',
        )}
      >
        <img
          src={coverImageUrl}
          alt={manga.canonicalTitle}
          className="h-full w-full object-cover"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      </div>
    );
  }

  if (isGrid) {
    return <div className="min-h-0 w-full flex-1 rounded-control bg-muted" aria-hidden />;
  }

  return null;
}

interface MetaProps {
  manga: MangaIdentity;
  variant: 'grid' | 'list' | 'compact';
  sourceLabel?: string | undefined;
  unreadCount?: number | undefined;
}

function CardMeta({ manga, variant, sourceLabel, unreadCount }: MetaProps) {
  const isGrid = variant === 'grid';
  const isCompact = variant === 'compact';

  return (
    <div
      // DESIGN.md §3.5: text over cover art needs a protected ground. The card's own `--card`
      // token keeps the plate correct in light, dark and AMOLED instead of a fixed scrim.
      data-card-plate={isGrid ? '' : undefined}
      className={cn(
        'flex flex-col justify-between',
        isGrid
          ? 'absolute bottom-0 left-0 right-0 z-10 rounded-b-box bg-gradient-to-t from-card via-card to-transparent px-3 pb-3 pt-8'
          : 'min-w-0 flex-1 gap-2 py-1',
        isCompact && 'gap-1 py-0.5',
      )}
    >
      <div className="min-w-0">
        <h3
          className={cn(
            'break-words text-card-foreground',
            isGrid ? 'type-label line-clamp-2' : 'type-heading line-clamp-2',
            isCompact && 'type-label line-clamp-1',
          )}
        >
          {manga.canonicalTitle}
        </h3>

        {sourceLabel !== undefined && !isCompact ? (
          <p className="type-meta mt-1 truncate text-muted-foreground">{sourceLabel}</p>
        ) : null}
      </div>

      {/* Off the cover, the stamps read in the row's own flow instead of sitting on its title. */}
      {isGrid ? null : <CardStamps manga={manga} variant={variant} unreadCount={unreadCount} />}

      {manga.tags.length > 0 && !isCompact && (
        <div className="mt-2 flex flex-wrap gap-1">
          {manga.tags.slice(0, 3).map((tag) => (
            <Badge key={tag.label} variant="outline" className="type-micro px-1.5 py-0">
              {tag.label}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

function contentRatingLabel(rating: NonNullable<MangaIdentity['contentRating']>): string {
  // The stored rating is a lowercase enum value; the badge reads as a sentence
  // label ("Suggestive", "Mature"), not as raw data.
  return rating.charAt(0).toUpperCase() + rating.slice(1);
}

/**
 * The unread count and the content rating. On a grid cover they share one row across the top,
 * wrapping the rating under the count on a narrow tile instead of stamping over it; on list and
 * compact rows they sit in the text column. Both say what they mean in words, not by colour.
 */
function CardStamps({ manga, variant, unreadCount }: MetaProps) {
  const { contentRating } = manga;
  const hasRating = contentRating !== 'safe' && contentRating !== 'unknown';
  const hasUnread = unreadCount !== undefined && unreadCount > 0;
  if (!hasRating && !hasUnread) return null;
  const isCompact = variant === 'compact';

  return (
    <div
      className={cn(
        'flex flex-wrap items-start gap-1',
        // The row spans the tile's top; it must never take a tap meant for the selection
        // checkbox the library lays over the same corner.
        variant === 'grid' && 'pointer-events-none absolute inset-x-2 top-2 z-20',
      )}
    >
      {hasUnread ? <Badge size={isCompact ? 'meta' : 'default'}>{unreadCount} unread</Badge> : null}
      {hasRating ? (
        <Badge
          variant="destructive"
          size={isCompact ? 'meta' : 'default'}
          className={variant === 'grid' ? 'ms-auto' : undefined}
        >
          {contentRatingLabel(contentRating)}
        </Badge>
      ) : null}
    </div>
  );
}

export function MangaCard({
  manga,
  onClick,
  variant = 'grid',
  coverSlot,
  unreadCount,
  sourceLabel,
}: MangaCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group relative w-full cursor-pointer overflow-hidden rounded-box border border-border bg-card transition-colors',
        // Hover changes colour and elevation only. A transform would move the card and re-raster
        // its cover at fractional pixels, and focus never animates (DESIGN.md §5.3).
        'hover:border-ring/40 hover:shadow-md',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        {
          // The 2px matte (border 1 + matte 2 + cover radius 7 = the card's 10) keeps the cover
          // off the border: a rounded clip that touches a border at a fractional device pixel
          // (Windows 125/150%) paints the art into the border ring. The title plate buries the
          // cover's bottom edge, so no edge of the art sits on the card's bottom border.
          'relative flex flex-col aspect-3/4 p-0.5': variant === 'grid',
          // Rows read from the cover outward, so their text starts at the leading edge.
          'flex items-start gap-4 p-3 text-start': variant === 'list',
          'flex flex-row items-center gap-3 p-2 text-start': variant === 'compact',
        },
      )}
    >
      <CardCover manga={manga} variant={variant} coverSlot={coverSlot} />

      <CardMeta
        manga={manga}
        variant={variant}
        sourceLabel={sourceLabel}
        unreadCount={unreadCount}
      />

      {variant === 'grid' ? (
        <CardStamps manga={manga} variant={variant} unreadCount={unreadCount} />
      ) : null}
    </button>
  );
}
