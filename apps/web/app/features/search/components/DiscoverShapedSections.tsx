import { useMemo, type ReactNode } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import type { MessageDescriptor } from '@lingui/core';
import { buttonSizes, buttonVariants, cn, Skeleton } from '@app/design-system';
import type { MangaId, MangaIdentity } from '@app/shared';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';
import { discoverShape, hasSeeAllButton, GENRES_ID, sectionSpace } from './discover-shapes.js';
import { ResultCard } from './ResultCard.js';

/**
 * How many titles a shape shows: on a phone or tablet, from 920px of page, from 1400px and from
 * 2000px. All are in the page and the narrower ones are hidden by CSS, so a resize never waits.
 */
type Counts = readonly [base: number, wide: number, wider: number, widest: number];
const NEWS_COUNTS: Counts = [3, 6, 9, 9];
const CHART_COUNTS: Counts = [5, 5, 7, 9];
const WALL_COUNTS: Counts = [8, 8, 10, 14];
const GENRE_COUNTS: Counts = [6, 6, 8, 12];

/** Hides a place until the page is wide enough for it. */
function placeClass(index: number, [base, wide, wider]: Counts): string {
  if (index < base) return '';
  if (index < wide) return 'hidden @min-[920px]:block';
  if (index < wider) return 'hidden @min-[1400px]:block';
  return 'hidden @min-[2000px]:block';
}

const NEWS_LIST = 'grid grid-cols-1 gap-x-10 @min-[920px]:grid-cols-2 @min-[1400px]:grid-cols-3';
/** A row's line is under it; the last row of a single column has none. */
function newsRow(index: number, line = 'border-border'): string {
  const last = index === NEWS_COUNTS[0] - 1;
  return cn(
    line,
    last ? 'border-b-0 @min-[920px]:border-b' : 'border-b',
    placeClass(index, NEWS_COUNTS),
  );
}
/**
 * On a phone or tablet the chart scrolls edge to edge: it takes back the page's gutter and gives
 * one to its content. A wide page shows its places in one row that fills it.
 */
const CHART_ROW =
  '-mx-4 -my-0.5 flex snap-x snap-proximity scroll-px-4 gap-1.5 overflow-x-auto overscroll-x-contain px-4 py-1 scrollbar-none tablet:-mx-6 desktop:-mx-12 desktop:scroll-px-12 desktop:px-12 @min-[920px]:mx-0 @min-[920px]:grid @min-[920px]:grid-cols-5 @min-[920px]:gap-3 @min-[920px]:overflow-x-visible @min-[920px]:px-0 @min-[1400px]:grid-cols-7 @min-[2000px]:grid-cols-9';
const WALL_GRID =
  'grid grid-cols-4 gap-1 tablet:grid-cols-8 @min-[1400px]:grid-cols-10 @min-[2000px]:grid-cols-14';
const GENRE_GRID =
  'grid grid-cols-2 gap-2 tablet:grid-cols-3 @min-[1040px]:grid-cols-6 @min-[1400px]:grid-cols-8 @min-[2400px]:grid-cols-12';
/** The longest genre names need 180px of tile, so all twelve wait for a page that has it; six in a row need 1040px. */
function genreClass(index: number): string {
  return index < GENRE_COUNTS[2] ? placeClass(index, GENRE_COUNTS) : 'hidden @min-[2400px]:block';
}

/** What the page calls its shaped sections: by what they are for, not by how a source sorts. */
const SHAPED_TITLES: Readonly<Record<string, MessageDescriptor>> = {
  latest: msg({ id: 'discover.phone.newChapters', message: 'New chapters' }),
  popular: msg({ id: 'discover.phone.mostRead', message: 'Most read' }),
  [GENRES_ID]: msg({ id: 'discover.phone.genres', message: 'Browse by genre' }),
  finished: msg({ id: 'discover.section.finished', message: 'Finished: read in one go' }),
};

