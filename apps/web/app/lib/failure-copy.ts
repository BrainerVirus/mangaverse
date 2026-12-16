import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import {
  redactedFailureSummary,
  type AppErrorKind,
  type ClassifiedAppError,
  type FailureSummaryCopy,
  type NetworkCause,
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
