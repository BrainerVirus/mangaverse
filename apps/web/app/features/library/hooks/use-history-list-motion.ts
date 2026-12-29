import { useRef, type RefObject } from 'react';
import {
  captureFlipReflow,
  fadeIn,
  playFlipReflow,
  useGsapContext,
  useReducedMotion,
} from '@app/design-system/motion';

/** Rows that come back together (Undo) fade in; a page of older ones is simply there. */
const MAX_ARRIVALS = 8;

function inViewport(element: Element): boolean {
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
}

/**
 * Closes the gap a removed row leaves and fades a restored one in. Call the returned function
 * just before rows go. `ids` are the rows on screen, in order.
 */
export function useHistoryListMotion(
  listRef: RefObject<HTMLElement | null>,
  ids: readonly string[],
): () => void {
  const reducedMotion = useReducedMotion();
  const before = useRef<ReturnType<typeof captureFlipReflow>>(null);
  const shown = useRef<ReadonlySet<string> | null>(null);

  useGsapContext(
    listRef,
    () => {
      const list = listRef.current;
      const previous = shown.current;
      const state = before.current;
      before.current = null;
      shown.current = new Set(ids);
      if (list === null || previous === null) return;
      const parts = [...list.querySelectorAll<HTMLElement>('[data-history-part]')];
      if (state !== null) playFlipReflow(state, parts.filter(inViewport), { reducedMotion });
      const arrivals = parts.filter((part) => {
        const id = part.dataset['historyEntry'];
        return id !== undefined && !previous.has(id);
      });
      if (arrivals.length > 0 && arrivals.length <= MAX_ARRIVALS) {
        fadeIn(arrivals, { reducedMotion, clearProps: 'all' });
      }
    },
    [ids.join('\n'), reducedMotion],
    { revertOnUpdate: false },
  );

  return () => {
    const parts = listRef.current?.querySelectorAll('[data-history-part]') ?? [];
    before.current = captureFlipReflow([...parts].filter(inViewport));
  };
}
