import type { MouseEvent, PointerEvent, TouchEvent } from 'react';

/** Touch movement beyond this radius (CSS px) is a scroll or drag gesture, not a tap. */
export const TOUCH_TAP_SLOP_PX = 8;

/** A touch landing this soon after an ancestor scroll arrests momentum instead of opening an item. */
export const TOUCH_RECENT_SCROLL_MS = 120;

/** How long a suppressed touch stays armed to swallow its trailing synthetic click. */
const SUPPRESS_CLICK_TTL_MS = 500;

interface ScrollRecord {
  readonly time: number;
  readonly seq: number;
}

let scrollTrackerInstalled = false;
let scrollSeq = 0;
let lastDocumentScroll: ScrollRecord | undefined;
let lastScrollByTarget = new WeakMap<EventTarget, ScrollRecord>();

function isDocumentScrollTarget(target: EventTarget | null): boolean {
  if (target === null || typeof window === 'undefined') return false;
  return (
    !(target instanceof Node) ||
    target === document ||
    target === document.documentElement ||
    target === document.body
  );
}

function recordScroll(event: Event): void {
  scrollSeq += 1;
  const record: ScrollRecord = { time: Date.now(), seq: scrollSeq };
  if (isDocumentScrollTarget(event.target)) {
    lastDocumentScroll = record;
    return;
  }
  if (event.target !== null) {
    lastScrollByTarget.set(event.target, record);
  }
}

function ensureScrollTracker(): void {
  if (scrollTrackerInstalled || typeof window === 'undefined') return;
  scrollTrackerInstalled = true;
  // Capture catches scroll events from every nested scroller (<main>, horizontal rails, lists).
  window.addEventListener('scroll', recordScroll, { capture: true, passive: true });
}

function isWithinWindow(now: number, then: number, windowMs: number): boolean {
  const elapsed = now - then;
  return elapsed >= 0 && elapsed < windowMs;
}

function hasRecentAncestorScroll(element: Element, now: number): boolean {
  if (
    lastDocumentScroll !== undefined &&
    isWithinWindow(now, lastDocumentScroll.time, TOUCH_RECENT_SCROLL_MS)
  ) {
    return true;
  }
  let node: Node | null = element;
  while (node !== null) {
    const record = lastScrollByTarget.get(node);
    if (record !== undefined && isWithinWindow(now, record.time, TOUCH_RECENT_SCROLL_MS)) {
      return true;
    }
    node = node.parentNode;
  }
  return false;
}

function hasAncestorScrolledSince(element: Element, sinceSeq: number): boolean {
  if (lastDocumentScroll !== undefined && lastDocumentScroll.seq > sinceSeq) {
    return true;
  }
  let node: Node | null = element;
  while (node !== null) {
    const record = lastScrollByTarget.get(node);
    if (record !== undefined && record.seq > sinceSeq) {
      return true;
    }
    node = node.parentNode;
  }
  return false;
}

function isTouchPointer(pointerType: string): boolean {
  return pointerType === 'touch' || pointerType === 'pen';
}

/** Clears tracked scroll timestamps between isolated tests. */
export function resetTouchScrollActivity(): void {
  lastDocumentScroll = undefined;
  lastScrollByTarget = new WeakMap<EventTarget, ScrollRecord>();
}

interface TouchTapGuardHandlers<T extends HTMLElement = HTMLElement> {
  readonly onPointerDown: (event: PointerEvent<T>) => void;
  readonly onPointerMove: (event: PointerEvent<T>) => void;
  readonly onPointerUp: (event: PointerEvent<T>) => void;
  readonly onPointerCancel: (event: PointerEvent<T>) => void;
  readonly onTouchStart: (event: TouchEvent<T>) => void;
  readonly onTouchMove: (event: TouchEvent<T>) => void;
  readonly onTouchEnd: (event: TouchEvent<T>) => void;
  readonly onTouchCancel: (event: TouchEvent<T>) => void;
}

export interface TouchTapGuard<
  T extends HTMLElement = HTMLElement,
> extends TouchTapGuardHandlers<T> {
  /** Event handlers ready to spread onto an interactive element without extra pointer logic. */
  readonly handlers: TouchTapGuardHandlers<T>;
  /**
   * Returns `true` (and calls `preventDefault`) when this click is the tail of a touch drag,
   * cancelled touch, or scroll gesture and must not open a title or chapter.
   * Intentional stationary taps, mouse clicks, and keyboard activations (`detail === 0`) pass
   * through immediately with zero added delay.
   */
  readonly shouldSuppressClick: (event: MouseEvent<T>) => boolean;
}

/**
 * Distinguishes intentional stationary touch taps from scroll gestures and momentum-scroll
 * tap-to-stop on mobile browsers (notably iOS Safari over `<main>` and horizontal snap rails).
 */
