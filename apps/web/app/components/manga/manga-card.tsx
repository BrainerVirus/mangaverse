import { useMemo, useRef } from 'react';
import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { getMangaCoverUrl, type MangaIdentity, type MangaStatus } from '@app/shared';
import {
  ActionMenu,
  Badge,
  Button,
  cn,
  Progress,
  Skeleton,
  type ActionMenuEntry,
  type ActionMenuPeek,
} from '@app/design-system';
import {
  captureCoverFlip,
  getReducedMotionPreference,
  posterLift,
} from '@app/design-system/motion';
import { Check, EyeOff, MoreHorizontal, ShieldAlert } from 'lucide-react';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import { buildCardMenuItems, CARD_ACTION } from '@/features/card-actions/card-menu.js';
import { formatters } from '@/i18n/formatters.js';
import { createLongPress } from '@/lib/long-press.js';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { LibraryHeart } from './LibraryHeart.js';
import { OfflineBadge } from './OfflineBadge.js';
import { timeAgo } from '@/i18n/time-ago.js';
import { PosterNumbers } from './PosterNumbers.js';
import { TitleStatus } from './TitleStatus.js';

/** Roving-grid state for the press area (DS `useRovingGrid`'s `getItemProps` shape). */
interface MangaCardPressButtonProps {
  readonly tabIndex?: number;
  readonly 'data-roving-index'?: number;
  readonly onFocus?: () => void;
  readonly onKeyDown?: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}

export interface MangaCardProps {
  manga: MangaIdentity;
  onClick?: () => void;
  /**
   * Spread on the pressable face when a roving grid owns the card's tab stop (one tab stop
   * per grid, see `useRovingGrid`). The card's own Shift+F10 / context-menu handling still
   * runs first.
   */
  pressButtonProps?: MangaCardPressButtonProps;
  /**
   * `grid` and `rail` are posters with their text inside; `cover` is the art alone in the theme's
   * frame and `tile` the art alone without one; `list` and
   * `compact` are framed rows; `line` is an unframed row for a list with its own dividers.
   */
  variant?: 'grid' | 'rail' | 'cover' | 'tile' | 'list' | 'compact' | 'line';
  coverSlot?: React.ReactNode;
  /** The cover for the peek sheet, filling its box; omitted falls back to the plain image. */
  peekArt?: React.ReactNode;
  /** Unread chapter count; omitted or zero renders nothing. */
  unreadCount?: number;
  /** Provider display name for the meta row; the caller resolves it (no registry reach). */
  sourceLabel?: string;
  statusLabel?: string;
  progressPercent?: number;
  /** Offline availability for this title; omitted or none/unavailable renders no badge. */
  offline?: OfflineSummary;
  inLibrary?: boolean;
  /** Runs a card action; the library heart needs it. */
  onAction?: (action: string) => void;
  menuItems?: readonly ActionMenuEntry[];
  /** Focused action list for the phone/touch sheet; omitted reuses `menuItems`. */
  sheetItems?: readonly ActionMenuEntry[];
  /** Renders the touch sheet as a plain list under the title, without the cover peek header. */
  plainSheet?: boolean;
  showOverflow?: boolean;
  /** The card shows a library entry: saved, without the row's "In library" badge. */
  libraryItem?: boolean;
  /** Shift+Click shortcut on the press button; plain click still runs `onClick`. */
  onShiftClick?: (() => void) | undefined;
  /** What the source says: a poster shows it on its fade, a `line` row beside its cover. */
  numbers?: SourceNumbers | undefined;
}

interface SourceNumbers {
  /** Whether the title is still being written; a poster then leaves out the chapter count. */
  readonly publication?: MangaStatus | undefined;
  /** The source readers' score, 0 to 10. */
  readonly communityScore?: number | undefined;
  /** How many chapters the source holds. */
  readonly chapterCount?: number | undefined;
  /** The newest chapter's number and how many just came out; only a `line` row shows them. */
  readonly latestChapter?: string | undefined;
  /** When it came out, as an ISO instant. */
  readonly latestChapterAt?: string | undefined;
  readonly newChapters?: number | undefined;
  /** Holds the line open for a number that may still land. */
  readonly keepLine?: boolean | undefined;
}

type Density = NonNullable<MangaCardProps['variant']>;

interface CardRating {
  readonly label: string;
  readonly explicit: boolean;
}

