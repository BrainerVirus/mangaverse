import type { WebGatewayConfig } from './types.js';

/**
 * The web gateway request seam (spec W4, proposal S14a).
 *
 * The gateway is the authority: it resolves the reviewed plan by
 * `(providerId, version, digest, operation)` and re-checks the bounded target
 * itself. These values are lookup keys, not trust. The request carries the
 * user's Supabase bearer (terminated at the gateway); no provider credential,
 * cookie or extension header crosses this seam.
 */

export interface GatewayTargetRequest {
  readonly targetUrl: string;
  readonly providerId: string;
  readonly version?: string;
  readonly digest?: string;
  readonly operation?: string;
}

/** The gateway endpoint for one target URL, or undefined when the base is unusable. */
export function gatewayFetchUrl(
  baseUrl: string,
  target: string | GatewayTargetRequest,
): URL | undefined {
  if (!URL.canParse(baseUrl)) return undefined;
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return undefined;
  const endpoint = new URL('/fetch', base);
  if (typeof target === 'string') {
    // Kept for callers that only build the shape; the served adapter always
    // names a reviewed provider, and the gateway refuses a provider-less form.
    endpoint.searchParams.set('url', target);
    return endpoint;
  }
  endpoint.searchParams.set('provider', target.providerId);
  if (target.version !== undefined && target.version.length > 0) {
    endpoint.searchParams.set('version', target.version);
  }
  if (target.digest !== undefined && target.digest.length > 0) {
    endpoint.searchParams.set('digest', target.digest);
  }
  if (target.operation !== undefined && target.operation.length > 0) {
    endpoint.searchParams.set('operation', target.operation);
  }
  endpoint.searchParams.set('url', target.targetUrl);
  return endpoint;
}

export interface GatewayRequestOptions extends GatewayTargetRequest {
  readonly accessToken: string;
  readonly init?: RequestInit;
  readonly fetchImpl?: typeof fetch;
}

/** Operations whose responses are never stored in browser HTTP cache. */
const UNCACHEABLE_GATEWAY_OPERATIONS: ReadonlySet<string> = new Set(['pages', 'page']);

/**
 * One gateway `GET /fetch`. The caller's abort signal, if any, cancels it. It is
 * a plain request to the gateway host; the gateway follows redirects itself,
 * applies owner policy and refuses a target outside the reviewed plan.
 */
export async function fetchThroughGateway(
  config: WebGatewayConfig,
  options: GatewayRequestOptions,
): Promise<Response> {
  const endpoint = gatewayFetchUrl(config.url, {
    targetUrl: options.targetUrl,
    providerId: options.providerId,
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.digest !== undefined ? { digest: options.digest } : {}),
    ...(options.operation !== undefined ? { operation: options.operation } : {}),
  });
  if (endpoint === undefined) {
    throw new TypeError('Gateway URL is not an http(s) URL.');
  }
  const fetchImpl =
    options.fetchImpl ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const headers = new Headers({ authorization: `Bearer ${options.accessToken}` });
  const cache: RequestCache =
    options.init?.cache ??
    (options.operation !== undefined && UNCACHEABLE_GATEWAY_OPERATIONS.has(options.operation)
      ? 'no-store'
      : 'default');
  return fetchImpl(endpoint, {
    method: 'GET',
    headers,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache,
    ...(options.init?.signal !== undefined ? { signal: options.init.signal } : {}),
  });
}
