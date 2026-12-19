import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

export interface SettingsDrawerOptions extends gsap.TweenVars {
  reducedMotion?: boolean;
  /**
   * The edge the drawer is pinned to: `right` (default) slides on x, `bottom` (the phone bottom
   * sheet) slides on y. Transform and opacity only either way.
   */
  side?: 'right' | 'bottom';
}

export function settingsDrawerTransition(
  target: gsap.TweenTarget,
  action: 'open' | 'close' = 'open',
  vars?: SettingsDrawerOptions,
): gsap.core.Tween {
  const { reducedMotion = false, side = 'right', ...tweenVars } = vars ?? {};
  const axis = side === 'bottom' ? 'y' : 'x';

  if (action === 'open') {
    if (reducedMotion) {
      return gsap.set(target, { [axis]: '0%', autoAlpha: 1 });
    }

    return gsap.fromTo(
      target,
      { [axis]: '100%', opacity: 0 },
      {
        [axis]: '0%',
        opacity: 1,
        duration: DURATION.expressive / 1000,
        ease: EASING.emphasizedOut,
        ...tweenVars,
      },
    );
  }

  if (reducedMotion) {
    return gsap.set(target, { [axis]: '100%', autoAlpha: 0 });
  }

  return gsap.to(target, {
    [axis]: '100%',
    opacity: 0,
    duration: DURATION.standard / 1000,
    ease: EASING.standardOut,
    ...tweenVars,
  });
}
