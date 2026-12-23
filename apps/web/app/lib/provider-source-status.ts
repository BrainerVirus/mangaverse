import type { AppDrizzleDb } from '@app/db';
import {
  recordConnection,
  recordSourceFailure,
  recordSourceSuccess,
  type SourceFailureInput,
} from '@app/extensions';

import type { AnswerTracker } from './answer-date.js';
import { markProviderReachable } from './provider-reachability.js';

/**
 * The saved status is a by-product of a provider call: it never delays the call,
 * and a failed write is dropped, because the next call reports again.
 */
function saveInBackground(write: () => Promise<void>): void {
  void Promise.resolve()
    .then(write)
    .catch(() => undefined);
}

/**
 * A provider call answered: clears its badge and any run of failures. An old copy from
 * the gateway means the source itself failed, so it neither ends a run nor adds to it.
 */
export function noteProviderSuccess(
  db: AppDrizzleDb,
  providerId: string,
  answer: Pick<AnswerTracker, 'isOldCopy'>,
): void {
  markProviderReachable(providerId);
  saveInBackground(() =>
    answer.isOldCopy() ? recordConnection(db) : recordSourceSuccess(db, providerId),
  );
}

/** A provider call failed. Core decides whether that says anything about the source. */
export function noteProviderFailure(
  db: AppDrizzleDb,
  input: Omit<SourceFailureInput, 'online'>,
): void {
  const online =
    typeof globalThis.navigator === 'undefined' ? undefined : globalThis.navigator.onLine;
  const now = Date.now();
  saveInBackground(() =>
    recordSourceFailure(db, { ...input, now, ...(online === undefined ? {} : { online }) }),
  );
}
