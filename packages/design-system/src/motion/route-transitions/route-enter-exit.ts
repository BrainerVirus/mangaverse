import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

export type RouteTransitionVariant = 'default' | 'reader';

/**
 * Which way a navigation travels through the nav order (proposal m8): forward enters from the
 * inline-end (+8px), back from the inline-start (−8px), and anything outside the tab order is a
 * directionless settle. Placement belongs to the shell, which owns the nav order.
 */
export type RouteDirection = 'forward' | 'back' | 'push' | 'pop' | 'none';

export interface RouteTransitionOptions extends gsap.TimelineVars {
  reducedMotion?: boolean;
  variant?: RouteTransitionVariant;
  direction?: RouteDirection;
}

/**
 * A page that has arrived settles in from almost fully drawn: it is never hidden, so a navigation
 * can never show an empty frame and the new page stays interactive while it settles. Directional
 * tab navigations travel 8px along the nav axis (m8); the reader does not move at all.
 */
const ENTER_FROM_OPACITY = 0.85;
/** Inline styles the enter leaves behind; a leftover transform would trap fixed descendants. */
const ENTER_PROPS = 'opacity,visibility,transform';
/** Route travel (DESIGN.md §5): a tab settle moves 8px, a hierarchical push/pop 12px (<= 24px cap). */
const ROUTE_TRAVEL = 8;
const HIERARCHY_TRAVEL = 12;

function getRouteMotion(variant: RouteTransitionVariant, direction: RouteDirection) {
  if (variant === 'reader') {
    return {
      enterDuration: DURATION.quick,
      exitDuration: DURATION.micro,
      enterEase: EASING.inkOut,
      enterX: 0,
      exitX: 0,
      enterY: 0,
      exitY: -4,
    };
  }

  if (direction === 'push' || direction === 'pop') {
    const enterX = direction === 'push' ? HIERARCHY_TRAVEL : -HIERARCHY_TRAVEL;
    return {
      enterDuration: DURATION.standard,
      exitDuration: DURATION.quick,
      enterEase: EASING.settle,
      enterX,
      exitX: -enterX,
      enterY: 0,
      exitY: 0,
    };
  }

  const enterX = direction === 'forward' ? ROUTE_TRAVEL : direction === 'back' ? -ROUTE_TRAVEL : 0;
  return {
    enterDuration: DURATION.quick,
    // Exits run about 0.65× their entry (micro 90 against quick 140) and decisively.
    exitDuration: DURATION.micro,
    enterEase: EASING.inkOut,
    enterX,
    exitX: -enterX,
    enterY: 0,
    exitY: 0,
  };
}

export function routeEnter(
  target: gsap.TweenTarget,
  vars?: RouteTransitionOptions,
): gsap.core.Timeline {
  const {
    reducedMotion = false,
    variant = 'default',
    direction = 'none',
    ...timelineVars
  } = vars ?? {};
  const motion = getRouteMotion(variant, direction);

  if (reducedMotion) {
    gsap.set(target, { clearProps: ENTER_PROPS });
    return gsap.timeline(timelineVars);
  }

  const timeline = gsap.timeline(timelineVars);
  timeline.fromTo(
    target,
    { opacity: ENTER_FROM_OPACITY, x: motion.enterX, y: motion.enterY },
    {
      opacity: 1,
      x: 0,
      y: 0,
      force3D: true,
      duration: motion.enterDuration / 1000,
      ease: motion.enterEase,
      // A rapid second navigation wins at once; the two enters never fight over the outlet.
      overwrite: 'auto',
      clearProps: ENTER_PROPS,
    },
  );
  return timeline;
}

export function routeExit(
  target: gsap.TweenTarget,
  vars?: RouteTransitionOptions,
): gsap.core.Timeline {
  const {
    reducedMotion = false,
    variant = 'default',
    direction = 'none',
    ...timelineVars
  } = vars ?? {};
  const motion = getRouteMotion(variant, direction);

  if (reducedMotion) {
    gsap.set(target, { autoAlpha: 0, x: motion.exitX, y: motion.exitY });
    return gsap.timeline(timelineVars);
  }

  const timeline = gsap.timeline(timelineVars);
  timeline.to(target, {
    autoAlpha: 0,
    x: motion.exitX,
    y: motion.exitY,
    duration: motion.exitDuration / 1000,
    ease: EASING.decisive,
    // Exits overlap the next view and are never awaited; a new input wins.
    overwrite: 'auto',
  });
  return timeline;
}