/** One key per place of a loading section. */
function placeholders(counts: Counts): string[] {
  return Array.from({ length: counts[3] }, (_, index) => `place-${index}`);
}

/** The empty slots after a short answer, so the next section stays where its placeholder was. */
function emptySlots(
  shown: number,
  counts: Counts,
  slotClass: (place: number) => string,
  box: string,
): ReactNode {
  return Array.from({ length: Math.max(0, counts[3] - shown) }, (_, index) => (
    <li key={`empty-${index}`} aria-hidden="true" className={slotClass(shown + index)}>
      <div className={box} />
    </li>
  ));
}

/**
 * A shaped section's heading. The news and the finished wall have a "See all" button; the other
 * headings open their full list themselves, on a target taller than the line of text.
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
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const descriptor = SHAPED_TITLES[sectionId];
  const title = descriptor === undefined ? '' : i18n._(descriptor);
  const linked = hasSeeAllButton(sectionId);
  return (
    <div className={cn('flex items-center justify-between gap-2', linked && 'min-h-11')}>
      <h2 id={`discover-section-${sectionId}`} className="type-shelf min-w-0 wrap-anywhere">
        {linked || onSeeAll === undefined ? (
          title
        ) : (
          <button
            type="button"
            data-testid={`discover-section-${sectionId}-see-all`}
            className="touch-manipulation relative min-h-0 cursor-pointer rounded-control text-start after:absolute after:-inset-x-1 after:-inset-y-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            {...tapGuard.handlers}
            onClick={(event) => {
              if (!tapGuard.shouldSuppressClick(event)) onSeeAll();
            }}
          >
            {title}
          </button>
        )}
      </h2>
      {action ?? (linked ? <SeeAllPlaceholder /> : null)}
    </div>
  );
}

/** The heading's own text as a bar, so a title that wraps already takes its two lines. */
export function DiscoverShapedHeadingSkeleton({ sectionId }: { readonly sectionId: string }) {
  const { i18n } = useLingui();
  const descriptor = SHAPED_TITLES[sectionId];
  if (descriptor === undefined) return null;
  const linked = hasSeeAllButton(sectionId);
  return (
    <div className={cn('flex items-center justify-between gap-2', linked && 'min-h-11')}>
      <span className="type-shelf min-w-0 animate-pulse wrap-anywhere motion-reduce:animate-none">
        <span className="rounded-control box-decoration-clone bg-muted text-transparent">
          {i18n._(descriptor)}
        </span>
      </span>
      {/* The room its "See all" will take, so the title wraps the same. */}
      {linked ? <SeeAllPlaceholder /> : null}
    </div>
  );
}

