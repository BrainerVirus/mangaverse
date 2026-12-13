import { describe, it, expect } from 'vitest';
import { DURATION } from '../tokens/duration.js';
import type { DurationKey } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';
import { CSS_EASING, cubicBezierPath } from '../tokens/css-easing.js';

describe('DURATION tokens', () => {
  it('should have instant at 0', () => {
    expect(DURATION.instant).toBe(0);
  });

  it('should have press at 60, below micro, for the ink-stamp press-in', () => {
    expect(DURATION.press).toBe(60);
    expect(DURATION.press).toBeLessThan(DURATION.micro);
  });

  it('should have micro at 90', () => {
    expect(DURATION.micro).toBe(90);
  });

  it('should have quick at 140', () => {
    expect(DURATION.quick).toBe(140);
  });

  it('should have standard at 220', () => {
    expect(DURATION.standard).toBe(220);
  });

  it('should have expressive at 360', () => {
    expect(DURATION.expressive).toBe(360);
  });

  it('should have cinematic at 520', () => {
    expect(DURATION.cinematic).toBe(520);
  });

  it('should have the documented reader timings', () => {
    expect(DURATION.readerRail).toBe(180);
    expect(DURATION.readerModePill).toBe(280);
  });

  it('should export DurationKey type', () => {
    const key: DurationKey = 'instant';
    expect(DURATION[key]).toBe(0);
  });
});

describe('EASING tokens', () => {
  it('should have standardOut as power2.out', () => {
    expect(EASING.standardOut).toBe('power2.out');
  });

  it('should have standardInOut as power3.inOut', () => {
    expect(EASING.standardInOut).toBe('power3.inOut');
  });

  it('should have emphasizedOut as expo.out', () => {
    expect(EASING.emphasizedOut).toBe('expo.out');
  });

  it('should have softEntrance as power1.out', () => {
    expect(EASING.softEntrance).toBe('power1.out');
  });

  it('should have snapFeedback as back.out(1.2)', () => {
    expect(EASING.snapFeedback).toBe('back.out(1.2)');
  });

  it('should have scrollLinked as none', () => {
    expect(EASING.scrollLinked).toBe('none');
  });

  it('should have the reader mode GSAP ease and rail CSS curve', () => {
    expect(EASING.readerModePill).toBe('power3.out');
    expect(CSS_EASING.readerRail).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
  });
});

describe('motion-chapter easings', () => {
  it('pairs each GSAP ease with the CSS twin of the same curve', () => {
    expect(EASING.settle).toBe(EASING.emphasizedOut);
    expect(CSS_EASING.settle).toBe('cubic-bezier(0.16, 1, 0.3, 1)');
    expect(EASING.inkOut).toBe('power3.out');
    expect(CSS_EASING.inkOut).toBe(CSS_EASING.readerRail);
    expect(EASING.decisive).toBe('power2.in');
    expect(CSS_EASING.decisive).toBe('cubic-bezier(0.55, 0, 1, 0.45)');
  });

  it('builds stamp and springSoft from their CSS twins', () => {
    expect(cubicBezierPath(CSS_EASING.stamp)).toBe('M0,0 C0.34,1.4 0.64,1 1,1');
    expect(cubicBezierPath(CSS_EASING.springSoft)).toBe('M0,0 C0.2,0.9 0.25,1 1,1');
  });

  it('lets only stamp overshoot (the overshoot law: surfaces never bounce)', () => {
    const y1 = (curve: string) => Number(cubicBezierPath(curve).split(/[ ,C]+/)[3]);
    expect(y1(CSS_EASING.stamp)).toBeGreaterThan(1);
    for (const key of ['settle', 'inkOut', 'decisive', 'springSoft'] as const) {
      expect(y1(CSS_EASING[key])).toBeLessThanOrEqual(1);
    }
  });
});
