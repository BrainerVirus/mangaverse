import type { NetworkCause } from './errors.js';

/**
 * How one probe ended. `reachable` means the host answered with an HTTP status
 * other than a refusal; `refused` means it answered 403/429; `blocked` means the
 * address/redirect policy stopped the attempt; `unreachable` means no answer;
 * `offline` means the device says it has no network at all.
 */
export const CONNECTION_PROBE_OUTCOMES = [
  'reachable',
  'unreachable',
  'refused',
  'blocked',
  'offline',
] as const;

export type ConnectionProbeOutcome = (typeof CONNECTION_PROBE_OUTCOMES)[number];

/** One host's probe result. Never carries a URL, path or response body. */
export interface ConnectionProbeResult {
  readonly outcome: ConnectionProbeOutcome;
  readonly cause?: NetworkCause;
  readonly latencyMs?: number;
}

export type ConnectionReportKind =
  | 'offline'
  | 'network-down'
  | 'provider-blocked'
  | 'provider-refusing'
  | 'provider-reachable';

/** A next step the user chooses; nothing is applied automatically. */
export type ConnectionSuggestionKind = 'dns' | 'vpn' | 'browser-test';

export interface ConnectionReportInput {
  readonly providerName: string;
  /** The fixed neutral host, so a provider failure can be told from an outage. */
  readonly neutral: ConnectionProbeResult;
  readonly provider: ConnectionProbeResult;
  /** `navigator.onLine` was false when the check ran. */
  readonly browserOffline?: boolean;
  /** Only desktop has a DNS setting to point at. */
  readonly dnsAvailable?: boolean;
}

export interface ConnectionReport {
  readonly kind: ConnectionReportKind;
  readonly message: string;
  /** In reading order; the UI renders each as text or a button. */
  readonly suggestions: readonly ConnectionSuggestionKind[];
}

const providerBlocked = (providerName: string): string =>
  `Only ${providerName} can't be reached. Your ISP or DNS may be blocking it.`;

const MESSAGES: Readonly<Record<ConnectionReportKind, (providerName: string) => string>> = {
  offline: () => "You're offline. Reconnect and try again.",
  'network-down': () => 'Your network may be down or blocking this app.',
  'provider-blocked': providerBlocked,
  'provider-refusing': () => 'The site is refusing requests (blocked or rate-limited).',
  'provider-reachable': () => 'The site answered. Try the search again.',
};

/** Suggestions only where they can help; a rate limit is not a DNS problem. */
function suggestionsFor(
  kind: ConnectionReportKind,
  dnsAvailable: boolean,
): readonly ConnectionSuggestionKind[] {
  switch (kind) {
    case 'offline':
      return [];
    case 'network-down':
      return ['vpn'];
    case 'provider-blocked':
      return dnsAvailable ? ['dns', 'vpn', 'browser-test'] : ['vpn', 'browser-test'];
    case 'provider-refusing':
      return ['vpn', 'browser-test'];
    case 'provider-reachable':
      return [];
  }
}

/**
 * Combines the neutral and provider probes into one hedged explanation. The app
 * cannot prove who blocks it, so the copy says "may" and never names an ISP as
 * fact; suggestion order is stable for the UI.
 */
export function buildConnectionReport(input: ConnectionReportInput): ConnectionReport {
  const kind = reportKind(input);
  return {
    kind,
    message: MESSAGES[kind](input.providerName),
    suggestions: suggestionsFor(kind, input.dnsAvailable === true),
  };
}

function reportKind(input: ConnectionReportInput): ConnectionReportKind {
  // Offline wins: neither probe had a chance to reach anything.
  if (input.browserOffline === true || input.neutral.outcome === 'offline') return 'offline';
  // The neutral host is the control: if it fails too, this is not the provider.
  if (input.neutral.outcome !== 'reachable') return 'network-down';
  if (input.provider.outcome === 'refused') return 'provider-refusing';
  if (input.provider.outcome === 'reachable') return 'provider-reachable';
  return 'provider-blocked';
}
