import { useReducer } from 'react';

import { describeProviderFailure } from '../lib/provider-failure.js';
import { isTransientFailure } from './transient-retry.js';

interface ObservedLoad {
  readonly isPending: boolean;
  readonly data: unknown;
  readonly error: unknown;
  readonly errorUpdateCount: number;
}

type HeldFailures = ReadonlyMap<string, unknown>;

function heldFailure(load: ObservedLoad, previous: unknown): unknown {
  // A reset query is back at zero failed loads, so a manual Retry drops what was held.
  if (load.isPending) return load.errorUpdateCount > 0 ? previous : undefined;
  if (load.data !== undefined || load.error === null) return undefined;
  if (load.error === previous) return previous;
  return isTransientFailure(describeProviderFailure(load.error)) ? load.error : undefined;
}

/**
 * The transient failure each load is still showing. Query drops the error of an empty query as
 * soon as it reloads; the calm note has to stay in place until that reload brings titles, fails
 * differently, or the user asks again (which resets the query). Aligned with `keys`.
 */
export function useHeldFailures(
  keys: readonly string[],
  loads: readonly ObservedLoad[],
): readonly unknown[] {
  const [held, hold] = useReducer(
    (_previous: HeldFailures, next: HeldFailures) => next,
    new Map<string, unknown>(),
  );
  const failures = loads.map((load, index) => heldFailure(load, held.get(keys[index]!)));
  const next = new Map(
    keys.flatMap((key, index) =>
      failures[index] === undefined ? [] : [[key, failures[index]] as const],
    ),
  );
  if (next.size !== held.size || [...next].some(([key, error]) => held.get(key) !== error)) {
    hold(next);
  }
  return failures;
}
