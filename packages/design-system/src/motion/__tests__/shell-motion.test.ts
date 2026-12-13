import { describe, it, expect, vi, beforeEach } from 'vitest';
import { gsap } from 'gsap';
import { commandPaletteEnter, commandPaletteExit } from '../shell/command-palette.js';
import { gridStaggerReveal } from '../shell/grid-stagger-reveal.js';
import { routeEnter, routeExit } from '../route-transitions/route-enter-exit.js';

vi.mock('gsap', () => ({
  gsap: {
    fromTo: vi.fn<(target: unknown, vars: unknown) => unknown>(() => ({
      then: vi.fn<() => void>(),
    })),
    to: vi.fn<(target: unknown, vars: unknown) => unknown>(() => ({ then: vi.fn<() => void>() })),
    set: vi.fn<(target: unknown, vars: unknown) => unknown>(() => ({ then: vi.fn<() => void>() })),
    killTweensOf: vi.fn<(target: unknown) => void>(),
    timeline: vi.fn<(vars: unknown) => unknown>(() => ({
      fromTo: vi.fn<(...args: unknown[]) => unknown>().mockReturnThis(),
      to: vi.fn<(...args: unknown[]) => unknown>().mockReturnThis(),
    })),
  },
}));

describe('shell motion helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('commandPaletteEnter animates backdrop and panel when motion is enabled', () => {
    commandPaletteEnter('.backdrop', '.panel', { reducedMotion: false });
    expect(gsap.set).toHaveBeenCalled();
    expect(gsap.set).toHaveBeenCalledWith('.panel', { opacity: 0, y: -8, scale: 0.98 });
    expect(gsap.timeline).toHaveBeenCalled();
  });

  it('commandPaletteEnter snaps to final state when reduced motion is enabled', () => {
    commandPaletteEnter('.backdrop', '.panel', { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith('.backdrop', { autoAlpha: 1 });
    expect(gsap.set).toHaveBeenCalledWith('.panel', { autoAlpha: 1, y: 0, scale: 1 });
  });

  it('commandPaletteExit snaps to hidden state when reduced motion is enabled', () => {
    commandPaletteExit('.backdrop', '.panel', { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith('.backdrop', { autoAlpha: 0 });
    expect(gsap.set).toHaveBeenCalledWith('.panel', { autoAlpha: 0, y: -8, scale: 0.98 });
  });

  it('gridStaggerReveal uses gsap.set when reduced motion is enabled', () => {
    gridStaggerReveal('.cards', { reducedMotion: true });
    expect(gsap.killTweensOf).toHaveBeenCalledWith('.cards');
    expect(gsap.set).toHaveBeenCalledWith('.cards', { y: 0, autoAlpha: 1 });
    expect(gsap.fromTo).not.toHaveBeenCalled();
  });

  it('gridStaggerReveal staggers cards when motion is enabled', () => {
    gridStaggerReveal('.cards', { reducedMotion: false });
    expect(gsap.fromTo).toHaveBeenCalledWith(
      '.cards',
      { y: 8, autoAlpha: 0 },
      expect.objectContaining({
        y: 0,
        autoAlpha: 1,
        duration: 0.22,
        ease: 'power1.out',
        stagger: expect.any(Function),
      }),
    );
  });
});

describe('route transitions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function enterTween() {
    const timeline = vi.mocked(gsap.timeline).mock.results[0]?.value as {
      fromTo: ReturnType<typeof vi.fn>;
    };
    const [, from, to] = timeline.fromTo.mock.calls[0] as [unknown, gsap.TweenVars, gsap.TweenVars];
    return { from, to };
  }

  it('routeEnter never hides the page: it settles in from almost fully drawn, a few px low', () => {
    routeEnter('.route', { reducedMotion: false });
    const { from, to } = enterTween();
    expect(from).toEqual({ opacity: 0.85, y: 4 });
    expect(from).not.toHaveProperty('autoAlpha');
    expect(from).not.toHaveProperty('visibility');
    expect(to).toMatchObject({ opacity: 1, y: 0, duration: 0.14 });
    // No transform is left behind to trap the page's fixed layers.
    expect(to.clearProps).toContain('transform');
  });

  it('routeEnter keeps the reader still: a short fade, no movement', () => {
    routeEnter('.route', { reducedMotion: false, variant: 'reader' });
    const { from, to } = enterTween();
    expect(from).toEqual({ opacity: 0.85, y: 0 });
    expect(to).toMatchObject({ opacity: 1, y: 0 });
  });

  it('routeEnter does not animate when reduced motion is enabled', () => {
    routeEnter('.route', { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith('.route', {
      clearProps: 'opacity,visibility,transform',
    });
    expect(gsap.fromTo).not.toHaveBeenCalled();
  });

  it('routeExit snaps to hidden state when reduced motion is enabled', () => {
    routeExit('.route', { reducedMotion: true, variant: 'reader' });
    expect(gsap.set).toHaveBeenCalledWith('.route', { autoAlpha: 0, y: -4 });
  });
});
