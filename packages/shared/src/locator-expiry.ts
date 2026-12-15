/**
 * Typed page-locator expiry helpers.
 *
 * A provider page locator is volatile: an at-home/CDN URL that changes once its
 * signed host or token expires. The stable reading identity is the chapter's
 * stable release plus the page index, never the locator URL. Expiry is only
 * refreshed when the provider supplied a typed timestamp (explicit field or a
 * conservative TTL assumption recorded by that provider); a generic HTTP
 * 403/404 is deliberately not an expiry signal.
 */

/** Shortest conservative TTL a provider mapping may assign to a locator. */
export const LOCATOR_EXPIRY_MIN_TTL_MS = 60_000;
/** Longest TTL assumption accepted from a provider mapping (15 minutes). */
export const LOCATOR_EXPIRY_MAX_TTL_MS = 15 * 60_000;

export interface DeriveLocatorExpiresAtInput {
  /** Explicit provider response field, when the response carries one. */
  readonly explicit?: unknown;
  readonly nowMs: number;
  /** Conservative TTL from the provider response receipt. */
  readonly ttlMs: number;
  readonly minTtlMs?: number;
  readonly maxTtlMs?: number;
}

/**
 * Normalizes an explicit provider expiry field. Accepts an ISO-8601 string or a
 * finite epoch number: magnitudes below 1e12 are Unix seconds, larger values
 * are milliseconds (the same convention as the `date-iso` recipe transform).
 * Invalid values return undefined so the caller falls back to its bounded TTL.
 */
export function parseLocatorExpiresAt(value: unknown): string | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return undefined;
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

/**
 * Derives the locator expiry timestamp from the provider's typed signal: an
 * explicit field when valid, else the conservative TTL clamped to its bounds.
 * Always returns an ISO-8601 UTC timestamp.
 */
export function deriveLocatorExpiresAt(input: DeriveLocatorExpiresAtInput): string {
  const explicit = parseLocatorExpiresAt(input.explicit);
  if (explicit !== undefined) return explicit;
  const min = input.minTtlMs ?? LOCATOR_EXPIRY_MIN_TTL_MS;
  const max = input.maxTtlMs ?? LOCATOR_EXPIRY_MAX_TTL_MS;
  const boundedMax = Math.max(min, max);
  const ttl =
    Number.isFinite(input.ttlMs) && input.ttlMs > 0
      ? Math.min(Math.max(input.ttlMs, min), boundedMax)
      : min;
  return new Date(input.nowMs + ttl).toISOString();
}

/**
 * Whether a persisted locator expiry signal has been reached. Absent expiry
 * means no typed signal (never expire); an unparseable stored value is treated
 * conservatively as expired so one bounded refresh attempt can heal it.
 */
export function isLocatorExpired(
  expiresAt: string | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (expiresAt === undefined) return false;
  const ms = Date.parse(expiresAt);
  if (Number.isNaN(ms)) return true;
  return ms <= nowMs;
}
