/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type * as Motion from '@app/design-system/motion';

const router = vi.hoisted(() => ({
  /** The URL, which moves as soon as a navigation starts. */
  pathname: '/library',
  /** The page on screen, which moves once the next page has loaded. */
  shown: '/library',
}));

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: router.pathname }),
  useMatches: ({ select }: { select: (matches: { pathname: string }[]) => unknown }) =>
    select([{ pathname: '/' }, { pathname: router.shown }]),
}));

const motion = vi.hoisted(() => ({
  enters: 0,
  reducedMotion: false,
  uaRouteTransition: false,
  coverTravelTransition: false,
  directions: [] as Array<unknown>,
  reducedFlags: [] as Array<boolean | undefined>,
}));

vi.mock('@app/design-system/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof Motion>();
  return {
    ...actual,
    useReducedMotion: () => motion.reducedMotion,
    consumeUaRouteTransition: () => {
      const value = motion.uaRouteTransition;
      motion.uaRouteTransition = false;
      return value;
    },
    consumeCoverTravelTransition: () => {
      const value = motion.coverTravelTransition;
      motion.coverTravelTransition = false;
      return value;
    },
    routeEnter: (...args: Parameters<typeof actual.routeEnter>) => {
      motion.enters += 1;
      motion.directions.push(args[1]?.direction);
      motion.reducedFlags.push(args[1]?.reducedMotion);
      return actual.routeEnter(...args);
    },
  };
});

import { AnimatedRouteOutlet } from '../AnimatedRouteOutlet.js';

afterEach(() => {
  cleanup();
  router.pathname = '/library';
  router.shown = '/library';
  motion.enters = 0;
  motion.reducedMotion = false;
  motion.uaRouteTransition = false;
  motion.coverTravelTransition = false;
  motion.directions = [];
  motion.reducedFlags = [];
});

function outletOf(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement;
}

/** What the outlet paints right now: hidden, or how opaque. */
function paint(outlet: HTMLElement) {
  return {
    hidden: outlet.style.visibility === 'hidden',
    opacity: outlet.style.opacity === '' ? 1 : Number(outlet.style.opacity),
  };
}

describe('AnimatedRouteOutlet', () => {
  it('Given a navigation, Then the page settles in without ever being hidden', () => {
    const { container, rerender } = render(<AnimatedRouteOutlet>Library</AnimatedRouteOutlet>);
    expect(paint(outletOf(container)).hidden).toBe(false);
    expect(paint(outletOf(container)).opacity).toBeGreaterThanOrEqual(0.85);

    router.pathname = '/discover';
    router.shown = '/discover';
    rerender(<AnimatedRouteOutlet>Discover</AnimatedRouteOutlet>);
    expect(paint(outletOf(container)).hidden).toBe(false);
    expect(paint(outletOf(container)).opacity).toBeGreaterThanOrEqual(0.85);
  });

  it('Given the first page, Then it does not animate; a later navigation animates once', () => {
    const { rerender } = render(<AnimatedRouteOutlet>Detail</AnimatedRouteOutlet>);
    // The first paint is already on screen; only a navigation enters.
    expect(motion.enters).toBe(0);

    // The URL moved; the detail page is still on screen while the reader loads.
    router.pathname = '/reader/chapter-1';
    rerender(<AnimatedRouteOutlet>Detail</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(0);

    router.shown = '/reader/chapter-1';
    rerender(<AnimatedRouteOutlet>Reader</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(1);
    rerender(<AnimatedRouteOutlet>Reader</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(1);
  });

  it('Given tab navigations, Then the settle travels along the nav order (m8)', () => {
    const { rerender } = render(<AnimatedRouteOutlet>Library</AnimatedRouteOutlet>);

    // Back toward the start of the order.
    router.shown = '/discover';
    rerender(<AnimatedRouteOutlet>Discover</AnimatedRouteOutlet>);
    expect(motion.directions).toEqual(['back']);

    // Forward into the order.
    router.shown = '/search';
    rerender(<AnimatedRouteOutlet>Search</AnimatedRouteOutlet>);
    expect(motion.directions).toEqual(['back', 'forward']);

    // Outside the tab order there is no direction to travel.
    router.shown = '/reader/chapter-1';
    rerender(<AnimatedRouteOutlet>Reader</AnimatedRouteOutlet>);
    expect(motion.directions).toEqual(['back', 'forward', 'none']);
  });

  it('Given a reducedMotion toggle on the same route, Then it does not replay the fade-in flicker', () => {
    router.pathname = '/settings/app';
    router.shown = '/settings/app';
    const { container, rerender } = render(<AnimatedRouteOutlet>App settings</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(0);

    // Turning reduced motion on clears inline enter props without animating.
    motion.reducedMotion = true;
    rerender(<AnimatedRouteOutlet>App settings</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(1);
    expect(motion.reducedFlags).toEqual([true]);

    // Turning reduced motion off while still on /settings/app must NOT replay routeEnter.
    motion.reducedMotion = false;
    rerender(<AnimatedRouteOutlet>App settings</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(1);
    expect(paint(outletOf(container)).opacity).toBe(1);
  });

  it('Given a browser swipe-back transition, Then routeEnter is skipped so no post-swipe animation plays', () => {
    router.pathname = '/manga/m-1';
    router.shown = '/manga/m-1';
    const { rerender } = render(<AnimatedRouteOutlet>Detail</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(0);

    motion.uaRouteTransition = true;
    router.pathname = '/library';
    router.shown = '/library';
    rerender(<AnimatedRouteOutlet>Library</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(0);

    // A regular navigation afterward animates as usual.
    router.pathname = '/discover';
    router.shown = '/discover';
    rerender(<AnimatedRouteOutlet>Discover</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(1);
  });

  it('Given an active cover-travel view transition, Then routeEnter is skipped to avoid double compositing', () => {
    const { rerender } = render(<AnimatedRouteOutlet>Library</AnimatedRouteOutlet>);
    motion.coverTravelTransition = true;
    router.pathname = '/manga/m-1';
    router.shown = '/manga/m-1';
    rerender(<AnimatedRouteOutlet>Detail</AnimatedRouteOutlet>);
    expect(motion.enters).toBe(0);
  });

  it('Given hierarchical drill-in and back, Then routeEnter uses push and pop directions', () => {
    router.pathname = '/settings';
    router.shown = '/settings';
    const { rerender } = render(<AnimatedRouteOutlet>Settings</AnimatedRouteOutlet>);

    router.pathname = '/backup';
    router.shown = '/backup';
    rerender(<AnimatedRouteOutlet>Backup</AnimatedRouteOutlet>);

    router.pathname = '/settings';
    router.shown = '/settings';
    rerender(<AnimatedRouteOutlet>Settings</AnimatedRouteOutlet>);

    expect(motion.directions).toEqual(['push', 'pop']);
  });
});