/** Localized rating badge copy keyed by the stored content rating, never its label text. */
function ratingFor(manga: MangaIdentity, i18n: I18n): CardRating | undefined {
  switch (manga.contentRating) {
    case 'suggestive':
      return {
        label: i18n._(msg({ id: 'mangaCard.rating.suggestive', message: 'Suggestive' })),
        explicit: false,
      };
    case 'mature':
      return {
        label: i18n._(msg({ id: 'mangaCard.rating.mature', message: 'Mature' })),
        explicit: false,
      };
    case 'explicit':
      return {
        label: i18n._(msg({ id: 'mangaCard.rating.explicit', message: 'Explicit' })),
        explicit: true,
      };
    default:
      return undefined;
  }
}

type RowDensity = 'list' | 'compact' | 'line';

function isRow(density: Density): density is RowDensity {
  return density === 'list' || density === 'compact' || density === 'line';
}

/** Every card but the rows is a poster: the 2:3 cover is the whole card. */
function isPoster(density: Density): boolean {
  return !isRow(density);
}

const ROW_COVER: Record<RowDensity, string> = {
  list: 'h-20 w-14 rounded-control',
  compact: 'h-16 w-12 rounded-control',
  line: 'cover-frame aspect-2/3 row-cover',
};

function PlainCover({ manga }: { manga: MangaIdentity }) {
  const url = getMangaCoverUrl(manga);
  return url ? (
    <img
      src={url}
      alt=""
      className="h-full w-full object-cover"
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  ) : (
    <div data-cover-placeholder className="texture-cover h-full w-full bg-muted" aria-hidden />
  );
}

/** The cover. `texture-cover` exists only on the no-art placeholder (DESIGN.md §2.6). */
function CoverArt({
  manga,
  slot,
  density,
}: {
  manga: MangaIdentity;
  slot?: React.ReactNode;
  density: Density;
}) {
  return (
    <div
      className={cn(
        'overflow-hidden bg-muted',
        isRow(density) ? cn('relative shrink-0', ROW_COVER[density]) : 'absolute inset-0',
      )}
      data-flip-id={manga.id}
      data-manga-cover
    >
      {slot ?? <PlainCover manga={manga} />}
    </div>
  );
}

/** Whether the offline badge renders for this summary. */
function hasOfflineBadge(offline: OfflineSummary | undefined): offline is OfflineSummary {
  return offline !== undefined && (offline.state === 'complete' || offline.state === 'partial');
}

/** Content rating in the meta row as `caution` (DESIGN.md §7.3): glyph + word, never colour alone. */
function RatingBadge({ rating }: { rating: CardRating }) {
  const icon = rating.explicit ? <ShieldAlert aria-hidden="true" /> : <EyeOff aria-hidden="true" />;
  return (
    <Badge as="span" variant="caution" size="meta" icon={icon}>
      {rating.label}
    </Badge>
  );
}

function InLibraryBadge() {
  const { t } = useLingui();
  return (
    <Badge as="span" variant="secondary" size="meta" icon={<Check aria-hidden="true" />}>
      {t({ id: 'discover.inLibrary', message: 'In library' })}
    </Badge>
  );
}

interface MetaRowProps {
  sourceLabel?: string;
  statusLabel?: string;
  inLibrary: boolean;
  unreadCount?: number;
  rating?: CardRating;
  offline?: OfflineSummary | undefined;
}

/** A row's meta line: source · status · in-library · unread · offline · rating. */
function MetaRow({
  sourceLabel,
  statusLabel,
  inLibrary,
  unreadCount,
  rating,
  offline,
}: MetaRowProps) {
  const { t } = useLingui();
  const segments: React.ReactNode[] = [];
  const push = (node: React.ReactNode) => {
    if (segments.length > 0)
      segments.push(
        <span key={`sep-${segments.length}`} aria-hidden="true">
          ·
        </span>,
      );
    segments.push(node);
  };
  if (sourceLabel)
    push(
      <span key="source" className="truncate">
        {sourceLabel}
      </span>,
    );
  if (statusLabel)
    push(
      <span key="status" data-manga-card-status>
        {statusLabel}
      </span>,
    );
  if (inLibrary) push(<InLibraryBadge key="in-library" />);
  if (unreadCount !== undefined && unreadCount > 0) {
    const count = unreadCount;
    push(
      <Badge key="unread" as="span" size="meta">
        {t({ id: 'library.unreadCount', message: `${count} unread` })}
      </Badge>,
    );
  }
  if (hasOfflineBadge(offline)) {
    push(<OfflineBadge key="offline" summary={offline} as="span" size="meta" />);
  }
  if (rating) push(<RatingBadge key="rating" rating={rating} />);

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 type-meta text-muted-foreground">
      {segments}
    </span>
  );
}

