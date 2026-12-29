import { useId } from 'react';
import { cn } from '../lib/cn.js';
import { StateFrame } from './state-frame.js';
import { Skeleton } from './ui/skeleton.js';
import {
  BROWSE_GRID_CLASSES,
  BROWSE_ROW_GRID_CLASSES,
  BROWSE_SKELETON_GRID_CLASSES,
  RELATED_GRID_CLASSES,
  RELATED_SKELETON_GRID_CLASSES,
  coverGridRowCellClass,
} from './loading-grid.js';

type LoadingStateType = 'grid' | 'list' | 'detail' | 'sections';

export interface LoadingStateProps {
  type: LoadingStateType;
  count?: number;
  /**
   * `grid` only, with `count`: the columns of the grid that replaces the placeholder. `browse`
   * follows the browse cover role; `related` follows the related role; `row` is one
   * browse-role row (Discover).
   */
  columns?: 'browse' | 'related' | 'row';
  /** `sections` only: in two columns where the page has them (`PageColumns snug`). */
  paired?: boolean;
  /** `sections` only: placeholder rows under each heading. */
  rows?: number;
}

/**
 * Placeholder counts align to two rows at the widest supported browse-role column count.
 */
function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <div className="shrink-0">
        <Skeleton className="h-80 w-56 rounded-box texture-cover" />
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64 rounded-control" />
        <Skeleton className="h-4 w-48 rounded-control" />
        <Skeleton className="h-4 w-32 rounded-control" />
        <div className="mt-4 flex gap-2">
          <Skeleton className="h-10 w-24 rounded-btn" />
          <Skeleton className="h-10 w-24 rounded-btn" />
        </div>
        <Skeleton className="mt-4 h-24 w-full rounded-box" />
      </div>
    </div>
  );
}

/**
 * A cover-shaped cell: the card's own aspect ratio. Cover
 * placeholders carry the theme's cover texture (DESIGN.md §2.6) over the skeleton fill; the
 * geometry is the final card's.
 */
function GridCell({ className }: { className?: string }) {
  return (
    <div className={className}>
      <Skeleton className="aspect-2/3 w-full rounded-box texture-cover" />
    </div>
  );
}

function GridSkeleton({
  count,
  columns,
  baseId,
}: {
  count: number | undefined;
  columns: 'browse' | 'related' | 'row';
  baseId: string;
}) {
  const explicit = count !== undefined && count > 0;
  const cells = explicit ? count : 24;
  const role = columns === 'related' ? 'related' : 'browse';
  const gridClass = explicit
    ? columns === 'row'
      ? BROWSE_ROW_GRID_CLASSES
      : role === 'related'
        ? RELATED_GRID_CLASSES
        : BROWSE_GRID_CLASSES
    : role === 'related'
      ? RELATED_SKELETON_GRID_CLASSES
      : BROWSE_SKELETON_GRID_CLASSES;
  const cellClass = (): string | undefined =>
    columns === 'row' ? coverGridRowCellClass() : undefined;
  return (
    <div className="@container cover-grid-inset">
      <div className={gridClass}>
        {Array.from({ length: cells }).map((_, i) => {
          const className = cellClass();
          return (
            <GridCell key={`${baseId}-${i}`} {...(className === undefined ? {} : { className })} />
          );
        })}
      </div>
    </div>
  );
}

/**
 * Settings-style cards built from the real card chrome and the real line boxes: a heading line
 * and a description line (1lh of their type styles), then `rows` 44px control rows (a label over a
 * description, as the settings toggles are) and the card's bottom padding. A section whose rows
 * are taller or shorter still lines up to the pixel for the first rows.
 */
function SectionsSkeleton({
  count,
  rows,
  paired,
  baseId,
}: {
  count: number;
  rows: number;
  paired: boolean;
  baseId: string;
}) {
  return (
    <div className={cn(paired ? 'page-columns-snug' : 'flex flex-col', 'gap-8 tablet:gap-6')}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={`${baseId}-section-${i}`}
          data-section-skeleton=""
          className="flex w-full flex-col gap-2 surface-wide"
        >
          <div className="type-heading flex h-lh items-center">
            <Skeleton className="h-4 w-40 rounded-control" />
          </div>
          {Array.from({ length: rows }).map((_row, r) => (
            <div
              key={`${baseId}-section-${i}-row-${r}`}
              className="flex h-13 items-center justify-between gap-4"
            >
              <Skeleton className="h-4 w-36 rounded-control" />
              <Skeleton className="h-4 w-20 rounded-control" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function LoadingState({
  type,
  count,
  columns = 'browse',
  rows = 2,
  paired = false,
}: LoadingStateProps) {
  const itemCount = type === 'list' ? 8 : type === 'sections' ? 3 : 1;
  const actualCount = count !== undefined && count > 0 ? count : itemCount;
  const baseId = useId();
  return (
    <StateFrame padding="none" align="stretch" className="@container w-full">
      {type === 'grid' && <GridSkeleton count={count} columns={columns} baseId={baseId} />}
      {type === 'list' && (
        // The `DividedList` geometry (DESIGN.md §7.3): rows split by one hairline, no box per
        // row, flush first and last rows, so the skeleton lands on the final list's lines.
        <div className="flex flex-col divide-y divide-border">
          {Array.from({ length: actualCount }).map((_, i) => (
            <div key={`${baseId}-list-${i}`} className="flex gap-4 py-3 first:pt-0 last:pb-0">
              <Skeleton className="h-20 w-14 shrink-0 rounded-control texture-cover" />
              <div className="flex flex-col gap-2">
                <Skeleton className="h-5 w-48 rounded-control" />
                <Skeleton className="h-4 w-32 rounded-control" />
                <Skeleton className="h-3 w-24 rounded-control" />
              </div>
            </div>
          ))}
        </div>
      )}
      {type === 'sections' && (
        <SectionsSkeleton count={actualCount} rows={rows} paired={paired} baseId={baseId} />
      )}
      {type === 'detail' && <DetailSkeleton />}
    </StateFrame>
  );
}
