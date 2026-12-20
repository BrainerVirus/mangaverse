import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import {
  redactedFailureSummary,
  type AppErrorKind,
  type ClassifiedAppError,
  type FailureSummaryCopy,
  type NetworkCause,
  type RateLimitInfo,
} from '@app/shared';
import { i18n } from '@/i18n/runtime';

/**
 * The display copy for a classified failure. `@app/shared` classifies into
 * stable codes and keeps English copy for logs; every surface in the app reads
 * its words from here, keyed by those codes, never by the English text.
 */
const KIND_MESSAGES: Readonly<Record<AppErrorKind, MessageDescriptor>> = {
  offline: msg({ id: 'error.kind.offline', message: "You're offline. Reconnect and try again." }),
  'provider-unavailable': msg({
    id: 'error.kind.providerUnavailable',
    message: "The source isn't responding. Try again in a moment.",
  }),
  'rate-limited': msg({
    id: 'error.kind.rateLimited',
    message: 'The source is limiting requests. Wait a moment and try again.',
  }),
  'not-found': msg({ id: 'error.kind.notFound', message: "We couldn't find that." }),
  'storage-full': msg({
    id: 'error.kind.storageFull',
    message: 'This device is out of storage. Free some space and try again.',
  }),
  database: msg({
    id: 'error.kind.database',
    message: "The local library couldn't be read or saved. Try again.",
  }),
  'outcome-unknown': msg({
    id: 'error.kind.outcomeUnknown',
    message:
      'The local library restarted, so this change may or may not have been saved. Check before doing it again.',
  }),
  unexpected: msg({ id: 'error.kind.unexpected', message: 'Something went wrong. Try again.' }),
};

const REFUSED_MESSAGE = msg({
  id: 'error.cause.refused',
  message: 'The connection was refused or dropped.',
});

/**
 * Rate-limit copy is explicit about who is limiting requests: the shared gateway's
 * own quota/allowance versus the upstream source. A gateway limit must never read as
 * "the source is limiting", and when the server named a horizon the user sees it.
 */
const RATE_LIMIT_MESSAGES = {
  gatewayAccountWithSeconds: msg({
    id: 'error.rateLimit.gatewayAccount',
    comment: 'Gateway per-account allowance; seconds is the remaining wait.',
    message: 'Your shared gateway allowance is used up. Try again in {seconds}s.',
  }),
  gatewayAccount: msg({
    id: 'error.rateLimit.gatewayAccountWait',
    message: 'Your shared gateway allowance is used up. Wait a moment and try again.',
  }),
  gatewaySharedWithSeconds: msg({
    id: 'error.rateLimit.gatewayShared',
    comment: 'Shared gateway host/budget limit; seconds is the remaining wait.',
    message: 'The shared gateway is at its limit right now. Try again in {seconds}s.',
  }),
  gatewayShared: msg({
    id: 'error.rateLimit.gatewaySharedWait',
    message: 'The shared gateway is at its limit right now. Wait a moment and try again.',
  }),
  upstreamWithSeconds: msg({
    id: 'error.rateLimit.upstream',
    comment: 'Upstream MangaDex rate limit/park; seconds is the remaining wait.',
    message: 'MangaDex is limiting requests. Try again in {seconds}s.',
  }),
  upstream: msg({
    id: 'error.rateLimit.upstreamWait',
    message: 'MangaDex is limiting requests. Wait a moment and try again.',
  }),
  sourceWithSeconds: msg({
    id: 'error.rateLimit.source',
    comment: 'Unattributed rate limit; seconds is the remaining wait.',
    message: 'The source is limiting requests. Try again in {seconds}s.',
  }),
} as const;

function rateLimitSeconds(rateLimit: RateLimitInfo): number | undefined {
  if (rateLimit.retryAfterSeconds !== undefined && rateLimit.retryAfterSeconds > 0) {
    return Math.ceil(rateLimit.retryAfterSeconds);
  }
  if (rateLimit.retryAfterMs !== undefined && rateLimit.retryAfterMs > 0) {
    return Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000));
  }
  return undefined;
}

