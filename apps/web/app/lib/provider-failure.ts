import {
  classifyAppError,
  redactedFailureSummary,
  type AppErrorKind,
  type NetworkCause,
} from '@app/shared';

/**
 * A provider failure as the UI may show it. The message is classified copy and
 * `details` is a redacted one-liner; neither carries a URL, token or provider text.
 */
export interface ProviderFailure {
  readonly kind: AppErrorKind;
  readonly message: string;
  readonly networkCause?: NetworkCause;
  /** The redacted line a Copy details control writes. */
  readonly details: string;
}

/** Classifies a provider call failure once, for every surface that shows it. */
export function describeProviderFailure(error: unknown, fallbackMessage?: string): ProviderFailure {
  const online =
    typeof globalThis.navigator === 'undefined' ? undefined : globalThis.navigator.onLine;
  const classified = classifyAppError(error, {
    ...(online === undefined ? {} : { online }),
    ...(fallbackMessage === undefined ? {} : { fallbackMessage }),
  });
  return {
    kind: classified.code,
    message: classified.message,
    ...(classified.networkCause === undefined ? {} : { networkCause: classified.networkCause }),
    details: redactedFailureSummary(classified),
  };
}
