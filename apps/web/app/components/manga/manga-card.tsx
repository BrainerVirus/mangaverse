import { useRef } from 'react';
import { getMangaCoverUrl, type MangaIdentity } from '@app/shared';
import { ActionMenu, Badge, Button, cn, Progress, type ActionMenuEntry } from '@app/design-system';
import { Check, Download, EyeOff, MoreHorizontal, ShieldAlert } from 'lucide-react';

export interface MangaCardProps {
  manga: MangaIdentity;
  onClick?: () => void;
  variant?: 'grid' | 'rail' | 'list' | 'compact';
  coverSlot?: React.ReactNode;
  /** Unread chapter count; omitted or zero renders nothing. */
  unreadCount?: number;
  /** Provider display name for the meta row; the caller resolves it (no registry reach). */
  sourceLabel?: string;
  statusLabel?: string;
  progressPercent?: number;
  offline?: boolean;
  inLibrary?: boolean;
  onAction?: (action: string) => void;
  menuItems?: readonly ActionMenuEntry[];
  showOverflow?: boolean;
  libraryItem?: boolean;
}

type Density = NonNullable<MangaCardProps['variant']>;

function ratingLabel(manga: MangaIdentity): string | undefined {
  if (manga.contentRating === 'safe' || manga.contentRating === 'unknown') return undefined;
  return `${manga.contentRating.charAt(0).toUpperCase()}${manga.contentRating.slice(1)}`;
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
      ? 'aspect-3/4 w-full'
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

/** Cover badge plate: unread stamp top-start, offline glyph top-end. Never takes a tap. */
function CoverBadges({ unreadCount, offline }: { unreadCount?: number; offline: boolean }) {
  const hasUnread = unreadCount !== undefined && unreadCount > 0;
  if (!hasUnread && !offline) return null;
  return (
    <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex items-start justify-between gap-1">
      {hasUnread ? <Badge as="span">{unreadCount} unread</Badge> : <span />}
      {offline ? (
        <Badge as="span" variant="secondary" icon={<Download aria-hidden="true" />}>
          Offline
        </Badge>
      ) : null}
    </div>
  );
}

/** Content rating in the meta row as `caution` (DESIGN.md §7.3): glyph + word, never colour alone. */
function RatingBadge({ label }: { label: string }) {
  const icon =
    label.toLowerCase() === 'explicit' ? (
      <ShieldAlert aria-hidden="true" />
    ) : (
      <EyeOff aria-hidden="true" />
    );
  return (
    <Badge as="span" variant="caution" size="meta" icon={icon}>
      {label}
    </Badge>
  );
}

function InLibraryBadge() {
  return (
    <Badge as="span" variant="secondary" size="meta" icon={<Check aria-hidden="true" />}>
      In library
    </Badge>
  );
}

interface MetaRowProps {
  density: Density;
  sourceLabel?: string;
  statusLabel?: string;
  inLibrary: boolean;
  unreadCount?: number;
  rating?: string;
}

/** Source · status · in-library · unread (row densities) · rating, joined by middots. */
function MetaRow({
  density,
  sourceLabel,
  statusLabel,
  inLibrary,
  unreadCount,
  rating,
}: MetaRowProps) {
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
  if (statusLabel) push(<span key="status">{statusLabel}</span>);
  if (inLibrary) push(<InLibraryBadge key="in-library" />);
  if (!isCoverDensity(density) && unreadCount !== undefined && unreadCount > 0) {
    push(
      <Badge key="unread" as="span" size="meta">
        {unreadCount} unread
      </Badge>,
    );
  }
  if (rating) push(<RatingBadge key="rating" label={rating} />);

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
  rating?: string;
  progressPercent?: number;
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
}: CardTextProps) {
  const coverDensity = isCoverDensity(density);
  const showTags = manga.tags.length > 0 && density !== 'compact' && density !== 'rail';
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', coverDensity && 'w-full px-1 pb-1')}>
      <span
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
          aria-label={`${manga.canonicalTitle} reading progress`}
        />
      ) : null}
    </div>
  );
}

const DEFAULT_ACTIONS: readonly ActionMenuEntry[] = [
  { value: 'open', label: 'Open title' },
  { type: 'separator' },
  { value: 'add-to-library', label: 'Add to library' },
  { value: 'open-source', label: 'Open source' },
];

const LIBRARY_ACTIONS: readonly ActionMenuEntry[] = [
  { value: 'open', label: 'Open title' },
  { type: 'separator' },
  { value: 'remove-from-library', label: 'Remove from library', destructive: true },
  { value: 'open-source', label: 'Open source' },
];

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
  return (
    <div className="pointer-coarse:opacity-100 absolute right-2 top-2 z-30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
      <ActionMenu
        items={items}
        onAction={onAction}
        label={`Actions for ${title}`}
        description={`Choose an action for ${title}.`}
        trigger={
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`More actions for ${title}`}
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        }
      />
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
  statusLabel,
  progressPercent,
  offline = false,
  inLibrary = false,
  onAction,
  menuItems = DEFAULT_ACTIONS,
  showOverflow = true,
  libraryItem = false,
}: MangaCardProps) {
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const rating = ratingLabel(manga);
  const coverDensity = isCoverDensity(variant);

  const openAction = (action: string) => {
    if (action === 'open') onClick?.();
    onAction?.(action);
  };
  const openMenu = () => menuTrigger.current?.click();
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault();
      openMenu();
    }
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
        <button
          type="button"
          onClick={onClick}
          onContextMenu={(event) => {
            event.preventDefault();
            openMenu();
          }}
          onKeyDown={handleKeyDown}
          className={cn(
            'flex min-w-0 flex-1 cursor-pointer flex-col gap-1.5 rounded-control text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
            coverDensity && 'min-h-0',
            (variant === 'list' || variant === 'compact') && 'flex-row items-center gap-3',
          )}
        >
          <div className={cn('relative min-w-0', coverDensity && 'min-h-0')}>
            <CoverArt
              manga={manga}
              {...(coverSlot === undefined ? {} : { slot: coverSlot })}
              density={variant}
            />
            {coverDensity ? (
              <CoverBadges
                {...(unreadCount === undefined ? {} : { unreadCount })}
                offline={offline}
              />
            ) : null}
          </div>
          <CardText
            manga={manga}
            density={variant}
            {...(sourceLabel === undefined ? {} : { sourceLabel })}
            {...(statusLabel === undefined ? {} : { statusLabel })}
            inLibrary={inLibrary}
            {...(unreadCount === undefined ? {} : { unreadCount })}
            {...(rating === undefined ? {} : { rating })}
            {...(progressPercent === undefined ? {} : { progressPercent })}
          />
        </button>
        {showOverflow ? (
          <OverflowMenu
            title={manga.canonicalTitle}
            items={libraryItem ? LIBRARY_ACTIONS : menuItems}
            onAction={openAction}
            triggerRef={menuTrigger}
          />
        ) : null}
      </div>
    </div>
  );
}
