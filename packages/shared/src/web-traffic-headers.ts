/**
 * Standard web-browser HTTP header profile for outbound recipe and provider
 * fetches (desktop main process, Node recipe CLI tools, and web gateway).
 *
 * Keeps normal GET/API/image requests aligned with standard web traffic so
 * server-side crawler filters (e.g. `isbot`) do not serve degraded HTML, while
 * never leaking app-internal headers or advertising unsupported image codecs
 * (AVIF/JXL are omitted from `Accept` so CDNs serve formats every image gate
 * accepts).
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
 * Builds the default standard web-traffic headers for one outbound request.
 * Recipe-declared or reviewed headers are layered on top of these defaults by
 * the trusted transport or gateway (never widened from untrusted caller input).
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
