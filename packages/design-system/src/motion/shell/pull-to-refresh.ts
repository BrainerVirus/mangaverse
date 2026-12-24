import { gsap } from 'gsap';

import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/** Where the content rests while a refresh runs, and how far a pull must bring it to start one. */
export const PULL_HOLD_PX = 56;
/** The furthest the content follows a finger, however long the pull. */
const PULL_LIMIT_PX = 110;
/** Travel before a touch is read as a pull, a scroll or a sideways swipe. */
const PULL_SLOP_PX = 6;
/** A refresh that did not start by now (no database yet) never will: the content goes back. */
const START_GRACE_MS = 400;
/** Bubbles from an element whose long press has fired: that touch is spent and may not pull too. */
export const HOLD_EVENT = 'mangaverse:hold';
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/** Whether something is open over the page. An overlay that stays mounted while closed is hidden. */
function overlayOpen(): boolean {
  return [...document.querySelectorAll(OVERLAYS)].some((node) => node.closest('[hidden]') === null);
}

/** How far the content moves for a finger that travelled `distance`: ever more slowly. */
export function pullOffset(distance: number): number {
  return PULL_LIMIT_PX * (1 - Math.exp(-Math.max(0, distance) / 160));
}

export interface PullToRefreshOptions {
  /** The element that scrolls; a pull only starts at its very top. */
  readonly scroller: HTMLElement;
  /** Moves with the finger. */
  readonly content: HTMLElement;
  /** Fades in above the content; `data-armed` is set on it once letting go would refresh. */
  readonly indicator: HTMLElement;
  readonly enabled: () => boolean;
  readonly reducedMotion: () => boolean;
  readonly onRefresh: () => void;
}

export interface PullToRefresh {
  /** Rests the content below the indicator while a refresh runs, whoever started it. */
  readonly hold: (refreshing: boolean, animate: boolean) => void;
  readonly kill: () => void;
}

/**
 * Pull to refresh for one scroll container, by touch only. `touchmove` is not passive: at the top,
 * a downward pull is taken from the browser, whose own rubber band or page reload would answer it.
 * It moves only transforms, so nothing re-renders or shifts, and none is left behind at rest.
 */
export function createPullToRefresh({
  scroller,
  content,
  indicator,
  enabled,
  reducedMotion,
  onRefresh,
}: PullToRefreshOptions): PullToRefresh {
  let start: { readonly x: number; readonly y: number } | null = null;
  let pulling = false;
  let offset = 0;
  let holding = false;
  let grace: ReturnType<typeof setTimeout> | undefined;

  const place = (next: number) => {
    offset = next;
    gsap.killTweensOf([content, indicator]);
    gsap.set(content, { y: next });
    gsap.set(indicator, { opacity: Math.min(1, next / 50) });
  };
  const settle = (next: number, animate = true) => {
    offset = next;
    const duration = animate && !reducedMotion() ? DURATION.standard / 1000 : 0;
    const rest = next === 0;
    gsap.to(content, {
      y: next,
      duration,
      ease: EASING.inkOut,
      overwrite: true,
      // A leftover transform would trap fixed descendants inside the page.
      ...(rest ? { clearProps: 'transform' } : {}),
    });
    gsap.to(indicator, { opacity: rest ? 0 : 1, duration, ease: EASING.inkOut, overwrite: true });
    delete indicator.dataset['armed'];
  };

  /** Drops the touch in progress; the page goes back to where it rested before it. */
  const cancel = () => {
    const pulled = pulling;
    start = null;
    pulling = false;
    if (pulled) settle(holding ? PULL_HOLD_PX : 0);
  };

  const onStart = (event: TouchEvent) => {
    const [touch] = event.touches;
    const target = event.target instanceof Element ? event.target : null;
    // A second finger ends the pull: this is a pinch now, and no touch end will finish it.
    cancel();
    if (
      touch === undefined ||
      event.touches.length > 1 ||
      scroller.scrollTop > 0 ||
      !enabled() ||
      overlayOpen() ||
      target?.closest('[role="slider"]')
    ) {
      return;
    }
    start = { x: touch.clientX, y: touch.clientY };
  };
  const onMove = (event: TouchEvent) => {
    const [touch] = event.touches;
    if (start === null || touch === undefined) return;
    if (overlayOpen()) {
      cancel();
      return;
    }
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!pulling) {
      if (dy < 0 || Math.abs(dx) > Math.max(PULL_SLOP_PX, dy) || !event.cancelable) {
        start = null;
        return;
      }
      if (dy <= Math.abs(dx)) return;
      pulling = dy > PULL_SLOP_PX;
    }
    if (event.cancelable) event.preventDefault();
    if (!pulling) return;
    place(pullOffset(dy - PULL_SLOP_PX));
    if (offset > PULL_HOLD_PX) indicator.dataset['armed'] = '';
    else delete indicator.dataset['armed'];
  };
  const onEnd = (event: TouchEvent) => {
    const refresh =
      pulling &&
      event.type !== 'touchcancel' &&
      offset > PULL_HOLD_PX &&
      enabled() &&
      !overlayOpen();
    if (!refresh) {
      cancel();
      return;
    }
    start = null;
    pulling = false;
    settle(PULL_HOLD_PX);
    onRefresh();
    clearTimeout(grace);
    grace = setTimeout(() => {
      if (!holding) settle(0);
    }, START_GRACE_MS);
  };

  scroller.addEventListener('touchstart', onStart, { passive: true });
  scroller.addEventListener('touchmove', onMove, { passive: false });
  scroller.addEventListener('touchend', onEnd);
  scroller.addEventListener('touchcancel', onEnd);
  scroller.addEventListener(HOLD_EVENT, cancel);

  return {
    hold(refreshing, animate) {
      if (refreshing === holding) return;
      holding = refreshing;
      clearTimeout(grace);
      settle(refreshing ? PULL_HOLD_PX : 0, animate);
    },
    kill() {
      clearTimeout(grace);
      scroller.removeEventListener('touchstart', onStart);
      scroller.removeEventListener('touchmove', onMove);
      scroller.removeEventListener('touchend', onEnd);
      scroller.removeEventListener('touchcancel', onEnd);
      scroller.removeEventListener(HOLD_EVENT, cancel);
      gsap.killTweensOf([content, indicator]);
      gsap.set(content, { clearProps: 'transform' });
      gsap.set(indicator, { clearProps: 'opacity' });
    },
  };
}
