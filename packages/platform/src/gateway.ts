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

/** The gateway's fetch endpoint, or undefined when the base is unusable. */
export function gatewayFetchEndpoint(baseUrl: string): URL | undefined {
  if (!URL.canParse(baseUrl)) return undefined;
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return undefined;
  return new URL('/fetch', base);
}

function gatewayFields(target: GatewayTargetRequest): URLSearchParams {
  const fields = new URLSearchParams({ provider: target.providerId });
  for (const name of ['version', 'digest', 'operation'] as const) {
    const value = target[name];
    if (value !== undefined && value.length > 0) fields.set(name, value);
  }
  fields.set('url', target.targetUrl);
  return fields;
}

export interface GatewayRequestOptions extends GatewayTargetRequest {
  readonly accessToken: string;
  readonly signal?: AbortSignal | null;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Gateways that answered a POST with `method_not_allowed`: deployed before they accepted it.
 * The website and the gateway deploy separately, so the new site can meet the old gateway.
 * Remove this and the GET form once every gateway accepts POST.
 */
const getOnlyGateways = new Set<string>();

async function refusesPost(response: Response): Promise<boolean> {
  if (response.status !== 405) return false;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  return (
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    body.error === 'method_not_allowed'
  );
}

/**
 * One gateway fetch. The target goes in the body, never in the URL: it names the title or
 * search, and hosts log URLs. The caller's abort signal, if any, cancels it. The gateway
 * follows redirects itself, applies owner policy and refuses a target outside the reviewed
 * plan.
 */
export async function fetchThroughGateway(
  config: WebGatewayConfig,
  options: GatewayRequestOptions,
): Promise<Response> {
  const endpoint = gatewayFetchEndpoint(config.url);
  if (endpoint === undefined) {
    throw new TypeError('Gateway URL is not an http(s) URL.');
  }
  const fetchImpl =
    options.fetchImpl ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const fields = gatewayFields(options);
  const init: RequestInit = {
    headers: new Headers({ authorization: `Bearer ${options.accessToken}` }),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };
  if (!getOnlyGateways.has(endpoint.origin)) {
    // A form body needs no extra CORS permission, so an older gateway can still refuse it.
    const response = await fetchImpl(endpoint, { ...init, method: 'POST', body: fields });
    if (!(await refusesPost(response))) return response;
    getOnlyGateways.add(endpoint.origin);
  }
  const legacy = new URL(endpoint);
  legacy.search = fields.toString();
  return fetchImpl(legacy, { ...init, method: 'GET' });
}