interface CardTextProps {
  numbers?: SourceNumbers | undefined;
  manga: MangaIdentity;
  density: Density;
  sourceLabel?: string;
  statusLabel?: string;
  inLibrary: boolean;
  unreadCount?: number;
  rating?: CardRating | undefined;
  progressPercent?: number;
  offline?: OfflineSummary | undefined;
}

function CardProgress({ manga, value }: { manga: MangaIdentity; value: number }) {
  const { t } = useLingui();
  return (
    <Progress
      size="xs"
      tone="primary"
      value={Math.min(100, Math.max(0, value))}
      aria-label={t({
        id: 'mangaCard.readingProgress',
        comment: 'Accessible name of the reading progress bar on a title card.',
        message: `${manga.canonicalTitle} reading progress`,
      })}
    />
  );
}

/** Title and meta beside a row's cover; compact clamps the title to one line. */
function RowText({
  manga,
  density,
  sourceLabel,
  statusLabel,
  inLibrary,
  unreadCount,
  rating,
  progressPercent,
  offline,
}: CardTextProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span
        data-manga-card-title
        className={cn(
          'break-words type-label line-clamp-2',
          density === 'compact' && 'line-clamp-1',
        )}
      >
        {manga.canonicalTitle}
      </span>
      <MetaRow
        {...(sourceLabel === undefined ? {} : { sourceLabel })}
        {...(statusLabel === undefined ? {} : { statusLabel })}
        inLibrary={inLibrary}
        {...(unreadCount === undefined ? {} : { unreadCount })}
        {...(rating === undefined ? {} : { rating })}
        offline={offline}
      />
      {manga.tags.length > 0 && density !== 'compact' ? (
        <span className="flex flex-wrap gap-1">
          {manga.tags.slice(0, 3).map((tag) => (
            <Badge key={tag.label} as="span" size="meta" variant="outline">
              {tag.label}
            </Badge>
          ))}
        </span>
      ) : null}
      {progressPercent !== undefined ? (
        <CardProgress manga={manga} value={progressPercent} />
      ) : null}
    </div>
  );
}

/** Art alone: it says its title to screen readers and in the peek sheet. */
function ArtOnlyText({ manga }: CardTextProps) {
  return (
    <span data-manga-card-title className="sr-only">
      {manga.canonicalTitle}
    </span>
  );
}

/** A news row: the title, its newest chapter, and how many just came out at the end of the row. */
function LineText({ manga, numbers = {} }: CardTextProps) {
  const { t } = useLingui();
  const { latestChapter: chapter, newChapters = 0, keepLine } = numbers;
  const ago = timeAgo(numbers.latestChapterAt);
  return (
    <>
      {/* Room for the actions button, which takes the badge's place on hover and focus. */}
      <span
        className={cn(
          'flex min-w-0 flex-1 flex-col',
          newChapters > 0 ? 'pointer-fine:pe-3' : 'pointer-fine:pe-11',
        )}
      >
        <span data-manga-card-title className="line-clamp-1 type-news font-bold wrap-anywhere">
          {manga.canonicalTitle}
        </span>
        {chapter !== undefined || ago !== undefined || keepLine === true ? (
          <span data-latest-chapter className="min-h-lh truncate type-meta text-muted-foreground">
            {chapter === undefined
              ? null
              : t({
                  id: 'mangaCard.latestChapter',
                  comment: 'Under a title in the new chapters list: its newest chapter.',
                  message: `Chapter ${chapter}`,
                })}
            {chapter === undefined || ago === undefined ? null : (
              <span aria-hidden="true"> · </span>
            )}
            {ago === undefined ? null : <time dateTime={numbers.latestChapterAt}>{ago}</time>}
          </span>
        ) : null}
      </span>
      {newChapters > 0 ? (
        <span
          data-new-chapters
          className="type-count shrink-0 rounded-full bg-primary px-1.75 py-0.5 text-primary-foreground transition-opacity pointer-fine:group-hover:opacity-0 pointer-fine:group-focus-within:opacity-0"
        >
          <span aria-hidden="true">{`+${formatters().number.format(newChapters)}`}</span>
          <span className="sr-only">
            {t({
              id: 'mangaCard.newChapters',
              comment: 'Spoken for the +2 badge in the new chapters list.',
              message: `New chapters: ${newChapters}`,
            })}
          </span>
        </span>
      ) : null}
    </>
  );
}

