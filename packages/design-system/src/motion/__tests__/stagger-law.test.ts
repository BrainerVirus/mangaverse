/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { gsap } from 'gsap';
import { describeMotionModes } from '../../__tests__/motion-modes.js';
import { gridStaggerReveal, REVEAL_START_OPACITY } from '../shell/grid-stagger-reveal.js';
import { cappedStagger, STAGGER } from '../tokens/stagger.js';
import { getReducedMotionPreference } from '../utils/reduced-motion-preference.js';

function items(count: number): HTMLElement[] {
  return Array.from({ length: count }, () => {
    const item = document.createElement('div');
    document.body.append(item);
    return item;
  });
}

const opacity = (item: HTMLElement) => Number(gsap.getProperty(item, 'opacity'));

afterEach(() => {
  document.body.replaceChildren();
});

describe('cappedStagger', () => {
  it('steps 30ms an item and lets every item past the 8th arrive with it', () => {
    const delay = cappedStagger();
    const delays = Array.from({ length: 12 }, (_, index) => Math.round(delay(index) * 1000));
    expect(delays).toEqual([0, 30, 60, 90, 120, 150, 180, 210, 210, 210, 210, 210]);
  });

  it('never spreads a set past the 300ms budget, whatever the step', () => {
    const delay = cappedStagger(90, 8);
    expect(delay(100) * 1000).toBeLessThanOrEqual(STAGGER.maxSpread);
  });

  it('gives a cap of one no stagger at all', () => {
    expect(cappedStagger(30, 1)(5)).toBe(0);
  });
});

describeMotionModes('gridStaggerReveal', (mode) => {
  function revealTwenty() {
    const grid = items(20);
    const reveal = gridStaggerReveal(grid, { reducedMotion: getReducedMotionPreference() });
    return { grid, tween: Array.isArray(reveal) ? reveal[0]! : reveal };
  }

  it.runIf(mode.reduced)('shows every item at once', () => {
    const { grid, tween } = revealTwenty();
    expect(grid.every((item) => opacity(item) === 1)).toBe(true);
    expect(tween.totalDuration()).toBe(0);
  });

  it.runIf(!mode.reduced)(
    'starts every item visible: a reveal never publishes a hidden card',
    () => {
      const grid = items(6);
      const reveal = gridStaggerReveal(grid);
      const tween = Array.isArray(reveal) ? reveal[0]! : reveal;
      // The first painted frame of a new result set is the tween's from-state (useGSAP runs as a
      // layout effect), so the cards must already be visible there: the mobile paint-continuity
      // contract treats an invisible card where the skeleton just was as flicker.
      for (const item of grid) {
        expect(opacity(item)).toBeGreaterThanOrEqual(REVEAL_START_OPACITY);
        expect(opacity(item)).toBeGreaterThan(0);
        expect(getComputedStyle(item).visibility).not.toBe('hidden');
      }
      tween.kill();
    },
  );

  it.runIf(!mode.reduced)('lands a large set within the capped spread', () => {
    const { grid, tween } = revealTwenty();
    // 7 steps of 30ms plus one 220ms rise, no matter how many items there are.
    expect(tween.totalDuration()).toBeCloseTo(0.21 + 0.22, 5);
    tween.pause(0.21 + 0.11);
    expect(opacity(grid[0]!)).toBe(1);
    expect(opacity(grid[7]!)).toBeGreaterThan(0);
    expect(opacity(grid[7]!)).toBeLessThan(1);
    // The 20th item is on the same frame as the 8th: the cap, not a longer queue.
    expect(opacity(grid[19]!)).toBe(opacity(grid[7]!));
    expect(gsap.getProperty(grid[19]!, 'y')).toBe(gsap.getProperty(grid[7]!, 'y'));
    tween.kill();
  });
});
