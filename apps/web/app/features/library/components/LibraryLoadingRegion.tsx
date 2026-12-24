import { Card, CardContent, Skeleton, WALL_GRID_CLASSES } from '@app/design-system';
import { MangaCardSkeleton } from '@/components/manga/manga-card.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { LibraryLayoutMode } from '@app/shared';

/** Two full rows at the widest column count. */
const WALL_CELLS = Array.from({ length: 16 }, (_, index) => index);

/**
 * The first shelf's heading line and its card, in their own boxes and without a name: which shelf comes first
 * is not known until the database answers, so nothing here claims one.
 */
function FirstShelfSkeleton() {
  return (
    <div className="flex w-full max-w-4xl flex-col gap-3">
      <div aria-hidden className="flex items-center type-heading">
        {'\u00a0'}
        <Skeleton className="h-4 w-40" />
      </div>
      <Card>
        <div className="flex items-center gap-3.5 p-3.5">
          <Skeleton className="aspect-2/3 w-23 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <Skeleton className="h-5 w-40 max-w-full" />
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-11 w-full tablet:w-44" />
          </div>
        </div>
      </Card>
    </div>
  );
}

/** A "list" or "compact" row: the card's box plus the status line the library puts under it. */
function RowSkeleton({ layout }: { readonly layout: 'list' | 'compact' }) {
  const compact = layout === 'compact';
  return (
    <div>
      <Card>
        <CardContent className={compact ? 'flex gap-3 p-2' : 'flex gap-4 p-3'}>
          {compact ? (
            <Skeleton className="h-16 w-12 shrink-0" />
          ) : (
            <Skeleton className="h-20 w-14 shrink-0" />
          )}
          <div className="flex flex-1 flex-col justify-center gap-2 py-1">
            <Skeleton className="h-4 w-48 max-w-full" />
            {compact ? null : <Skeleton className="h-3 w-24" />}
          </div>
        </CardContent>
      </Card>
      <div className="mt-1 px-1">
        <Skeleton className="h-4 w-16" />
      </div>
    </div>
  );
}

function TitlesSkeleton({ layout }: { readonly layout: LibraryLayoutMode }) {
  if (layout === 'grid') {
    return (
      <div aria-hidden="true" className={WALL_GRID_CLASSES}>
        {WALL_CELLS.map((cell) => (
          <MangaCardSkeleton key={cell} />
        ))}
      </div>
    );
  }
  if (layout === 'list') {
    return (
      <div className="flex flex-col gap-3">
        {[0, 1, 2, 3].map((row) => (
          <RowSkeleton key={row} layout="list" />
        ))}
      </div>
    );
  }
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-2 @min-[640px]:grid-cols-2 @min-[1024px]:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <RowSkeleton key={row} layout="compact" />
        ))}
      </div>
    </div>
  );
}

export interface LibraryLoadingRegionProps {
  readonly layout: LibraryLayoutMode;
}

/**
 * Everything under the title while the library's rows load, in the order and at the sizes the
 * loaded page uses. The grid placeholder follows the loaded grid's columns and card ratio.
 */
export function LibraryLoadingRegion(props: LibraryLoadingRegionProps) {
  return (
    <LocaleScope>
      <LibraryLoadingRegionContent {...props} />
    </LocaleScope>
  );
}

function LibraryLoadingRegionContent({ layout }: LibraryLoadingRegionProps) {
  return (
    <div aria-busy="true" data-library-loading className="flex flex-col gap-6">
      <FirstShelfSkeleton />
      <TitlesSkeleton layout={layout} />
    </div>
  );
}
