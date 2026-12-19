import { useRef } from 'react';
import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { getMangaCoverUrl, type MangaIdentity } from '@app/shared';
import {
  ActionMenu,
  Badge,
  Button,
  cn,
  Progress,
  Skeleton,
  type ActionMenuEntry,
} from '@app/design-system';
import { captureCoverFlip } from '@app/design-system/motion';
import { Check, EyeOff, MoreHorizontal, ShieldAlert } from 'lucide-react';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { OfflineBadge } from './OfflineBadge.js';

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
  variant?: 'grid' | 'rail' | 'list' | 'compact';
  coverSlot?: React.ReactNode;
  /** Unread chapter count; omitted or zero renders nothing. */
  unreadCount?: number;
  /** Provider display name for the meta row; the caller resolves it (no registry reach). */
  sourceLabel?: string;
  statusLabel?: string;
  progressPercent?: number;
  /** Offline availability for this title; omitted or none/unavailable renders no badge. */
  offline?: OfflineSummary;
  inLibrary?: boolean;
  onAction?: (action: string) => void;
  menuItems?: readonly ActionMenuEntry[];
  showOverflow?: boolean;
  libraryItem?: boolean;
  /** Shift+Click shortcut on the press button; plain click still runs `onClick`. */
  onShiftClick?: (() => void) | undefined;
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

const COVER_DENSITIES: readonly Density[] = ['grid', 'rail'];

function isCoverDensity(density: Density): boolean {
  return COVER_DENSITIES.includes(density);
}

/** The inset cover. `texture-cover` exists only on the no-art placeholder (DESIGN.md §2.6). */
function CoverArt({
  manga,
  slot,
  density,
}: {
  manga: MangaIdentity;
  slot?: React.ReactNode;
  density: Density;
}) {
  const url = getMangaCoverUrl(manga);
  const coverClass = cn(
    'relative overflow-hidden rounded-control bg-muted',
    isCoverDensity(density)
      ? 'aspect-2/3 w-full'
      : density === 'list'
        ? 'h-20 w-14 shrink-0'
        : 'h-16 w-12 shrink-0',
  );
  const fallback = url ? (
    <img
      src={url}
      alt=""
      className="h-full w-full object-cover"
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  ) : (
    <div
      data-cover-placeholder
      className="texture-cover h-full w-full rounded-control bg-muted"
      aria-hidden
    />
  );
  return (
    <div className={coverClass} data-flip-id={manga.id} data-manga-cover>
      {slot ?? fallback}
    </div>
  );
}

/** Whether the offline badge renders for this summary. */
function hasOfflineBadge(offline: OfflineSummary | undefined): offline is OfflineSummary {
  return offline !== undefined && (offline.state === 'complete' || offline.state === 'partial');
}

/**
 * Cover badge plates. Never takes a tap. The offline glyph sits bottom-end: top-end is the
 * overflow button's spot (z-30), so a top-end plate would sit under the menu trigger; unread
 * stays top-start, opposite the offline badge.
 */
function CoverBadges({
  unreadCount,
  offline,
}: {
  unreadCount?: number;
  offline: OfflineSummary | undefined;
}) {
  const { t } = useLingui();
  const count = unreadCount ?? 0;
  const hasUnread = unreadCount !== undefined && unreadCount > 0;
  const showOffline = hasOfflineBadge(offline);
  if (!hasUnread && !showOffline) return null;
  return (
    <>
      {hasUnread ? (
        <div className="pointer-events-none absolute left-2 top-2 z-20">
          <Badge as="span">{t({ id: 'library.unreadCount', message: `${count} unread` })}</Badge>
        </div>
      ) : null}
      {showOffline ? (
        <div className="pointer-events-none absolute right-2 bottom-2 z-20">
          <OfflineBadge summary={offline} />
        </div>
      ) : null}
    </>
  );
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
  density: Density;
  sourceLabel?: string;
  statusLabel?: string;
  inLibrary: boolean;
  unreadCount?: number;
  rating?: CardRating;
  offline?: OfflineSummary | undefined;
}

/** Cover cards carry the offline badge over the cover; row densities put it in the meta row. */
function metaOffline(
  density: Density,
  offline: OfflineSummary | undefined,
): OfflineSummary | undefined {
  return isCoverDensity(density) ? undefined : offline;
}

