import { useBlocker, useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback, useRef } from 'react';

/** The history entry of an open review, so Back closes the review and nothing else. */
export interface ReviewEntry {
  /** The review whose entry is on screen. */
  readonly openId: string | null;
  /** The store is on screen without a review, read now and not at the last render. */
  readonly isFree: () => boolean;
  readonly enter: (id: string) => void;
  /** Goes back, when the entry of this review is still the current one. */
  readonly leave: (id: string) => void;
}

function reviewIdOf(state: object): string | null {
  const { storeReview } = state as { readonly storeReview?: unknown };
  return typeof storeReview === 'string' ? storeReview : null;
}

export function useReviewEntry(): ReviewEntry {
  const router = useRouter();
  const openId = useRouterState({ select: ({ location }) => reviewIdOf(location.state) });
  const { history } = router;
  return {
    openId,
    isFree: () =>
      history.location.pathname === '/extensions' && reviewIdOf(history.location.state) === null,
    enter: (storeReview) =>
      void router.navigate({
        to: '/extensions',
        search: true,
        state: (previous) => ({ ...previous, navigationOpener: undefined, storeReview }),
        resetScroll: false,
      }),
    leave: (id) => {
      if (reviewIdOf(history.location.state) === id) history.back({ ignoreBlocker: true });
    },
  };
}

/**
 * A ref for the store page: a reload keeps the entry of an open review but not the review, so
 * the page leaves that entry as it appears, or Back would do nothing once.
 */
export function useLeaveOrphanReview() {
  const { history } = useRouter();
  const left = useRef<string | null>(null);
  return useCallback(
    (page: HTMLElement | null) => {
      const id = reviewIdOf(history.location.state);
      if (page === null || id === null || left.current === id) return;
      left.current = id;
      history.back({ ignoreBlocker: true });
    },
    [history],
  );
}

/** Back waits while a confirmed review writes, like a tap outside does. */
export function useHoldBack(isHeld: boolean): void {
  useBlocker({
    disabled: !isHeld,
    enableBeforeUnload: false,
    shouldBlockFn: ({ action }) => action === 'BACK',
  });
}
