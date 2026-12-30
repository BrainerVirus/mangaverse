import type { PrefetchPageOutcome } from '@app/cache';

/** Pages in a row that may fail before the source counts as down. */
const DOWN_AFTER_FAILURES = 3;
/** Rest after the first failure; each one more waits longer. */
const FIRST_REST_MS = 5_000;
const REST_GROWTH = 4;
const LONGEST_REST_MS = 5 * 60_000;

function restMs(failures: number): number {
  return Math.min(FIRST_REST_MS * REST_GROWTH ** (failures - 1), LONGEST_REST_MS);
}

/**
 * What the background sweeps of one chapter learned. Every page turn plans the chapter again, so
 * without this each turn would ask once more for every page that failed. Only the background work
 * looks here: the page being read asks for itself.
 */
export interface PrefetchMemory {
  readonly note: (pageIndex: number, outcome: PrefetchPageOutcome) => void;
  readonly mayAsk: (pageIndex: number) => boolean;
  /** Several pages in a row failed a moment ago, so no other is asked for now. */
  readonly sourceDown: () => boolean;
  readonly downloadedBytes: () => number;
}

export function createPrefetchMemory(now: () => number = Date.now): PrefetchMemory {
  const pages = new Map<number, { readonly failures: number; readonly until: number }>();
  let failuresInRow = 0;
  let outages = 0;
  let downUntil = 0;
  let bytes = 0;

  return {
    note(pageIndex, outcome) {
      if (outcome.status !== 'failed') {
        if (outcome.status === 'cached') return;
        bytes += outcome.byteSize;
        pages.delete(pageIndex);
        failuresInRow = 0;
        outages = 0;
        downUntil = 0;
        return;
      }
      const { failure } = outcome;
      // A cancelled page was never asked for, and a rate limit has its own horizon.
      if (failure.cancelled === true || failure.rateLimited === true) return;
      const failures = (pages.get(pageIndex)?.failures ?? 0) + 1;
      const until = failure.gone === true ? Number.POSITIVE_INFINITY : now() + restMs(failures);
      pages.set(pageIndex, { failures, until });
      // A source that says a page is gone is answering.
      if (failure.gone === true) return;
      failuresInRow += 1;
      if (failuresInRow < DOWN_AFTER_FAILURES || now() < downUntil) return;
      outages += 1;
      downUntil = now() + restMs(outages);
      failuresInRow = 0;
    },
    mayAsk: (pageIndex) => now() >= (pages.get(pageIndex)?.until ?? 0),
    sourceDown: () => now() < downUntil,
    downloadedBytes: () => bytes,
  };
}
