import type { AppDrizzleDb } from '@app/db';
import {
  extensionsQueryKeys,
  previewManualPublisherKey,
  trustManualPublisherKey,
  type ManualPublisherKeyInput,
  type ManualPublisherKeyPreview,
  type PublisherKeyTrustInfo,
} from '@app/extensions';
import { createAppError, type AppError } from '@app/shared';
import { msg } from '@lingui/core/macro';
import { useMutation, type QueryClient } from '@tanstack/react-query';
import { i18n } from '@/i18n/runtime';
import { actionFailureMessage } from './app-feedback.js';
import { flushLocalDb } from './local-db.js';

export interface ManualPublisherKeyController {
  readonly preview: ManualPublisherKeyPreview | null;
  readonly trusted: PublisherKeyTrustInfo | null;
  readonly isLoading: boolean;
  readonly error: AppError | null;
  readonly previewKey: (input: ManualPublisherKeyInput) => void;
  readonly trustKey: (preview: ManualPublisherKeyPreview) => void;
  readonly reset: () => void;
}

function asAppError(cause: unknown, fallback: string): AppError {
  if (typeof cause === 'object' && cause !== null && !(cause instanceof Error)) {
    const candidate = cause as { code?: unknown; message?: unknown; details?: unknown };
    if (typeof candidate.code === 'string' && typeof candidate.message === 'string') {
      const details = candidate.details;
      return createAppError({
        code: candidate.code,
        message: candidate.message,
        ...(details !== undefined && details !== null && typeof details === 'object'
          ? { details: details as NonNullable<AppError['details']> }
          : {}),
      });
    }
  }
  return createAppError({
    code: 'extensions.catalog.manual_key_failed',
    message: actionFailureMessage(cause, fallback),
  });
}

/**
 * Manual publisher public-key entry state. Preview computes the fingerprint
 * without writing; only the explicit trust confirmation writes the device-only
 * trust record and flushes it. State lives in the mutations (no component
 * state); reset clears the preview, result and error when the dialog closes.
 */
export function useManualPublisherKey(
  db: AppDrizzleDb | null,
  queryClient: QueryClient,
): ManualPublisherKeyController {
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: previewing a key only reads the trust state and computes a fingerprint in local dialog state; the trust mutation below invalidates the extensions query when it persists.
  const previewMutation = useMutation({
    mutationFn: async (input: ManualPublisherKeyInput): Promise<ManualPublisherKeyPreview> => {
      const result = await previewManualPublisherKey(input, db === null ? {} : { db });
      if (!result.ok) throw result.error;
      return result.value;
    },
  });

  const trustMutation = useMutation({
    mutationFn: async (preview: ManualPublisherKeyPreview): Promise<PublisherKeyTrustInfo> => {
      if (db === null) {
        throw new Error(
          i18n._(msg({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' })),
        );
      }
      const result = await trustManualPublisherKey(db, {
        input: preview.input,
        confirmedFingerprint: preview.fingerprint,
      });
      if (!result.ok) throw result.error;
      await flushLocalDb();
      return result.value;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    },
  });

  const previewFailure =
    previewMutation.error === null
      ? null
      : asAppError(
          previewMutation.error,
          i18n._(
            msg({
              id: 'extensions.error.verifyPublisherKey',
              message: 'Could not verify the publisher key.',
            }),
          ),
        );
  const trustFailure =
    trustMutation.error === null
      ? null
      : asAppError(
          trustMutation.error,
          i18n._(
            msg({
              id: 'extensions.error.trustPublisherKey',
              message: 'Could not trust the publisher key.',
            }),
          ),
        );

  return {
    preview: previewMutation.data ?? null,
    trusted: trustMutation.data ?? null,
    isLoading: previewMutation.isPending || trustMutation.isPending,
    error: trustFailure ?? previewFailure,
    previewKey: (input) => {
      trustMutation.reset();
      previewMutation.mutate(input);
    },
    trustKey: (preview) => {
      trustMutation.mutate(preview);
    },
    reset: () => {
      previewMutation.reset();
      trustMutation.reset();
    },
  };
}
