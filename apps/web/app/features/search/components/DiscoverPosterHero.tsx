import { useId, useMemo, useReducer, useRef, type ReactNode, type UIEvent } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { getDefaultProviderId, largeCoverCacheId, useCoverObjectUrl } from '@app/cache';
import { Button, cn, Skeleton } from '@app/design-system';
import { getReducedMotionPreference, togglePop } from '@app/design-system/motion';
import { getMangaCoverUrl, type MangaId, type MangaIdentity } from '@app/shared';
import { Heart, LoaderCircle, Play } from '@app/design-system/icons';
import { CoverInitial } from '@/components/manga/CoverInitial.js';
import { TitleStatus } from '@/components/manga/TitleStatus.js';
import { PosterNumbers } from '@/components/manga/PosterNumbers.js';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';
import { CARD_ACTION } from '@/features/card-actions/card-menu.js';
import { useLibraryEntryForManga } from '@/features/card-actions/library-entries-context.js';
import { useLibraryMembership } from '@/stores/useLibraryMembershipStore.js';
import { useCommunityScore } from '@/stores/useSourceNumbersStore.js';
import { MAX_POSTERS } from './discover-shapes.js';

/**
 * The hero runs from the page's top edge and between its side edges, behind the page title: the
 * margins take back the page padding, the title row (44px) and its gap (16px). The height comes
 * from the screen (`poster-hero-height`), never from the cover or the text, so nothing under it
 * moves as they arrive.
 */
const FRAME = 'relative page-bleed -mt-19 tablet:-mt-21 desktop:-mt-23 desktop:mb-2';
const SLIDE =
  'poster-hero-height relative isolate flex w-full shrink-0 flex-col justify-end overflow-hidden pt-19';

/**
 * On a phone the text has its own ground: the solid page colour, with the art fading into it above.
 * From the tablet class it stands on the left, on `poster-hero-fade` and `poster-hero-text`. Either
 * way it reads over any cover.
 */
function PosterCopy({ children }: { readonly children: ReactNode }) {
  return (
    <div
      data-poster-copy=""
      className="relative flex min-w-0 flex-col gap-2.5 bg-background pb-3 poster-hero-copy tablet:bg-transparent tablet:pb-9"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-full -mb-px h-32 bg-linear-to-t from-background via-background/70 to-transparent tablet:hidden"
      />
      {children}
    </div>
  );
}

function PosterImage({
  cover,
  size,
}: {
  readonly cover: ReturnType<typeof useCoverObjectUrl>;
  readonly size: 'small' | 'large';
}) {
  if (cover.src === undefined) return null;
  return (
    <img
      src={cover.src}
      alt=""
      decoding="async"
      data-poster-art={size}
      className={cn('poster-hero-art', cover.arrived && 'motion-safe:image-arrive')}
    />
  );
}

/**
 * The small cover the cards already keep, then the sharper one over it once the small one has
 * settled. A large cover that never arrives leaves the small one, with no error.
 */
function PosterArt({
  manga,
  largeUrl,
  near,
}: {
  readonly manga: MangaIdentity;
  readonly largeUrl: string | undefined;
  readonly near: boolean;
}) {
  const coverUrl = getMangaCoverUrl(manga);
  const custom = coverUrl !== undefined && coverUrl === manga.userOverrides?.coverImageUrl;
  const providerId = getDefaultProviderId(manga);
  const small = useCoverObjectUrl({
    providerId,
    mangaId: manga.id,
    remoteUrl: coverUrl ?? '',
    userProvided: custom,
    enabled: near && coverUrl !== undefined,
  });
  const large = useCoverObjectUrl({
    providerId,
    mangaId: largeCoverCacheId(manga.id),
    remoteUrl: largeUrl ?? '',
    priority: 'background',
    retryOnRateLimit: false,
    enabled: near && !custom && largeUrl !== undefined && (small.src !== undefined || small.failed),
  });
  return (
    <>
      {small.failed || small.recovered ? (
        <CoverInitial
          title={manga.canonicalTitle}
          className="poster-hero-art cover-initial-rise-50"
        />
      ) : (
        <span
          className={cn('poster-hero-art bg-muted', coverUrl === undefined && 'texture-cover')}
        />
      )}
      <PosterImage cover={small} size="small" />
      <PosterImage cover={large} size="large" />
      <span aria-hidden="true" className="poster-hero-fade absolute inset-0 max-tablet:hidden" />
    </>
  );
}

/** How many chapters a title has once they are loaded, for a source whose lists do not say. */
export type LoadedChaptersOptions = UseQueryOptions<number | null>;

/** Asks only for the poster on screen; the number stays once it is known. */
function LoadedPosterNumbers({
  communityScore,
  options,
  enabled,
}: {
  readonly communityScore: number | undefined;
  readonly options: LoadedChaptersOptions;
  readonly enabled: boolean;
}) {
  const { data } = useQuery({ ...options, enabled: enabled && options.enabled !== false });
  return <PosterNumbers communityScore={communityScore} chapterCount={data ?? undefined} />;
}

