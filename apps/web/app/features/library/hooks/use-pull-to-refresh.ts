import { useLayoutEffect, useRef, type RefObject } from 'react';
import {
  createPullToRefresh,
  getReducedMotionPreference,
  type PullToRefresh,
} from '@app/design-system/motion';
import { findScrollParent } from '../find-scroll-parent.js';

/** Wires a phone's pull to refresh to the page's own scroll container. */
export function usePullToRefresh(input: {
  /** Only a phone pulls; wider screens have a button. */
  readonly active: boolean;
  /** Whether a pull may start now. */
  readonly enabled: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  /** Moves with the finger. */
  readonly contentRef: RefObject<HTMLDivElement | null>;
  /** Shows above it. */
  readonly indicatorRef: RefObject<HTMLDivElement | null>;
}): void {
  const { active, enabled, refreshing, onRefresh, contentRef, indicatorRef } = input;
  const pull = useRef<PullToRefresh | null>(null);
  const latest = useRef({ enabled, onRefresh });

  // The gesture outlives renders, so it reads what the last one said.
  useLayoutEffect(() => {
    latest.current = { enabled, onRefresh };
  }, [enabled, onRefresh]);

  useLayoutEffect(() => {
    const content = contentRef.current;
    const indicator = indicatorRef.current;
    const scroller = findScrollParent(content);
    if (!active || content === null || indicator === null || scroller === null) return undefined;
    const created = createPullToRefresh({
      scroller,
      content,
      indicator,
      enabled: () => latest.current.enabled,
      reducedMotion: getReducedMotionPreference,
      onRefresh: () => latest.current.onRefresh(),
    });
    pull.current = created;
    return () => {
      pull.current = null;
      created.kill();
    };
  }, [active, contentRef, indicatorRef]);

  const wasActive = useRef(false);
  useLayoutEffect(() => {
    // A check already running when the page opens is simply there, without a slide.
    pull.current?.hold(refreshing, wasActive.current);
    wasActive.current = active;
  }, [active, refreshing]);
}
