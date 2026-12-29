/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MouseEvent, PointerEvent, TouchEvent } from 'react';
import {
  createTouchTapGuard,
  resetTouchScrollActivity,
  TOUCH_RECENT_SCROLL_MS,
  TOUCH_TAP_SLOP_PX,
} from '../touch-tap-guard.js';

function pointerEvent(
  target: HTMLElement,
  options: {
    x?: number;
    y?: number;
    pointerType?: string;
    isPrimary?: boolean;
    pointerId?: number;
  } = {},
): PointerEvent<HTMLElement> {
  return {
    pointerType: options.pointerType ?? 'touch',
    isPrimary: options.isPrimary ?? true,
    pointerId: options.pointerId ?? 1,
    clientX: options.x ?? 0,
    clientY: options.y ?? 0,
    currentTarget: target,
  } as unknown as PointerEvent<HTMLElement>;
}

function touchEvent(
  target: HTMLElement,
  points: readonly { readonly x: number; readonly y: number }[],
): TouchEvent<HTMLElement> {
  const touches = points.map(({ x, y }) => ({ clientX: x, clientY: y }));
  return {
    touches,
    changedTouches: touches,
    currentTarget: target,
  } as unknown as TouchEvent<HTMLElement>;
}

function clickEvent(target: HTMLElement, detail = 1) {
  const preventDefault = vi.fn<() => void>();
  const event = {
    detail,
    currentTarget: target,
    preventDefault,
  } as unknown as MouseEvent<HTMLElement>;
  return { event, preventDefault };
}

