import { useRef, type RefObject } from 'react';
import { useGSAP } from '@gsap/react';
import { consumeCoverFlip, playCoverMorph } from '../shell/cover-morph.js';
import { useReducedMotion } from './use-reduced-motion.js';

/** The attribute a detail page marks its title/actions with so they follow the morph. */
const FOLLOW_SELECTOR = '[data-cover-morph-follow]';

/**
 * Plays the shared cover morph (m7) inside `scope` for the hero cover carrying
 * `data-flip-id={id}`: the tapped card's cover (captured on press) travels into it, and the
 * `[data-cover-morph-follow]` elements arrive 120ms later. No capture (a deep link, a reload,
 * a back navigation) or reduced motion means no morph: the route settle owns the landing.
 * The `useGSAP` context kills the tween on unmount, so a back navigation mid-morph cancels
 * cleanly. Runs once per mount for `id`.
 */
export function useCoverMorph<T extends HTMLElement>(
  id: string,
  scope?: RefObject<HTMLElement | null>,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const reducedMotion = useReducedMotion();
  const handledId = useRef<string | null>(null);

  useGSAP(
    () => {
      const root = scope?.current ?? ref.current?.closest('section');
      const escaped =
        typeof CSS !== 'undefined' && 'escape' in CSS ? CSS.escape(id) : id.replaceAll('"', '\\"');
      const target =
        ref.current instanceof HTMLElement && ref.current.hasAttribute('data-flip-id')
          ? ref.current
          : root instanceof HTMLElement
            ? root.querySelector<HTMLElement>(`[data-flip-id="${escaped}"]`)
            : null;
      if (target === null || handledId.current === id) return;
      const capture = consumeCoverFlip(id);
      if (capture === null) return;
      handledId.current = id;
      const followRoot = target.closest('section') ?? target.parentElement;
      const follow =
        followRoot instanceof HTMLElement
          ? Array.from(followRoot.querySelectorAll<HTMLElement>(FOLLOW_SELECTOR)).filter(
              (element) => element !== target,
            )
          : [];
      playCoverMorph(target, capture, {
        reducedMotion,
        ...(follow.length > 0 ? { follow } : {}),
      });
    },
    { scope: scope ?? ref, dependencies: [id, reducedMotion], revertOnUpdate: false },
  );

  return ref;
}
