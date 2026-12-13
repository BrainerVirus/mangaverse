/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_SWITCHING_ATTRIBUTE, withThemeSwitchGuard } from '../utils/theme-switch-guard.js';

describe('withThemeSwitchGuard', () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute(THEME_SWITCHING_ATTRIBUTE);
  });

  function paintFrame(): void {
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(0);
  }

  it('holds the guard while the theme applies and lifts it after two painted frames', () => {
    const root = document.documentElement;
    let guardedDuringApply = false;
    withThemeSwitchGuard(root, () => {
      guardedDuringApply = root.hasAttribute(THEME_SWITCHING_ATTRIBUTE);
    });
    expect(guardedDuringApply).toBe(true);
    paintFrame();
    expect(root.hasAttribute(THEME_SWITCHING_ATTRIBUTE)).toBe(true);
    paintFrame();
    expect(root.hasAttribute(THEME_SWITCHING_ATTRIBUTE)).toBe(false);
  });

  it('keeps the guard until the last of two overlapping switches has painted', () => {
    const root = document.documentElement;
    withThemeSwitchGuard(root, () => {});
    paintFrame();
    withThemeSwitchGuard(root, () => {});
    paintFrame();
    expect(root.hasAttribute(THEME_SWITCHING_ATTRIBUTE)).toBe(true);
    paintFrame();
    expect(root.hasAttribute(THEME_SWITCHING_ATTRIBUTE)).toBe(false);
  });

  it('still lifts the guard when the repaint throws', () => {
    const root = document.documentElement;
    expect(() =>
      withThemeSwitchGuard(root, () => {
        throw new Error('bad theme');
      }),
    ).toThrow('bad theme');
    paintFrame();
    paintFrame();
    expect(root.hasAttribute(THEME_SWITCHING_ATTRIBUTE)).toBe(false);
  });
});
