import { useLingui } from '@lingui/react/macro';
import { useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@app/design-system';
import type { LibraryEntry, MangaIdentity } from '@app/shared';
import { OverflowMenu } from '@/components/manga/manga-card.js';
import {
  buildCardMenuItems,
  buildLibrarySheetMenuItems,
  CARD_ACTION,
} from '@/features/card-actions/card-menu.js';
import { createLongPress } from '@/lib/long-press.js';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';

/** Runs a title's heart and menu actions. */
export type TitleAction = (manga: MangaIdentity, action: string, entry: LibraryEntry) => void;

export interface TitlePressProps {
  readonly manga: MangaIdentity;
  readonly entry: LibraryEntry;
  readonly onOpen: () => void;
  /** Omitted leaves a plain button with nothing to hold for. */
  readonly onAction?: TitleAction | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

/**
 * A title in a shelf: a tap opens it, and holding it, right-click, Shift+F10 or the menu key opens
 * the same peek and actions as a cover's. Its parent is positioned, for the menu's own button,
 * which only keyboard focus shows.
 */
export function TitlePress({
  manga,
  entry,
  onOpen,
  onAction,
  className,
  children,
}: TitlePressProps) {
  const { i18n } = useLingui();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const longPress = useMemo(() => createLongPress(), []);
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const openMenu = () => menuTrigger.current?.click();
  const handlers =
    onAction === undefined
      ? {
          ...tapGuard.handlers,
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
            if (!tapGuard.shouldSuppressClick(event)) onOpen();
          },
        }
      : {
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
            const suppressedByScroll = tapGuard.shouldSuppressClick(event);
            const swallowedByHold = longPress.swallowsClick(event);
            if (!suppressedByScroll && !swallowedByHold) onOpen();
          },
          onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
            tapGuard.onPointerDown(event);
            longPress.onPointerDown(event, openMenu);
          },
          onPointerMove: (event: React.PointerEvent<HTMLButtonElement>) => {
            tapGuard.onPointerMove(event);
            longPress.onPointerMove(event);
          },
          onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => {
            tapGuard.onPointerUp(event);
            longPress.onPointerEnd();
          },
          onPointerCancel: (event: React.PointerEvent<HTMLButtonElement>) => {
            tapGuard.onPointerCancel(event);
            longPress.onPointerEnd();
          },
          onPointerLeave: longPress.onPointerEnd,
          onTouchStart: tapGuard.onTouchStart,
          onTouchMove: tapGuard.onTouchMove,
          onTouchEnd: tapGuard.onTouchEnd,
          onTouchCancel: tapGuard.onTouchCancel,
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
          sheetItems={buildLibrarySheetMenuItems(i18n, entry)}
          plainSheet
          onAction={(action) =>
            action === CARD_ACTION.open ? onOpen() : onAction(manga, action, entry)
          }
          triggerRef={menuTrigger}
          placement="quiet"
        />
      )}
    </>
  );
}