function PosterRatingMeta({ rating }: { readonly rating: NonNullable<CardTextProps['rating']> }) {
  const RatingIcon = rating.explicit ? ShieldAlert : EyeOff;
  return (
    <span className="flex min-w-0 items-center gap-1">
      <RatingIcon aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{rating.label}</span>
    </span>
  );
}

function PosterSourceStatusMeta({
  sourceLabel,
  statusLabel,
}: {
  readonly sourceLabel: string | undefined;
  readonly statusLabel: string | undefined;
}) {
  if (sourceLabel === undefined && statusLabel === undefined) return null;
  return (
    <span className="min-w-0 truncate">
      {sourceLabel}
      {sourceLabel !== undefined && statusLabel !== undefined ? (
        <span aria-hidden="true"> · </span>
      ) : null}
      {statusLabel !== undefined ? <span data-manga-card-status>{statusLabel}</span> : null}
    </span>
  );
}

/** What the numbers of a poster's line say, and whether they say nothing. */
function posterFacts(info: NonNullable<CardTextProps['numbers']>) {
  const { communityScore, latestChapter, latestChapterAt } = info;
  const fresh = latestChapter !== undefined || latestChapterAt !== undefined;
  // In a new-chapters list the chapter and its time are the news, and there is room for no more.
  const publication = fresh ? 'unknown' : (info.publication ?? 'unknown');
  const chapterCount = publication === 'unknown' ? info.chapterCount : undefined;
  const empty =
    publication === 'unknown' &&
    communityScore === undefined &&
    chapterCount === undefined &&
    !fresh;
  return { publication, chapterCount, empty };
}

/**
 * One quiet line under a poster's title: rating (glyph + word), source, status, whether it is still
 * being written, then the numbers: the chapter count only when nobody says. Never wraps. The numbers
 * come last because a score can land late and must not push the rest.
 */
function PosterMeta({
  rating,
  sourceLabel,
  statusLabel,
  numbers: info = {},
}: Pick<CardTextProps, 'rating' | 'sourceLabel' | 'statusLabel' | 'numbers'>) {
  const hasSourceOrStatus = sourceLabel !== undefined || statusLabel !== undefined;
  const { publication, chapterCount, empty } = posterFacts(info);
  const numbers = (
    <>
      <TitleStatus status={publication} />
      <PosterNumbers
        communityScore={info.communityScore}
        chapterCount={chapterCount}
        latestChapter={info.latestChapter}
        latestChapterAt={info.latestChapterAt}
      />
    </>
  );
  if (rating === undefined && !hasSourceOrStatus) {
    if (empty && info.keepLine !== true) return null;
    // `min-h-lh`: the line is there before the score is, so the title stays put when it lands.
    return <span className="flex min-h-lh items-center gap-2 type-meta">{numbers}</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5 overflow-hidden type-meta">
      {rating !== undefined ? <PosterRatingMeta rating={rating} /> : null}
      {rating !== undefined && hasSourceOrStatus ? <span aria-hidden="true">·</span> : null}
      {/* One run of text, so a narrow poster cuts its end instead of every part of it. */}
      <PosterSourceStatusMeta sourceLabel={sourceLabel} statusLabel={statusLabel} />
      {numbers}
    </span>
  );
}

/**
 * Everything a poster says sits inside its cover (DESIGN.md §7.3): unread at the top start,
 * opposite the heart, and offline, title, meta and progress on the bottom fade. It is absolute,
 * so no title length or late data can change the card's box. The title comes first in the markup,
 * so the card's spoken name starts with it; the badges are placed with CSS.
 */
function PosterText({
  manga,
  density,
  sourceLabel,
  statusLabel,
  unreadCount,
  rating,
  progressPercent,
  offline,
  numbers,
}: CardTextProps) {
  const { t } = useLingui();
  const count = unreadCount ?? 0;
  const rail = density === 'rail';
  return (
    <>
      <span aria-hidden="true" className="poster-fade absolute inset-0" />
      <span
        data-poster-text
        className="absolute inset-x-0 bottom-0 flex min-w-0 flex-col gap-1 overflow-hidden p-2.5 text-stage-foreground"
      >
        <span data-manga-card-title className="line-clamp-2 type-label font-bold wrap-anywhere">
          {manga.canonicalTitle}
        </span>
        <PosterMeta
          rating={rating}
          {...(rail || sourceLabel === undefined ? {} : { sourceLabel })}
          {...(rail || statusLabel === undefined ? {} : { statusLabel })}
          numbers={numbers}
        />
        {!rail && progressPercent !== undefined ? (
          <CardProgress manga={manga} value={progressPercent} />
        ) : null}
        {hasOfflineBadge(offline) ? (
          <span className="order-first flex">
            <OfflineBadge summary={offline} size="meta" />
          </span>
        ) : null}
      </span>
      {count > 0 ? (
        <span className="pointer-events-none absolute top-2 left-2 flex">
          {rail ? (
            // A small cover has room for the number only, clear of the heart.
            <span className="type-count rounded-badge bg-primary px-1.75 py-0.5 text-primary-foreground">
              <span aria-hidden="true">{count}</span>
              <span className="sr-only">
                {t({ id: 'library.unreadCount', message: `${count} unread` })}
              </span>
            </span>
          ) : (
            <Badge as="span">{t({ id: 'library.unreadCount', message: `${count} unread` })}</Badge>
          )}
        </span>
      ) : null}
    </>
  );
}

