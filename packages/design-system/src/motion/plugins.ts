import { gsap } from 'gsap';
import type { Draggable } from 'gsap/Draggable';
import type { InertiaPlugin } from 'gsap/InertiaPlugin';
import { CustomEase } from 'gsap/CustomEase';
import { CSS_EASING, cubicBezierPath } from './tokens/css-easing.js';
import { EASING } from './tokens/easing.js';

let registered = false;

/**
 * Registers the eager plugin (CustomEase) and builds the `stamp` and `springSoft` eases
 * from their CSS twins. Safe to call more than once: only the first call registers. Flip registers
 * with the helpers that use it (`flip.ts`), so it stays out of the app's entry chunk. Draggable and
 * InertiaPlugin are loaded on demand by `loadGesturePlugins()`. ScrollTrigger is left out while
 * nothing uses it: registering it alone polls the page four times a second for good.
 */
export function registerGsapPlugins(): void {
  if (registered) return;
  registered = true;
  gsap.registerPlugin(CustomEase);
  CustomEase.create(EASING.stamp, cubicBezierPath(CSS_EASING.stamp));
  CustomEase.create(EASING.springSoft, cubicBezierPath(CSS_EASING.springSoft));
}

export interface GesturePlugins {
  readonly Draggable: typeof Draggable;
  readonly InertiaPlugin: typeof InertiaPlugin;
}

let gesturePlugins: Promise<GesturePlugins> | null = null;

/**
 * Loads and registers Draggable and InertiaPlugin once, in their own chunk, for the phone drawer
 * drag. Call it from an event or a scoped `useGSAP` callback, never during SSR. A failed load is
 * not cached, so the next call retries.
 */
export function loadGesturePlugins(): Promise<GesturePlugins> {
  gesturePlugins ??= Promise.all([import('gsap/Draggable'), import('gsap/InertiaPlugin')]).then(
    ([draggable, inertia]) => {
      registerGsapPlugins();
      gsap.registerPlugin(draggable.Draggable, inertia.InertiaPlugin);
      return { Draggable: draggable.Draggable, InertiaPlugin: inertia.InertiaPlugin };
    },
    (error: unknown) => {
      gesturePlugins = null;
      throw error;
    },
  );
  return gesturePlugins;
}
