import { gsap } from 'gsap';

import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/**
 * A drum of panels turning around its vertical axis: each `[data-drum-face="{index}"]` is one side
 * of a solid, a quarter turn from its neighbour, seen with the chapter wheel's perspective and
 * falloff. At rest the drum writes no style at all, so the caller's own classes say which face
 * shows; only `transform`, `opacity` and `visibility` are written, and only while it turns.
 */

const PERSPECTIVE_PX = 680;
const FACE_ANGLE_DEG = 90;
/** How much a face a whole turn away has faded, as the wheel's far rows do. */
const FACE_FADE = 0.76;
const FACE_FADE_CURVE = 1.15;
/** Travel before a touch is read as a turn or left to scrolling. */
export const DRUM_SLOP_PX = 10;
/** Past an end the drum only gives this share of the finger's travel. */
const END_GIVE = 0.22;
/** A release faster than this, in px/ms, turns one face however short the drag was. */
const FLICK_PX_PER_MS = 0.35;
/** The finger's speed is read over this much of the end of the drag. */
const VELOCITY_WINDOW_MS = 90;

export interface DrumFaceStyle {
  readonly transform: string;
  readonly opacity: number;
  readonly visible: boolean;
}

/**
 * How one face looks. `offset` is its distance from the front in faces (negative is behind in
 * reading order), `progress` how far the whole drum stands between two faces (0..1), and `width`
 * the face's width. The solid draws back while it turns, so its nearest edge stays on the screen
 * plane and nothing grows past its box.
 */
export function drumFaceStyle(
  offset: number,
  progress: number,
  width: number,
  rtl: boolean,
): DrumFaceStyle {
  const distance = Math.abs(offset);
  const half = width / 2;
  const turn = (progress * Math.PI) / 2;
  const back = half * (Math.cos(turn) + Math.sin(turn));
  const angle = (rtl ? -offset : offset) * FACE_ANGLE_DEG;
  return {
    transform: `perspective(${PERSPECTIVE_PX}px) translateZ(${-back}px) rotateY(${angle}deg) translateZ(${half}px)`,
    opacity: 1 - Math.min(1, distance) ** FACE_FADE_CURVE * FACE_FADE,
    visible: distance < 1,
  };
}

/**
 * Where the drum stands while a finger that travelled `dx` holds it: 1:1 with the finger, one face
 * either way from `base`, and only giving a little past that or past an end.
 */
export function drumDragPosition(input: {
  readonly start: number;
  readonly base: number;
  readonly dx: number;
  readonly width: number;
  readonly count: number;
  readonly rtl: boolean;
}): number {
  const { start, base, dx, width, count, rtl } = input;
  if (width <= 0) return start;
  const raw = start - ((rtl ? -dx : dx) / width || 0);
  const low = Math.max(0, base - 1);
  const high = Math.min(count - 1, base + 1);
  if (raw < low) return low - (low - raw) * END_GIVE;
  if (raw > high) return high + (raw - high) * END_GIVE;
  return raw;
}

/** The face a release settles on. `velocity` is the finger's, in px/ms; positive is rightwards. */
export function drumReleaseTarget(input: {
  readonly position: number;
  readonly base: number;
  readonly velocity: number;
  readonly count: number;
  readonly rtl: boolean;
}): number {
  const { position, base, velocity, count, rtl } = input;
  const forward = rtl ? velocity : -velocity;
  let target = Math.round(position);
  if (forward > FLICK_PX_PER_MS) target = Math.floor(position) + 1;
  else if (forward < -FLICK_PX_PER_MS) target = Math.ceil(position) - 1;
  return Math.max(0, base - 1, Math.min(count - 1, base + 1, target));
}

/** How long the rest of a turn takes: it leaves at the finger's speed (`power3.out` starts at 3x). */
export function drumSettleMs(distancePx: number, speedPxPerMs: number): number {
  if (speedPxPerMs <= 0) return DURATION.standard;
  return Math.max(DURATION.quick, Math.min(DURATION.expressive, (3 * distancePx) / speedPxPerMs));
}

export interface DrumOptions {
  /** Read on every move and turn: a reduced-motion drum changes faces without turning. */
  readonly reducedMotion: () => boolean;
  /** Right to left mirrors the drum: the next face waits on the left. */
  readonly rtl: () => boolean;
  readonly count: () => number;
  /** A swipe chose another face. The caller answers with `show`. */
  readonly onTurn: (index: number) => void;
}

export interface Drum {
  /** Brings a face to the front, turning from wherever the drum stands. Safe to repeat. */
  readonly show: (index: number) => void;
  readonly kill: () => void;
}

interface Drag {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  turning: boolean;
  start: number;
  base: number;
  samples: { readonly x: number; readonly at: number }[];
}

const FACE = '[data-drum-face]';

/** The speed over the end of the drag, so a finger that stopped before lifting is not a flick. */
function releaseVelocity(samples: Drag['samples'], now: number): number {
  const first = samples.find((sample) => now - sample.at <= VELOCITY_WINDOW_MS);
  const last = samples.at(-1);
  if (first === undefined || last === undefined || last.at === first.at) return 0;
  return (last.x - first.x) / (last.at - first.at);
}

/**
 * Turns the drum in `container` by touch or pen. The axis locks after a small travel: a vertical
 * drag is left to the scrolling under it, a sideways one turns the drum and nothing scrolls. The
 * scrolling surfaces inside must allow only vertical panning (`touch-action: pan-y`).
 */
