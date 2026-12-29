// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { gsap } from 'gsap';
import {
  createReaderDeckMotion,
  READER_DECK_TIMING,
  READER_DECK_TRAVEL_PX,
  type ReaderDeckMotion,
} from '../reader-safe/bottom-deck.js';

function createDeckFixture(): HTMLDivElement {
  const deck = document.createElement('div');
  document.body.append(deck);
  return deck;
}

describe('createReaderDeckMotion', () => {
  let motion: ReaderDeckMotion | null = null;
  let deck: HTMLDivElement | null = null;

  afterEach(() => {
    motion?.dispose();
    motion = null;
    deck?.remove();
    deck = null;
  });

  it('Given initial mount hidden or visible, Then no tween is created and resting styles are applied immediately', () => {
    deck = createDeckFixture();
    motion = createReaderDeckMotion({ deck });

    motion.to({ visible: false }, { reducedMotion: false });
    expect(gsap.getTweensOf(deck)).toHaveLength(0);
    expect(deck.style.opacity).toBe('0');
    expect(deck.style.visibility).toBe('hidden');
    expect(deck.style.willChange).toBe('');

    motion.dispose();
    motion = createReaderDeckMotion({ deck });
    motion.to({ visible: true }, { reducedMotion: false });
    expect(gsap.getTweensOf(deck)).toHaveLength(0);
    expect(deck.style.opacity).toBe('1');
    expect(deck.style.visibility).toBe('visible');
    expect(deck.style.transform).toBe('');
    expect(deck.style.willChange).toBe('');
  });

  it('Given hidden -> visible transition, Then it animates only transform (y) and opacity with zero layout properties and clears willChange on complete', () => {
    deck = createDeckFixture();
    motion = createReaderDeckMotion({ deck });
    motion.to({ visible: false }, { reducedMotion: false });

    motion.to({ visible: true }, { reducedMotion: false });

    const tweens = gsap.getTweensOf(deck);
    expect(tweens).toHaveLength(1);
    const tween = tweens[0]!;
    expect(tween.duration()).toBe(READER_DECK_TIMING.enter);
    expect(tween.vars['opacity']).toBe(1);
    expect(tween.vars['y']).toBe(0);
    expect(tween.vars['height']).toBeUndefined();
    expect(tween.vars['width']).toBeUndefined();
    expect(tween.vars['bottom']).toBeUndefined();
    expect(tween.vars['top']).toBeUndefined();
    expect(deck.style.visibility).toBe('visible');
    expect(deck.style.willChange).toBe('transform, opacity');

    tween.progress(1);
    expect(deck.style.opacity).toBe('1');
    expect(deck.style.visibility).toBe('visible');
    expect(deck.style.transform).toBe('');
    expect(deck.style.willChange).toBe('');
  });

  it('Given visible -> hidden transition, Then it slides down by READER_DECK_TRAVEL_PX and hides on complete', () => {
    deck = createDeckFixture();
    motion = createReaderDeckMotion({ deck });
    motion.to({ visible: true }, { reducedMotion: false });

    motion.to({ visible: false }, { reducedMotion: false });

    const tweens = gsap.getTweensOf(deck);
    expect(tweens).toHaveLength(1);
    const tween = tweens[0]!;
    expect(tween.duration()).toBe(READER_DECK_TIMING.exit);
    expect(tween.vars['opacity']).toBe(0);
    expect(tween.vars['y']).toBe(READER_DECK_TRAVEL_PX);
    expect(deck.style.willChange).toBe('transform, opacity');

    tween.progress(1);
    expect(deck.style.opacity).toBe('0');
    expect(deck.style.visibility).toBe('hidden');
    expect(deck.style.willChange).toBe('');
  });

  it('Given reduced motion, Then enter and exit snap instantaneously with zero tweens and zero travel', () => {
    deck = createDeckFixture();
    motion = createReaderDeckMotion({ deck });
    motion.to({ visible: false }, { reducedMotion: true });

    motion.to({ visible: true }, { reducedMotion: true });
    expect(gsap.getTweensOf(deck)).toHaveLength(0);
    expect(deck.style.opacity).toBe('1');
    expect(deck.style.visibility).toBe('visible');
    expect(deck.style.transform).toBe('');

    motion.to({ visible: false }, { reducedMotion: true });
    expect(gsap.getTweensOf(deck)).toHaveLength(0);
    expect(deck.style.opacity).toBe('0');
    expect(deck.style.visibility).toBe('hidden');
    expect(deck.style.transform).toBe('');
  });

  it('Given rapid mid-flight interruption, Then it reverses smoothly from the in-flight state and dispose clears all inline styles', () => {
    deck = createDeckFixture();
    motion = createReaderDeckMotion({ deck });
    motion.to({ visible: true }, { reducedMotion: false });

    // Start exit and advance halfway.
    motion.to({ visible: false }, { reducedMotion: false });
    const exitTween = gsap.getTweensOf(deck)[0]!;
    exitTween.progress(0.5);
    const midOpacity = Number(deck.style.opacity);
    expect(midOpacity).toBeGreaterThan(0);
    expect(midOpacity).toBeLessThan(1);

    // Reopen mid-exit: should continue from midOpacity rather than resetting to 0.
    motion.to({ visible: true }, { reducedMotion: false });
    const enterTweens = gsap.getTweensOf(deck);
    expect(enterTweens).toHaveLength(1);
    expect(Number(deck.style.opacity)).toBeCloseTo(midOpacity, 2);

    motion.dispose();
    expect(gsap.getTweensOf(deck)).toHaveLength(0);
    expect(deck.style.opacity).toBe('');
    expect(deck.style.transform).toBe('');
    expect(deck.style.visibility).toBe('');
    expect(deck.style.willChange).toBe('');
  });
});
