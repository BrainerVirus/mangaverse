import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureFlipReflow, flipReflowChangeCount, playFlipReflow } from '../shell/flip-reflow.js';

const { flipGetState, flipFrom } = vi.hoisted(() => ({
  flipGetState: vi.fn<(...args: unknown[]) => unknown>(() => ({ fake: 'flip-state' })),
  flipFrom: vi.fn<(...args: unknown[]) => { kill: () => void }>(() => ({ kill: () => {} })),
}));

vi.mock('gsap', () => ({ gsap: { registerPlugin: vi.fn<(...args: unknown[]) => void>() } }));

vi.mock('gsap/Flip', () => ({
  Flip: {
    getState: flipGetState,
    from: flipFrom,
  },
}));

vi.mock('../plugins.js', () => ({
  registerGsapPlugins: vi.fn<() => void>(),
}));

// Flip measurement needs matchMedia present (the helpers guard on it); jsdom lacks it.
vi.stubGlobal(
  'matchMedia',
  vi.fn<(query: string) => MediaQueryList>(
    () =>
      ({
        matches: false,
        media: '',
        onchange: null,
        addListener: vi.fn<() => void>(),
        removeListener: vi.fn<() => void>(),
        addEventListener: vi.fn<() => void>(),
        removeEventListener: vi.fn<() => void>(),
        dispatchEvent: vi.fn<() => boolean>(() => false),
      }) as MediaQueryList,
  ),
);

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe('flip reflow (m9)', () => {
  it('counts arrivals, departures and moved items', () => {
    expect(flipReflowChangeCount(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(0);
    expect(flipReflowChangeCount(['a', 'b', 'c'], ['b', 'a', 'c'])).toBe(2);
    expect(flipReflowChangeCount(['a', 'b', 'c'], ['a', 'c'])).toBe(2);
    expect(flipReflowChangeCount(['a'], ['a', 'b'])).toBe(1);
  });

  it('captures only a bounded in-viewport set', () => {
    const rows = Array.from({ length: 41 }, () => document.createElement('li'));
    expect(captureFlipReflow(rows)).toBeNull();
    expect(flipGetState).not.toHaveBeenCalled();
    expect(captureFlipReflow(rows.slice(0, 3))).toEqual({ fake: 'flip-state' });
  });

  it('plays at standard/inkOut and snaps under reduced motion', () => {
    const state = { fake: 'flip-state' } as never;
    const targets = [document.createElement('li')];
    expect(playFlipReflow(state, targets, { reducedMotion: true })).toBeNull();
    expect(flipFrom).not.toHaveBeenCalled();
    expect(playFlipReflow(state, targets)).not.toBeNull();
    expect(flipFrom).toHaveBeenCalledWith(
      state,
      expect.objectContaining({ duration: 0.22, ease: 'power3.out', simple: true }),
    );
  });
});
