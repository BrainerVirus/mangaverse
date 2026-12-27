import { useCallback, useLayoutEffect, useRef } from 'react';
import { useStateReducer } from '@app/design-system';

/**
 * How long the back pill keeps showing the series title and chapter after a chapter opens before
 * calmly morphing down to the round exit button, unless the reader taps, scrolls or turns a page
 * sooner.
 */
export const BACK_PILL_INTRO_PEEK_MS = 2000;

interface IntroPeekState {
  readonly chapterId: string;
  readonly active: boolean;
}

type IntroPeekAction =
  | { readonly type: 'reset'; readonly chapterId: string }
  | { readonly type: 'dismiss' };

function introPeekReducer(current: IntroPeekState, action: IntroPeekAction): IntroPeekState {
  if (action.type === 'reset') {
    if (current.chapterId === action.chapterId && current.active) return current;
    return { chapterId: action.chapterId, active: true };
  }
  if (!current.active) return current;
  return { ...current, active: false };
}

/**
 * Chapter-open intro peek for `ReaderBackPill`: starts expanded when a chapter opens (and resets
 * cleanly whenever `chapterId` changes), collapses automatically after `BACK_PILL_INTRO_PEEK_MS`,
 * and cancels only on explicit user interaction (tap, scroll, or page turn) — never from passive
 * `activePageIndex` updates during hydrated resume or chapter-change state resets.
 */
export function useBackPillIntroPeek({ chapterId }: { readonly chapterId: string }) {
  const [state, dispatch] = useStateReducer(introPeekReducer, {
    chapterId,
    active: true,
  });

  if (state.chapterId !== chapterId) {
    dispatch({ type: 'reset', chapterId });
  }

  const active = state.chapterId !== chapterId ? true : state.active;
  const activeRef = useRef(true);

  useLayoutEffect(() => {
    activeRef.current = active;
    if (!active) return;
    const timer = setTimeout(() => {
      activeRef.current = false;
      dispatch({ type: 'dismiss' });
    }, BACK_PILL_INTRO_PEEK_MS);
    return () => clearTimeout(timer);
  }, [active, chapterId, dispatch]);

  const dismiss = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    dispatch({ type: 'dismiss' });
  }, [dispatch]);

  return { active, dismiss, onUserScroll: active ? dismiss : undefined };
}

/** Wraps reader navigation and chrome toggle callbacks so explicit user actions dismiss the peek. */
export function useIntroPeekActions<TAction>({
  chapterId,
  navigate,
  onToggleChrome,
}: {
  readonly chapterId: string;
  readonly navigate: (action: TAction) => void;
  readonly onToggleChrome: () => void;
}) {
  const { active, dismiss, onUserScroll } = useBackPillIntroPeek({ chapterId });
  const handleNavigate = useCallback(
    (action: TAction) => {
      dismiss();
      navigate(action);
    },
    [dismiss, navigate],
  );
  const handleToggleChrome = useCallback(() => {
    dismiss();
    onToggleChrome();
  }, [dismiss, onToggleChrome]);
  return {
    active,
    dismiss,
    onUserScroll,
    navigate: handleNavigate,
    onToggleChrome: handleToggleChrome,
  };
}
