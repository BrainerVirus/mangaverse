import { gsap } from 'gsap';
import { Flip } from 'gsap/Flip';
import { registerGsapPlugins } from '../plugins.js';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';
import { cappedStagger } from '../tokens/stagger.js';

/**
 * The shared cover morph (proposal m7): the tapped card cover travels into the detail hero
 * cover slot, and the title/actions follow 120ms later. The source state is captured on press
 * (`captureCoverFlip`, from the card's own press handler, so every card call site morphs with
 * no extra wiring) and played on the hero element after the route commits
 * (`playCoverMorph`, via the `useCoverMorph` hook). A second capture kills the first at once,
 * a failed or missing image never morphs, and reduced motion lands the hero at once.
 */
export interface CoverMorphCapture {
  readonly id: string;
  readonly state: Flip.FlipState;
  readonly imageBroken: boolean;
}

export interface CoverMorphOptions {
  readonly reducedMotion?: boolean;
  /** Title/actions elements that arrive after the cover (120ms, 30ms stagger, 8px). */
  readonly follow?: gsap.TweenTarget;
}

let pending: CoverMorphCapture | null = null;
let activeTween: { kill: () => void } | null = null;

/**
 * Flip registration needs `matchMedia` (ScrollTrigger reads it); where it is missing (SSR,
 * a bare jsdom) no morph is measured rather than throwing into a press handler. Real
 * browsers always have it.
 */
function canMeasureFlip(): boolean {
  return typeof globalThis.matchMedia === 'function';
}

/** Whether the `<img>` inside `element` has finished loading and failed (no morph then). */
function imageFailed(element: Element): boolean {
  const image = element.querySelector('img');
  return image !== null && image.complete && image.naturalWidth === 0;
}

/** Kills any morph in flight and drops the pending capture. A second navigation calls this. */
export function cancelCoverMorph(): void {
  activeTween?.kill();
  activeTween = null;
  pending = null;
}

/**
 * Captures the pressed cover's Flip state for the detail hero with the same `data-flip-id`.
 * Returns false (and captures nothing) without the attribute or when Flip cannot measure.
 * Capturing again replaces the pending capture and kills a morph already playing.
 */
export function captureCoverFlip(element: Element): boolean {
  const id = element.getAttribute('data-flip-id');
  if (id === null || id === '' || !element.isConnected || !canMeasureFlip()) return false;
  registerGsapPlugins();
  cancelCoverMorph();
  pending = { id, state: Flip.getState(element), imageBroken: imageFailed(element) };
  return true;
}

/** Takes (and clears) the pending capture for `id`; a stale capture for another id is dropped. */
export function consumeCoverFlip(id: string): CoverMorphCapture | null {
  const capture = pending;
  pending = null;
  return capture !== null && capture.id === id ? capture : null;
}

/**
 * Plays the morph onto `target` (the hero cover, carrying the same `data-flip-id`): 360ms with
 * the `settle` ease, followed by the title/actions at +120ms. Returns null without animating
 * when motion is reduced, the captured image failed, or the hero image has failed to load.
 *
 * Both tweens hold their start pose until the first tick after the call. GSAP counts a new tween
 * from its last tick, before the route commit that calls this; on a slow device that commit would
 * use up most of the travel before the hero's first paint.
 */
export function playCoverMorph(
  target: Element,
  capture: CoverMorphCapture,
  { reducedMotion = false, follow }: CoverMorphOptions = {},
): { kill: () => void } | null {
  if (reducedMotion || capture.imageBroken || imageFailed(target) || !canMeasureFlip()) {
    return null;
  }
  registerGsapPlugins();
  cancelCoverMorph();
  const tween = Flip.from(capture.state, {
    targets: target,
    duration: DURATION.expressive / 1000,
    ease: EASING.settle,
    // In flow, not `absolute`: lifting the cover out of the grid collapses its row for the whole
    // morph and drops the page below back down when it lands (a layout shift on a slow device).
    scale: true,
    paused: true,
  }) as gsap.core.Timeline;
  activeTween = tween;
  const followTimeline = gsap.timeline({ paused: true });
  if (follow !== undefined) {
    followTimeline.fromTo(
      follow,
      { y: 8, autoAlpha: 0 },
      {
        y: 0,
        autoAlpha: 1,
        duration: DURATION.standard / 1000,
        ease: EASING.softEntrance,
        stagger: cappedStagger(),
        overwrite: 'auto',
      },
      0.12,
    );
  }
  gsap.delayedCall(0, () => {
    // A press during the hold cancels the cover; the title and actions still arrive.
    if (activeTween === tween) tween.play();
    followTimeline.play();
  });
  return tween;
}
