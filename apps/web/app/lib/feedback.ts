import type { DiagnosticEventInput } from '@/features/diagnostics/index.js';
import {
  classifyAppError,
  failureLogText,
  isCancellationError,
  redactedFailureSummary,
  type ClassifiedAppError,
  type NetworkCause,
} from '@app/shared';
import { classifiedFailureText } from './failure-copy.js';

/** How long a save may run before "Saving…" appears; faster saves show nothing. */
export const SAVING_INDICATOR_DELAY_MS = 300;

/**
 * What a query or mutation wants done when it fails (spec F3). `page` and
 * `inline` mean the route already renders the failure, so only the log hears it.
 */
export interface FeedbackMeta {
  readonly surface: 'page' | 'inline' | 'toast' | 'silent';
  /** Replaces the generic copy for an unexpected failure. */
  readonly message?: string;
  /** Shows "Saving…" past the delay, then Saved, or the failure with retry. */
  readonly saving?: boolean;
  /** Toasted when the action succeeds. */
  readonly success?: string;
  /**
   * Groups queries whose identical failures arrive together (a provider's
   * section previews warmed in parallel) so the burst is logged and surfaced
   * once instead of once per query. Distinct failures keep their own entry.
   */
  readonly coalesce?: string;
}

/** How close two identical grouped failures must be to count as one burst. */
export const FEEDBACK_COALESCE_WINDOW_MS = 1_000;

/** The meta of a user's save: "Saving…" when slow, a toast with retry when it fails. */
export function saveFeedback(
  message: string,
  success?: string,
): { readonly feedback: FeedbackMeta } {
  return {
    feedback: {
      surface: 'toast',
      message,
      saving: true,
      ...(success === undefined ? {} : { success }),
    },
  };
}

declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: {
      readonly feedback?: FeedbackMeta;
      /**
       * A read whose answer comes from a provider over the network, not from the local
       * database. A local-database change must not force it to run again: it never reads
       * the database, and a failed call writes the provider failure log, which is itself
       * a database change — refetching it here would make the failure refeed itself.
       */
      readonly providerNetwork?: boolean;
    };
    mutationMeta: { readonly feedback?: FeedbackMeta };
  }
}

export interface FeedbackDeps {
  readonly record: (event: DiagnosticEventInput) => void;
  /** A classified provider network failure, for the per-provider reachability badge. */
  readonly onProviderFailure?: (signal: ProviderFailureSignal) => void;
  readonly notify: {
    failure(input: { key: string; message: string; onRetry?: () => void }): void;
    success(message: string): void;
    saving(): void;
    saved(): void;
    dismissSaving(): void;
  };
  readonly pathname: () => string;
  readonly isOnline: () => boolean;
}

/** A provider failure the badge may mark, built only from classified fields. */
interface ProviderFailureSignal {
  readonly providerId: string;
  readonly cause: NetworkCause;
  readonly message: string;
  readonly details: string;
}

interface FailureInput {
  readonly source: string;
  readonly feedback: FeedbackMeta | undefined;
  /** Cached data is still on screen, so nothing is wrong from the user's side. */
  readonly hasCachedData?: boolean;
  readonly onRetry?: () => void;
}

export interface Feedback {
  /** Classifies and logs without showing anything, for failures caught elsewhere. */
  log(error: unknown, source: string): void;
  onFailure(error: unknown, input: FailureInput): void;
  onSaveStart(saveId: number): void;
  onSaveEnd(saveId: number, outcome: 'saved' | 'failed'): void;
  onSuccess(message: string): void;
}

export function createFeedback(deps: FeedbackDeps): Feedback {
  const pendingSaves = new Map<number, ReturnType<typeof setTimeout>>();
  const recentBursts = new Map<string, { readonly signature: string; at: number }>();
  let savingShown = false;

  const isReading = () => deps.pathname().startsWith('/reader/');

  /**
   * True when this failure repeats the group's previous one inside the burst
   * window. A provider's section previews fail together with the same provider,
   * code, cause and text, so five queries collapse into one entry; a different
   * provider, cause or message keeps its own.
   */
  function isRepeatOfBurst(coalesce: string, failure: ClassifiedAppError): boolean {
    const signature = [
      failure.providerId ?? '',
      failure.code,
      failure.networkCause ?? '',
      failureLogText(failure),
    ].join('|');
    const at = Date.now();
    const previous = recentBursts.get(coalesce);
    if (
      previous !== undefined &&
      previous.signature === signature &&
      at - previous.at < FEEDBACK_COALESCE_WINDOW_MS
    ) {
      recentBursts.set(coalesce, { signature, at: previous.at });
      return true;
    }
    recentBursts.set(coalesce, { signature, at });
    return false;
  }

  function classify(error: unknown, message: string | undefined): ClassifiedAppError {
    return classifyAppError(error, {
      online: deps.isOnline(),
      ...(message === undefined ? {} : { fallbackMessage: message }),
    });
  }

  /** A provider failure marks the provider unreachable only when a cause was named. */
  function signalProviderFailure(failure: ClassifiedAppError): void {
    if (deps.onProviderFailure === undefined) return;
    const { providerId, networkCause } = failure;
    if (providerId === undefined || networkCause === undefined) return;
    if (
      failure.code !== 'provider-unavailable' &&
      failure.code !== 'offline' &&
      failure.code !== 'rate-limited'
    ) {
      return;
    }
    deps.onProviderFailure({
      providerId,
      cause: networkCause,
      message: classifiedFailureText(failure),
      details: redactedFailureSummary(failure),
    });
  }

  function record(failure: ClassifiedAppError, source: string): void {
    deps.record({
      kind: 'error',
      code: failure.code,
      message: `${source}: ${failureLogText(failure)}`,
      ...(failure.providerId === undefined ? {} : { providerId: failure.providerId }),
    });
  }

  return {
    log(error, source) {
      if (!isCancellationError(error)) record(classify(error, undefined), source);
    },
    onFailure(error, { source, feedback, hasCachedData = false, onRetry }) {
      if (isCancellationError(error)) return;
      const failure = classify(error, feedback?.message);
      // One provider load can fail in every section preview at once; the first
      // failure carries the surface and the log, the rest of the burst is the
      // same failure repeated.
      if (feedback?.coalesce !== undefined && isRepeatOfBurst(feedback.coalesce, failure)) {
        return;
      }
      record(failure, source);
      signalProviderFailure(failure);
      // The reader reports what stops reading on its own surface; a toast over
      // the page would only interrupt.
      if (feedback?.surface !== 'toast' || hasCachedData || isReading()) return;
      deps.notify.failure({
        key: failure.code,
        message: classifiedFailureText(failure),
        ...(failure.retryable && onRetry !== undefined ? { onRetry } : {}),
      });
    },
    onSaveStart(saveId) {
      const timer = setTimeout(() => {
        if (savingShown || isReading()) return;
        savingShown = true;
        deps.notify.saving();
      }, SAVING_INDICATOR_DELAY_MS);
      pendingSaves.set(saveId, timer);
    },
    onSaveEnd(saveId, outcome) {
      clearTimeout(pendingSaves.get(saveId));
      pendingSaves.delete(saveId);
      if (!savingShown) return;
      // Another save is still running, so "Saving…" stays true.
      if (pendingSaves.size > 0) return;
      savingShown = false;
      // A failure has its own toast, which carries the retry.
      if (outcome === 'failed') deps.notify.dismissSaving();
      else deps.notify.saved();
    },
    onSuccess(message) {
      if (!isReading()) deps.notify.success(message);
    },
  };
}
