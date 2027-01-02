import { useLayoutEffect, useReducer, type RefObject } from 'react';

/** A measured offset only; a reducer keeps the hook free of `useState`. */
interface MarginAction {
  readonly type: 'set';
  readonly value: number;
}

function marginReducer(state: number, action: MarginAction): number {
  // Re-measuring on resize often reproduces the same offset; keep the identity.
  return action.value === state ? state : action.value;
}

/**
 * The container's offset inside its scroll parent, which a virtualizer needs
 * before it can map a scroll position to a row index. The offset does not change
 * when scrolling, but the layout above the container can change without either
 * box resizing (a bulk bar appearing, a shelf filling in), so a rAF-coalesced
 * passive scroll listener re-measures without per-frame layout thrashing.
 * Rounding eliminates 3x DPR subpixel float drift on mobile Safari.
 */
export function useScrollMargin(
  containerRef: RefObject<HTMLElement | null>,
  scrollParent: HTMLElement | null,
  /** Re-run measurement when the list element mounts after an empty or loading state. */
  active = true,
): number {
  const [margin, setMargin] = useReducer(marginReducer, 0);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!active || !element || scrollParent === null) {
      setMargin({ type: 'set', value: 0 });
      return;
    }

    const updateMargin = () => {
      const containerRect = element.getBoundingClientRect();
      const scrollRect = scrollParent.getBoundingClientRect();
      setMargin({
        type: 'set',
        value: Math.round(containerRect.top - scrollRect.top + scrollParent.scrollTop),
      });
    };

    let rafId: number | null = null;
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      if (typeof requestAnimationFrame === 'undefined') {
        updateMargin();
        return;
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateMargin();
      });
    };

    updateMargin();

    const observer = new ResizeObserver(updateMargin);
    observer.observe(element);
    observer.observe(scrollParent);
    scrollParent.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', updateMargin);

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(rafId);
      }
      observer.disconnect();
      scrollParent.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', updateMargin);
    };
  }, [active, containerRef, scrollParent]);

  return margin;
}
