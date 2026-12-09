import type { WebGatewayConfig } from './types.js';

/**
 * The web gateway request seam (spec W4: local data → direct → gateway).
 *
 * Only the web adapter calls this, and only for a provider the owner approved for
 * the web (`approvedForWeb`) while the user has a session token. The gateway
 * enforces its own allowlist, auth, limits and kill switch server-side, so this
 * is a transport choice, not a security boundary.
 */

/** The gateway endpoint for one target URL, or undefined when the base is unusable. */
export function gatewayFetchUrl(baseUrl: string, targetUrl: string): URL | undefined {
  if (!URL.canParse(baseUrl)) return undefined;
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return undefined;
  const endpoint = new URL('/fetch', base);
  endpoint.searchParams.set('url', targetUrl);
  return endpoint;
}

export interface GatewayRequestOptions {
  readonly targetUrl: string;
  readonly accessToken: string;
  readonly init?: RequestInit;
  readonly fetchImpl?: typeof fetch;
}

/**
 * One gateway `GET /fetch`. The caller's abort signal, if any, cancels it. It is
 * a plain request to the gateway host; the gateway follows redirects itself and
 * refuses a target off its allowlist.
 */
export async function fetchThroughGateway(
  config: WebGatewayConfig,
  options: GatewayRequestOptions,
): Promise<Response> {
  const endpoint = gatewayFetchUrl(config.url, options.targetUrl);
  if (endpoint === undefined) {
    throw new TypeError('Gateway URL is not an http(s) URL.');
  }
  const fetchImpl =
    options.fetchImpl ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const headers = new Headers({ authorization: `Bearer ${options.accessToken}` });
  return fetchImpl(endpoint, {
    method: 'GET',
    headers,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    ...(options.init?.signal !== undefined ? { signal: options.init.signal } : {}),
  });
}
