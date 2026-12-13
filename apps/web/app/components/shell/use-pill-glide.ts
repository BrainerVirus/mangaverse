import { useRef, type RefObject } from 'react';
import { useGSAP } from '@gsap/react';
import { pillGlide, useReducedMotion } from '@app/design-system/motion';

interface PillGlideHandle<E extends HTMLElement> {
  /** Attach to the nav container the indicator is positioned against (it must be `relative`). */
  readonly containerRef: RefObject<E | null>;
  /** Attach to the single indicator element; the pill visual lives there. */
  readonly indicatorRef: RefObject<HTMLSpanElement | null>;
  /** Attach to each item's pill box; the active one's box is measured. */
  readonly bindItem: (index: number) => (element: HTMLElement | null) => void;
}

/**
 * Glides one shared pill to the active nav item (proposal m3). The hook measures the active
 * item's pill box against the container once per navigation (reads batched before the tween,
 * never per frame), then `pillGlide` snaps the size and tweens the position. The first measure,
 * a remount (`active` returning) and a resize land instantly, so the pill is never seen flying
 * in from the corner; reduced motion snaps every landing.
 */
export function usePillGlide<E extends HTMLElement>(
  activeIndex: number,
  active = true,
): PillGlideHandle<E> {
  const containerRef = useRef<E>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const measured = useRef(false);
  const reducedMotion = useReducedMotion();

  useGSAP(
    () => {
      if (!active) {
        measured.current = false;
        return;
      }
      const container = containerRef.current;
      const indicator = indicatorRef.current;
      if (!container || !indicator) return;

      const place = (instant: boolean) => {
        const target: HTMLElement | null = itemRefs.current[activeIndex] ?? null;
        if (!target) {
          pillGlide(indicator, null, { reducedMotion, instant: true });
          return;
        }
        const box = container.getBoundingClientRect();
        const pill = target.getBoundingClientRect();
        pillGlide(
          indicator,
          {
            x: pill.left - box.left,
            y: pill.top - box.top,
            width: pill.width,
            height: pill.height,
          },
          { reducedMotion, instant },
        );
      };

      const firstMeasure = !measured.current;
      measured.current = true;
      place(firstMeasure);

      const onResize = () => place(true);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    },
    { scope: containerRef, dependencies: [activeIndex, reducedMotion, active] },
  );

  const bindItem = (index: number) => (element: HTMLElement | null) => {
    itemRefs.current[index] = element;
  };

  return { containerRef, indicatorRef, bindItem };
}