type RateLimitMessageSpec =
  | { readonly kind: 'withSeconds'; readonly descriptor: MessageDescriptor }
  | { readonly kind: 'plain'; readonly descriptor: MessageDescriptor };

function rateLimitMessageSpec(rateLimit: RateLimitInfo): RateLimitMessageSpec | undefined {
  const seconds = rateLimitSeconds(rateLimit);
  const pick = (withSeconds: MessageDescriptor, plain: MessageDescriptor): RateLimitMessageSpec =>
    seconds === undefined
      ? { kind: 'plain', descriptor: plain }
      : { kind: 'withSeconds', descriptor: withSeconds };
  if (rateLimit.source === 'upstream_mangadex') {
    return pick(RATE_LIMIT_MESSAGES.upstreamWithSeconds, RATE_LIMIT_MESSAGES.upstream);
  }
  if (rateLimit.source === 'gateway_quota') {
    const shared =
      rateLimit.scope === 'host_rate' ||
      rateLimit.scope === 'endpoint_parked' ||
      rateLimit.scope === 'upstream' ||
      rateLimit.scope === 'budget';
    if (shared) {
      return pick(RATE_LIMIT_MESSAGES.gatewaySharedWithSeconds, RATE_LIMIT_MESSAGES.gatewayShared);
    }
    return pick(RATE_LIMIT_MESSAGES.gatewayAccountWithSeconds, RATE_LIMIT_MESSAGES.gatewayAccount);
  }
  if (rateLimit.source === 'source' && seconds !== undefined) {
    return { kind: 'withSeconds', descriptor: RATE_LIMIT_MESSAGES.sourceWithSeconds };
  }
  return undefined;
}

const CAUSE_MESSAGES: Readonly<Record<NetworkCause, MessageDescriptor>> = {
  offline: KIND_MESSAGES.offline,
  dns: msg({
    id: 'error.cause.dns',
    message: "Can't reach the source. Your network or DNS may be blocking it.",
  }),
  timeout: msg({ id: 'error.cause.timeout', message: 'The source took too long to respond.' }),
  refused: REFUSED_MESSAGE,
  reset: REFUSED_MESSAGE,
  tls: msg({ id: 'error.cause.tls', message: 'The secure connection failed.' }),
  'rate-limited': KIND_MESSAGES['rate-limited'],
  server: msg({ id: 'error.cause.server', message: 'The source had a problem.' }),
  blocked: msg({ id: 'error.cause.blocked', message: 'This network is blocking the source.' }),
  unknown: KIND_MESSAGES['provider-unavailable'],
};

const REFUSED_PHRASE = msg({ id: 'error.phrase.refused', message: 'the connection was refused' });

/** The short phrase after "{name} unreachable:" on a reachability badge. */
const CAUSE_PHRASES: Readonly<Record<NetworkCause, MessageDescriptor>> = {
  offline: msg({ id: 'error.phrase.offline', message: "you're offline" }),
  dns: msg({ id: 'error.phrase.dns', message: 'network or DNS' }),
  timeout: msg({ id: 'error.phrase.timeout', message: 'the source timed out' }),
  refused: REFUSED_PHRASE,
  reset: REFUSED_PHRASE,
  tls: msg({ id: 'error.phrase.tls', message: 'the secure connection failed' }),
  'rate-limited': msg({
    id: 'error.phrase.rateLimited',
    message: 'the source is rate limiting requests',
  }),
  server: msg({ id: 'error.phrase.server', message: 'the source returned an error' }),
  blocked: msg({ id: 'error.phrase.blocked', message: 'the network is blocking it' }),
  unknown: msg({ id: 'error.phrase.unknown', message: 'the source did not respond' }),
};

const APP_ERROR_KINDS = new Set<string>(Object.keys(KIND_MESSAGES));

