import { useLingui } from '@lingui/react/macro';
import { cn } from '@app/design-system';
import { getReducedMotionPreference, togglePop } from '@app/design-system/motion';
import type { MangaId } from '@app/shared';
import { Heart } from 'lucide-react';
import { useLibraryMembership } from '@/stores/useLibraryMembershipStore.js';

export interface LibraryHeartProps {
  readonly mangaId: MangaId;
  readonly title: string;
  /** What the library data says; a tap that is still saving wins over it. */
  readonly saved: boolean;
  /** Follows the card's roving tab stop, so a grid stays one stop plus the active card's own. */
  readonly tabIndex: number | undefined;
  readonly onToggle: (inLibrary: boolean) => void;
}

/**
 * The heart means "in my library" everywhere (DESIGN.md §7.3). A 30px solid disc on the art
 * inside a 44px target; it is the press area's sibling, so a tap never opens the title.
 */
export function LibraryHeart({ mangaId, title, saved, tabIndex, onToggle }: LibraryHeartProps) {
  const { t } = useLingui();
  const inLibrary = useLibraryMembership(mangaId, saved);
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
      className="group/heart absolute top-0 right-0 z-30 grid size-11 cursor-pointer touch-manipulation place-items-center focus-visible:outline-none"
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!inLibrary);
        togglePop(event.currentTarget.firstElementChild, {
          reducedMotion: getReducedMotionPreference(),
        });
      }}
    >
      <span
        className={cn(
          'grid size-7.5 place-items-center rounded-badge group-focus-visible/heart:ring-2 group-focus-visible/heart:ring-ring group-focus-visible/heart:ring-offset-2 group-focus-visible/heart:ring-offset-background',
          inLibrary ? 'bg-primary text-primary-foreground' : 'poster-disc',
        )}
      >
        <Heart aria-hidden="true" className={cn('size-4', inLibrary && 'fill-current')} />
      </span>
    </button>
  );
}
