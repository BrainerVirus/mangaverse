import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelCoverMorph,
  captureCoverFlip,
  consumeCoverFlip,
  playCoverMorph,
} from '../shell/cover-morph.js';
import { captureFlipReflow, flipReflowChangeCount, playFlipReflow } from '../shell/flip-reflow.js';

const { coverPlay, followPlay, gsapFromTo, delayedCall, flipGetState, flipFrom } = vi.hoisted(
  () => {
    const play = vi.fn<() => void>();
    return {
      coverPlay: play,
      followPlay: vi.fn<() => void>(),
      gsapFromTo: vi.fn<(...args: unknown[]) => void>(),
      delayedCall: vi.fn<(delay: number, callback: () => void) => void>(),
      flipGetState: vi.fn<(...args: unknown[]) => unknown>(() => ({ fake: 'flip-state' })),
      flipFrom: vi.fn<(...args: unknown[]) => { kill: () => void; play: () => void }>(() => ({
        kill: () => {},
        play,
      })),
    };
  },
);

vi.mock('gsap', () => ({
  gsap: {
    registerPlugin: vi.fn<(...args: unknown[]) => void>(),
    timeline: () => ({ fromTo: gsapFromTo, play: followPlay }),
    delayedCall,
  },
}));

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

function cover(id: string | undefined, image?: 'ok' | 'failed'): HTMLDivElement {
  const element = document.createElement('div');
  if (id !== undefined) element.setAttribute('data-flip-id', id);
  if (image !== undefined) {
    const img = document.createElement('img');
    Object.defineProperty(img, 'complete', { value: true });
    Object.defineProperty(img, 'naturalWidth', { value: image === 'ok' ? 100 : 0 });
    element.append(img);
  }
  document.body.append(element);
  return element;
}

beforeEach(() => {
  vi.clearAllMocks();
  cancelCoverMorph();
  document.body.replaceChildren();
});

describe('cover morph (m7)', () => {
  it('captures nothing without a flip id', () => {
    expect(captureCoverFlip(cover(undefined))).toBe(false);
    expect(consumeCoverFlip('m-1')).toBeNull();
  });

  it('consumes the capture for its id once, and drops a stale one', () => {
    expect(captureCoverFlip(cover('m-1', 'ok'))).toBe(true);
    expect(consumeCoverFlip('m-2')).toBeNull();
    // The stale capture was dropped with the mismatch, not held for a later landing.
    expect(consumeCoverFlip('m-1')).toBeNull();
  });

  it('plays Flip.from onto the hero at expressive/settle, follow at +120ms', () => {
    captureCoverFlip(cover('m-1', 'ok'));
    const capture = consumeCoverFlip('m-1')!;
    const follow = [document.createElement('div')];
    const tween = playCoverMorph(cover('m-1', 'ok'), capture, { follow });
    expect(tween).not.toBeNull();
    expect(flipFrom).toHaveBeenCalledWith(
      { fake: 'flip-state' },
      expect.objectContaining({ duration: 0.36, ease: 'expo.out', scale: true }),
    );
    expect(gsapFromTo).toHaveBeenCalledWith(
      follow,
      { y: 8, autoAlpha: 0 },
      expect.objectContaining({ duration: 0.22 }),
      0.12,
    );
  });

  it('holds the start pose until a tick after the commit, then plays', () => {
    captureCoverFlip(cover('m-1', 'ok'));
    playCoverMorph(cover('m-1', 'ok'), consumeCoverFlip('m-1')!);
    expect(flipFrom).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ paused: true }),
    );
    expect(coverPlay).not.toHaveBeenCalled();
    delayedCall.mock.calls[0]![1]();
    expect(coverPlay).toHaveBeenCalledOnce();
    expect(followPlay).toHaveBeenCalledOnce();
  });

  it('cancelled while held, never plays the cover but still brings in the title', () => {
    captureCoverFlip(cover('m-1', 'ok'));
    playCoverMorph(cover('m-1', 'ok'), consumeCoverFlip('m-1')!);
    cancelCoverMorph();
    delayedCall.mock.calls[0]![1]();
    expect(coverPlay).not.toHaveBeenCalled();
    expect(followPlay).toHaveBeenCalledOnce();
  });

  it('does not morph under reduced motion', () => {
    captureCoverFlip(cover('m-1', 'ok'));
    const capture = consumeCoverFlip('m-1')!;
    expect(playCoverMorph(cover('m-1', 'ok'), capture, { reducedMotion: true })).toBeNull();
    expect(flipFrom).not.toHaveBeenCalled();
  });

  it('does not morph a failed source image or a failed hero image', () => {
    captureCoverFlip(cover('m-1', 'failed'));
    const failedSource = consumeCoverFlip('m-1')!;
    expect(playCoverMorph(cover('m-1', 'ok'), failedSource)).toBeNull();

    captureCoverFlip(cover('m-1', 'ok'));
    const okSource = consumeCoverFlip('m-1')!;
    expect(playCoverMorph(cover('m-1', 'failed'), okSource)).toBeNull();
    expect(flipFrom).not.toHaveBeenCalled();
  });

  it('a second capture kills the pending one (a second navigation wins at once)', () => {
    captureCoverFlip(cover('m-1', 'ok'));
    captureCoverFlip(cover('m-2', 'ok'));
    expect(consumeCoverFlip('m-1')).toBeNull();
    captureCoverFlip(cover('m-2', 'ok'));
    expect(consumeCoverFlip('m-2')?.id).toBe('m-2');
  });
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
