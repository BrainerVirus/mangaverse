import { useCallback, useLayoutEffect } from 'react';
import { useStateReducer } from '@app/design-system';

/**
 * How long the back pill keeps showing the series title and chapter after a chapter opens before
 * calmly morphing down to the round exit button, unless the reader taps, scrolls or turns a page
 * sooner.
 */
export const BACK_PILL_INTRO_PEEK_MS = 2000;

interface IntroPeekState {
  readonly chapterId: string;
  readonly initialPageIndex: number;
  readonly active: boolean;
}

/**
 * Chapter-open intro peek for `ReaderBackPill`: starts expanded when a chapter opens (and resets
 * cleanly whenever `chapterId` changes), collapses automatically after `BACK_PILL_INTRO_PEEK_MS`,
 * and cancels immediately on any tap, scroll, or page turn.
 */
export function useBackPillIntroPeek({
  chapterId,
  activePageIndex,
}: {
  readonly chapterId: string;
  readonly activePageIndex: number;
}) {
  const [state, setState] = useStateReducer<IntroPeekState, IntroPeekState>((_, next) => next, {
    chapterId,
    initialPageIndex: activePageIndex,
    active: true,
  });

  if (state.chapterId !== chapterId) {
    setState({ chapterId, initialPageIndex: activePageIndex, active: true });
  } else if (state.active && activePageIndex !== state.initialPageIndex) {
    setState({ ...state, active: false });
  }

  const active =
    state.chapterId !== chapterId
      ? true
      : state.active && activePageIndex === state.initialPageIndex;

  useLayoutEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      setState({ chapterId, initialPageIndex: activePageIndex, active: false });
    }, BACK_PILL_INTRO_PEEK_MS);
    return () => clearTimeout(timer);
  }, [active, activePageIndex, chapterId, setState]);

  const dismiss = useCallback(() => {
    setState({ chapterId, initialPageIndex: activePageIndex, active: false });
  }, [activePageIndex, chapterId, setState]);

  return { active, dismiss };
}