type MenuPlacement = Density | 'quiet';

interface OverflowMenuProps {
  title: string;
  items: readonly ActionMenuEntry[];
  sheetItems?: readonly ActionMenuEntry[] | undefined;
  plainSheet?: boolean | undefined;
  onAction: (action: string) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  /** `quiet` never shows on hover: a held row opens it, and keyboards and screen readers reach it. */
  placement: MenuPlacement;
  tabIndex?: number | undefined;
  peek?: ActionMenuPeek | undefined;
}

// The open sheet is this element's descendant, so it must not inherit `sr-only`'s nowrap.
const HIDDEN_ON_TOUCH =
  'pointer-coarse:not-has-focus-visible:sr-only pointer-coarse:not-has-focus-visible:whitespace-normal';
const FRAMED_MENU = 'top-12 right-1.5 pointer-coarse:right-1 pointer-coarse:opacity-100';
const POSTER_MENU = cn('top-11 right-1.75', HIDDEN_ON_TOUCH);
const ART_ONLY_MENU = cn('top-1.75 right-1.75', HIDDEN_ON_TOUCH);

const MENU_PLACEMENT: Record<MenuPlacement, string> = {
  grid: POSTER_MENU,
  rail: POSTER_MENU,
  cover: ART_ONLY_MENU,
  tile: ART_ONLY_MENU,
  list: FRAMED_MENU,
  compact: FRAMED_MENU,
  line: cn('top-5 right-0', HIDDEN_ON_TOUCH),
  quiet: 'top-2 right-2 not-has-focus-visible:sr-only not-has-focus-visible:whitespace-normal',
};

/**
 * The one overflow button (DESIGN.md §6), revealed on hover/focus-within on a fine pointer and
 * reachable from the card by holding it, Shift+F10, the menu key or right-click. On a coarse
 * pointer a framed row shows it; elsewhere the button is for screen readers and keyboards there,
 * and appears only with keyboard focus.
 */
export function OverflowMenu({
  title,
  items,
  sheetItems,
  plainSheet = false,
  onAction,
  triggerRef,
  placement,
  tabIndex,
  peek,
}: OverflowMenuProps) {
  const { t } = useLingui();
  const poster = placement === 'quiet' || isPoster(placement);
  return (
    <div
      data-manga-card-menu
      className={cn(
        'absolute z-30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100',
        MENU_PLACEMENT[placement],
      )}
    >
      <ActionMenu
        {...(plainSheet || peek === undefined ? {} : { peek })}
        items={items}
        {...(sheetItems === undefined ? {} : { sheetItems })}
        onAction={onAction}
        label={t({
          id: 'mangaCard.actionsFor',
          comment: 'Accessible name of the card actions menu; title follows.',
          message: `Actions for ${title}`,
        })}
        {...(plainSheet ? { visibleLabel: title } : {})}
        description={t({
          id: 'mangaCard.chooseAction',
          comment: 'Card actions menu description; title follows.',
          message: `Choose an action for ${title}.`,
        })}
        hideDescription={plainSheet}
        trigger={
          <Button
            ref={triggerRef}
            type="button"
            variant={poster ? 'poster' : 'ghost'}
            size={poster ? 'disc' : 'icon'}
            {...(tabIndex === undefined ? {} : { tabIndex })}
            aria-label={t({
              id: 'mangaCard.moreActions',
              comment: 'Overflow button accessible name; title follows.',
              message: `More actions for ${title}`,
            })}
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        }
      />
    </div>
  );
}

const CARD_TEXT: Record<Density, (props: CardTextProps) => React.ReactNode> = {
  grid: PosterText,
  rail: PosterText,
  cover: ArtOnlyText,
  tile: ArtOnlyText,
  list: RowText,
  compact: RowText,
  line: LineText,
};

