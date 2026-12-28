/**
 * Standard web-browser HTTP header profile for outbound gateway fetches.
 *
 * Mirrors `packages/shared/src/web-traffic-headers.ts` with plain erasable
 * TypeScript so `node --test` and `wrangler` run the gateway standalone.
 * A parity test in `gateway/test/web-traffic-headers.test.mjs` keeps both in sync.
 */

export const WEB_TRAFFIC_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

export const WEB_TRAFFIC_ACCEPT_LANGUAGE = 'en-US,en;q=0.9';

export type WebTrafficRequestKind = 'html' | 'json' | 'image' | 'any';

export const WEB_TRAFFIC_ACCEPT: Readonly<Record<WebTrafficRequestKind, string>> = {
  html: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
  json: 'application/json, text/plain, */*',
  image: 'image/webp,image/apng,image/jpeg,image/png,image/*,*/*;q=0.8',
  any: '*/*',
};

/**
 * Builds the default standard web-traffic headers for one outbound gateway
 * request. Reviewed policy headers are layered on top by the gateway itself;
 * caller-supplied headers are never forwarded.
 */
export function webTrafficHeaders(
  kind: WebTrafficRequestKind = 'any',
  options: { readonly userAgent?: string } = {},
): Record<string, string> {
  return {
    'user-agent': options.userAgent ?? WEB_TRAFFIC_USER_AGENT,
    accept: WEB_TRAFFIC_ACCEPT[kind],
    'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
  };
}
