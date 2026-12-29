import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/**
 * Vertical travel distance (in CSS pixels) for the bottom reader deck enter/exit slide.
 * Stays within DESIGN.md §5 presence travel (max 24px) for a calm GPU-composited reveal.
 */
export const READER_DECK_TRAVEL_PX = 20;

/** Times in seconds, from the shared duration scale (DESIGN.md §5). */
export const READER_DECK_TIMING = {
  /** Matches `READER_BACK_PILL_TIMING.expand` (220ms) so top pill and bottom deck arrive in sync. */
  enter: DURATION.standard / 1000,
  /** ~0.64× of entry (140ms) per DESIGN.md §5 decisive exits. */
  exit: DURATION.quick / 1000,
} as const;

export interface ReaderDeckMotionFrame {
  readonly visible: boolean;
}

export interface ReaderDeckMotionOptions {
  readonly reducedMotion: boolean;
}

export interface ReaderDeckMotionParts {
  readonly deck: HTMLElement;
}

export interface ReaderDeckMotion {
  /** Set the initial state at rest, or smoothly animate between hidden and visible. */
  to: (frame: ReaderDeckMotionFrame, options: ReaderDeckMotionOptions) => void;
  /** Stop active tweens and clear inline animation styles. */
  dispose: () => void;
}

/**
 * Reader-safe, GPU-composited enter/exit controller for the bottom reader deck and bottom plate.
 * Animates only `transform` (`y`) and `opacity` (zero layout properties), promotes `will-change`
 * strictly during active tweens to avoid idle layer memory or backdrop-filter repaint storms,
 * reverses smoothly on mid-flight interruptions, and snaps immediately under reduced motion.
 */
export function createReaderDeckMotion(parts: ReaderDeckMotionParts): ReaderDeckMotion {
  const { deck } = parts;
  let last: ReaderDeckMotionFrame | null = null;
  let tween: gsap.core.Tween | null = null;

  function killActive(): void {
    tween?.kill();
    tween = null;
    gsap.killTweensOf(deck);
  }

  function rest(visible: boolean, reducedMotion: boolean): void {
    killActive();
    if (visible) {
      gsap.set(deck, {
        opacity: 1,
        visibility: 'visible',
        clearProps: 'transform,willChange',
      });
      return;
    }
    if (reducedMotion) {
      gsap.set(deck, {
        opacity: 0,
        visibility: 'hidden',
        clearProps: 'transform,willChange',
      });
      return;
    }
    gsap.set(deck, {
      opacity: 0,
      y: READER_DECK_TRAVEL_PX,
      visibility: 'hidden',
      clearProps: 'willChange',
    });
  }

  function animateEnter(interrupting: boolean): void {
    if (!interrupting) {
      // Set frame 0 synchronously before paint so the deck never flashes at its resting y.
      gsap.set(deck, {
        opacity: 0,
        y: READER_DECK_TRAVEL_PX,
        visibility: 'visible',
        willChange: 'transform, opacity',
      });
    } else {
      gsap.set(deck, {
        visibility: 'visible',
        willChange: 'transform, opacity',
      });
    }

    const active = gsap.to(deck, {
      opacity: 1,
      y: 0,
      duration: READER_DECK_TIMING.enter,
      ease: EASING.emphasizedOut,
      force3D: true,
      overwrite: true,
      onComplete: () => {
        if (tween === active) tween = null;
        gsap.set(deck, { clearProps: 'transform,willChange' });
      },
    });
    tween = active;
  }

  function animateExit(interrupting: boolean): void {
    if (!interrupting) {
      gsap.set(deck, {
        opacity: 1,
        y: 0,
        visibility: 'visible',
        willChange: 'transform, opacity',
      });
    } else {
      gsap.set(deck, {
        visibility: 'visible',
        willChange: 'transform, opacity',
      });
    }

    const active = gsap.to(deck, {
      opacity: 0,
      y: READER_DECK_TRAVEL_PX,
      duration: READER_DECK_TIMING.exit,
      ease: EASING.decisive,
      force3D: true,
      overwrite: true,
      onComplete: () => {
        if (tween === active) tween = null;
        gsap.set(deck, { visibility: 'hidden', clearProps: 'willChange' });
      },
    });
    tween = active;
  }

  return {
    to(frame, { reducedMotion }) {
      const previous = last;
      last = frame;
      if (reducedMotion || previous === null) {
        rest(frame.visible, reducedMotion);
        return;
      }
      if (previous.visible === frame.visible) return;
      const interrupting = tween?.isActive() === true;
      killActive();
      if (frame.visible) {
        animateEnter(interrupting);
      } else {
        animateExit(interrupting);
      }
    },

    dispose() {
      killActive();
      gsap.set(deck, { clearProps: 'opacity,transform,visibility,willChange' });
      last = null;
    },
  };
}