interface CardPressAreaProps {
  manga: MangaIdentity;
  density: Density;
  onClick?: () => void;
  pressButtonProps?: MangaCardPressButtonProps;
  coverSlot?: React.ReactNode;
  unreadCount?: number;
  sourceLabel?: string;
  statusLabel?: string;
  progressPercent?: number;
  offline: OfflineSummary | undefined;
  inLibrary: boolean;
  rating?: CardRating;
  /** A row keeps its end clear for the heart and the menu button. */
  hasControls: boolean;
  /** Opens the card's actions; omitted when the card has none. */
  onOpenMenu: (() => void) | undefined;
  onShiftClick?: (() => void) | undefined;
  numbers: SourceNumbers | undefined;
}

/** The roving attributes for the press button, omitting whatever the caller did not supply. */
function buttonRovingProps(props: MangaCardProps['pressButtonProps']) {
  return {
    ...(props?.tabIndex === undefined ? {} : { tabIndex: props.tabIndex }),
    ...(props?.['data-roving-index'] === undefined
      ? {}
      : { 'data-roving-index': props['data-roving-index'] }),
    ...(props?.onFocus === undefined ? {} : { onFocus: props.onFocus }),
  };
}

/** A frame rounds its own art; a tile's corners are square, so its art needs no clip. */
const FACE_CLASS: Partial<Record<Density, string>> = {
  grid: 'poster-clip absolute inset-0',
  rail: 'poster-clip absolute inset-0',
  cover: 'cover-frame-clip absolute inset-0',
  tile: 'absolute inset-0',
};

function pressAreaClass(density: Density, hasControls: boolean): string {
  const poster = isPoster(density);
  return cn(
    'touch-hold cursor-pointer text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    poster
      ? 'press-poster poster-disc relative block size-full focus-visible:ring-offset-background'
      : 'flex min-w-0 flex-1 flex-row items-center gap-3 rounded-control',
    poster &&
      (density === 'tile'
        ? 'focus-visible:z-10'
        : density === 'cover'
          ? 'cover-frame-clip'
          : 'rounded-box'),
    !poster && density !== 'line' && 'focus-visible:ring-offset-card',
    density === 'line' && 'px-1 py-2 focus-visible:ring-offset-background',
    !poster && density !== 'line' && hasControls && 'pe-11',
  );
}

/**
 * The pressable card face: cover, title and meta take one tap to open. Holding it, Shift+F10,
 * the menu key and right-click open the sibling overflow menu instead of the title.
 */
function CardPressArea({
  manga,
  density,
  onClick,
  pressButtonProps,
  coverSlot,
  unreadCount,
  sourceLabel,
  statusLabel,
  progressPercent,
  offline,
  inLibrary,
  rating,
  hasControls,
  onOpenMenu,
  onShiftClick,
  numbers,
}: CardPressAreaProps) {
  const longPress = useMemo(() => createLongPress(), []);
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const openMenu = () => onOpenMenu?.();
  const Text = CARD_TEXT[density];
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault();
      openMenu();
    }
    pressButtonProps?.onKeyDown?.(event);
  };
  // The cover morph (m7): capture this cover's Flip state on press, before the route
  // commits, so the detail hero can land from here. Capture never blocks the press.
  const handlePress = (event: React.MouseEvent<HTMLButtonElement>) => {
    const suppressedByScroll = tapGuard.shouldSuppressClick(event);
    const swallowedByHold = longPress.swallowsClick(event);
    if (suppressedByScroll || swallowedByHold) return;
    if (event.shiftKey && onShiftClick !== undefined) {
      event.preventDefault();
      onShiftClick();
      return;
    }
    const cover = event.currentTarget.querySelector('[data-flip-id]');
    if (cover !== null) captureCoverFlip(cover);
    onClick?.();
  };
  const content = (
    <>
      <CoverArt
        manga={manga}
        {...(coverSlot === undefined ? {} : { slot: coverSlot })}
        density={density}
      />
      <Text
        manga={manga}
        density={density}
        {...(sourceLabel === undefined ? {} : { sourceLabel })}
        {...(statusLabel === undefined ? {} : { statusLabel })}
        inLibrary={inLibrary}
        {...(unreadCount === undefined ? {} : { unreadCount })}
        {...(rating === undefined ? {} : { rating })}
        {...(progressPercent === undefined ? {} : { progressPercent })}
        offline={offline}
        numbers={numbers}
      />
    </>
  );
  return (
    <button
      type="button"
      onClick={handlePress}
      onPointerDown={(event) => {
        tapGuard.onPointerDown(event);
        if (onOpenMenu === undefined) return;
        const card = event.currentTarget.closest('[data-manga-card]');
        longPress.onPointerDown(event, () => {
          posterLift(card, { reducedMotion: getReducedMotionPreference() });
          openMenu();
        });
      }}
      onPointerMove={(event) => {
        tapGuard.onPointerMove(event);
        longPress.onPointerMove(event);
      }}
      onPointerUp={(event) => {
        tapGuard.onPointerUp(event);
        longPress.onPointerEnd();
      }}
      onPointerCancel={(event) => {
        tapGuard.onPointerCancel(event);
        longPress.onPointerEnd();
      }}
      onPointerLeave={longPress.onPointerEnd}
      onTouchStart={tapGuard.onTouchStart}
      onTouchMove={tapGuard.onTouchMove}
      onTouchEnd={tapGuard.onTouchEnd}
      onTouchCancel={tapGuard.onTouchCancel}
      onContextMenu={(event) => longPress.onContextMenu(event, openMenu)}
      {...buttonRovingProps(pressButtonProps)}
      onKeyDown={handleKeyDown}
      className={pressAreaClass(density, hasControls)}
    >
      {isPoster(density) ? <span className={FACE_CLASS[density]}>{content}</span> : content}
    </button>
  );
}

