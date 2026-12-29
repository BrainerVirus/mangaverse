import { gsap } from 'gsap';

import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/** The room a revealed action takes: a 92px button. */
export const SWIPE_ACTION_PX = 92;
/** Travel before a touch is read as a swipe. It equals a long press's slop, so one ends the other. */
const SWIPE_SLOP_PX = 10;
/** A swipe to the right this long runs the start action when let go. */
const SWIPE_START_PX = 76;
/** Past here a swipe to the right only gives a little: there is nothing more to reveal. */
const SWIPE_START_LIMIT_PX = 110;
/** A swipe to the left past this share of the row runs the end action when let go. */
const SWIPE_END_SHARE = 0.45;
/** So does a flick faster than this, in px/ms. */
const SWIPE_FLICK = 0.9;

/** `end` is the swipe to the left that reveals the far edge; `start` the one to the right. */
export type SwipeSide = 'start' | 'end';

export interface SwipeRelease {
  /** Where the row's face is, in px; negative is to the left. */
  readonly offset: number;
  /** The row's width in px. */
  readonly width: number;
  /** The release velocity in px/ms; negative is to the left. */
  readonly velocity: number;
}

export type SwipeOutcome = 'close' | 'reveal' | SwipeSide;

/** What letting go does: run an action, leave the end action showing, or put the row back. */
export function swipeOutcome({ offset, width, velocity }: SwipeRelease): SwipeOutcome {
  if (offset > SWIPE_START_PX) return 'start';
  if (offset >= 0) return 'close';
  if (velocity < -SWIPE_FLICK || -offset > width * SWIPE_END_SHARE) return 'end';
  return -offset > SWIPE_ACTION_PX / 2 ? 'reveal' : 'close';
}

/** How far the face follows a finger that travelled `distance` from the row's place. */
function swipeOffset(distance: number): number {
  if (distance <= SWIPE_START_LIMIT_PX) return distance;
  return SWIPE_START_LIMIT_PX + (distance - SWIPE_START_LIMIT_PX) * 0.2;
}

export interface SwipeRowsOptions {
  readonly reducedMotion: () => boolean;
  readonly enabled: () => boolean;
  /**
   * Runs a row's action. For `end` the face has left by then; if the row is still there once the
   * promise settles (the delete failed), its face comes back.
   */
  readonly onAction: (row: HTMLElement, side: SwipeSide) => void | Promise<void>;
}

export interface SwipeRows {
  /** Slides a row out and runs its end action, for the revealed button. */
  readonly dismiss: (row: HTMLElement) => void;
  readonly kill: () => void;
}

interface Swipe {
  readonly row: HTMLElement;
  readonly face: HTMLElement;
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  /** Where the face stood at the press. */
  readonly from: number;
  readonly width: number;
  dragging: boolean;
  offset: number;
  samples: { readonly x: number; readonly at: number }[];
}

const FACE = '[data-swipe-face]';
const ROW = '[data-swipe-row]';

/** The speed over the last 80ms, so a finger that stopped before lifting is not a flick. */
function velocityOf(samples: Swipe['samples'], now: number): number {
  const first = samples.find((sample) => now - sample.at <= 80);
  const last = samples.at(-1);
  if (first === undefined || last === undefined || last.at === first.at) return 0;
  return (last.x - first.x) / (last.at - first.at);
}

/**
 * Swipe actions for a list of rows, by touch or pen; one listener set serves the whole list. Each
 * `[data-swipe-row]` holds its actions behind an opaque `[data-swipe-face]` that carries the
 * `swipe-face` utility, so vertical scrolling stays the browser's. The row gets
 * `data-swipe-start` or `data-swipe-end` while that side's action shows and `data-armed` once
 * letting go would run it; only the face's transform moves, so nothing re-renders or shifts.
 */
