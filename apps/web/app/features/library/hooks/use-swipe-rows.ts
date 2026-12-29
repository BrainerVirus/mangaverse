import { useLayoutEffect, useRef, type RefObject } from 'react';
import {
  createSwipeRows,
  getReducedMotionPreference,
  type SwipeRows,
  type SwipeSide,
} from '@app/design-system/motion';

/** Wires swipe actions to a list; the returned ref dismisses a row for its revealed button. */
export function useSwipeRows(
  listRef: RefObject<HTMLElement | null>,
  input: {
    readonly enabled: boolean;
    readonly onAction: (row: HTMLElement, side: SwipeSide) => void | Promise<void>;
  },
): RefObject<SwipeRows | null> {
  const { enabled, onAction } = input;
  const swipes = useRef<SwipeRows | null>(null);
  const latest = useRef(onAction);

  // The gesture outlives renders, so it reads what the last one said.
  useLayoutEffect(() => {
    latest.current = onAction;
  }, [onAction]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!enabled || list === null) return undefined;
    const created = createSwipeRows(list, {
      reducedMotion: getReducedMotionPreference,
      enabled: () => true,
      onAction: (row, side) => latest.current(row, side),
    });
    swipes.current = created;
    return () => {
      swipes.current = null;
      created.kill();
    };
  }, [enabled, listRef]);

  return swipes;
}
