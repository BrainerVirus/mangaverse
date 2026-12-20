/**
 * The gateway allowlist: reviewed first-party and official-family provider
 * hosts only, default-deny.
 *
 * Keep these in sync with `gateway/policy.json`. A host that is not listed is
 * refused before any outbound request, and a wildcard matches subdomains only,
 * never the apex.
 *
 * Keep it small. The gateway uses the owner's shared IP and account, so a host
 * on this list is one the owner has reviewed and verified against Cloudflare
 * Worker egress (spec W5/W7). Third-party community registries and
 * datacenter-blocked sources (such as `remanga`) stay Desktop-only.
 */
/** The flat host pattern list the policy checks. Frozen so a request cannot widen it. */
export const ALLOWED_HOSTS: readonly string[] = Object.freeze([
  // MangaDex (bundled official API)
  'api.mangadex.org',
  'uploads.mangadex.org',
  '*.mangadex.network',
  // Official family: YiiMadara (manhwaus)
  'manhwaus.net',
  '*.manhwaus.net',
  // Official family: Asura (asurascans)
  'asurascans.com',
  'api.asurascans.com',
  'cdn.asurascans.com',
  // Official family: Madara (apollcomics)
  'apollcomics.es',
  '*.apollcomics.es',
  '*.apollcomics.com',
  '*.apollshort.xyz',
  '*.vermanhwa.com',
  // Official family: MangaBox (mangagoku)
  'www.mangagoku.com',
  '*.2xstorage.com',
  '*.waitst.com',
]);
