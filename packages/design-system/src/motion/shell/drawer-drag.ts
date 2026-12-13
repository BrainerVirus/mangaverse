import { gsap } from 'gsap';
import { loadGesturePlugins } from '../plugins.js';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/**
 * Proposal m5: a release closes the phone drawer when it is thrown down faster than 0.5px/ms or
 * has travelled more than 35% of its height; anything else settles back open.
 */
export const DRAWER_DISMISS = { velocity: 0.5, travel: 0.35 } as const;

export interface DrawerRelease {
  /** How far below its open place the panel is, in px (positive is down). */
  readonly travel: number;
  /** The panel's height in px. */
  readonly height: number;
  /** The release velocity in px/ms (positive is down); 0 when it is not tracked. */
  readonly velocity: number;
}

export type DrawerReleaseOutcome = 'dismiss' | 'settle';

/** What a release does: the m5 thresholds as a pure decision. */
export function drawerReleaseOutcome({
  travel,
  height,
  velocity,
}: DrawerRelease): DrawerReleaseOutcome {
  if (travel <= 0) return 'settle';
  if (velocity > DRAWER_DISMISS.velocity) return 'dismiss';
  if (height > 0 && travel / height > DRAWER_DISMISS.travel) return 'dismiss';
  return 'settle';
}

export interface DrawerDragOptions {
  /** Read on every press and release, so a preference change mid-life applies. */
  readonly reducedMotion: () => boolean;
  /** Called once a release decides to close; the caller closes the dialog. */
  readonly onDismiss: () => void;
}

export interface DrawerDrag {
  kill(): void;
}

/**
 * Makes a phone drawer's panel follow the finger 1:1 from its handle (proposal m5). GSAP owns the
 * panel's `transform` from the press until the settle ends, so the panel must carry no CSS
 * transform or transition of its own; the presence slide belongs to an outer element.
 *
 * Draggable and InertiaPlugin load on demand. Inertia only tracks the release velocity; a settle
 * runs `expressive` with `springSoft`. Reduced motion tracks no velocity (a release is judged on
 * travel alone) and snaps open instead of settling. A dismissing release leaves the panel where the
 * finger let go, so the dialog's own exit carries it out from there.
 */
export async function createDrawerDrag(
  panel: HTMLElement,
  handle: HTMLElement,
  { reducedMotion, onDismiss }: DrawerDragOptions,
): Promise<DrawerDrag> {
  const { Draggable, InertiaPlugin } = await loadGesturePlugins();
  let tracking = false;
  const stopTracking = () => {
    if (!tracking) return;
    tracking = false;
    InertiaPlugin.untrack(panel, 'y');
  };

  const [draggable] = Draggable.create(panel, {
    type: 'y',
    trigger: handle,
    bounds: { minY: 0, maxY: Number.MAX_SAFE_INTEGER },
    edgeResistance: 1,
    inertia: false,
    onPress() {
      gsap.killTweensOf(panel);
      if (!reducedMotion()) {
        InertiaPlugin.track(panel, 'y');
        tracking = true;
      }
    },
    onRelease() {
      const travel = Number(gsap.getProperty(panel, 'y')) || 0;
      const velocity = tracking ? InertiaPlugin.getVelocity(panel, 'y') / 1000 : 0;
      stopTracking();
      if (drawerReleaseOutcome({ travel, height: panel.offsetHeight, velocity }) === 'dismiss') {
        onDismiss();
        return;
      }
      if (reducedMotion()) {
        gsap.set(panel, { y: 0 });
        return;
      }
      gsap.to(panel, {
        y: 0,
        duration: DURATION.expressive / 1000,
        ease: EASING.springSoft,
        overwrite: true,
      });
    },
  });

  return {
    kill() {
      stopTracking();
      draggable?.kill();
      gsap.killTweensOf(panel);
    },
  };
}
