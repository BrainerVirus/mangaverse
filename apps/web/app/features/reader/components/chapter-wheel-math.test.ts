import { describe, expect, it } from 'vitest';
import {
  WHEEL_OVERSCAN,
  WHEEL_PAGE_STEP,
  WHEEL_SLOT_HEIGHT,
  computeDragCoastIndex,
  computeDragVelocity,
  computeWheelRowProjection,
  computeWheelWindow,
  wheelKeyboardTarget,
  wheelScrollReducer,
} from './chapter-wheel-math.js';

describe('chapter-wheel-math', () => {
  it('Given a short chapter list, When computing the wheel window, Then every row mounts with native snap', () => {
    const win = computeWheelWindow(2 * WHEEL_SLOT_HEIGHT, 12);
    expect(win.virtual).toBe(false);
    expect(win.active).toBe(2);
    expect(win.start).toBe(0);
    expect(win.end).toBe(12);
    expect(win.totalHeight).toBe(12 * WHEEL_SLOT_HEIGHT);
  });

  it('Given 1,500 chapters, When scrolled to the middle, Then only the overscan slice around the active chapter mounts', () => {
    const win = computeWheelWindow(750 * WHEEL_SLOT_HEIGHT, 1500);
    expect(win.virtual).toBe(true);
    expect(win.active).toBe(750);
    expect(win.start).toBe(750 - WHEEL_OVERSCAN);
    expect(win.end).toBe(750 + WHEEL_OVERSCAN + 1);
    expect(win.end - win.start).toBe(WHEEL_OVERSCAN * 2 + 1);
    expect(win.totalHeight).toBe(1500 * WHEEL_SLOT_HEIGHT);
  });

  it('Given 1,500 chapters, When scrolled past either endpoint, Then the window clamps inside valid chapter bounds', () => {
    const top = computeWheelWindow(-200, 1500);
    expect(top.active).toBe(0);
    expect(top.start).toBe(0);
    expect(top.end).toBe(WHEEL_OVERSCAN + 1);

    const bottom = computeWheelWindow(2000 * WHEEL_SLOT_HEIGHT, 1500);
    expect(bottom.active).toBe(1499);
    expect(bottom.start).toBe(1499 - WHEEL_OVERSCAN);
    expect(bottom.end).toBe(1500);
  });

  it('Given standard motion, When projecting wheel rows, Then the centered row is flat and neighbors curve and fade symmetrically', () => {
    const center = computeWheelRowProjection(0, false);
    const above = computeWheelRowProjection(-2, false);
    const below = computeWheelRowProjection(2, false);

    expect(center.opacity).toBe(1);
    expect(center.transform).toContain('rotateX(0deg)');
    expect(center.transform).toContain('scale(1)');

    expect(above.opacity).toBe(below.opacity);
    expect(above.opacity).toBeLessThan(center.opacity);
    expect(above.transform).toContain('rotateX(40.00deg)');
    expect(below.transform).toContain('rotateX(-40.00deg)');
  });

  it('Given reduced motion, When projecting wheel rows, Then every row stays flat without 3D transforms', () => {
    const center = computeWheelRowProjection(0, true);
    const neighbor = computeWheelRowProjection(2, true);

    expect(center.transform).toBe('none');
    expect(neighbor.transform).toBe('none');
    expect(center.opacity).toBe(1);
    expect(neighbor.opacity).toBeLessThan(1);
    expect(neighbor.opacity).toBeGreaterThanOrEqual(0.56);
  });

  it('Given a brisk upward drag release, When computing drag momentum, Then the wheel coasts forward past the drop point', () => {
    const samples = [
      { y: 300, t: 100 },
      { y: 240, t: 130 },
      { y: 180, t: 160 },
    ];
    const velocity = computeDragVelocity(samples, 175);
    expect(velocity).toBeGreaterThan(1.5);

    const dropIndex = 10;
    const coasted = computeDragCoastIndex({
      scrollTop: dropIndex * WHEEL_SLOT_HEIGHT,
      velocityPxPerMs: velocity,
      count: 100,
      reducedMotion: false,
    });
    expect(coasted).toBeGreaterThan(dropIndex + 2);
  });

  it('Given a drag paused before release or reduced motion, When computing the coast target, Then the wheel snaps directly to the nearest row', () => {
    const samples = [
      { y: 300, t: 100 },
      { y: 180, t: 160 },
    ];
    // Held still for 120ms before release -> zero velocity.
    expect(computeDragVelocity(samples, 280)).toBe(0);

    const snapped = computeDragCoastIndex({
      scrollTop: 10 * WHEEL_SLOT_HEIGHT + 12,
      velocityPxPerMs: 2.5,
      count: 100,
      reducedMotion: true,
    });
    expect(snapped).toBe(10);
  });

  it('Given keyboard navigation keys, When resolving the target row, Then arrows, page keys, Home and End clamp to chapter bounds', () => {
    expect(wheelKeyboardTarget('ArrowDown', 0, 50)).toBe(1);
    expect(wheelKeyboardTarget('ArrowUp', 0, 50)).toBe(0);
    expect(wheelKeyboardTarget('PageDown', 5, 50)).toBe(5 + WHEEL_PAGE_STEP);
    expect(wheelKeyboardTarget('PageUp', 5, 50)).toBe(0);
    expect(wheelKeyboardTarget('Home', 25, 50)).toBe(0);
    expect(wheelKeyboardTarget('End', 25, 50)).toBe(49);
    expect(wheelKeyboardTarget('Tab', 25, 50)).toBeUndefined();
  });

  it('Given wheel scroll state transitions, When instant, smooth, divergent, or settle events arrive, Then keyTarget never sticks', () => {
    const start = { top: 0, keyTarget: null, targetOriginTop: null };

    // Instant jump updates top directly and leaves keyTarget cleared.
    const jumped = wheelScrollReducer(start, {
      type: 'target',
      target: 19,
      instant: true,
      fromTop: 0,
    });
    expect(jumped).toEqual({
      top: 19 * WHEEL_SLOT_HEIGHT,
      keyTarget: null,
      targetOriginTop: null,
    });

    // Smooth target keeps keyTarget during intermediate frames and clears on arrival.
    const smooth = wheelScrollReducer(start, {
      type: 'target',
      target: 4,
      instant: false,
      fromTop: 0,
    });
    expect(smooth.keyTarget).toBe(4);
    const mid = wheelScrollReducer(smooth, { type: 'scroll', top: 2 * WHEEL_SLOT_HEIGHT });
    expect(mid.keyTarget).toBe(4);
    expect(mid.top).toBe(2 * WHEEL_SLOT_HEIGHT);

    const arrived = wheelScrollReducer(mid, { type: 'scroll', top: 4 * WHEEL_SLOT_HEIGHT - 1 });
    expect(arrived).toEqual({
      top: 4 * WHEEL_SLOT_HEIGHT - 1,
      keyTarget: null,
      targetOriginTop: null,
    });

    // Divergent scroll outside the smooth travel corridor clears keyTarget immediately.
    const diverged = wheelScrollReducer(mid, { type: 'scroll', top: 12 * WHEEL_SLOT_HEIGHT });
    expect(diverged).toEqual({
      top: 12 * WHEEL_SLOT_HEIGHT,
      keyTarget: null,
      targetOriginTop: null,
    });

    // Settle and user input reconcile any remaining in-flight target.
    const settled = wheelScrollReducer(mid, { type: 'settle', top: 3 * WHEEL_SLOT_HEIGHT });
    expect(settled).toEqual({
      top: 3 * WHEEL_SLOT_HEIGHT,
      keyTarget: null,
      targetOriginTop: null,
    });
    const canceled = wheelScrollReducer(mid, { type: 'user' });
    expect(canceled).toEqual({
      top: 2 * WHEEL_SLOT_HEIGHT,
      keyTarget: null,
      targetOriginTop: null,
    });
  });
});
