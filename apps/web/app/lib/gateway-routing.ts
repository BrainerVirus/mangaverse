import type { WebGatewayConfig } from '@app/platform';

/**
 * The web gateway session seam (spec W4/W1, #504).
 *
 * The platform adapter owns the transport; this module supplies the two
 * values it needs: the gateway URL from the build environment, and the Supabase
 * access token of the signed-in account. The token is asked for on demand from
 * whichever process holds the sync session (the OPFS Worker host or the local
 * sql.js database), which refreshes it first when it is near expiry and keeps
 * the rotated session to itself. Each lookup checks the current session so
 * sign-out in another tab does not leave a cached token here.
 */

const HTTP_URL = /^https?:\/\/[^\s/]+(\/[^\s]*)?$/i;

interface GatewayAccess {
  readonly accessToken: string;
}

/** Asks the session holder for a fresh token; `null` means signed out or unavailable. */
type GatewayAccessLoader = () => Promise<GatewayAccess | null>;

/**
 * Coalesce overlapping lookups, but do not retain the answer after the lookup,
 * whether signed in or out. SQLite remains the only source of truth.
 */
function createGatewayTokenProvider(load: GatewayAccessLoader) {
  let loading: Promise<string | undefined> | undefined;

  const get = (): Promise<string | undefined> => {
    if (loading !== undefined) return loading;
    const pending: Promise<string | undefined> = Promise.resolve()
      .then(load)
      .then((access) => (loading === pending ? access?.accessToken : undefined))
      .catch(() => undefined)
      .finally(() => {
        if (loading === pending) loading = undefined;
      });
    loading = pending;
    return pending;
  };

  return {
    get,
    reset: () => {
      loading = undefined;
    },
  };
}

let provider: ReturnType<typeof createGatewayTokenProvider> | undefined;

/** Points the gateway at the session holder; the scheduler calls this once the database opens. */
export function connectGatewayAccess(load: GatewayAccessLoader | undefined): void {
  provider?.reset();
  provider = load === undefined ? undefined : createGatewayTokenProvider(load);
}

/** Discards a pending token lookup when the local account changes. */
export function resetGatewayAccessToken(): void {
  provider?.reset();
}

export function currentGatewayAccessToken(): Promise<string | undefined> {
  return provider?.get() ?? Promise.resolve(undefined);
}

export interface GatewayEnv {
  readonly GATEWAY_URL?: string | undefined;
}

/**
 * Builds the adapter config, or null when the build has no gateway or the URL is
 * not http(s). Pure so the absence path is unit-testable without a build.
 */
export function resolveGatewayConfig(
  env: GatewayEnv,
  getAccessToken: WebGatewayConfig['getAccessToken'] = currentGatewayAccessToken,
): WebGatewayConfig | null {
  const url = env.GATEWAY_URL?.trim() ?? '';
  if (url.length === 0 || !HTTP_URL.test(url)) return null;
  return { url: url.replace(/\/+$/, ''), getAccessToken };
}

/** The gateway this build was compiled with; null means web stays direct-only. */
export function readGatewayConfig(): WebGatewayConfig | null {
  return resolveGatewayConfig(import.meta.env as GatewayEnv);
}
