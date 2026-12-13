/**
 * @vitest-environment jsdom
 */
import { expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { describeMotionModes } from '../../__tests__/motion-modes.js';
import { useReducedMotion } from '../hooks/use-reduced-motion.js';
import {
  getReducedMotionPreference,
  REDUCED_MOTION_ATTRIBUTE,
} from '../utils/reduced-motion-preference.js';

describeMotionModes('reduced-motion reach', (mode) => {
  it('GSAP callbacks and React read the same preference', () => {
    expect(getReducedMotionPreference()).toBe(mode.reduced);
    expect(renderHook(() => useReducedMotion()).result.current).toBe(mode.reduced);
  });

  it('CSS sees the in-app preference through the root attribute (the OS reaches it by media query)', () => {
    const attribute = document.documentElement.getAttribute(REDUCED_MOTION_ATTRIBUTE);
    expect(attribute).toBe(mode.inApp ? 'reduce' : null);
  });
});