export function createSwipeRows(
  list: HTMLElement,
  { reducedMotion, enabled, onAction }: SwipeRowsOptions,
): SwipeRows {
  let swipe: Swipe | null = null;
  let open: HTMLElement | null = null;
  /** This press swiped a row or closed another one, so the click it may still send does nothing. */
  let spent = false;

  const faceOf = (row: HTMLElement) => row.querySelector<HTMLElement>(FACE);
  const seconds = (duration: number) => (reducedMotion() ? 0 : duration / 1000);

  const reset = (row: HTMLElement) => {
    delete row.dataset['swipeStart'];
    delete row.dataset['swipeEnd'];
    delete row.dataset['armed'];
  };
  const show = (row: HTMLElement, side: SwipeSide) => {
    delete row.dataset[side === 'end' ? 'swipeStart' : 'swipeEnd'];
    row.dataset[side === 'end' ? 'swipeEnd' : 'swipeStart'] = '';
  };
  const close = (row: HTMLElement) => {
    if (open === row) open = null;
    delete row.dataset['armed'];
    const face = faceOf(row);
    if (face === null) return;
    gsap.to(face, {
      x: 0,
      duration: seconds(DURATION.standard),
      ease: EASING.settle,
      overwrite: true,
      clearProps: 'transform',
      onComplete: reset,
      onCompleteParams: [row],
    });
  };
  const reveal = (row: HTMLElement, face: HTMLElement) => {
    open = row;
    delete row.dataset['armed'];
    gsap.to(face, {
      x: -SWIPE_ACTION_PX,
      duration: seconds(DURATION.standard),
      ease: EASING.settle,
      overwrite: true,
    });
  };
  const run = async (row: HTMLElement, side: SwipeSide) => {
    await Promise.resolve(onAction(row, side)).catch(() => undefined);
    if (side === 'end' && row.isConnected) close(row);
  };
  const dismiss = (row: HTMLElement) => {
    const face = faceOf(row);
    if (face === null) return;
    if (open === row) open = null;
    show(row, 'end');
    gsap.to(face, {
      x: -row.offsetWidth,
      duration: seconds(DURATION.quick),
      ease: EASING.decisive,
      overwrite: true,
      onComplete: () => void run(row, 'end'),
    });
  };

  const onDown = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const face = target?.closest<HTMLElement>(FACE) ?? null;
    const row = face?.closest<HTMLElement>(ROW) ?? null;
    // A second finger belongs to the press that is already down.
    if (!event.isPrimary) return;
    spent = open !== null && open !== row;
    if (open !== null && spent) close(open);
    if (swipe !== null || event.pointerType === 'mouse') return;
    if (face === null || row === null || !list.contains(row) || !enabled()) return;
    swipe = {
      row,
      face,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      from: open === row ? -SWIPE_ACTION_PX : 0,
      width: row.offsetWidth,
      dragging: false,
      offset: 0,
      samples: [],
    };
  };
  const onMove = (event: PointerEvent) => {
    if (swipe === null || event.pointerId !== swipe.pointerId) return;
    const dx = event.clientX - swipe.x;
    if (!swipe.dragging) {
      const dy = Math.abs(event.clientY - swipe.y);
      if (dy > SWIPE_SLOP_PX && dy >= Math.abs(dx)) swipe = null;
      if (swipe === null || Math.abs(dx) <= SWIPE_SLOP_PX) return;
      swipe.dragging = true;
      gsap.killTweensOf(swipe.face);
      swipe.face.setPointerCapture?.(swipe.pointerId);
    }
    swipe.samples = [...swipe.samples.slice(-7), { x: event.clientX, at: event.timeStamp }];
    swipe.offset = swipeOffset(swipe.from + dx);
    gsap.set(swipe.face, { x: swipe.offset });
    const { row, offset, width } = swipe;
    show(row, offset < 0 ? 'end' : 'start');
    const outcome = swipeOutcome({ offset, width, velocity: 0 });
    if (outcome === 'start' || outcome === 'end') row.dataset['armed'] = '';
    else delete row.dataset['armed'];
  };
  const onUp = (event: PointerEvent) => {
    if (swipe === null || event.pointerId !== swipe.pointerId) return;
    const { row, face, offset, width, samples, dragging, from } = swipe;
    swipe = null;
    if (!dragging) return;
    spent = true;
    if (event.type === 'pointercancel') {
      if (from < 0) reveal(row, face);
      else close(row);
      return;
    }
    const outcome = swipeOutcome({
      offset,
      width,
      velocity: velocityOf(samples, event.timeStamp),
    });
    if (outcome === 'end') {
      dismiss(row);
    } else if (outcome === 'reveal') {
      reveal(row, face);
    } else {
      close(row);
      if (outcome === 'start') void run(row, 'start');
    }
  };
  /** The click that ends a swipe, and a tap on a row that shows its action, only put it back. */
  const onClick = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target === null || target.closest(FACE) === null || event.detail === 0) return;
    const tappedOpen = open !== null && open === target.closest(ROW);
    if (!tappedOpen && !spent) return;
    event.preventDefault();
    event.stopPropagation();
    if (!spent && open !== null) close(open);
  };

  list.addEventListener('pointerdown', onDown);
  list.addEventListener('pointermove', onMove);
  list.addEventListener('pointerup', onUp);
  list.addEventListener('pointercancel', onUp);
  list.addEventListener('click', onClick, { capture: true });

  return {
    dismiss,
    kill() {
      list.removeEventListener('pointerdown', onDown);
      list.removeEventListener('pointermove', onMove);
      list.removeEventListener('pointerup', onUp);
      list.removeEventListener('pointercancel', onUp);
      list.removeEventListener('click', onClick, { capture: true });
      for (const face of list.querySelectorAll<HTMLElement>(FACE)) {
        gsap.killTweensOf(face);
        gsap.set(face, { clearProps: 'transform' });
      }
      for (const row of list.querySelectorAll<HTMLElement>(ROW)) reset(row);
      swipe = null;
      open = null;
    },
  };
}
