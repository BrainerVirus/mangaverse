import { useStateReducer } from '@app/design-system';
import { useCallback } from 'react';

/** Typing pause before a search term is committed to provider queries. */
export const SEARCH_QUERY_DEBOUNCE_MS = 250;

export interface QueryCommitScheduler {
  /** Queue `query` to commit after the debounce; a newer call replaces it. */
  schedule(query: string): void;
  /** Commit `query` now, cancelling any pending timer (e.g. applying a saved search). */
  flush(query: string): void;
  cancel(): void;
}

/**
 * A trailing debounce for the committed search term. It is event-driven (no
 * effect): callers schedule from the user's change handler, so a burst of
 * keystrokes starts one provider query for the settled term. Clearing the box
 * commits immediately so the provider queries disable without waiting.
 */
export function createQueryCommitScheduler(
  commit: (query: string) => void,
  options: {
    readonly delayMs?: number;
    readonly setTimer?: (callback: () => void, ms: number) => unknown;
    readonly clearTimer?: (handle: unknown) => void;
  } = {},
): QueryCommitScheduler {
  const delayMs = options.delayMs ?? SEARCH_QUERY_DEBOUNCE_MS;
  const setTimer =
    options.setTimer ?? ((callback: () => void, ms: number) => globalThis.setTimeout(callback, ms));
  const clearTimer =
    options.clearTimer ??
    ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  let timer: unknown;

  const clear = (): void => {
    if (timer !== undefined) {
      clearTimer(timer);
      timer = undefined;
    }
  };

  return {
    schedule(query: string) {
      clear();
      if (query.trim().length === 0) {
        commit(query);
        return;
      }
      timer = setTimer(() => {
        timer = undefined;
        commit(query);
      }, delayMs);
    },
    flush(query: string) {
      clear();
      commit(query);
    },
    cancel() {
      clear();
    },
  };
}

export interface DebouncedSearchQuery {
  /** The settled term provider queries and status rows must use. */
  readonly committedQuery: string;
  readonly scheduleQuery: (query: string) => void;
  readonly flushQuery: (query: string) => void;
}

/** React binding for {@link createQueryCommitScheduler}. */
export function useDebouncedSearchQuery(initialQuery: string): DebouncedSearchQuery {
  const [committedQuery, commitQuery] = useStateReducer<string, string>(
    (_previous, next) => next,
    initialQuery,
  );
  // Created once via a lazy reducer initializer (the commit setter is stable),
  // never a ref mutated during render.
  const [scheduler] = useStateReducer<QueryCommitScheduler, string>(
    (state) => state,
    () => createQueryCommitScheduler(commitQuery),
  );
  const scheduleQuery = useCallback(
    (query: string) => {
      scheduler.schedule(query);
    },
    [scheduler],
  );
  const flushQuery = useCallback(
    (query: string) => {
      scheduler.flush(query);
    },
    [scheduler],
  );
  return { committedQuery, scheduleQuery, flushQuery };
}
