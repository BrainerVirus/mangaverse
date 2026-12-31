import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/** Travel before a press is a drag; a plain press lands on its step at once. */
const DRAG_SLOP_PX = 3;

export interface SliderFollowOptions {
  readonly reducedMotion?: boolean;
}

/** How to stop what still moves a slider: a finger on it, or its thumb settling. */
const moving = new WeakMap<
  HTMLElement,
  /** What holds it (`touch`, `mouse`, `pen`), or null while it settles. */
  { readonly heldBy: string | null; readonly stop: () => void }
>();

/** Where the thumb's centre is painted for `share` of a track, its edges kept inside. */
const place = (share: number, track: number, thumb: number) => thumb / 2 + share * (track - thumb);

/**
 * A slider with few steps jumps from one to the next under the finger. This paints the thumb and
 * the fill where the finger is while it drags, and lets them settle on their step when it leaves.
 * The value, what is announced and what is saved stay the slider's own. Call it on `pointerdown`.
 */
export function sliderFollow(
  control: HTMLElement,
  {
    pointerId,
    clientX,
    isPrimary = false,
    pointerType = '',
  }: {
    readonly pointerId: number;
    readonly clientX: number;
    readonly isPrimary?: boolean;
    readonly pointerType?: string;
  },
  { reducedMotion = false }: SliderFollowOptions = {},
): void {
  const thumb = control.querySelector<HTMLElement>('[data-slot="slider-thumb"]');
  const fill = control.querySelector<HTMLElement>('[data-slot="slider-indicator"]');
  const track = control.querySelector<HTMLElement>('[data-slot="slider-track"]');
  const input = control.querySelector<HTMLInputElement>('input[type="range"]');
  if (reducedMotion || thumb === null || fill === null || track === null || input === null) return;
  // A second finger leaves the slider to the first; a new press ends the last one's settling. A
  // press of a first finger says that the one before has left, also when nothing told so. Each kind
  // of pointer has a first one, so a mouse press says nothing about a finger.
  const before = moving.get(thumb);
  const heldBy = before?.heldBy ?? null;
  if (heldBy !== null && !(isPrimary && heldBy === pointerType)) return;
  before?.stop();

  // Read once: the track does not move while a finger holds it.
  const box = track.getBoundingClientRect();
  const size = thumb.offsetWidth;
  const turn = getComputedStyle(thumb).rotate;
  const angle = turn === 'none' ? '0deg' : turn;
  const forward = getComputedStyle(track).direction === 'rtl' ? -1 : 1;
  const stepped = () => {
    const min = Number(input.min);
    return place((Number(input.value) - min) / (Number(input.max) - min || 1), box.width, size);
  };
  const paint = (offset: number) => {
    // The thumb is turned by its own `rotate`, so the push is turned back to stay level.
    thumb.style.transform = `rotate(-${angle}) translateX(${offset * forward}px) rotate(${angle})`;
    const share = (stepped() - size / 2) / Math.max(1, box.width - size);
    // On the first step the fill has no width to scale, so it gets one pixel of it.
    const painted = Math.max(1, share * box.width);
    fill.style.minWidth = painted === 1 ? '1px' : '';
    fill.style.transform = `scaleX(${Math.max(0, 1 + offset / painted)})`;
    fill.style.transformOrigin = forward === 1 ? 'left' : 'right';
  };
  const clear = () => {
    thumb.style.transform = '';
    fill.style.transform = '';
    fill.style.transformOrigin = '';
    fill.style.minWidth = '';
  };

  let finger = clientX;
  let dragging = false;
  const offset = () => {
    const along = forward === 1 ? finger - box.left : box.right - finger;
    const at = Math.min(box.width - size / 2, Math.max(size / 2, along));
    return at - stepped();
  };
  const tick = () => {
    if (dragging) paint(offset());
  };
  const onMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    // The button was let go where the page could not hear it, such as over another window.
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      letGo();
      return;
    }
    finger = event.clientX;
    dragging ||= Math.abs(finger - clientX) > DRAG_SLOP_PX;
  };
  const release = () => {
    gsap.ticker.remove(tick);
    for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
  };
  const letGo = () => {
    release();
    if (!dragging) {
      moving.delete(thumb);
      return;
    }
    // What is left of the way from the step to the finger. The step is read again every frame, so
    // the thumb stays put when the saved value arrives a moment after the finger left.
    const left = { share: 1 };
    const settling = gsap.to(left, {
      share: 0,
      duration: DURATION.standard / 1000,
      ease: EASING.settle,
      onUpdate: () => paint(left.share * offset()),
      onComplete: () => {
        clear();
        moving.delete(thumb);
      },
    });
    moving.set(thumb, {
      heldBy: null,
      stop: () => {
        settling.kill();
        clear();
      },
    });
  };
  const onEnd = (event: PointerEvent) => {
    if (event.pointerId === pointerId) letGo();
  };
  // On the way down, because a sheet around the slider may keep the release to itself.
  const listeners = [
    ['pointermove', onMove],
    ['pointerup', onEnd],
    ['pointercancel', onEnd],
  ] as const;
  moving.set(thumb, {
    heldBy: pointerType,
    stop: () => {
      release();
      clear();
    },
  });
  // The ticker runs just before a frame is painted, after the slider has moved its thumb to a step.
  gsap.ticker.add(tick);
  for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
}
