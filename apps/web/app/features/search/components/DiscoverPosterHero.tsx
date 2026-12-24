import { useId, useReducer, useRef, type ReactNode, type UIEvent } from 'react';
import { useLingui } from '@lingui/react/macro';
import { getDefaultProviderId, largeCoverCacheId, useCoverObjectUrl } from '@app/cache';
import { Button, cn, Skeleton } from '@app/design-system';
import { getReducedMotionPreference, togglePop } from '@app/design-system/motion';
import { getMangaCoverUrl, type MangaId, type MangaIdentity } from '@app/shared';
import { Heart } from 'lucide-react';
import { CoverInitial } from '@/components/manga/CoverInitial.js';
import { CARD_ACTION } from '@/features/card-actions/card-menu.js';
import { useLibraryMembership } from '@/stores/useLibraryMembershipStore.js';

/** The phone class (DESIGN.md §6), the exact complement of the `tablet:` variant. */
export const POSTER_HERO_QUERY = '(width < 37.5rem)';

const MAX_SLIDES = 5;

/**
 * The hero runs up behind the page title and the source tabs: `-mt-32` is the page padding (16px),
 * the title row (44), its gap (16), the tabs (44) and the panel's margin (8). `pt-34` on a slide
 * keeps its text clear of them. The height comes from the screen (`poster-hero-height`), never
 * from the cover or the text, so nothing under it moves as they arrive.
 */
const FRAME = 'relative -mx-4 -mt-32';
const SLIDE =
  'poster-hero-height relative isolate flex w-full shrink-0 flex-col justify-end overflow-hidden pt-34';

/**
 * The text's own ground: the solid page colour, with the art fading into it above. Text never sits
 * on art, so it keeps the theme's own contrast over any cover. `pb-11` is the position dots' row.
 */
function PosterCopy({ children }: { readonly children: ReactNode }) {
  return (
    <div
      data-poster-copy=""
      className="relative flex min-w-0 flex-col gap-2 bg-background px-4 pb-11"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-full -mb-px h-32 bg-linear-to-t from-background via-background/70 to-transparent"
      />
      {children}
    </div>
  );
}

const ART = 'absolute inset-0 size-full object-cover object-top';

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
      className={cn(ART, cover.arrived && 'motion-safe:image-arrive')}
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
    enabled: near && !custom && largeUrl !== undefined && (small.src !== undefined || small.failed),
  });
  return (
    <>
      {small.failed || small.recovered ? (
        <CoverInitial
          title={manga.canonicalTitle}
          className="absolute inset-0 cover-initial-rise-50"
        />
      ) : (
        <span
          className={cn('absolute inset-0 bg-muted', coverUrl === undefined && 'texture-cover')}
        />
      )}
      <PosterImage cover={small} size="small" />
      <PosterImage cover={large} size="large" />
    </>
  );
}

