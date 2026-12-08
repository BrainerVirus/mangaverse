/**
 * The fixed public host a connection check uses as its control. Probing the
 * provider alone cannot tell "this provider is blocked" from "this network is
 * down"; probing a neutral host first can.
 */
export const NEUTRAL_PROBE_HOST = 'example.com';

/** A connection check is a diagnostic, not a page load: keep it short. */
export const PROBE_TIMEOUT_MS = 5_000;

/**
 * The first pattern that names a concrete host, so a provider whose manifest
 * only declares wildcards cannot be probed by guessing a subdomain. Returns
 * `undefined` when every pattern is a wildcard.
 */
export function firstConcreteHost(patterns: readonly string[] | undefined): string | undefined {
  return patterns?.find((pattern) => pattern.length > 0 && !pattern.startsWith('*.'));
}
