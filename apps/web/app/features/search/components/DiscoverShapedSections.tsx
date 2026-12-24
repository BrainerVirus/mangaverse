import type { ReactNode } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import type { MessageDescriptor } from '@lingui/core';
import { cn, Skeleton } from '@app/design-system';
import type { MangaId, MangaIdentity } from '@app/shared';
import { discoverShape, GENRES_ID, sectionSpace } from './discover-shapes.js';
import { ResultCard } from './ResultCard.js';

const NEWS_COUNT = 3;
const CHART_COUNT = 5;
const WALL_COUNT = 8;
const GENRE_COUNT = 6;

const NEWS_LIST = 'flex flex-col divide-y divide-border desktop:max-w-225';
/** Edge to edge: both take back the page's gutter, and the chart gives one to its content. */
const CHART_ROW =
  '-mx-4 -my-0.5 flex snap-x snap-proximity scroll-px-4 gap-1.5 overflow-x-auto overscroll-x-contain px-4 py-1 scrollbar-none tablet:-mx-6 desktop:-mx-12 desktop:scroll-px-12 desktop:px-12';
const WALL_GRID = '-mx-4 grid grid-cols-4 gap-1 tablet:-mx-6 tablet:grid-cols-8 desktop:-mx-12';
const GENRE_GRID = 'grid grid-cols-2 gap-2 tablet:grid-cols-3 desktop:grid-cols-6';

/** What the page calls its shaped sections: by what they are for, not by how a source sorts. */
const SHAPED_TITLES: Readonly<Record<string, MessageDescriptor>> = {
  latest: msg({ id: 'discover.phone.newChapters', message: 'New chapters' }),
  popular: msg({ id: 'discover.phone.mostRead', message: 'Most read' }),
  [GENRES_ID]: msg({ id: 'discover.phone.genres', message: 'Browse by genre' }),
  finished: msg({ id: 'discover.section.finished', message: 'Finished: read in one go' }),
};

/** The empty slots after a short answer, so the next section stays where its placeholder was. */
function emptySlots(shown: number, count: number, className: string, box: string): ReactNode {
  return Array.from({ length: Math.max(0, count - shown) }, (_, index) => (
    <li key={`empty-${index}`} aria-hidden="true" className={className}>
      <div className={box} />
    </li>
  ));
}

/**
 * A shaped section's heading. Only the news has a "See all" button; the other headings open their
 * full list themselves, on a target taller than the line of text.
 */
export function DiscoverShapedHeading({
  sectionId,
  onSeeAll,
  action,
}: {
  readonly sectionId: string;
  readonly onSeeAll?: (() => void) | undefined;
  readonly action?: ReactNode;
}) {
  const { i18n } = useLingui();
  const descriptor = SHAPED_TITLES[sectionId];
  const title = descriptor === undefined ? '' : i18n._(descriptor);
  const news = discoverShape(sectionId) === 'news';
  return (
    <div className={cn('flex items-center justify-between gap-2', news && 'min-h-11')}>
      <h2 id={`discover-section-${sectionId}`} className="type-shelf min-w-0 wrap-anywhere">
        {news || onSeeAll === undefined ? (
          title
        ) : (
          <button
            type="button"
            data-testid={`discover-section-${sectionId}-see-all`}
            className="relative min-h-0 cursor-pointer rounded-control text-start after:absolute after:-inset-x-1 after:-inset-y-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            onClick={onSeeAll}
          >
            {title}
          </button>
        )}
      </h2>
      {action}
    </div>
  );
}

/** The heading's own text as a bar, so a title that wraps already takes its two lines. */
export function DiscoverShapedHeadingSkeleton({ sectionId }: { readonly sectionId: string }) {
  const { i18n } = useLingui();
  const descriptor = SHAPED_TITLES[sectionId];
  if (descriptor === undefined) return null;
  return (
    <div className={cn('flex items-center', discoverShape(sectionId) === 'news' && 'min-h-11')}>
      <span className="type-shelf min-w-0 animate-pulse wrap-anywhere motion-reduce:animate-none">
        <span className="rounded-control box-decoration-clone bg-muted text-transparent">
          {i18n._(descriptor)}
        </span>
      </span>
    </div>
  );
}

/** A chart place: the numeral stands behind the cover's edge, on the same ground line. */
function Ranked({ rank, children }: { readonly rank: number; readonly children: ReactNode }) {
  return (
    <div className="flex items-end">
      <span
        aria-hidden="true"
        data-chart-rank=""
        className="chart-rank pointer-events-none -mr-4 min-w-15.5 text-end"
      >
        {rank}
      </span>
      <div className="relative h-42 w-28">{children}</div>
    </div>
  );
}

export interface DiscoverShapedSectionProps {
  readonly sectionId: string;
  readonly results: readonly MangaIdentity[];
  readonly sourceLabel: string;
  /** The source sends chapter numbers after its lists, so a news row keeps the line for them. */
  readonly lateNumbers: boolean;
  readonly libraryMangaIds: ReadonlySet<MangaId> | undefined;
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onResultAction: ((manga: MangaIdentity, action: string) => void) | undefined;
}

