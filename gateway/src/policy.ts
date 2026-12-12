/**
 * URL policy for the gateway. This mirrors the rules `@app/platform`'s
 * `network-url.ts` and the desktop main-process transport apply, with one honest
 * difference: a Worker cannot resolve arbitrary DNS itself, so the address check
 * runs on the parsed hostname string. Workerd's `fetch` resolves the name
 * server-side; an IP-literal or private hostname is refused here before any
 * outbound request, and the hostname must also be on the committed allowlist.
 * Keep this file in step with `packages/platform/src/network-url.ts`.
 *
 * The file is plain TypeScript with erasable syntax only: it runs under
 * `node --test` (type stripping) and bundles under wrangler without a build.
 */

type Ipv4 = readonly [number, number, number, number];

function parseIpv4(value: string): Ipv4 | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  const a = octets[0];
  const b = octets[1];
  const c = octets[2];
  const d = octets[3];
  if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
  if (![a, b, c, d].every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255)) {
    return null;
  }
  return [a, b, c, d];
}

function isBlockedIpv4([a, b, c]: Ipv4): boolean {
  return (
    a === 0 || // "this" network, including 0.0.0.0
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, including cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast and reserved
  );
}

function isBlockedIpv6(value: string): boolean {
  // Normalize valid IPv6 using the URL parser (including mixed dotted/hex forms).
  // A socket address may carry a zone; the zone does not change the address range.
  const literal = value.replace(/%[0-9a-z_.~-]+$/i, '');
  if (!/^[0-9a-f:.]+$/i.test(literal)) return false;
  let address: string;
  try {
    address = new URL(`http://[${literal}]/`).hostname.slice(1, -1);
  } catch {
    return false;
  }
  if (address === '::' || address === '::1') return true;

  // Mapped, compatible, and well-known NAT64 forms embed IPv4 in their last 32 bits.
  const embedded = /^(?:::ffff:|64:ff9b::|::)(?:([0-9a-f]+):)?([0-9a-f]+)$/.exec(address);
  if (embedded !== null) {
    const hi = Number.parseInt(embedded[1] ?? '0', 16);
    const lo = Number.parseInt(embedded[2] as string, 16);
    return isBlockedIpv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
  }

  const first = Number.parseInt(address.split(':')[0] ?? '', 16);
  if (Number.isNaN(first)) return false;
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (first & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (first & 0xff00) === 0xff00 // ff00::/8 multicast
  );
}

/** True for loopback, private, link-local, multicast or reserved address literals. */
export function isBlockedIpAddress(address: string): boolean {
  const literal = address.replace(/^\[|\]$/g, '');
  const ipv4 = parseIpv4(literal);
  if (ipv4 !== null) return isBlockedIpv4(ipv4);
  return literal.includes(':') && isBlockedIpv6(literal);
}

/** True for hostname literals the gateway must never fetch from. */
export function isBlockedNetworkHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === 'metadata.google.internal') return true;
  return isBlockedIpAddress(host);
}

export interface TargetUrl {
  readonly url: URL;
  /** Lowercased host with any trailing dot removed; never bracketed. */
  readonly host: string;
}

export type TargetUrlResult =
  | { readonly ok: true; readonly value: TargetUrl }
  | {
      readonly ok: false;
      readonly reason: 'malformed' | 'protocol' | 'credentials' | 'blocked_host';
    };

/**
 * Parse one target URL. HTTPS only: the gateway must not proxy cleartext, and
 * every allowed provider host uses HTTPS. A URL may not carry credentials, and its
 * literal host may not be a private/loopback/link-local address or `localhost`.
 */
export function parseTargetUrl(raw: string): TargetUrlResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'protocol' };
  if (url.username.length > 0 || url.password.length > 0) {
    return { ok: false, reason: 'credentials' };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host.length === 0 || isBlockedNetworkHost(host)) {
    return { ok: false, reason: 'blocked_host' };
  }
  return { ok: true, value: { url, host } };
}

/**
 * Whether `host` matches a committed allowlist entry. Wildcards match
 * subdomains only, never the apex, exactly like `providerDomainsAllowHost`.
 */
export function hostMatches(patterns: readonly string[], host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/\.$/, '');
  if (
    normalized.length === 0 ||
    normalized.includes('/') ||
    normalized.includes(':') ||
    normalized.includes('@') ||
    /\s/.test(normalized)
  ) {
    return false;
  }
  return patterns.some((pattern) => {
    if (!pattern.startsWith('*.')) return normalized === pattern;
    const suffix = pattern.slice(1);
    return normalized.endsWith(suffix) && normalized !== suffix.slice(1);
  });
}
