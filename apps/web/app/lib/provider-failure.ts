import {
  classifyAppError,
  type AppErrorKind,
  type NetworkCause,
  type RateLimitInfo,
} from '@app/shared';
import { normalizeProviderError } from '@app/extensions-sdk/errors';
import { classifiedFailureText, failureDetailsText } from './failure-copy.js';

/**
 * A provider failure as the UI may show it. The message is classified copy and
 * `details` is a redacted one-liner; neither carries a URL, token or provider text.
 */
export interface ProviderFailure {
  readonly kind: AppErrorKind;
  readonly message: string;
  readonly networkCause?: NetworkCause;
  /** Present for a rate limit: gateway quota versus upstream source, scope and horizon. */
  readonly rateLimit?: RateLimitInfo;
  /** Remaining rate-limit wait, when the server named one (for inline rows). */
  readonly retryAfterMs?: number;
  /** For the explicit desktop DNS trial only. Never displayed or copied. */
  readonly dnsHostname?: string;
  /** The redacted line a Copy details control writes. */
  readonly details: string;
}

function readDnsHostname(error: unknown): string | undefined {
  let cause = error;
  for (let depth = 0; depth < 5 && typeof cause === 'object' && cause !== null; depth += 1) {
    const signal = cause as {
      code?: unknown;
      details?: { dnsHostname?: unknown };
      cause?: unknown;
    };
    if (signal.code === 'network.dns-failed' && typeof signal.details?.dnsHostname === 'string') {
      return signal.details.dnsHostname;
    }
    cause = signal.cause;
  }
  return undefined;
}

/** Classifies a provider call failure once, for every surface that shows it. */
export function describeProviderFailure(error: unknown, fallbackMessage?: string): ProviderFailure {
  const online =
    typeof globalThis.navigator === 'undefined' ? undefined : globalThis.navigator.onLine;
  const classified = classifyAppError(error, {
    ...(online === undefined ? {} : { online }),
    ...(fallbackMessage === undefined ? {} : { fallbackMessage }),
  });
  const dnsHostname =
    classified.networkCause === 'dns' ? readDnsHostname(classified.cause) : undefined;
  const rateLimit = classified.rateLimit;
  return {
    kind: classified.code,
    message: classifiedFailureText(classified),
    ...(classified.networkCause === undefined ? {} : { networkCause: classified.networkCause }),
    ...(rateLimit === undefined ? {} : { rateLimit }),
    ...(rateLimit?.retryAfterMs === undefined ? {} : { retryAfterMs: rateLimit.retryAfterMs }),
    ...(dnsHostname === undefined ? {} : { dnsHostname }),
    details: failureDetailsText(classified),
  };
}

/**
 * A provider failure is a reachability failure only when the classifier named a
 * network cause; a 404 or a local storage problem says nothing about the source.
 */
export function isProviderNetworkFailure(
  failure: ProviderFailure,
): failure is ProviderFailure & { readonly networkCause: NetworkCause } {
  return (
    (failure.kind === 'provider-unavailable' ||
      failure.kind === 'offline' ||
      failure.kind === 'rate-limited') &&
    failure.networkCause !== undefined
  );
}

/**
 * Rewraps a provider call failure so `classifyAppError` can attribute it to a
 * provider (the fetch layer knows the id; the provider's thrown error need not).
 * The typed signals stay on `cause` for the classifier and the log redactor.
 */
export function providerCallError(error: unknown, providerId: string): Error {
  const normalized = normalizeProviderError(error, { providerId });
  return Object.assign(new Error(normalized.message, { cause: error }), { providerId });
}
