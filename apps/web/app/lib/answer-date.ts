/**
 * When the source gave the titles behind a result (#766).
 *
 * The gateway may answer for a failing source with a copy up to a day old, and says how old
 * in `Age`. The date is kept against the result array itself, so it reaches the saved copy
 * without becoming part of what pages render or what is stored as the answer.
 */
const dates = new WeakMap<object, number>();

export function setAnswerDate(results: object, date: number): void {
  dates.set(results, date);
}

export function answerDate(results: object): number | undefined {
  return dates.get(results);
}

/**
 * Follows one provider call. The date counts from before the request, so time spent on the
 * way never makes a copy look newer than it is, and a call made of several requests is as old
 * as its oldest part.
 */
export function trackAnswerDate(): {
  readonly onAnswerAge: (ageMs: number) => void;
  readonly date: <T extends object>(results: T) => T;
} {
  const askedAt = Date.now();
  let oldestMs = 0;
  return {
    onAnswerAge: (ageMs) => {
      oldestMs = Math.max(oldestMs, ageMs);
    },
    date: (results) => {
      setAnswerDate(results, askedAt - oldestMs);
      return results;
    },
  };
}
