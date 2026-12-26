import { Card, CardContent, cn, Skeleton, WALL_GRID_CLASSES } from '@app/design-system';
import { LIST_GRID_CLASSES } from '../library-layout-metrics.js';
import { MangaCardSkeleton } from '@/components/manga/manga-card.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { LibraryLayoutMode } from '@app/shared';

/** Two full rows at the widest column count; a narrower page hides the rest. */
const WALL_CELLS = Array.from({ length: 28 }, (_, index) => index);

/** Continue reading beside New chapters from 920px of page; alone, either keeps a row's width. */
export const LIBRARY_TOP =
  'flex flex-col gap-6 @min-[920px]:grid @min-[920px]:grid-cols-12 @min-[920px]:gap-x-10 @min-[920px]:*:col-span-7 @min-[920px]:*:first:col-span-5 @min-[920px]:*:only:col-span-full @min-[920px]:*:only:max-w-4xl';

/**
 * The first shelf's heading line and its card, in their own boxes and without a name: which shelf comes first
 * is not known until the database answers, so nothing here claims one.
 */
function FirstShelfSkeleton() {
  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <div aria-hidden className="flex items-center type-shelf">
        {'\u00a0'}
        <Skeleton className="h-4 w-40" />
      </div>
      <Card quiet>
        <div className="flex items-center gap-3.5 p-3.5 @min-[920px]:gap-5">
          <div className="continue-cover shrink-0">
            <Skeleton className="aspect-2/3 w-full" />
          </div>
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

/** The rows beside the first shelf. A narrow page has them under it, where it claims no second shelf. */
function NextShelfSkeleton() {
  return (
    <div className="hidden min-w-0 flex-col gap-3 @min-[920px]:flex">
      <div aria-hidden className="flex items-center type-shelf">
        {'\u00a0'}
        <Skeleton className="h-4 w-32" />
      </div>
      <div className="grid grid-cols-1 gap-x-10 @min-[1400px]:grid-cols-2">
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div
            key={row}
            className={cn(
              'items-center gap-3 border-b border-border px-1 py-2',
              row < 3 ? 'flex' : 'hidden @min-[1400px]:flex',
            )}
          >
            <div className="row-cover shrink-0">
              <Skeleton className="aspect-2/3 w-full" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-1/4" />
            </div>
          </div>
        ))}
      </div>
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
      <div aria-hidden="true" className="@container cover-grid-inset">
        <div className={WALL_GRID_CLASSES}>
          {WALL_CELLS.map((cell) => (
            <div
              key={cell}
              className={cn(
                cell >= 16 && 'hidden',
                cell >= 16 && (cell < 20 ? '@min-[1400px]:block' : '@min-[2000px]:block'),
              )}
            >
              <MangaCardSkeleton />
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (layout === 'list') {
    return (
      <div className="@container">
        <div className={LIST_GRID_CLASSES}>
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <RowSkeleton key={row} layout="list" />
          ))}
        </div>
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
      <div className="@container">
        <div className={LIBRARY_TOP}>
          <FirstShelfSkeleton />
          <NextShelfSkeleton />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div aria-hidden className="flex items-center type-shelf">
          {'\u00a0'}
          <Skeleton className="h-4 w-24" />
        </div>
        <div data-library-loading-titles="">
          <TitlesSkeleton layout={layout} />
        </div>
      </div>
    </div>
  );
}
