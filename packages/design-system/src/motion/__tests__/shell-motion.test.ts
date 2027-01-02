import { describe, it, expect, vi, beforeEach } from 'vitest';
import { gsap } from 'gsap';
import { commandPaletteEnter, commandPaletteExit } from '../shell/command-palette.js';
import { gridStaggerReveal, REVEAL_START_OPACITY } from '../shell/grid-stagger-reveal.js';
import { landingRise } from '../shell/landing-rise.js';
import { pillGlide } from '../shell/pill-glide.js';
import { stickyHeaderEnter, stickyHeaderExit, stickyHeaderHide } from '../shell/sticky-header.js';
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

  it('gridStaggerReveal staggers cards from a visible floor when motion is enabled', () => {
    gridStaggerReveal('.cards', { reducedMotion: false });
    expect(gsap.fromTo).toHaveBeenCalledWith(
      '.cards',
      // Opacity only, never autoAlpha: the first painted frame of a new result set must stay
      // visible (a hidden card where the skeleton was is the paint-continuity flicker).
      { y: 8, opacity: REVEAL_START_OPACITY },
      expect.objectContaining({
        y: 0,
        opacity: 1,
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

  it('routeEnter never hides the page: a directionless settle is opacity only', () => {
    routeEnter('.route', { reducedMotion: false });
    const { from, to } = enterTween();
    expect(from).toEqual({ opacity: 0.85, x: 0, y: 0 });
    expect(from).not.toHaveProperty('autoAlpha');
    expect(from).not.toHaveProperty('visibility');
    expect(to).toMatchObject({ opacity: 1, x: 0, y: 0, duration: 0.14, ease: 'power3.out' });
    // A rapid second navigation wins at once.
    expect(to.overwrite).toBe('auto');
    // No transform is left behind to trap the page's fixed layers.
    expect(to.clearProps).toContain('transform');
  });

  it('routeEnter is direction-aware: forward enters from +8px, back from −8px (m8)', () => {
    routeEnter('.route', { reducedMotion: false, direction: 'forward' });
    expect(enterTween().from).toEqual({ opacity: 0.85, x: 8, y: 0 });

    vi.clearAllMocks();
    routeEnter('.route', { reducedMotion: false, direction: 'back' });
    expect(enterTween().from).toEqual({ opacity: 0.85, x: -8, y: 0 });
  });

  it('routeEnter supports hierarchical push (+12px) and pop (−12px) transitions with GPU compositing', () => {
    routeEnter('.route', { reducedMotion: false, direction: 'push' });
    const push = enterTween();
    expect(push.from).toEqual({ opacity: 0.85, x: 12, y: 0 });
    expect(push.to).toMatchObject({ opacity: 1, x: 0, y: 0, force3D: true, duration: 0.22 });

    vi.clearAllMocks();
    routeEnter('.route', { reducedMotion: false, direction: 'pop' });
    expect(enterTween().from).toEqual({ opacity: 0.85, x: -12, y: 0 });
  });

  it('routeEnter keeps the reader still: a short fade, no movement, whatever the direction', () => {
    routeEnter('.route', { reducedMotion: false, variant: 'reader', direction: 'forward' });
    const { from, to } = enterTween();
    expect(from).toEqual({ opacity: 0.85, x: 0, y: 0 });
    expect(to).toMatchObject({ opacity: 1, x: 0, y: 0 });
  });

  it('routeEnter does not animate when reduced motion is enabled', () => {
    routeEnter('.route', { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith('.route', {
      clearProps: 'opacity,visibility,transform',
    });
    expect(gsap.fromTo).not.toHaveBeenCalled();
  });

  it('routeExit leaves decisively in the opposite direction, about 0.65× the entry', () => {
    routeExit('.route', { reducedMotion: false, direction: 'forward' });
    const timeline = vi.mocked(gsap.timeline).mock.results[0]?.value as {
      to: ReturnType<typeof vi.fn>;
    };
    const [, vars] = timeline.to.mock.calls[0] as [unknown, gsap.TweenVars];
    expect(vars).toMatchObject({ autoAlpha: 0, x: -8, y: 0, duration: 0.09, ease: 'power2.in' });
  });

  it('routeExit snaps to hidden state when reduced motion is enabled', () => {
    routeExit('.route', { reducedMotion: true, variant: 'reader' });
    expect(gsap.set).toHaveBeenCalledWith('.route', { autoAlpha: 0, x: 0, y: -4 });
  });
});

describe('landing rise', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rises from almost fully drawn on the capped stagger (m18)', () => {
    landingRise('.landing > *', { reducedMotion: false });
    expect(gsap.fromTo).toHaveBeenCalledWith(
      '.landing > *',
      { opacity: 0.85, y: 8 },
      expect.objectContaining({
        opacity: 1,
        y: 0,
        duration: 0.22,
        ease: 'power3.out',
        stagger: expect.any(Function),
        clearProps: 'opacity,transform',
      }),
    );
  });

  it('shows the end state at once under reduced motion', () => {
    landingRise('.landing > *', { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith('.landing > *', {
      opacity: 1,
      y: 0,
      overwrite: 'auto',
    });
    expect(gsap.fromTo).not.toHaveBeenCalled();
  });
});

describe('pill glide', () => {
  const rect = { x: 96, y: 4, width: 48, height: 28 };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('snaps the size instantly and glides the position on transform only (m3)', () => {
    pillGlide('.pill', rect, { reducedMotion: false });
    expect(gsap.set).toHaveBeenCalledWith('.pill', { width: 48, height: 28 });
    expect(gsap.to).toHaveBeenCalledWith(
      '.pill',
      expect.objectContaining({
        x: 96,
        y: 4,
        autoAlpha: 1,
        duration: 0.22,
        ease: 'power3.out',
        overwrite: 'auto',
      }),
    );
  });

  it('lands without travel when instant (first measure, remount, resize)', () => {
    pillGlide('.pill', rect, { reducedMotion: false, instant: true });
    expect(gsap.set).toHaveBeenCalledWith(
      '.pill',
      expect.objectContaining({ x: 96, y: 4, autoAlpha: 1 }),
    );
    expect(gsap.to).not.toHaveBeenCalled();
  });

  it('snaps under reduced motion', () => {
    pillGlide('.pill', rect, { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith('.pill', expect.objectContaining({ x: 96, y: 4 }));
    expect(gsap.to).not.toHaveBeenCalled();
  });

  it('hides the pill when there is no current destination', () => {
    pillGlide('.pill', null, { reducedMotion: false });
    expect(gsap.to).toHaveBeenCalledWith(
      '.pill',
      expect.objectContaining({ autoAlpha: 0, duration: 0.14, ease: 'power2.in' }),
    );

    vi.clearAllMocks();
    pillGlide('.pill', null, { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith('.pill', { autoAlpha: 0, overwrite: 'auto' });
  });
});

describe('sticky header motion', () => {
  const bar = {} as HTMLElement;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('stickyHeaderHide parks the bar hidden and offset above its slot', () => {
    stickyHeaderHide(bar, { reducedMotion: false });
    expect(gsap.set).toHaveBeenCalledWith(bar, { autoAlpha: 0, y: -8, overwrite: true });
    expect(gsap.to).not.toHaveBeenCalled();
  });

  it('stickyHeaderHide parks at zero travel when reduced motion is enabled', () => {
    stickyHeaderHide(bar, { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith(bar, { autoAlpha: 0, y: 0, overwrite: true });
  });

  it('stickyHeaderEnter glides in with standard duration and settle ease', () => {
    stickyHeaderEnter(bar, { reducedMotion: false });
    expect(gsap.set).toHaveBeenCalledWith(bar, { visibility: 'visible' });
    expect(gsap.to).toHaveBeenCalledWith(bar, {
      opacity: 1,
      y: 0,
      duration: 0.22,
      ease: 'expo.out',
      overwrite: true,
    });
  });

  it('stickyHeaderEnter snaps immediately with zero travel under reduced motion', () => {
    stickyHeaderEnter(bar, { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith(bar, {
      opacity: 1,
      visibility: 'visible',
      y: 0,
      overwrite: true,
    });
    expect(gsap.to).not.toHaveBeenCalled();
  });

  it('stickyHeaderExit retires with quick duration and decisive ease', () => {
    stickyHeaderExit(bar, { reducedMotion: false });
    expect(gsap.to).toHaveBeenCalledWith(bar, {
      autoAlpha: 0,
      y: -8,
      duration: 0.14,
      ease: 'power2.in',
      overwrite: true,
    });
  });

  it('stickyHeaderExit snaps hidden with zero travel under reduced motion', () => {
    stickyHeaderExit(bar, { reducedMotion: true });
    expect(gsap.set).toHaveBeenCalledWith(bar, { autoAlpha: 0, y: 0, overwrite: true });
    expect(gsap.to).not.toHaveBeenCalled();
  });
});
