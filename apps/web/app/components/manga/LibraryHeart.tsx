import { useMemo } from 'react';
import { useLingui } from '@lingui/react/macro';
import { cn } from '@app/design-system';
import { getReducedMotionPreference, togglePop } from '@app/design-system/motion';
import type { MangaId } from '@app/shared';
import { Heart } from '@app/design-system/icons';
import { createLongPress } from '@/lib/long-press.js';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';
import { useLibraryMembership } from '@/stores/useLibraryMembershipStore.js';

export interface LibraryHeartProps {
  readonly mangaId: MangaId;
  readonly title: string;
  /** What the library data says; a tap that is still saving wins over it. */
  readonly saved: boolean;
  /** Follows the card's roving tab stop, so a grid stays one stop plus the active card's own. */
  readonly tabIndex: number | undefined;
  readonly onToggle: (inLibrary: boolean) => void;
  /** Holding the heart, or right-clicking it, peeks like the rest of the cover; never toggles. */
  readonly onHold?: (() => void) | undefined;
  /** On a poster it sits on a disc over the art; a row has no art behind it, so it is plain. */
  readonly placement?: 'poster' | 'row';
}

/**
 * The heart means "in my library" everywhere (DESIGN.md §7.3). A 30px mark inside a 44px target,
 * on a solid disc over a poster's art. It is the press area's sibling, so a tap never opens the
 * title. On a row it wears `progress-fill`, the primary walked to a visible contrast per theme.
 */
export function LibraryHeart({
  mangaId,
  title,
  saved,
  tabIndex,
  onToggle,
  onHold,
  placement = 'poster',
}: LibraryHeartProps) {
  const { t } = useLingui();
  const inLibrary = useLibraryMembership(mangaId, saved);
  const longPress = useMemo(() => createLongPress(), []);
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const hold = () => onHold?.();
  const row = placement === 'row';
  return (
    <button
      type="button"
      data-library-heart
      aria-pressed={inLibrary}
      aria-label={t({
        id: 'mangaCard.libraryHeart',
        comment: 'Toggle button on a cover: pressed means the title is in the library.',
        message: `Save to library: ${title}`,
      })}
      {...(tabIndex === undefined ? {} : { tabIndex })}
      className={cn(
        'group/heart absolute z-30 grid size-11 touch-hold cursor-pointer place-items-center focus-visible:outline-none',
        row ? 'top-1 right-1' : 'top-0 right-0',
      )}
      onPointerDown={(event) => {
        tapGuard.onPointerDown(event);
        longPress.onPointerDown(event, hold);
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
      onContextMenu={(event) => longPress.onContextMenu(event, hold)}
      onClick={(event) => {
        event.stopPropagation();
        const suppressedByScroll = tapGuard.shouldSuppressClick(event);
        const swallowedByHold = longPress.swallowsClick(event);
        if (suppressedByScroll || swallowedByHold) return;
        onToggle(!inLibrary);
        togglePop(event.currentTarget.firstElementChild, {
          reducedMotion: getReducedMotionPreference(),
        });
      }}
    >
      <span
        className={cn(
          'grid size-7.5 place-items-center rounded-badge group-focus-visible/heart:ring-2 group-focus-visible/heart:ring-ring group-focus-visible/heart:ring-offset-2 group-focus-visible/heart:ring-offset-background',
          row && (inLibrary ? 'text-progress-fill' : 'text-muted-foreground'),
          !row && (inLibrary ? 'bg-primary text-primary-foreground' : 'poster-disc'),
        )}
      >
        <Heart
          aria-hidden="true"
          className={cn(row ? 'size-5' : 'size-4', inLibrary && 'fill-current')}
        />
      </span>
    </button>
  );
}
