/**
 * Pure geometry, virtualization, keyboard and drag-momentum math for the reader's
 * iOS-timer-style chapter scroll wheel (`ChapterWheel`).
 */

/** Fixed 48px slot height (clears the 44px coarse touch target floor). */
export const WHEEL_SLOT_HEIGHT = 48;

/** Rows mounted above and below the centered slot when virtualizing long chapter lists. */
export const WHEEL_OVERSCAN = 10;

/** Minimum pointer travel in pixels before a mouse press becomes a wheel drag. */
export const WHEEL_DRAG_THRESHOLD_PX = 5;

/** PageUp / PageDown jump size in rows. */
export const WHEEL_PAGE_STEP = 10;

const WHEEL_ANGLE_PER_ROW_DEG = 20;
const WHEEL_MAX_ANGLE_DEG = 68;
const WHEEL_CURVE_RAD_PER_ROW = 0.31;
const WHEEL_MAX_DRAG_SPEED_PX_PER_MS = 4;
const WHEEL_DRAG_WINDOW_MS = 90;
const WHEEL_COAST_DURATION_MS = 180;
const WHEEL_MIN_COAST_SPEED_PX_PER_MS = 0.12;

export interface WheelDragSample {
  readonly y: number;
  readonly t: number;
}

export interface WheelScrollState {
  readonly top: number;
  readonly keyTarget: number | null;
  readonly targetOriginTop: number | null;
}

export type WheelScrollEvent =
  | { readonly type: 'scroll'; readonly top: number }
  | {
      readonly type: 'target';
      readonly target: number;
      readonly instant: boolean;
      readonly fromTop: number;
    }
  | { readonly type: 'settle'; readonly top: number }
  | { readonly type: 'user' };

/**
 * Tracks the wheel's scroll offset alongside any in-flight programmatic smooth scroll target
 * (from keyboard stepping or tapping a non-centered row). Instant moves, arrival within 2px,
 * scroll settlement, explicit user input, or a divergent scroll all clear `keyTarget` so active
 * selection, `aria-activedescendant`, and the confirm button never desync.
 */
export function wheelScrollReducer(
  state: WheelScrollState,
  event: WheelScrollEvent,
  slotHeight: number = WHEEL_SLOT_HEIGHT,
): WheelScrollState {
  if (event.type === 'user') {
    return state.keyTarget === null
      ? state
      : { top: state.top, keyTarget: null, targetOriginTop: null };
  }
  if (event.type === 'settle') {
    if (state.keyTarget === null && state.top === event.top) return state;
    return { top: event.top, keyTarget: null, targetOriginTop: null };
  }
  if (event.type === 'target') {
    const targetTop = event.target * slotHeight;
    if (event.instant) {
      if (state.keyTarget === null && state.top === targetTop) return state;
      return { top: targetTop, keyTarget: null, targetOriginTop: null };
    }
    return {
      top: state.top,
      keyTarget: event.target,
      targetOriginTop: event.fromTop,
    };
  }
  if (state.keyTarget === null) {
    return state.top === event.top ? state : { ...state, top: event.top };
  }
  const targetTop = state.keyTarget * slotHeight;
  const reachedTarget = Math.abs(event.top - targetTop) < 2;
  if (reachedTarget) {
    return { top: event.top, keyTarget: null, targetOriginTop: null };
  }
  const originTop = state.targetOriginTop ?? state.top;
  const tolerance = slotHeight / 2;
  const minTop = Math.min(originTop, targetTop) - tolerance;
  const maxTop = Math.max(originTop, targetTop) + tolerance;
  if (event.top < minTop || event.top > maxTop) {
    return { top: event.top, keyTarget: null, targetOriginTop: null };
  }
  return {
    top: event.top,
    keyTarget: state.keyTarget,
    targetOriginTop: state.targetOriginTop,
  };
}

export interface WheelWindow {
  readonly active: number;
  readonly virtual: boolean;
  readonly start: number;
  readonly end: number;
  readonly totalHeight: number;
}

export interface WheelRowProjection {
  readonly transform: string;
  readonly opacity: number;
  readonly distance: number;
}

function clampWheelIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.round(index)));
}

export function wheelIndexAtScrollTop(
  scrollTop: number,
  count: number,
  slotHeight: number = WHEEL_SLOT_HEIGHT,
): number {
  if (count <= 0 || slotHeight <= 0) return 0;
  return clampWheelIndex(scrollTop / slotHeight, count);
}

/**
 * Computes the centered index and mounted slice for the current scroll offset.
 * Short lists mount every row so native `scroll-snap-type: y mandatory` can snap directly;
 * long lists virtualize around the centered slot so 1,000+ chapters stay lightweight.
 */
