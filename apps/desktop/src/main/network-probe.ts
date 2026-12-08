import { err, ok, type AppResult } from '@app/shared';
import type { ConnectionProbeResult } from '@app/shared';
import {
  firstConcreteHost,
  NEUTRAL_PROBE_HOST,
  platformInvalidUrl,
  PROBE_TIMEOUT_MS,
} from '@app/platform';
import type { NetworkTransportDeps } from './main-process-fetch.js';
import {
  fetchNetworkResponse,
  NetworkFetchError,
  networkFailureFor,
  withRefusalLog,
} from './main-process-fetch.js';
import type { ProviderAllowlist } from './provider-allowlist.js';

export interface NetworkProbeDeps {
  readonly allowlist: ProviderAllowlist;
  readonly transport: NetworkTransportDeps;
  /** `net.isOnline()`: a probe on a known-offline device should not touch the network. */
  readonly isOnline: () => boolean;
}

/** The neutral host is fixed; a provider host comes from the allowlist main already holds. */
function probeHost(
  target: string,
  allowlist: ProviderAllowlist,
): { readonly host: string; readonly providerId?: string } | undefined {
  if (target === 'neutral') return { host: NEUTRAL_PROBE_HOST };
  const host = firstConcreteHost(allowlist.patternsFor(target));
  return host === undefined ? undefined : { host, providerId: target };
}

function probeFailure(error: unknown): Pick<ConnectionProbeResult, 'outcome' | 'cause'> {
  const failure = error instanceof NetworkFetchError ? error : networkFailureFor(error);
  switch (failure.code) {
    case 'network.dns-failed':
      return { outcome: 'unreachable', cause: 'dns' };
    case 'network.timeout':
      return { outcome: 'unreachable', cause: 'timeout' };
    case 'network.connect-refused':
      return { outcome: 'unreachable', cause: 'refused' };
    case 'network.reset':
      return { outcome: 'unreachable', cause: 'reset' };
    case 'network.tls':
      return { outcome: 'unreachable', cause: 'tls' };
    case 'network.blocked-url':
    case 'network.blocked-address':
      return { outcome: 'blocked', cause: 'blocked' };
    default:
      return { outcome: 'unreachable', cause: 'unknown' };
  }
}

/**
 * Probe one target through the same transport, resolver and private-address
 * policy a provider request uses, then keep only the status. A 403/429 is the
 * site refusing; any other answer means it is reachable. The target is a
 * provider id or `'neutral'`, never a URL from the renderer: an unregistered id
 * is refused before anything resolves.
 */
export async function probeNetworkTarget(
  target: string,
  deps: NetworkProbeDeps,
): Promise<AppResult<ConnectionProbeResult>> {
  if (!deps.isOnline()) return ok({ outcome: 'offline', cause: 'offline' });

  const resolved = probeHost(target, deps.allowlist);
  if (resolved === undefined) {
    return err(platformInvalidUrl('Only a registered provider can be probed.'));
  }
  const url = `https://${resolved.host}/`;
  const providerId = resolved.providerId;
  // Defense in depth: the neutral host is a constant, and a provider host came
  // straight from its patterns, but the request policy still runs each hop.
  const isAllowed = async (candidate: string): Promise<boolean> =>
    providerId === undefined
      ? URL.canParse(candidate) && new URL(candidate).hostname === NEUTRAL_PROBE_HOST
      : deps.allowlist.allowsUrl(providerId, candidate);

  const startedAt = Date.now();
  const deadline = startedAt + PROBE_TIMEOUT_MS;
  const latency = (): number => Math.max(0, Date.now() - startedAt);

  return withRefusalLog(deps.transport, () =>
    fetchNetworkResponse(url, isAllowed, deps.transport, deadline, { readBody: false }),
  ).then(
    (response): AppResult<ConnectionProbeResult> => {
      if (response.status === 403) {
        return ok({ outcome: 'refused', cause: 'blocked', latencyMs: latency() });
      }
      if (response.status === 429) {
        return ok({ outcome: 'refused', cause: 'rate-limited', latencyMs: latency() });
      }
      return ok({ outcome: 'reachable', latencyMs: latency() });
    },
    (error: unknown): AppResult<ConnectionProbeResult> =>
      ok({ ...probeFailure(error), latencyMs: latency() }),
  );
}