function PosterSlide({
  manga,
  label,
  largeUrl,
  near,
  saved,
  onOpen,
  onAction,
}: {
  readonly manga: MangaIdentity;
  readonly label: string;
  readonly largeUrl: string | undefined;
  readonly near: boolean;
  readonly saved: boolean;
  readonly onOpen: () => void;
  readonly onAction: ((action: string) => void) | undefined;
}) {
  const { t } = useLingui();
  const titleId = useId();
  const title = manga.canonicalTitle;
  const inLibrary = useLibraryMembership(manga.id, saved);
  const tags = manga.tags.slice(0, 3).map((tag) => tag.label);
  return (
    <li data-poster-slide="" className={cn(SLIDE, 'snap-start snap-always')}>
      {/* The art opens the title too; Open is the control that keyboards and readers get. */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="absolute inset-0 -z-10 cursor-pointer"
        onClick={onOpen}
      >
        <PosterArt manga={manga} largeUrl={largeUrl} near={near} />
      </button>
      <PosterCopy>
        <p className="type-label text-muted-foreground">{label}</p>
        <h2
          id={titleId}
          title={title}
          className="type-display-lg -mb-1 line-clamp-2 pb-1 leading-tight break-words"
        >
          {title}
        </h2>
        {tags.length > 0 ? (
          <p className="truncate type-meta text-muted-foreground">{tags.join(' · ')}</p>
        ) : null}
        <div className="flex items-center gap-2 pt-1">
          <Button
            type="button"
            size="lg"
            className="min-w-0 flex-1"
            aria-describedby={titleId}
            onClick={onOpen}
          >
            {t({ id: 'discover.open', message: 'Open' })}
          </Button>
          {onAction === undefined ? null : (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-11 shrink-0"
              aria-pressed={inLibrary}
              aria-label={t({
                id: 'mangaCard.libraryHeart',
                comment: 'Toggle button on a cover: pressed means the title is in the library.',
                message: `Save to library: ${title}`,
              })}
              onClick={(event) => {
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
 * The phone's Discover hero (DESIGN.md §7.4.1): up to five covers, edge to edge, each fading into
 * the page above its title. It is a plain list in a native snap scroller, so Tab walks every slide
 * and the browser owns the swipe; the dots are the way through it without one.
 */
export function DiscoverPosterHero({
  titles,
  sectionTitle,
  largeCoverUrl,
  libraryMangaIds,
  onOpenManga,
  onResultAction,
}: {
  readonly titles: readonly MangaIdentity[];
  readonly sectionTitle: string;
  readonly largeCoverUrl: ((manga: MangaIdentity) => string | undefined) | undefined;
  readonly libraryMangaIds: ReadonlySet<MangaId> | undefined;
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onResultAction: ((manga: MangaIdentity, action: string) => void) | undefined;
}) {
  const { t } = useLingui();
  const scroller = useRef<HTMLUListElement>(null);
  const [position, settleOn] = useReducer(moveTo, { active: 0, reached: 0 });
  const slides = titles.slice(0, MAX_SLIDES);
  const total = slides.length;
  const active = Math.min(position.active, total - 1);
  const label = t({
    id: 'discover.spotlight',
    comment: 'Spotlight label followed by the section it draws from.',
    message: `Spotlight · ${sectionTitle}`,
  });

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
        aria-label={label}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain scrollbar-none"
        onScroll={handleScroll}
      >
        {slides.map((manga, index) => (
          <PosterSlide
            key={manga.id}
            manga={manga}
            label={label}
            largeUrl={largeCoverUrl?.(manga)}
            near={index <= position.reached + 1}
            saved={libraryMangaIds?.has(manga.id) ?? false}
            onOpen={() => onOpenManga(manga.id)}
            onAction={
              onResultAction === undefined ? undefined : (action) => onResultAction(manga, action)
            }
          />
        ))}
      </ul>
      {/* The browser's Back swipe starts at this edge: a touch here never reaches the scroller. */}
      <span aria-hidden="true" data-poster-edge="" className="absolute inset-y-0 left-0 w-4" />
      {total > 1 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center">
          {slides.map((manga, index) => {
            const number = index + 1;
            return (
              <button
                key={manga.id}
                type="button"
                aria-current={index === active ? 'true' : undefined}
                aria-label={t({
                  id: 'discover.showPoster',
                  comment: 'Position dot under the Discover poster: shows that title.',
                  message: `Show title ${number} of ${total}`,
                })}
                className="pointer-events-auto grid size-11 cursor-pointer place-items-center rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => show(index)}
              >
                <span
                  className={cn(
                    'h-1.5 rounded-badge',
                    index === active ? 'w-6 bg-foreground' : 'w-1.5 bg-muted-foreground',
                  )}
                />
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** The poster's loading frame: the same box, fade and text rows. Phones only, by CSS. */
export function DiscoverPosterHeroSkeleton() {
  return (
    <div className={cn(FRAME, 'tablet:hidden')} data-poster-hero-skeleton="">
      <div className={cn(SLIDE, 'bg-muted')}>
        <PosterCopy>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="h-8 w-1/2" />
          <div className="flex gap-2 pt-1">
            <Skeleton className="h-11 flex-1" />
            <Skeleton className="size-11" />
          </div>
        </PosterCopy>
      </div>
    </div>
  );
}