/** A loaded section in its own shape. The `rail` shape stays with the page, which pages it. */
export function DiscoverShapedSection({
  sectionId,
  results,
  sourceLabel,
  lateNumbers,
  libraryMangaIds,
  onOpenManga,
  onResultAction,
}: DiscoverShapedSectionProps) {
  const labelledBy = `discover-section-${sectionId}`;
  const shape = discoverShape(sectionId);
  const card = (manga: MangaIdentity, density: 'line' | 'cover' | 'tile') => (
    <ResultCard
      manga={manga}
      density={density}
      sourceLabel={sourceLabel}
      lateNumbers={lateNumbers}
      inLibrary={libraryMangaIds?.has(manga.id) ?? false}
      onOpen={() => onOpenManga(manga.id)}
      {...(onResultAction === undefined
        ? {}
        : { onAction: (action: string) => onResultAction(manga, action) })}
    />
  );
  if (shape === 'news') {
    const shown = results.slice(0, NEWS_COUNT);
    return (
      <ul aria-labelledby={labelledBy} className={NEWS_LIST}>
        {shown.map((manga) => (
          <li key={manga.id}>{card(manga, 'line')}</li>
        ))}
        {emptySlots(shown.length, NEWS_COUNT, 'border-transparent px-1 py-2', 'aspect-2/3 w-11')}
      </ul>
    );
  }
  if (shape === 'wall') {
    const shown = results.slice(0, WALL_COUNT);
    return (
      <ul aria-labelledby={labelledBy} className={WALL_GRID}>
        {shown.map((manga) => (
          <li key={manga.id}>{card(manga, 'tile')}</li>
        ))}
        {emptySlots(shown.length, WALL_COUNT, '', 'aspect-2/3')}
      </ul>
    );
  }
  return (
    <ol aria-labelledby={labelledBy} data-chart="" className={CHART_ROW}>
      {results.slice(0, CHART_COUNT).map((manga, index) => (
        <li key={manga.id} className="shrink-0 snap-start">
          <Ranked rank={index + 1}>
            {/* Inside the positioned box: loose in the row it would widen the page. */}
            <span className="sr-only">{`${index + 1}.`}</span>
            {card(manga, 'cover')}
          </Ranked>
        </li>
      ))}
    </ol>
  );
}

export interface DiscoverGenre {
  readonly id: string;
  readonly title: string;
}

/** One texture per tile, by place; the text sits where the texture has faded out. */
const GENRE_TONES = [
  'genre-tone-rays',
  'genre-tone-dots',
  'genre-tone-hatch',
  'genre-tone-grid',
  'genre-tone-rings',
  'genre-tone-stripes',
] as const;

/** The genre tiles. They need no request, so they never load. */
export function DiscoverGenres({
  genres,
  onOpenGenre,
}: {
  readonly genres: readonly DiscoverGenre[];
  readonly onOpenGenre: (genreId: string) => void;
}) {
  return (
    <section
      aria-labelledby={`discover-section-${GENRES_ID}`}
      className={cn('flex flex-col', sectionSpace(GENRES_ID))}
    >
      <DiscoverShapedHeading sectionId={GENRES_ID} />
      <ul data-testid="discover-genres" className={GENRE_GRID}>
        {genres.slice(0, GENRE_COUNT).map((genre, index) => (
          <li key={genre.id} className="flex">
            <button
              type="button"
              className={cn(
                'genre-tile press-card w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                GENRE_TONES[index % GENRE_TONES.length],
              )}
              onClick={() => onOpenGenre(genre.id)}
            >
              <span className="relative wrap-anywhere">{genre.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Square like the wall's covers, which `Skeleton`'s own corners are not. */
const SQUARE_SKELETON =
  'aspect-2/3 animate-pulse bg-muted texture-canvas motion-reduce:animate-none';

/** A shaped section while it loads: the same boxes its titles will take. */
export function DiscoverShapedSkeleton({ sectionId }: { readonly sectionId: string }) {
  switch (discoverShape(sectionId)) {
    case 'news':
      return (
        <div className={NEWS_LIST}>
          {Array.from({ length: NEWS_COUNT }, (_, index) => (
            <div key={index}>
              <div className="flex items-center gap-3 px-1 py-2">
                <Skeleton className="aspect-2/3 w-11 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className={cn('h-3.5', index % 2 === 0 ? 'w-3/5' : 'w-2/5')} />
                  <Skeleton className="h-3 w-1/4" />
                </div>
              </div>
            </div>
          ))}
        </div>
      );
    case 'chart':
      return (
        <div className={cn(CHART_ROW, 'overflow-x-hidden')}>
          {Array.from({ length: CHART_COUNT }, (_, index) => (
            <div key={index} className="shrink-0">
              <Ranked rank={index + 1}>
                <Skeleton className="aspect-2/3 w-full" />
              </Ranked>
            </div>
          ))}
        </div>
      );
    case 'genres':
      return (
        <div className={GENRE_GRID}>
          {Array.from({ length: GENRE_COUNT }, (_, index) => (
            <div key={index} className="genre-tile" />
          ))}
        </div>
      );
    case 'wall':
      return (
        <div className={WALL_GRID}>
          {Array.from({ length: WALL_COUNT }, (_, index) => (
            <div key={index} className={SQUARE_SKELETON} />
          ))}
        </div>
      );
    default:
      return null;
  }
}