export function computeWheelWindow(
  scrollTop: number,
  count: number,
  slotHeight: number = WHEEL_SLOT_HEIGHT,
  overscan: number = WHEEL_OVERSCAN,
): WheelWindow {
  const active = wheelIndexAtScrollTop(scrollTop, count, slotHeight);
  const virtual = count > overscan * 2 + 1;
  const start = virtual ? Math.max(0, active - overscan) : 0;
  const end = virtual ? Math.min(count, active + overscan + 1) : count;
  return {
    active,
    virtual,
    start,
    end,
    totalHeight: count * slotHeight,
  };
}

/**
 * Projects a row at signed slot distance `offset` (`0` = centered, negative = above, positive =
 * below) onto a convex drum facing the viewer. Under reduced motion, rows remain completely flat
 * (`transform: 'none'`) with a calm static opacity contrast.
 */
export function computeWheelRowProjection(
  offset: number,
  reducedMotion: boolean,
  slotHeight: number = WHEEL_SLOT_HEIGHT,
): WheelRowProjection {
  const distance = Math.abs(offset);
  if (reducedMotion) {
    const opacity = distance < 0.25 ? 1 : Math.max(0.56, 1 - Math.min(3, distance) * 0.14);
    return {
      transform: 'none',
      opacity: Number(opacity.toFixed(3)),
      distance,
    };
  }

  const clampedDistance = Math.min(4, distance);
  const angle = Math.max(
    -WHEEL_MAX_ANGLE_DEG,
    Math.min(WHEEL_MAX_ANGLE_DEG, -offset * WHEEL_ANGLE_PER_ROW_DEG),
  );
  const scale = Math.max(0.78, 1 - Math.pow(clampedDistance, 1.25) * 0.05);
  const theta = Math.max(-1.2, Math.min(1.2, offset * WHEEL_CURVE_RAD_PER_ROW));
  const radius = slotHeight / WHEEL_CURVE_RAD_PER_ROW;
  const curveY = radius * (Math.sin(theta) - theta);
  const opacity = Math.max(0.24, 1 - Math.pow(clampedDistance / 4.1, 1.15) * 0.76);
  const transform =
    distance < 0.001
      ? 'perspective(680px) translate3d(0, 0px, 0) rotateX(0deg) scale(1)'
      : `perspective(680px) translate3d(0, ${curveY.toFixed(2)}px, 0) rotateX(${angle.toFixed(2)}deg) scale(${scale.toFixed(4)})`;

  return {
    transform,
    opacity: Number(opacity.toFixed(3)),
    distance,
  };
}

/** Target row index for wheel keyboard navigation, or `undefined` if the key is not handled. */
export function wheelKeyboardTarget(
  key: string,
  currentIndex: number,
  count: number,
): number | undefined {
  if (count <= 0) return undefined;
  switch (key) {
    case 'ArrowDown':
      return clampWheelIndex(currentIndex + 1, count);
    case 'ArrowUp':
      return clampWheelIndex(currentIndex - 1, count);
    case 'PageDown':
      return clampWheelIndex(currentIndex + WHEEL_PAGE_STEP, count);
    case 'PageUp':
      return clampWheelIndex(currentIndex - WHEEL_PAGE_STEP, count);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}

/**
 * Estimates scroll velocity (px/ms, positive = scrolling down to later chapters) at `releaseTime`
 * from recent pointer samples. Pausing >= 90ms before releasing drops velocity to 0.
 */
export function computeDragVelocity(
  samples: readonly WheelDragSample[],
  releaseTime: number,
): number {
  if (samples.length < 2) return 0;
  const latest = samples[samples.length - 1]!;
  if (releaseTime - latest.t >= WHEEL_DRAG_WINDOW_MS) return 0;
  let earliest = latest;
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    const candidate = samples[i]!;
    if (latest.t - candidate.t <= WHEEL_DRAG_WINDOW_MS) {
      earliest = candidate;
    } else {
      break;
    }
  }
  const dt = latest.t - earliest.t;
  if (dt < 1) return 0;
  const raw = (earliest.y - latest.y) / dt;
  return Math.max(-WHEEL_MAX_DRAG_SPEED_PX_PER_MS, Math.min(WHEEL_MAX_DRAG_SPEED_PX_PER_MS, raw));
}

/** Projects a mouse-drag release onto the nearest snapped row index. */
export function computeDragCoastIndex({
  scrollTop,
  velocityPxPerMs,
  count,
  reducedMotion,
  slotHeight = WHEEL_SLOT_HEIGHT,
}: {
  readonly scrollTop: number;
  readonly velocityPxPerMs: number;
  readonly count: number;
  readonly reducedMotion: boolean;
  readonly slotHeight?: number;
}): number {
  if (reducedMotion || Math.abs(velocityPxPerMs) < WHEEL_MIN_COAST_SPEED_PX_PER_MS) {
    return wheelIndexAtScrollTop(scrollTop, count, slotHeight);
  }
  return wheelIndexAtScrollTop(
    scrollTop + velocityPxPerMs * WHEEL_COAST_DURATION_MS,
    count,
    slotHeight,
  );
}
