import type { MouseEvent, PointerEvent } from 'react';
import { HOLD_EVENT } from '@app/design-system/motion';

/** How long a finger rests before the hold counts. */
export const LONG_PRESS_MS = 420;
/** A finger that travels further than this is scrolling, not holding. */
const LONG_PRESS_SLOP_PX = 10;

export interface LongPress {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>, onHold: () => void) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  /** Pointer up, cancel or leave: a hold that has not fired yet never will. */
  readonly onPointerEnd: () => void;
  /** Right-click, or the browser's own long press (Android). Runs `onHold` once per press. */
  readonly onContextMenu: (event: MouseEvent<HTMLElement>, onHold: () => void) => void;
  /** Whether this click is the tail of a hold and must not also open what was held. */
  readonly swallowsClick: (event: MouseEvent<HTMLElement>) => boolean;
}

/** A cancelled touch end sends no click. */
const preventClick = (event: TouchEvent) => event.preventDefault();

/**
 * One shared long press for touch and pen: 420ms, cancelled by 10px of travel or by any scroll.
 * iOS Safari sends no `contextmenu` for a hold, so the timer is the only signal there; Android
 * sends both, and the hold still runs once. Pair the element with the `touch-hold` utility.
 */
export function createLongPress(): LongPress {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start = { x: 0, y: 0 };
  let touching = false;
  let held = false;

  const cancel = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    window.removeEventListener('scroll', cancel, true);
  };

  /** The hold may put a sheet under the finger, and the lift would click whatever lies there. */
  const hold = (target: HTMLElement, onHold: () => void) => {
    held = true;
    target.addEventListener('touchend', preventClick, { once: true, passive: false });
    target.dispatchEvent(new CustomEvent(HOLD_EVENT, { bubbles: true }));
    onHold();
  };

  return {
    onPointerDown(event, onHold) {
      cancel();
      held = false;
      // Left behind when the browser cancelled the touch that held.
      event.currentTarget.removeEventListener('touchend', preventClick);
      touching = event.pointerType === 'touch' || event.pointerType === 'pen';
      if (!touching || !event.isPrimary) return;
      const target = event.currentTarget;
      start = { x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        cancel();
        if (target.isConnected) hold(target, onHold);
      }, LONG_PRESS_MS);
      // Momentum or a nested scroller can move the page without moving this pointer.
      window.addEventListener('scroll', cancel, { capture: true, passive: true });
    },
    onPointerMove(event) {
      if (timer === undefined) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_SLOP_PX) {
        cancel();
      }
    },
    onPointerEnd() {
      cancel();
      touching = false;
    },
    onContextMenu(event, onHold) {
      event.preventDefault();
      cancel();
      if (held) return;
      if (touching) hold(event.currentTarget, onHold);
      else onHold();
    },
    swallowsClick(event) {
      // A keyboard click has no detail and is never the end of a hold.
      const swallowed = held && event.detail !== 0;
      held = false;
      return swallowed;
    },
  };
}