/** The optional press-area props, present only when the caller supplied them. */
function optionalPressAreaProps(input: {
  onClick: (() => void) | undefined;
  pressButtonProps: MangaCardPressButtonProps | undefined;
  coverSlot: React.ReactNode;
  unreadCount: number | undefined;
  sourceLabel: string | undefined;
  statusLabel: string | undefined;
  progressPercent: number | undefined;
  rating: CardRating | undefined;
}): Partial<CardPressAreaProps> {
  return {
    ...(input.onClick === undefined ? {} : { onClick: input.onClick }),
    ...(input.pressButtonProps === undefined ? {} : { pressButtonProps: input.pressButtonProps }),
    ...(input.coverSlot === undefined ? {} : { coverSlot: input.coverSlot }),
    ...(input.unreadCount === undefined ? {} : { unreadCount: input.unreadCount }),
    ...(input.sourceLabel === undefined ? {} : { sourceLabel: input.sourceLabel }),
    ...(input.statusLabel === undefined ? {} : { statusLabel: input.statusLabel }),
    ...(input.progressPercent === undefined ? {} : { progressPercent: input.progressPercent }),
    ...(input.rating === undefined ? {} : { rating: input.rating }),
  };
}

/** The card's library heart; without an action runner there is none it could honour. */
function CardHeart({
  manga,
  saved,
  placement,
  tabIndex,
  onAction,
  onHold,
}: {
  readonly manga: MangaIdentity;
  readonly saved: boolean;
  readonly placement: 'poster' | 'row';
  readonly tabIndex: number | undefined;
  readonly onAction: ((action: string) => void) | undefined;
  readonly onHold: (() => void) | undefined;
}) {
  if (onAction === undefined) return null;
  return (
    <LibraryHeart
      mangaId={manga.id}
      title={manga.canonicalTitle}
      saved={saved}
      tabIndex={tabIndex}
      onToggle={(next) => onAction(next ? CARD_ACTION.addToLibrary : CARD_ACTION.unheart)}
      onHold={onHold}
      placement={placement}
    />
  );
}

const HEART_PLACEMENT: Partial<Record<Density, 'poster' | 'row'>> = {
  grid: 'poster',
  rail: 'poster',
  list: 'row',
  compact: 'row',
};

