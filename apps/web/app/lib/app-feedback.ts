import { msg } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import { classifyAppError } from '@app/shared';
import { i18n } from '@/i18n/runtime';

import { coreErrorMessage } from './core-error-copy.js';
import { eventLog } from './event-log.js';
import { createFeedback } from './feedback.js';
import { classifiedFailureText, failureKindMessage, isAppErrorKind } from './failure-copy.js';
import { markProviderUnreachable } from './provider-reachability.js';

/** The session's one feedback pipeline, shared by the query caches and the router. */
export const feedback = createFeedback({
  record: (event) => void eventLog.record(event),
  onProviderFailure: (signal) => markProviderUnreachable(signal),
  notify: {
    ...notify,
    failure: (input) => {
      if (input.key === 'storage-full' && !('mangaversePlatform' in globalThis)) {
        notify.failure({
          key: input.key,
          message: input.message,
          action: {
            label: i18n._(msg({ id: 'downloads.manageStorage', message: 'Manage storage' })),
            // Leave the owning tab and its still-dirty SQLite session alive.
            onClick: () => {
              globalThis.open('/storage', '_blank', 'noopener');
            },
          },
        });
        return;
      }
      notify.failure({
        ...input,
        retryLabel: i18n._(msg({ id: 'feedback.retry', message: 'Retry' })),
      });
    },
    saving: () => notify.saving(i18n._(msg({ id: 'feedback.saving', message: 'Saving…' }))),
    saved: () => notify.saved(i18n._(msg({ id: 'feedback.saved', message: 'Saved' }))),
  },
  pathname: () => globalThis.location.pathname,
  isOnline: () => globalThis.navigator.onLine,
});

/** The user-safe text for a failure a route renders itself. Never the raw message. */
export function failureMessage(error: unknown, fallbackMessage?: string): string {
  return classifiedFailureText(
    classifyAppError(error, {
      online: globalThis.navigator.onLine,
      ...(fallbackMessage === undefined ? {} : { fallbackMessage }),
    }),
  );
}

/**
 * For an action whose failure may be an `AppError` from a result, whose message
 * is written for users by contract. A thrown `Error` is internal text.
 */
export function actionFailureMessage(error: unknown, fallbackMessage: string): string {
  if (typeof error === 'object' && error !== null && !(error instanceof Error)) {
    const { code, message, details } = error as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };
    if (typeof code === 'string' && typeof message === 'string') {
      // A classifier kind as a result code carries the classifier's English copy.
      if (isAppErrorKind(code)) return failureKindMessage(code);
      const safeDetails =
        typeof details === 'object' && details !== null
          ? (details as Readonly<Record<string, string | number | boolean | null>>)
          : undefined;
      return coreErrorMessage(code, message, safeDetails);
    }
  }
  return failureMessage(error, fallbackMessage);
}
