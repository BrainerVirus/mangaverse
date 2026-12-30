import { useRef, type RefObject } from 'react';
import { useGSAP } from '@gsap/react';
import { useStateReducer } from '@app/design-system';
import { useReducedMotion } from '@app/design-system/motion';

/** Where the floating title and the row of times end. The page keeps 72px clear for the title, and
 * a group keeps `scroll-mt-14` more for the row, so a jump stops just above this line. */
const BARS_END_PX = 132;

/** What a reader does to move the page by hand, which ends the hold a jump has on the chips. */
const MOVES = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;

/**
 * Which time group the reader is looking at: the first one still showing under the floating bars.
 * A pressed time stays chosen until the reader moves the page, even when the list is too short to
 * bring it to the top. The chosen chip is kept in sight in its row.
 */
export function useReleasePosition(
  root: RefObject<HTMLElement | null>,
  keys: readonly string[],
): readonly [current: string | null, jump: (key: string | null) => void] {
  const reducedMotion = useReducedMotion();
  const behavior = reducedMotion ? 'instant' : 'smooth';
  const [seen, setSeen] = useStateReducer(
    (_: string | null, next: string | null) => next,
    null as string | null,
  );
  const held = useRef(false);
  const current = seen !== null && keys.includes(seen) ? seen : (keys[0] ?? null);

  useGSAP(
    () => {
      const scroller = root.current?.closest('main') ?? null;
      const groups = [
        ...(root.current?.querySelectorAll<HTMLElement>('[data-release-group]') ?? []),
      ];
      if (typeof IntersectionObserver === 'undefined') return undefined;
      const showing = new Set<Element>();
      const observer = new IntersectionObserver(
        (entries) => {
          for (const { target, isIntersecting } of entries) {
            if (isIntersecting) showing.add(target);
            else showing.delete(target);
          }
          const first = groups.find((group) => showing.has(group));
          if (first !== undefined && !held.current) setSeen(first.dataset['releaseGroup'] ?? null);
        },
        { root: scroller, rootMargin: `-${BARS_END_PX}px 0px 0px 0px` },
      );
      for (const group of groups) observer.observe(group);
      const release = () => {
        held.current = false;
      };
      for (const move of MOVES) scroller?.addEventListener(move, release, { passive: true });
      return () => {
        observer.disconnect();
        for (const move of MOVES) scroller?.removeEventListener(move, release);
      };
    },
    { dependencies: [keys.join(' ')], revertOnUpdate: true },
  );

  useGSAP(
    () => {
      const chip = root.current?.querySelector('[data-slot="chip"][data-state="on"]');
      const row = chip?.parentElement;
      if (!chip || !row || row.scrollWidth <= row.clientWidth) return;
      const [chipBox, rowBox] = [chip.getBoundingClientRect(), row.getBoundingClientRect()];
      row.scrollBy({
        left: chipBox.left + chipBox.width / 2 - rowBox.left - rowBox.width / 2,
        behavior,
      });
    },
    { dependencies: [current] },
  );

  const jump = (key: string | null) => {
    if (key === null) return;
    held.current = true;
    setSeen(key);
    root.current
      ?.querySelector(`[data-release-group="${key}"]`)
      ?.scrollIntoView({ block: 'start', behavior });
  };
  return [current, jump];
}
