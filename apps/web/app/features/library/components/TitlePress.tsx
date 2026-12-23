import { useLingui } from '@lingui/react/macro';
import { useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@app/design-system';
import type { LibraryEntry, MangaIdentity } from '@app/shared';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import { OverflowMenu } from '@/components/manga/manga-card.js';
import { buildCardMenuItems, CARD_ACTION } from '@/features/card-actions/card-menu.js';
import { createLongPress } from '@/lib/long-press.js';

/** Runs a title's heart and menu actions. */
export type TitleAction = (manga: MangaIdentity, action: string, entry: LibraryEntry) => void;

export interface TitlePressProps {
  readonly manga: MangaIdentity;
  readonly entry: LibraryEntry;
  readonly onOpen: () => void;
  /** Omitted leaves a plain button with nothing to hold for. */
  readonly onAction?: TitleAction | undefined;
  readonly menu?: 'card' | 'quiet' | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

/**
 * A title in a shelf: a tap opens it, and holding it, right-click, Shift+F10 or the menu key opens
 * the same peek and actions as a cover's. Its parent is a positioned `group`, for the menu's own
 * button: a `card` shows it on hover, a `quiet` row, whose end is taken, only on keyboard focus.
 */
export function TitlePress({
  manga,
  entry,
  onOpen,
  onAction,
  menu = 'quiet',
  className,
  children,
}: TitlePressProps) {
  const { i18n } = useLingui();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const longPress = useMemo(() => createLongPress(), []);
  const openMenu = () => menuTrigger.current?.click();
  const handlers =
    onAction === undefined
      ? { onClick: onOpen }
      : {
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
            if (!longPress.swallowsClick(event)) onOpen();
          },
          onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) =>
            longPress.onPointerDown(event, openMenu),
          onPointerMove: longPress.onPointerMove,
          onPointerUp: longPress.onPointerEnd,
          onPointerCancel: longPress.onPointerEnd,
          onPointerLeave: longPress.onPointerEnd,
          onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) =>
            longPress.onContextMenu(event, openMenu),
          onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
            if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
              event.preventDefault();
              openMenu();
            }
          },
        };
  return (
    <>
      <button
        type="button"
        className={cn(
          'touch-hold cursor-pointer text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
        {...handlers}
      >
        {children}
      </button>
      {onAction === undefined ? null : (
        <OverflowMenu
          title={manga.canonicalTitle}
          items={buildCardMenuItems(i18n, { entry })}
          onAction={(action) =>
            action === CARD_ACTION.open ? onOpen() : onAction(manga, action, entry)
          }
          triggerRef={menuTrigger}
          placement={menu}
          peek={{
            art: <CachedMangaCardCover manga={manga} className="size-full object-cover" />,
            title: manga.canonicalTitle,
          }}
        />
      )}
    </>
  );
}