const SUMMARY_CAUSE_LABELS: Readonly<Record<NetworkCause, MessageDescriptor>> = {
  offline: msg({ id: 'error.summary.cause.offline', message: 'offline' }),
  dns: msg({ id: 'error.summary.cause.dns', message: 'dns' }),
  timeout: msg({ id: 'error.summary.cause.timeout', message: 'timeout' }),
  refused: msg({ id: 'error.summary.cause.refused', message: 'refused' }),
  reset: msg({ id: 'error.summary.cause.reset', message: 'connection reset' }),
  tls: msg({ id: 'error.summary.cause.tls', message: 'tls' }),
  'rate-limited': msg({ id: 'error.summary.cause.rateLimited', message: 'rate limited' }),
  server: msg({ id: 'error.summary.cause.server', message: 'server error' }),
  blocked: msg({ id: 'error.summary.cause.blocked', message: 'blocked' }),
  unknown: msg({ id: 'error.summary.cause.unknown', message: 'unknown' }),
};

function failureSummaryCopy(): FailureSummaryCopy {
  return {
    causeLabel: i18n._(msg({ id: 'error.summary.cause', message: 'Cause' })),
    codeLabel: i18n._(msg({ id: 'error.summary.code', message: 'Code' })),
    statusLabel: i18n._(msg({ id: 'error.summary.status', message: 'Status' })),
    unknownCause: i18n._(msg({ id: 'error.summary.unknown', message: 'unknown' })),
    causes: {
      offline: i18n._(SUMMARY_CAUSE_LABELS.offline),
      dns: i18n._(SUMMARY_CAUSE_LABELS.dns),
      timeout: i18n._(SUMMARY_CAUSE_LABELS.timeout),
      refused: i18n._(SUMMARY_CAUSE_LABELS.refused),
      reset: i18n._(SUMMARY_CAUSE_LABELS.reset),
      tls: i18n._(SUMMARY_CAUSE_LABELS.tls),
      'rate-limited': i18n._(SUMMARY_CAUSE_LABELS['rate-limited']),
      server: i18n._(SUMMARY_CAUSE_LABELS.server),
      blocked: i18n._(SUMMARY_CAUSE_LABELS.blocked),
      unknown: i18n._(SUMMARY_CAUSE_LABELS.unknown),
    },
  };
}

/** The localized redacted one-liner shown and copied from failure details. */
export function failureDetailsText(failure: ClassifiedAppError): string {
  return redactedFailureSummary(failure, failureSummaryCopy());
}

/** The localized generic copy for a failure kind. */
export function failureKindMessage(kind: AppErrorKind): string {
  return i18n._(KIND_MESSAGES[kind]);
}

/** The localized reachability phrase for a network cause. */
export function networkCauseText(cause: NetworkCause): string {
  return i18n._(CAUSE_PHRASES[cause]);
}

/**
 * The words a classified failure shows. The classifier's own generic copy is
 * replaced by the catalog's, keyed by `code` and `networkCause`; a caller's
 * fallback or a `UserFacingError` message is already the caller's localized copy.
 */
export function classifiedFailureText(failure: ClassifiedAppError): string {
  if (!failure.defaultMessage) return failure.message;
  if (failure.code === 'rate-limited' && failure.rateLimit !== undefined) {
    const spec = rateLimitMessageSpec(failure.rateLimit);
    if (spec !== undefined) {
      if (spec.kind === 'withSeconds') {
        const seconds = rateLimitSeconds(failure.rateLimit) ?? 1;
        // The runtime accepts a descriptor plus ICU values; its declaration
        // overload only exposes values on the message-id form.
        return (
          i18n._ as unknown as (
            descriptor: MessageDescriptor,
            values?: Record<string, unknown>,
          ) => string
        )(spec.descriptor, { seconds });
      }
      return i18n._(spec.descriptor);
    }
  }
  return i18n._(
    failure.networkCause === undefined
      ? KIND_MESSAGES[failure.code]
      : CAUSE_MESSAGES[failure.networkCause],
  );
}

/**
 * True for a result `AppError` whose code is a classifier kind (the browser data
 * host's quota failure); its message was the classifier's English copy.
 */
export function isAppErrorKind(code: string): code is AppErrorKind {
  return APP_ERROR_KINDS.has(code);
}