/** Source · status · in-library · unread (row densities) · offline (row densities) · rating. */
function MetaRow({
  density,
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
  if (!isCoverDensity(density) && unreadCount !== undefined && unreadCount > 0) {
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
  manga: MangaIdentity;
  density: Density;
  sourceLabel?: string;
  statusLabel?: string;
  inLibrary: boolean;
  unreadCount?: number;
  rating?: CardRating;
  progressPercent?: number;
  offline?: OfflineSummary | undefined;
}

/** Title and meta inside the frame. Rail is title-only; compact clamps to one line. */
function CardText({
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
  const { t } = useLingui();
  const coverDensity = isCoverDensity(density);
  const showTags = manga.tags.length > 0 && density !== 'compact' && density !== 'rail';
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', coverDensity && 'w-full px-1 pb-1')}>
      <span
        data-manga-card-title
        className={cn(
          'break-words type-label line-clamp-2',
          density === 'compact' && 'line-clamp-1',
        )}
      >
        {manga.canonicalTitle}
      </span>
      {density !== 'rail' ? (
        <MetaRow
          density={density}
          {...(sourceLabel === undefined ? {} : { sourceLabel })}
          {...(statusLabel === undefined ? {} : { statusLabel })}
          inLibrary={inLibrary}
          {...(unreadCount === undefined ? {} : { unreadCount })}
          {...(rating === undefined ? {} : { rating })}
          offline={metaOffline(density, offline)}
        />
      ) : null}
      {showTags ? (
        <span className="flex flex-wrap gap-1">
          {manga.tags.slice(0, 3).map((tag) => (
            <Badge key={tag.label} as="span" size="meta" variant="outline">
              {tag.label}
            </Badge>
          ))}
        </span>
      ) : null}
      {density !== 'rail' && progressPercent !== undefined ? (
        <Progress
          size="xs"
          tone="primary"
          value={Math.min(100, Math.max(0, progressPercent))}
          aria-label={t({
            id: 'mangaCard.readingProgress',
            comment: 'Accessible name of the reading progress bar on a title card.',
            message: `${manga.canonicalTitle} reading progress`,
          })}
        />
      ) : null}
    </div>
  );
}

interface OverflowMenuProps {
  title: string;
  items: readonly ActionMenuEntry[];
  onAction: (action: string) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

/**
 * The one overflow button (DESIGN.md §6): always shown on a coarse pointer, revealed on
 * hover/focus-within on a fine one, and reachable from the card by Shift+F10, the menu key
 * or right-click (see the card button's handlers).
 */
function OverflowMenu({ title, items, onAction, triggerRef }: OverflowMenuProps) {
  const { t } = useLingui();
  return (
    <div className="pointer-coarse:opacity-100 absolute right-2 top-2 z-30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
      <ActionMenu
        items={items}
        onAction={onAction}
        label={t({
          id: 'mangaCard.actionsFor',
          comment: 'Accessible name of the card actions menu; title follows.',
          message: `Actions for ${title}`,
        })}
        description={t({
          id: 'mangaCard.chooseAction',
          comment: 'Card actions menu description; title follows.',
          message: `Choose an action for ${title}.`,
        })}
        trigger={
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon"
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

/** The cover and its badge plates, relative so plates can pin to cover corners. */
function CoverSection({
  manga,
  density,
  coverSlot,
  unreadCount,
  offline,
}: {
  manga: MangaIdentity;
  density: Density;
  coverSlot?: React.ReactNode;
  unreadCount?: number;
  offline: OfflineSummary | undefined;
}) {
  const coverDensity = isCoverDensity(density);
  return (
    <div className={cn('relative min-w-0', coverDensity && 'min-h-0')}>
      <CoverArt
        manga={manga}
        {...(coverSlot === undefined ? {} : { slot: coverSlot })}
        density={density}
      />
      {coverDensity ? (
        <CoverBadges {...(unreadCount === undefined ? {} : { unreadCount })} offline={offline} />
      ) : null}
    </div>
  );
}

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
  menuTrigger: React.RefObject<HTMLButtonElement | null>;
  onShiftClick?: (() => void) | undefined;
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

/**
 * The pressable card face: cover, title and meta take one tap to open. Shift+F10, the menu
 * key and right-click open the sibling overflow menu instead of the title.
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
  menuTrigger,
  onShiftClick,
}: CardPressAreaProps) {
  const coverDensity = isCoverDensity(density);
  const openMenu = () => menuTrigger.current?.click();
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
    if (event.shiftKey && onShiftClick !== undefined) {
      event.preventDefault();
      onShiftClick();
      return;
    }
    const cover = event.currentTarget.querySelector('[data-flip-id]');
    if (cover !== null) captureCoverFlip(cover);
    onClick?.();
  };
  return (
    <button
      type="button"
      onClick={handlePress}
      onContextMenu={(event) => {
        event.preventDefault();
        openMenu();
      }}
      {...buttonRovingProps(pressButtonProps)}
      onKeyDown={handleKeyDown}
      className={cn(
        'flex min-w-0 flex-1 cursor-pointer flex-col gap-1.5 rounded-control text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
        coverDensity && 'min-h-0',
        (density === 'list' || density === 'compact') && 'flex-row items-center gap-3',
      )}
    >
      <CoverSection
        manga={manga}
        density={density}
        {...(coverSlot === undefined ? {} : { coverSlot })}
        {...(unreadCount === undefined ? {} : { unreadCount })}
        offline={offline}
      />
      <CardText
        manga={manga}
        density={density}
        {...(sourceLabel === undefined ? {} : { sourceLabel })}
        {...(statusLabel === undefined ? {} : { statusLabel })}
        inLibrary={inLibrary}
        {...(unreadCount === undefined ? {} : { unreadCount })}
        {...(rating === undefined ? {} : { rating })}
        {...(progressPercent === undefined ? {} : { progressPercent })}
        offline={offline}
      />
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

export function MangaCard(props: MangaCardProps) {
  return (
    <LocaleScope>
      <LocalizedMangaCard {...props} />
    </LocaleScope>
  );
}

function LocalizedMangaCard({
  manga,
  onClick,
  pressButtonProps,
  variant = 'grid',
  coverSlot,
  unreadCount,
  sourceLabel,
  statusLabel,
  progressPercent,
  offline,
  inLibrary = false,
  onAction,
  menuItems,
  showOverflow = true,
  libraryItem = false,
  onShiftClick,
}: MangaCardProps) {
  const { t, i18n } = useLingui();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const rating = ratingFor(manga, i18n);
  const defaultActions: readonly ActionMenuEntry[] = [
    { value: 'open', label: t({ id: 'mangaCard.openTitle', message: 'Open title' }) },
    { value: 'quick-look', label: t({ id: 'quickLook.title', message: 'Quick look' }) },
    { type: 'separator' },
    {
      value: 'add-to-library',
      label: t({ id: 'discover.addToLibrary', message: 'Add to library' }),
    },
    { value: 'open-source', label: t({ id: 'mangaCard.openSource', message: 'Open source' }) },
  ];
  const libraryActions: readonly ActionMenuEntry[] = [
    { value: 'open', label: t({ id: 'mangaCard.openTitle', message: 'Open title' }) },
    { value: 'quick-look', label: t({ id: 'quickLook.title', message: 'Quick look' }) },
    { type: 'separator' },
    {
      value: 'remove-from-library',
      label: t({ id: 'mangaCard.removeFromLibrary', message: 'Remove from library' }),
      destructive: true,
    },
    { value: 'open-source', label: t({ id: 'mangaCard.openSource', message: 'Open source' }) },
  ];
  const openAction = (action: string) => {
    if (action === 'open') onClick?.();
    // A caller-supplied handler owns Quick look (it knows the library entry id);
    // standalone cards still open the store target themselves.
    if (action === 'quick-look' && onAction === undefined) {
      useQuickLookStore.getState().open({ mangaId: manga.id, manga });
    }
    onAction?.(action);
  };

  return (
    <div
      data-manga-card
      data-density={variant}
      className="press-card rounded-box border-(length:--edge-width) border-edge bg-card shadow-sm hover:shadow-md focus-within:shadow-md"
    >
      <div
        className={cn(
          'group relative flex w-full flex-col overflow-hidden rounded-box p-1.5',
          variant === 'rail' && 'w-36',
          (variant === 'list' || variant === 'compact') && 'flex-row items-center gap-3',
          variant === 'list' && 'min-h-32',
          variant === 'compact' && 'min-h-24',
        )}
      >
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
          menuTrigger={menuTrigger}
          onShiftClick={onShiftClick}
        />
        {showOverflow ? (
          <OverflowMenu
            title={manga.canonicalTitle}
            items={menuItems ?? (libraryItem ? libraryActions : defaultActions)}
            onAction={openAction}
            triggerRef={menuTrigger}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * A grid card in its loading state: the real card frame (edge, padding, 3:4 cover) and the same
 * two text lines (a `type-label` title, a `type-meta` source line) so its box matches a loaded
 * card's. Decorative: the section announces loading once, so every placeholder is aria-hidden.
 * The pulse is opacity only (1.6s) and static under reduced motion.
 */
export function MangaCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      data-manga-card-skeleton
      className="rounded-box border-(length:--edge-width) border-edge bg-card shadow-sm"
    >
      <div className="flex w-full flex-col overflow-hidden rounded-box p-1.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Skeleton className="aspect-2/3 w-full" />
          <div className="flex w-full min-w-0 flex-col gap-1 px-1 pb-1">
            <Skeleton className="type-label block w-4/5">&#8203;</Skeleton>
            <Skeleton className="type-meta block w-1/2">&#8203;</Skeleton>
          </div>
        </div>
      </div>
    </div>
  );
}