export function createTouchTapGuard<T extends HTMLElement = HTMLElement>(): TouchTapGuard<T> {
  ensureScrollTracker();

  let activeSource: 'pointer' | 'touch' | null = null;
  let activePointerId: number | null = null;
  let start = { x: 0, y: 0 };
  let downScrollSeq: number | null = null;
  let suppressed = false;

  let pendingSuppression = false;
  let pendingDownScrollSeq: number | null = null;
  let endedAt = -Infinity;

  const clearPending = () => {
    pendingSuppression = false;
    pendingDownScrollSeq = null;
    endedAt = -Infinity;
  };

  const resetAll = () => {
    activeSource = null;
    activePointerId = null;
    downScrollSeq = null;
    suppressed = false;
    clearPending();
  };

  const beginTouch = (
    target: Element,
    x: number,
    y: number,
    source: 'pointer' | 'touch',
    pointerId: number | null,
  ) => {
    ensureScrollTracker();
    clearPending();
    activeSource = source;
    activePointerId = pointerId;
    start = { x, y };
    downScrollSeq = scrollSeq;
    suppressed = hasRecentAncestorScroll(target, Date.now());
  };

  const checkTravel = (x: number, y: number) => {
    if (suppressed) return;
    if (Math.hypot(x - start.x, y - start.y) > TOUCH_TAP_SLOP_PX) {
      suppressed = true;
    }
  };

  const finishTouch = (target: Element, forceSuppress: boolean) => {
    const seq = downScrollSeq;
    const wasSuppressed =
      forceSuppress || suppressed || (seq !== null && hasAncestorScrolledSince(target, seq));
    activeSource = null;
    activePointerId = null;
    downScrollSeq = null;
    suppressed = false;
    pendingSuppression = wasSuppressed;
    pendingDownScrollSeq = seq;
    endedAt = Date.now();
  };

  const matchesActivePointer = (event: PointerEvent<T>): boolean => {
    if (activeSource !== 'pointer' || event.pointerType === 'mouse') return false;
    if (
      activePointerId !== null &&
      event.pointerId !== undefined &&
      event.pointerId !== activePointerId
    ) {
      return false;
    }
    return true;
  };

  const onPointerDown = (event: PointerEvent<T>) => {
    if (!isTouchPointer(event.pointerType)) {
      resetAll();
      return;
    }
    if (event.isPrimary === false) {
      if (activeSource !== null) suppressed = true;
      return;
    }
    beginTouch(
      event.currentTarget,
      event.clientX,
      event.clientY,
      'pointer',
      event.pointerId ?? null,
    );
  };

  const onPointerMove = (event: PointerEvent<T>) => {
    if (!matchesActivePointer(event)) return;
    checkTravel(event.clientX, event.clientY);
  };

  const onPointerUp = (event: PointerEvent<T>) => {
    if (!matchesActivePointer(event)) return;
    checkTravel(event.clientX, event.clientY);
    finishTouch(event.currentTarget, false);
  };

  const onPointerCancel = (event: PointerEvent<T>) => {
    if (!matchesActivePointer(event)) return;
    finishTouch(event.currentTarget, true);
  };

  const onTouchStart = (event: TouchEvent<T>) => {
    if (event.touches.length > 1) {
      if (activeSource !== null) suppressed = true;
      return;
    }
    const touch = event.touches[0];
    if (touch === undefined) return;
    if (activeSource === 'pointer') return;
    beginTouch(event.currentTarget, touch.clientX, touch.clientY, 'touch', null);
  };

  const onTouchMove = (event: TouchEvent<T>) => {
    if (activeSource === null) return;
    if (event.touches.length > 1) {
      suppressed = true;
      return;
    }
    const touch = event.touches[0];
    if (touch === undefined) return;
    checkTravel(touch.clientX, touch.clientY);
  };

  const onTouchEnd = (event: TouchEvent<T>) => {
    const touch = event.changedTouches[0];
    if (activeSource === 'touch') {
      if (touch !== undefined) checkTravel(touch.clientX, touch.clientY);
      finishTouch(event.currentTarget, false);
      return;
    }
    if (
      touch !== undefined &&
      !pendingSuppression &&
      isWithinWindow(Date.now(), endedAt, SUPPRESS_CLICK_TTL_MS) &&
      Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > TOUCH_TAP_SLOP_PX
    ) {
      pendingSuppression = true;
    }
  };

  const onTouchCancel = (event: TouchEvent<T>) => {
    if (activeSource === 'touch') {
      finishTouch(event.currentTarget, true);
      return;
    }
    if (isWithinWindow(Date.now(), endedAt, SUPPRESS_CLICK_TTL_MS)) {
      pendingSuppression = true;
    }
  };

  const shouldSuppressClick = (event: MouseEvent<T>): boolean => {
    // Keyboard activation (Enter / Space) and programmatic .click() carry detail === 0.
    if (event.detail === 0) {
      resetAll();
      return false;
    }

    const now = Date.now();
    let suppress = false;

    if (activeSource !== null) {
      suppress =
        suppressed ||
        (downScrollSeq !== null && hasAncestorScrolledSince(event.currentTarget, downScrollSeq));
    } else if (isWithinWindow(now, endedAt, SUPPRESS_CLICK_TTL_MS)) {
      suppress =
        pendingSuppression ||
        (pendingDownScrollSeq !== null &&
          hasAncestorScrolledSince(event.currentTarget, pendingDownScrollSeq));
    }

    resetAll();
    if (suppress) {
      event.preventDefault();
    }
    return suppress;
  };

  const handlers: TouchTapGuardHandlers<T> = {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel,
  };

  return {
    ...handlers,
    handlers,
    shouldSuppressClick,
  };
}