/** The card's outer box: a poster is its cover, a line row has no frame, the other rows are cards. */
function CardFrame({
  density,
  children,
}: {
  readonly density: Density;
  readonly children: React.ReactNode;
}) {
  if (density === 'line' || isPoster(density)) {
    return (
      <div
        data-manga-card
        data-density={density}
        className={cn(
          // Isolated: the heart and menu stack over this card's cover, never over floating bars.
          'group relative isolate w-full',
          density === 'line' && 'flex',
          // The slot sets a framed cover's height: WebKit adds the frame to an aspect ratio.
          density === 'cover' ? 'cover-frame h-full' : density !== 'line' && 'aspect-2/3',
          density === 'tile' && 'shadow-sm',
          (density === 'grid' || density === 'rail') &&
            'rounded-box shadow-sm transition-shadow hover:shadow-md focus-within:shadow-md',
        )}
      >
        {children}
      </div>
    );
  }
  return (
    <div
      data-manga-card
      data-density={density}
      className="press-card isolate rounded-box border-(length:--edge-width) border-edge bg-card shadow-sm hover:shadow-md focus-within:shadow-md"
    >
      <div
        className={cn(
          'group relative flex w-full flex-row items-center gap-3 overflow-hidden rounded-box p-1.5',
          density === 'list' ? 'min-h-32' : 'min-h-24',
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function MangaCard(props: MangaCardProps) {
  return (
    <LocaleScope>
      <LocalizedMangaCard {...props} />
    </LocaleScope>
  );
}

function buildCardPeek(input: {
  readonly plainSheet: boolean;
  readonly manga: MangaIdentity;
  readonly peekArt: React.ReactNode;
  readonly sourceLabel: string | undefined;
  readonly statusLabel: string | undefined;
}): ActionMenuPeek | undefined {
  if (input.plainSheet) return undefined;
  const synopsis = input.manga.description?.trim();
  const meta = [input.sourceLabel, input.statusLabel]
    .filter((part) => part !== undefined)
    .join(' · ');
  return {
    art: input.peekArt ?? <PlainCover manga={input.manga} />,
    title: input.manga.canonicalTitle,
    ...(meta === '' ? {} : { meta }),
    ...(synopsis === undefined || synopsis === '' ? {} : { synopsis }),
  };
}

function LocalizedMangaCard({
  manga,
  onClick,
  pressButtonProps,
  variant = 'grid',
  coverSlot,
  peekArt,
  unreadCount,
  sourceLabel,
  statusLabel,
  progressPercent,
  offline,
  inLibrary = false,
  onAction,
  menuItems,
  sheetItems,
  plainSheet = false,
  showOverflow = true,
  libraryItem = false,
  onShiftClick,
  numbers,
}: MangaCardProps) {
  const { i18n } = useLingui();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const rating = ratingFor(manga, i18n);
  const saved = inLibrary || libraryItem;
  const openAction = (action: string) => {
    if (action === CARD_ACTION.open) onClick?.();
    // A caller-supplied handler owns Quick look (it knows the library entry id);
    // standalone cards still open the store target themselves.
    if (action === CARD_ACTION.quickLook && onAction === undefined) {
      useQuickLookStore.getState().open({ mangaId: manga.id, manga });
    }
    onAction?.(action);
  };

  const openMenu = showOverflow ? () => menuTrigger.current?.click() : undefined;
  const pressArea = (
    <CardPressArea
      manga={manga}
      density={variant}
      {...optionalPressAreaProps({
        onClick,
        pressButtonProps,
        coverSlot,
        unreadCount,
        sourceLabel,
        statusLabel,
        progressPercent,
        rating,
      })}
      offline={offline}
      inLibrary={inLibrary}
      hasControls={showOverflow || onAction !== undefined}
      onOpenMenu={openMenu}
      onShiftClick={onShiftClick}
      numbers={numbers}
    />
  );
  const overflow = showOverflow ? (
    <OverflowMenu
      title={manga.canonicalTitle}
      items={menuItems ?? buildCardMenuItems(i18n, { inLibrary: saved })}
      {...(sheetItems === undefined ? {} : { sheetItems })}
      plainSheet={plainSheet}
      onAction={openAction}
      triggerRef={menuTrigger}
      placement={variant}
      tabIndex={pressButtonProps?.tabIndex}
      peek={buildCardPeek({ plainSheet, manga, peekArt, sourceLabel, statusLabel })}
    />
  ) : null;

  // Art alone stays uncovered and a news row ends in its count: holding any of them saves it.
  const placement = HEART_PLACEMENT[variant];
  const heart =
    placement === undefined ? null : (
      <CardHeart
        manga={manga}
        saved={saved}
        placement={placement}
        tabIndex={pressButtonProps?.tabIndex}
        onAction={onAction}
        onHold={openMenu}
      />
    );

  return (
    <CardFrame density={variant}>
      {pressArea}
      {heart}
      {overflow}
    </CardFrame>
  );
}

/**
 * A poster card in its loading state: the same 2:3 box, so nothing moves when the card lands.
 * Decorative: the section announces loading once, so every placeholder is aria-hidden. The pulse
 * is opacity only (1.6s) and static under reduced motion.
 */
export function MangaCardSkeleton() {
  return (
    <div aria-hidden="true" data-manga-card-skeleton className="aspect-2/3 w-full">
      <Skeleton className="size-full rounded-box" />
    </div>
  );
}