export function createDrum(
  container: HTMLElement,
  { reducedMotion, rtl, count, onTurn }: DrumOptions,
): Drum {
  const state = { position: 0 };
  /** The face the caller last asked for. */
  let shown: number | null = null;
  let drag: Drag | null = null;
  let tween: gsap.core.Tween | null = null;
  /** The speed of the swipe that chose the face the caller is about to show. */
  let thrown = 0;
  let swiped = false;

  const faces = () => [...container.querySelectorAll<HTMLElement>(FACE)];

  const rest = () => {
    for (const face of faces()) {
      face.style.removeProperty('transform');
      face.style.removeProperty('opacity');
      face.style.removeProperty('visibility');
    }
  };

  const paint = () => {
    const width = container.clientWidth;
    const { position } = state;
    const progress = position - Math.floor(position);
    const mirrored = rtl();
    for (const face of faces()) {
      const index = Number(face.dataset['drumFace']);
      const style = drumFaceStyle(index - position, progress, width, mirrored);
      // The face being turned to is never hidden, so focus can move to it at once. Edge-on, it
      // draws nothing with `backface-visibility: hidden`.
      face.style.visibility = style.visible || index === shown ? 'visible' : 'hidden';
      face.style.transform = style.transform;
      face.style.opacity = String(style.opacity);
    }
  };

  const stop = () => {
    tween?.kill();
    tween = null;
  };

  const settle = (index: number, speed: number) => {
    stop();
    if (reducedMotion() || state.position === index) {
      state.position = index;
      rest();
      return;
    }
    const distance = Math.abs(index - state.position) * container.clientWidth;
    paint();
    tween = gsap.to(state, {
      position: index,
      duration: (speed > 0 ? drumSettleMs(distance, speed) : DURATION.expressive) / 1000,
      ease: speed > 0 ? EASING.inkOut : EASING.standardInOut,
      onUpdate: paint,
      onComplete: () => {
        tween = null;
        rest();
      },
    });
  };

  const show = (index: number) => {
    // Already on its way there.
    if (index === shown && tween !== null) return;
    const speed = thrown;
    thrown = 0;
    if (shown === null) state.position = index;
    // A jump over several faces turns in from the one beside the target.
    else if (Math.abs(index - state.position) > 1) {
      state.position = index - Math.sign(index - state.position);
    }
    shown = index;
    if (drag?.turning !== true) settle(index, speed);
  };

  const onDown = (event: PointerEvent) => {
    // A second finger belongs to the drag that is already down.
    if (!event.isPrimary) return;
    swiped = false;
    if (drag !== null || event.pointerType === 'mouse' || count() < 2) return;
    drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      turning: false,
      start: 0,
      base: 0,
      samples: [],
    };
  };

  const onMove = (event: PointerEvent) => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.x;
    if (!drag.turning) {
      const across = Math.abs(dx);
      const along = Math.abs(event.clientY - drag.y);
      if (across <= DRUM_SLOP_PX && along <= DRUM_SLOP_PX) return;
      if (along >= across) {
        drag = null;
        return;
      }
      stop();
      drag.turning = true;
      // A turn caught midway carries on from where it stood.
      drag.start = state.position;
      // A touch or pen stays captured by the row it started on, which bubbles to here.
      drag.base = Math.round(state.position);
    }
    drag.samples = [...drag.samples.slice(-7), { x: event.clientX, at: event.timeStamp }];
    state.position = drumDragPosition({
      start: drag.start,
      base: drag.base,
      dx,
      width: container.clientWidth,
      count: count(),
      rtl: rtl(),
    });
    if (!reducedMotion()) paint();
  };

  const onUp = (event: PointerEvent) => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    const { turning, base, samples } = drag;
    drag = null;
    if (!turning) return;
    swiped = true;
    const cancelled = event.type === 'pointercancel';
    const velocity = cancelled ? 0 : releaseVelocity(samples, event.timeStamp);
    const target = cancelled
      ? (shown ?? base)
      : drumReleaseTarget({
          position: state.position,
          base,
          velocity,
          count: count(),
          rtl: rtl(),
        });
    if (target === shown) {
      settle(target, Math.abs(velocity));
      return;
    }
    thrown = Math.abs(velocity);
    onTurn(target);
  };

  /** While the drum turns, the finger must not scroll what is under it. */
  const onTouchMove = (event: TouchEvent) => {
    if (drag?.turning === true && event.cancelable) event.preventDefault();
  };

  /** The click that may end a swipe is not a tap on the row under the finger. */
  const onClick = (event: MouseEvent) => {
    if (!swiped || event.detail === 0) return;
    swiped = false;
    event.preventDefault();
    event.stopPropagation();
  };

  container.addEventListener('pointerdown', onDown);
  container.addEventListener('pointermove', onMove);
  container.addEventListener('pointerup', onUp);
  container.addEventListener('pointercancel', onUp);
  container.addEventListener('touchmove', onTouchMove, { passive: false });
  container.addEventListener('click', onClick, { capture: true });

  return {
    show,
    kill() {
      stop();
      rest();
      drag = null;
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerup', onUp);
      container.removeEventListener('pointercancel', onUp);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('click', onClick, { capture: true });
    },
  };
}