function SeeAllPlaceholder() {
  const { t } = useLingui();
  return (
    <div aria-hidden="true" className="invisible -me-2 flex shrink-0">
      <span className={cn(buttonVariants.ghost, buttonSizes.sm)}>
        {t({ id: 'discover.seeAll', message: 'See all' })}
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
        className="chart-rank pointer-events-none -mr-4 min-w-15.5 text-end @min-[920px]:-mr-6 @min-[920px]:flex @min-[920px]:w-24 @min-[920px]:shrink-0 @min-[920px]:justify-end"
      >
        {rank}
      </span>
      <div className="relative h-42 w-28 @min-[920px]:aspect-2/3 @min-[920px]:h-auto @min-[920px]:w-auto @min-[920px]:min-w-0 @min-[920px]:flex-1">
        {children}
      </div>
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
    const shown = results.slice(0, NEWS_COUNTS[3]);
    return (
      <div className="@container">
        <ul aria-labelledby={labelledBy} className={NEWS_LIST}>
          {shown.map((manga, index) => (
            <li key={manga.id} className={newsRow(index)}>
              {card(manga, 'line')}
            </li>
          ))}
          {emptySlots(
            shown.length,
            NEWS_COUNTS,
            (place) => cn(newsRow(place, 'border-transparent'), 'px-1 py-2'),
            'aspect-2/3 row-cover',
          )}
        </ul>
      </div>
    );
  }
  if (shape === 'wall') {
    const shown = results.slice(0, WALL_COUNTS[3]);
    return (
      <div className="@container">
        <ul aria-labelledby={labelledBy} className={WALL_GRID}>
          {shown.map((manga, index) => (
            <li key={manga.id} className={placeClass(index, WALL_COUNTS)}>
              {card(manga, 'tile')}
            </li>
          ))}
          {emptySlots(
            shown.length,
            WALL_COUNTS,
            (place) => placeClass(place, WALL_COUNTS),
            'aspect-2/3',
          )}
        </ul>
      </div>
    );
  }
  return (
    <div className="@container">
      <ol aria-labelledby={labelledBy} data-chart="" className={CHART_ROW}>
        {results.slice(0, CHART_COUNTS[3]).map((manga, index) => (
          <li key={manga.id} className={cn('shrink-0 snap-start', placeClass(index, CHART_COUNTS))}>
            <Ranked rank={index + 1}>
              {/* Inside the positioned box: loose in the row it would widen the page. */}
              <span className="sr-only">{`${index + 1}.`}</span>
              {card(manga, 'cover')}
            </Ranked>
          </li>
        ))}
      </ol>
    </div>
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

function GenreTile({
  genre,
  index,
  onOpenGenre,
}: {
  readonly genre: DiscoverGenre;
  readonly index: number;
  readonly onOpenGenre: (genreId: string) => void;
}) {
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  return (
    <li className={genreClass(index)}>
      <button
        type="button"
        className={cn(
          'touch-manipulation genre-tile press-card w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          GENRE_TONES[index % GENRE_TONES.length],
        )}
        {...tapGuard.handlers}
        onClick={(event) => {
          if (!tapGuard.shouldSuppressClick(event)) onOpenGenre(genre.id);
        }}
      >
        <span className="relative min-w-0 break-words">{genre.title}</span>
      </button>
    </li>
  );
}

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
      <div className="@container">
        <ul data-testid="discover-genres" className={GENRE_GRID}>
          {genres.slice(0, GENRE_COUNTS[3]).map((genre, index) => (
            <GenreTile key={genre.id} genre={genre} index={index} onOpenGenre={onOpenGenre} />
          ))}
        </ul>
      </div>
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
        <div className="@container">
          <div className={NEWS_LIST}>
            {placeholders(NEWS_COUNTS).map((place, index) => (
              <div key={place} className={newsRow(index)}>
                <div className="flex items-center gap-3 px-1 py-2">
                  <div className="row-cover shrink-0">
                    <Skeleton className="aspect-2/3 w-full" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <Skeleton className={cn('h-3.5', index % 2 === 0 ? 'w-3/5' : 'w-2/5')} />
                    <Skeleton className="h-3 w-1/4" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    case 'chart':
      return (
        <div className="@container">
          <div className={cn(CHART_ROW, 'overflow-x-hidden')}>
            {placeholders(CHART_COUNTS).map((place, index) => (
              <div key={place} className={cn('shrink-0', placeClass(index, CHART_COUNTS))}>
                <Ranked rank={index + 1}>
                  <Skeleton className="aspect-2/3 w-full" />
                </Ranked>
              </div>
            ))}
          </div>
        </div>
      );
    case 'genres':
      return (
        <div className="@container">
          <div className={GENRE_GRID}>
            {placeholders(GENRE_COUNTS).map((place, index) => (
              <div key={place} className={genreClass(index)}>
                <div className="genre-tile" />
              </div>
            ))}
          </div>
        </div>
      );
    case 'wall':
      return (
        <div className="@container">
          <div className={WALL_GRID}>
            {placeholders(WALL_COUNTS).map((place, index) => (
              <div key={place} className={cn(SQUARE_SKELETON, placeClass(index, WALL_COUNTS))} />
            ))}
          </div>
        </div>
      );
    default:
      return null;
  }
}
