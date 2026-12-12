/**
 * The gateway allowlist: first-party provider hosts only, default-deny.
 *
 * Keep these in sync with the bundled MangaDex manifest. A host that is not
 * listed is refused before any outbound request, and a wildcard matches
 * subdomains only, never the apex.
 *
 * Keep it small. The gateway uses the owner's shared IP and account, so a host
 * on this list is one the owner has decided is safe to fetch on every web
 * user's behalf (spec W5/W7).
 */
/** The flat host pattern list the policy checks. Frozen so a request cannot widen it. */
export const ALLOWED_HOSTS: readonly string[] = Object.freeze([
  'api.mangadex.org',
  'uploads.mangadex.org',
  '*.mangadex.network',
]);
