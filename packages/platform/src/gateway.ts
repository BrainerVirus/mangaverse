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
 * Per-origin transport mode: `'post'` once a POST returns anything other than an old gateway's
 * `405 {"error":"method_not_allowed"}`, or `'get'` for gateways deployed before they accepted POST.
 * The website and the gateway deploy separately, so the new site can meet the old gateway.
 * Remove this and the GET form once every gateway accepts POST.
 */
const gatewayMethod = new Map<string, 'post' | 'get'>();
/** In-flight first POST probe per origin, so concurrent startup requests send at most one POST. */
const pendingProbe = new Map<string, Promise<void>>();

async function refusesPost(response: Response): Promise<boolean> {
  if (response.status !== 405) return false;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  return (
    keys.length === 1 &&
    keys[0] === 'error' &&
    (body as { error?: unknown }).error === 'method_not_allowed'
  );
}

function waitForProbe(probe: Promise<void>, signal: AbortSignal | null | undefined): Promise<void> {
  if (signal == null) return probe;
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error('Aborted'));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void probe.finally(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
  });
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

  for (;;) {
    const mode = gatewayMethod.get(endpoint.origin);
    if (mode === 'post') {
      return fetchImpl(endpoint, { ...init, method: 'POST', body: fields });
    }
    if (mode === 'get') {
      const legacy = new URL(endpoint);
      legacy.search = fields.toString();
      return fetchImpl(legacy, { ...init, method: 'GET' });
    }
    const existingProbe = pendingProbe.get(endpoint.origin);
    if (existingProbe !== undefined) {
      await waitForProbe(existingProbe, options.signal);
      continue;
    }

    let settleProbe!: () => void;
    const probe = new Promise<void>((resolve) => {
      settleProbe = resolve;
    });
    pendingProbe.set(endpoint.origin, probe);

    const response = await fetchImpl(endpoint, { ...init, method: 'POST', body: fields }).then(
      async (res) => {
        const refused = await refusesPost(res);
        gatewayMethod.set(endpoint.origin, refused ? 'get' : 'post');
        pendingProbe.delete(endpoint.origin);
        settleProbe();
        return { refused, res };
      },
      (error: unknown) => {
        pendingProbe.delete(endpoint.origin);
        settleProbe();
        throw error;
      },
    );
    if (!response.refused) return response.res;
    const legacy = new URL(endpoint);
    legacy.search = fields.toString();
    return fetchImpl(legacy, { ...init, method: 'GET' });
  }
}
