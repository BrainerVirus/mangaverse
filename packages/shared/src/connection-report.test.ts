import { describe, expect, it } from 'vitest';

import {
  buildConnectionReport,
  type ConnectionProbeResult,
  type ConnectionReportKind,
} from './connection-report.js';

const reachable: ConnectionProbeResult = { outcome: 'reachable' };

function probe(outcome: ConnectionProbeResult['outcome']): ConnectionProbeResult {
  return { outcome };
}

interface Row {
  readonly name: string;
  readonly neutral: ConnectionProbeResult;
  readonly provider: ConnectionProbeResult;
  readonly browserOffline?: boolean;
  readonly dnsAvailable?: boolean;
  readonly kind: ConnectionReportKind;
  readonly message: string;
  readonly suggestions: readonly string[];
}

const ROWS: readonly Row[] = [
  {
    name: 'browser reports offline',
    neutral: reachable,
    provider: reachable,
    browserOffline: true,
    kind: 'offline',
    message: "You're offline. Reconnect and try again.",
    suggestions: [],
  },
  {
    name: 'the neutral probe is offline',
    neutral: probe('offline'),
    provider: reachable,
    kind: 'offline',
    message: "You're offline. Reconnect and try again.",
    suggestions: [],
  },
  {
    name: 'the neutral host also fails',
    neutral: probe('unreachable'),
    provider: probe('unreachable'),
    kind: 'network-down',
    message: 'Your network may be down or blocking this app.',
    suggestions: ['vpn'],
  },
  {
    name: 'the neutral host is refused',
    neutral: probe('refused'),
    provider: probe('refused'),
    kind: 'network-down',
    message: 'Your network may be down or blocking this app.',
    suggestions: ['vpn'],
  },
  {
    name: 'only the provider fails',
    neutral: reachable,
    provider: probe('unreachable'),
    kind: 'provider-blocked',
    message: "Only MangaDex can't be reached. Your ISP or DNS may be blocking it.",
    suggestions: ['vpn', 'browser-test'],
  },
  {
    name: 'only the provider is blocked',
    neutral: reachable,
    provider: probe('blocked'),
    kind: 'provider-blocked',
    message: "Only MangaDex can't be reached. Your ISP or DNS may be blocking it.",
    suggestions: ['vpn', 'browser-test'],
  },
  {
    name: 'the provider refuses (403)',
    neutral: reachable,
    provider: probe('refused'),
    kind: 'provider-refusing',
    message: 'The site is refusing requests (blocked or rate-limited).',
    suggestions: ['vpn', 'browser-test'],
  },
  {
    name: 'the provider answers',
    neutral: reachable,
    provider: reachable,
    kind: 'provider-reachable',
    message: 'The site answered. Try the search again.',
    suggestions: [],
  },
  {
    name: 'desktop offers the DNS setting when the provider is blocked',
    neutral: reachable,
    provider: probe('unreachable'),
    dnsAvailable: true,
    kind: 'provider-blocked',
    message: "Only MangaDex can't be reached. Your ISP or DNS may be blocking it.",
    suggestions: ['dns', 'vpn', 'browser-test'],
  },
];

describe('buildConnectionReport', () => {
  it.each(ROWS)('Given $name, Then $kind with its copy and suggestions', (row) => {
    const report = buildConnectionReport({
      providerName: 'MangaDex',
      neutral: row.neutral,
      provider: row.provider,
      ...(row.browserOffline === undefined ? {} : { browserOffline: row.browserOffline }),
      ...(row.dnsAvailable === undefined ? {} : { dnsAvailable: row.dnsAvailable }),
    });

    expect(report.kind).toBe(row.kind);
    expect(report.message).toBe(row.message);
    expect(report.suggestions).toEqual(row.suggestions);
  });

  it('never names an ISP as fact, only as a possibility', () => {
    const report = buildConnectionReport({
      providerName: 'Provider',
      neutral: reachable,
      provider: probe('unreachable'),
    });

    expect(report.message).toContain('may be blocking');
  });
});