describe('createTouchTapGuard', () => {
  let scroller: HTMLDivElement;
  let siblingScroller: HTMLDivElement;
  let target: HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    resetTouchScrollActivity();
    scroller = document.createElement('div');
    siblingScroller = document.createElement('div');
    target = document.createElement('button');
    scroller.append(target);
    document.body.append(scroller, siblingScroller);
  });

  afterEach(() => {
    resetTouchScrollActivity();
    scroller.remove();
    siblingScroller.remove();
    vi.useRealTimers();
  });

  it('allows an intentional stationary touch tap immediately with zero delay', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 200 }));
    guard.onPointerMove(pointerEvent(target, { x: 103, y: 204 }));
    guard.onPointerUp(pointerEvent(target, { x: 103, y: 204 }));

    const { event, preventDefault } = clickEvent(target);
    expect(guard.shouldSuppressClick(event)).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('allows touch-only stationary taps when pointer events are absent', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onTouchStart(touchEvent(target, [{ x: 80, y: 120 }]));
    guard.onTouchMove(touchEvent(target, [{ x: 84, y: 123 }]));
    guard.onTouchEnd(touchEvent(target, [{ x: 84, y: 123 }]));

    const { event, preventDefault } = clickEvent(target);
    expect(guard.shouldSuppressClick(event)).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it.each([
    ['vertical downward drag', 0, TOUCH_TAP_SLOP_PX + 1],
    ['vertical upward drag', 0, -(TOUCH_TAP_SLOP_PX + 2)],
    ['horizontal left drag', -(TOUCH_TAP_SLOP_PX + 1), 0],
    ['horizontal right drag', TOUCH_TAP_SLOP_PX + 3, 0],
    ['diagonal drag exceeding radius', 6, 6],
  ])('suppresses click after a %s beyond the slop threshold', (_label, dx, dy) => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 200 }));
    guard.onPointerMove(pointerEvent(target, { x: 100 + dx, y: 200 + dy }));
    guard.onPointerUp(pointerEvent(target, { x: 100 + dx, y: 200 + dy }));

    const { event, preventDefault } = clickEvent(target);
    expect(guard.shouldSuppressClick(event)).toBe(true);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it('suppresses click when movement is only observed on pointerup', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 50, y: 50 }));
    guard.onPointerUp(pointerEvent(target, { x: 50, y: 65 }));

    const { event } = clickEvent(target);
    expect(guard.shouldSuppressClick(event)).toBe(true);
  });

  it('suppresses click after touch-only drag beyond slop', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onTouchStart(touchEvent(target, [{ x: 50, y: 50 }]));
    guard.onTouchMove(touchEvent(target, [{ x: 50, y: 70 }]));
    guard.onTouchEnd(touchEvent(target, [{ x: 50, y: 70 }]));

    const { event } = clickEvent(target);
    expect(guard.shouldSuppressClick(event)).toBe(true);
  });

  it('suppresses trailing click after pointercancel or touchcancel', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 40, y: 40 }));
    guard.onPointerCancel(pointerEvent(target, { x: 40, y: 40 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(true);

    guard.onTouchStart(touchEvent(target, [{ x: 40, y: 40 }]));
    guard.onTouchCancel(touchEvent(target, [{ x: 40, y: 40 }]));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(true);
  });

  it('suppresses click on multi-touch gestures', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 40, y: 40, isPrimary: true, pointerId: 1 }));
    guard.onPointerDown(pointerEvent(target, { x: 80, y: 80, isPrimary: false, pointerId: 2 }));
    guard.onPointerUp(pointerEvent(target, { x: 40, y: 40, isPrimary: true, pointerId: 1 }));

    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(true);
  });

  it('suppresses click when an ancestor scrolls during the touch (even with 0px pointer delta)', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    scroller.dispatchEvent(new Event('scroll'));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));

    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(true);
  });

  it('suppresses click when window scrolls between pointerup and synthetic click', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    window.dispatchEvent(new Event('scroll'));

    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(true);
  });

  it('allows an intentional stationary tap immediately after a programmatic scroll with no prior touch', () => {
    const guard = createTouchTapGuard<HTMLElement>();

    // Isolated programmatic scroll (e.g. scrollIntoView, router scroll restoration, Playwright tap auto-scroll).
    scroller.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(20);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);

    // Document/window programmatic scroll also does not arm the momentum window.
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(10);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);

    // A prior stationary tap (without scrolling) followed by a programmatic scroll still allows the next tap.
    scroller.dispatchEvent(new Event('touchstart', { bubbles: true }));
    scroller.dispatchEvent(new Event('touchend', { bubbles: true }));
    vi.advanceTimersByTime(10);
    scroller.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(10);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);
  });

  it('suppresses tap-to-stop during touch-initiated momentum scrolling, then allows taps after scrollend or quiet window', () => {
    const guard = createTouchTapGuard<HTMLElement>();

    // Touch initiates scrolling, then finger lifts while momentum scrolls continue.
    scroller.dispatchEvent(new Event('touchstart', { bubbles: true }));
    scroller.dispatchEvent(new Event('scroll'));
    scroller.dispatchEvent(new Event('touchend', { bubbles: true }));

    // Momentum scroll events arriving within the 120ms chain extend the momentum window.
    vi.advanceTimersByTime(50);
    scroller.dispatchEvent(new Event('scroll'));

    // Touch lands while momentum scrolling is still active (< 120ms after momentum scroll).
    vi.advanceTimersByTime(TOUCH_RECENT_SCROLL_MS - 20);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(true);

    // Once scroll has stopped past the momentum window, an intentional tap opens immediately.
    vi.advanceTimersByTime(TOUCH_RECENT_SCROLL_MS);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);

    // Another touch-initiated momentum chain cleared immediately by scrollend.
    scroller.dispatchEvent(new Event('touchstart', { bubbles: true }));
    scroller.dispatchEvent(new Event('scroll'));
    scroller.dispatchEvent(new Event('touchend', { bubbles: true }));
    vi.advanceTimersByTime(40);
    scroller.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(20);
    scroller.dispatchEvent(new Event('scrollend'));

    // Immediately after scrollend (< 120ms since last scroll), a stationary tap is allowed.
    vi.advanceTimersByTime(10);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);
  });

  it('tracks non-mouse pointer-initiated momentum scrolling while ignoring mouse-pointer scrolls', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    const dispatchPointer = (type: string, pointerType: string, pointerId = 1) => {
      const event = new Event(type, { bubbles: true });
      Object.defineProperty(event, 'pointerType', { value: pointerType });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      scroller.dispatchEvent(event);
    };

    // Mouse pointerdown + scroll must not arm touch momentum suppression.
    dispatchPointer('pointerdown', 'mouse', 1);
    scroller.dispatchEvent(new Event('scroll'));
    dispatchPointer('pointerup', 'mouse', 1);
    vi.advanceTimersByTime(20);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);

    // Touch pointerdown + scroll arms momentum suppression across follow-up momentum scroll events.
    dispatchPointer('pointerdown', 'touch', 2);
    scroller.dispatchEvent(new Event('scroll'));
    dispatchPointer('pointerup', 'touch', 2);
    vi.advanceTimersByTime(40);
    scroller.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(40);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(true);

    // Clearing via scrollend allows the next tap immediately.
    scroller.dispatchEvent(new Event('scrollend'));
    vi.advanceTimersByTime(10);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);
  });

  it('ignores scroll events from unrelated sibling containers', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    siblingScroller.dispatchEvent(new Event('scroll'));

    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    siblingScroller.dispatchEvent(new Event('scroll'));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));

    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);
  });

  it('never suppresses mouse clicks or keyboard activations', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    scroller.dispatchEvent(new Event('scroll'));

    // Mouse click immediately after scroll, even with pointer jitter.
    guard.onPointerDown(pointerEvent(target, { x: 10, y: 10, pointerType: 'mouse' }));
    guard.onPointerMove(pointerEvent(target, { x: 30, y: 40, pointerType: 'mouse' }));
    guard.onPointerUp(pointerEvent(target, { x: 30, y: 40, pointerType: 'mouse' }));
    expect(guard.shouldSuppressClick(clickEvent(target, 1).event)).toBe(false);

    // Keyboard Enter/Space activation (detail === 0) even right after a cancelled touch.
    guard.onPointerDown(pointerEvent(target, { x: 10, y: 10, pointerType: 'touch' }));
    guard.onPointerCancel(pointerEvent(target, { x: 10, y: 30, pointerType: 'touch' }));
    expect(guard.shouldSuppressClick(clickEvent(target, 0).event)).toBe(false);
  });

  it('allows a fresh stationary tap after an earlier cancelled drag without click', () => {
    const guard = createTouchTapGuard<HTMLElement>();
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerMove(pointerEvent(target, { x: 100, y: 140 }));
    guard.onPointerCancel(pointerEvent(target, { x: 100, y: 140 }));

    vi.advanceTimersByTime(50);
    guard.onPointerDown(pointerEvent(target, { x: 100, y: 100 }));
    guard.onPointerUp(pointerEvent(target, { x: 100, y: 100 }));
    expect(guard.shouldSuppressClick(clickEvent(target).event)).toBe(false);
  });
});
