/**
 * Adapts Electron's host resolver to the address list the transport validates.
 *
 * Electron's `net.resolveHost` resolves through the app's configured host
 * resolver (the system resolver today, secure DNS once `configureHostResolver`
 * is used), so the private-address check and the pinned connection share one
 * resolution path. Resolving with `node:dns/promises` here would let the check
 * and the socket disagree once a custom resolver is selected, so production
 * never falls back to it.
 *
 * Kept free of an `electron` import: main wires `net.resolveHost` in, and unit
 * tests inject a fake resolver.
 */
interface HostEndpoint {
  /** An IPv4 or IPv6 literal; the transport re-validates it before connecting. */
  readonly address: string;
  /** Electron's label; the transport derives the family from the address itself. */
  readonly family?: 'ipv4' | 'ipv6' | 'unspec';
}

interface HostResolution {
  readonly endpoints: readonly HostEndpoint[];
}

/** The subset of `net.resolveHost` this adapter needs. */
export type ResolveHost = (hostname: string) => Promise<HostResolution>;

/**
 * Map Electron's endpoints to the deduplicated `readonly string[]` the transport
 * checks. Empty and duplicate answers are dropped; invalid literals are passed
 * through so the transport's own validation reports `network.dns-failed`.
 */
export function createHostAddressResolver(
  resolveHost: ResolveHost,
): (hostname: string) => Promise<readonly string[]> {
  return async (hostname) => {
    const { endpoints } = await resolveHost(hostname);
    const seen = new Set<string>();
    const addresses: string[] = [];
    for (const endpoint of endpoints) {
      const { address } = endpoint;
      if (address.length === 0 || seen.has(address)) continue;
      seen.add(address);
      addresses.push(address);
    }
    return addresses;
  };
}