function PosterSlide({
  manga,
  label,
  largeUrl,
  near,
  active,
  loadedChapters,
  saved,
  starting,
  onOpen,
  onRead,
  onAction,
}: {
  readonly manga: MangaIdentity;
  readonly label: string;
  readonly largeUrl: string | undefined;
  readonly near: boolean;
  readonly active: boolean;
  readonly loadedChapters: ((mangaId: MangaId) => LoadedChaptersOptions) | undefined;
  readonly saved: boolean;
  readonly starting: boolean;
  readonly onOpen: () => void;
  readonly onRead: (() => void) | undefined;
  readonly onAction: ((action: string) => void) | undefined;
}) {
  const { t } = useLingui();
  const titleId = useId();
  const title = manga.canonicalTitle;
  const inLibrary = useLibraryMembership(manga.id, saved);
  const score = useCommunityScore(manga.id);
  const started = useLibraryEntryForManga(manga.id)?.lastReadChapterId !== undefined;
  const artTapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const titleTapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const readTapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const heartTapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  return (
    <li data-poster-slide="" className={cn(SLIDE, 'snap-start snap-always')}>
      {/* The art opens the title too; the title itself is the control that keyboards get. */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="touch-manipulation absolute inset-0 -z-10 cursor-pointer"
        {...artTapGuard.handlers}
        onClick={(event) => {
          if (!artTapGuard.shouldSuppressClick(event)) onOpen();
        }}
      >
        <PosterArt manga={manga} largeUrl={largeUrl} near={near} />
      </button>
      <PosterCopy>
        <div className="poster-hero-text flex flex-col gap-2.5">
          <p className="type-poster-label text-foreground">{label}</p>
          <h2 id={titleId} className="type-poster-title -mb-0.5">
            <button
              type="button"
              title={title}
              className="touch-manipulation block max-w-full cursor-pointer rounded-control text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...titleTapGuard.handlers}
              onClick={(event) => {
                if (!titleTapGuard.shouldSuppressClick(event)) onOpen();
              }}
            >
              {/* On its own element: Safari does not clamp lines on a button. */}
              <span className="line-clamp-2 pb-0.5 break-words">{title}</span>
            </button>
          </h2>
          {/* Always one line high: a score can arrive after the title, and moves nothing. */}
          <p
            data-poster-facts=""
            className="type-poster-meta flex h-lh items-center gap-2.5 overflow-hidden text-foreground"
          >
            <TitleStatus status={manga.status} />
            {manga.chapterCount === undefined && loadedChapters !== undefined ? (
              <LoadedPosterNumbers
                communityScore={score}
                options={loadedChapters(manga.id)}
                enabled={active}
              />
            ) : (
              <PosterNumbers communityScore={score} chapterCount={manga.chapterCount} />
            )}
          </p>
        </div>
        {/* Positioned, so the soft ground of the text above never paints over the buttons. */}
        <div className="relative flex items-center gap-2">
          {onRead === undefined ? null : (
            <Button
              type="button"
              className="h-12 min-w-0 flex-1 px-5 tablet:flex-none"
              aria-describedby={titleId}
              aria-busy={starting || undefined}
              aria-disabled={starting || undefined}
              {...readTapGuard.handlers}
              onClick={(event) => {
                if (readTapGuard.shouldSuppressClick(event) || starting) return;
                onRead();
              }}
            >
              {starting ? (
                <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
              ) : (
                <Play aria-hidden="true" />
              )}
              {started
                ? t({ id: 'library.continue.action', message: 'Continue' })
                : t({
                    id: 'discover.readFirst',
                    comment:
                      'Button on the Discover poster: opens the first chapter. Keep it short.',
                    message: 'Read ch. 1',
                  })}
            </Button>
          )}
          {onAction === undefined ? null : (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-12 shrink-0"
              aria-pressed={inLibrary}
              aria-label={t({
                id: 'mangaCard.libraryHeart',
                comment: 'Toggle button on a cover: pressed means the title is in the library.',
                message: `Save to library: ${title}`,
              })}
              {...heartTapGuard.handlers}
              onClick={(event) => {
                if (heartTapGuard.shouldSuppressClick(event)) return;
                onAction(inLibrary ? CARD_ACTION.unheart : CARD_ACTION.addToLibrary);
                togglePop(event.currentTarget.firstElementChild, {
                  reducedMotion: getReducedMotionPreference(),
                });
              }}
            >
              <Heart aria-hidden="true" className={cn(inLibrary && 'fill-current')} />
            </Button>
          )}
        </div>
      </PosterCopy>
    </li>
  );
}

interface PosterPosition {
  readonly active: number;
  /** The furthest slide seen: art loads up to the one after it, and what loaded stays. */
  readonly reached: number;
}

function moveTo(position: PosterPosition, active: number): PosterPosition {
  if (active === position.active) return position;
  return { active, reached: Math.max(active, position.reached) };
}

/**
 * Discover's hero at every width (DESIGN.md §7.4.1): up to five covers, each fading into the page
 * beside or above its title. It is a plain list in a native snap scroller, so Tab walks every slide
 * and the browser owns the swipe; the bars at the top are the way through it without one.
 */
export function DiscoverPosterHero({
  titles,
  sectionTitle,
  largeCoverUrl,
  libraryMangaIds,
  startingMangaId,
  loadedChapters,
  onOpenManga,
  onStartReading,
  onResultAction,
}: {
  readonly titles: readonly MangaIdentity[];
  readonly sectionTitle: string;
  readonly largeCoverUrl: ((manga: MangaIdentity) => string | undefined) | undefined;
  readonly libraryMangaIds: ReadonlySet<MangaId> | undefined;
  /** The title whose chapters are being looked up after a tap on its button. */
  readonly startingMangaId: MangaId | undefined;
  readonly loadedChapters: ((mangaId: MangaId) => LoadedChaptersOptions) | undefined;
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onStartReading: ((mangaId: MangaId) => void) | undefined;
  readonly onResultAction: ((manga: MangaIdentity, action: string) => void) | undefined;
}) {
  const { t } = useLingui();
  const scroller = useRef<HTMLUListElement>(null);
  const [position, settleOn] = useReducer(moveTo, { active: 0, reached: 0 });
  const slides = titles.slice(0, MAX_POSTERS);
  const total = slides.length;
  const active = Math.min(position.active, total - 1);

  const handleScroll = ({ currentTarget }: UIEvent<HTMLUListElement>) => {
    if (currentTarget.clientWidth === 0) return;
    settleOn(Math.round(Math.abs(currentTarget.scrollLeft) / currentTarget.clientWidth));
  };
  const show = (index: number) => {
    const list = scroller.current;
    list?.scrollTo({
      left: index * list.clientWidth,
      behavior: getReducedMotionPreference() ? 'instant' : 'smooth',
    });
  };

  return (
    <div data-testid="discover-spotlight" data-poster-hero="" className={FRAME}>
      <ul
        ref={scroller}
        aria-label={sectionTitle}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain scrollbar-none"
        onScroll={handleScroll}
      >
        {slides.map((manga, index) => (
          <PosterSlide
            key={manga.id}
            manga={manga}
            label={sectionTitle}
            largeUrl={largeCoverUrl?.(manga)}
            near={index <= position.reached + 1}
            active={index === active}
            loadedChapters={loadedChapters}
            saved={libraryMangaIds?.has(manga.id) ?? false}
            starting={startingMangaId === manga.id}
            onOpen={() => onOpenManga(manga.id)}
            onRead={onStartReading === undefined ? undefined : () => onStartReading(manga.id)}
            onAction={
              onResultAction === undefined ? undefined : (action) => onResultAction(manga, action)
            }
          />
        ))}
      </ul>
      {/* The browser's Back swipe starts at this edge: a touch here never reaches the scroller. */}
      <span aria-hidden="true" data-poster-edge="" className="absolute inset-y-0 left-0 w-4" />
      {total > 1 ? (
        <div className="absolute inset-x-3 top-0 flex">
          {slides.map((manga, index) => {
            const number = index + 1;
            return (
              <button
                key={manga.id}
                type="button"
                aria-current={index === active ? 'true' : undefined}
                aria-label={t({
                  id: 'discover.showPoster',
                  comment: 'Position bar over the Discover poster: shows that title.',
                  message: `Show title ${number} of ${total}`,
                })}
                className="flex h-11 flex-1 cursor-pointer items-start rounded-control px-0.75 pt-2 first:ps-0 last:pe-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => show(index)}
              >
                <span
                  data-active={index === active}
                  className="poster-bar h-0.75 w-full rounded-badge"
                />
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** The poster's loading frame: the same box, fade and text rows at every width, by CSS alone. */
export function DiscoverPosterHeroSkeleton() {
  return (
    <div
      aria-hidden="true"
      data-testid="discover-spotlight-skeleton"
      data-poster-hero-skeleton=""
      className={FRAME}
    >
      <div className={SLIDE}>
        <span className="poster-hero-art -z-10 bg-muted" />
        <span className="poster-hero-fade absolute inset-0 -z-10 max-tablet:hidden" />
        <PosterCopy>
          <Skeleton className="h-4.5 w-28" />
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-7 w-1/2" />
          <Skeleton className="h-4.5 w-24" />
          <div className="flex gap-2">
            <Skeleton className="h-12 flex-1 tablet:max-w-34" />
            <Skeleton className="size-12" />
          </div>
        </PosterCopy>
      </div>
    </div>
  );
}
