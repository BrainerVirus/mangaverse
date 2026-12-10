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
 *
 * Two kinds of reset, deliberately different:
 * - Re-registration for the same database (`connectGatewayAccess` replacing
 *   one loader with another) must not void a lookup callers are already
 *   waiting on — the early registration and the deferred scheduler connect
 *   their loaders for the same handle, and voiding the overlap made provider
 *   rails settle direct-only.
 * - Account change (`resetGatewayAccessToken` on sign-out/sign-in) must void
 *   the in-flight lookup, so no waiter receives the previous account's token.
 */
function createGatewayTokenProvider(load: GatewayAccessLoader) {
  let loading: Promise<string | undefined> | undefined;
  let generation = 0;

  const get = (): Promise<string | undefined> => {
    if (loading !== undefined) return loading;
    const atGeneration = generation;
    const pending: Promise<string | undefined> = Promise.resolve()
      .then(load)
      // A lookup that loses a refresh race answers signed out: another tab (or a sync
      // pass on a swapped fallback handle) rotated the session first, and the holder
      // refuses to overwrite it. The rotated session is already stored, so one more
      // read returns its token; a signed-out device reads null twice, locally.
      .then((access) => (access === null && generation === atGeneration ? load() : access))
      .then((access) => (generation === atGeneration ? access?.accessToken : undefined))
      .catch(() => undefined)
      .finally(() => {
        if (loading === pending) loading = undefined;
      });
    loading = pending;
    return pending;
  };

  return {
    get,
    /** Detach without voiding waiters already holding the pending lookup. */
    detach: () => {
      loading = undefined;
    },
    /** Void the in-flight lookup: its waiters resolve `undefined`. */
    invalidate: () => {
      generation += 1;
      loading = undefined;
    },
  };
}

let provider: ReturnType<typeof createGatewayTokenProvider> | undefined;

/** Points the gateway at the session holder; the scheduler calls this once the database opens. */
export function connectGatewayAccess(load: GatewayAccessLoader | undefined): void {
  provider?.detach();
  provider = load === undefined ? undefined : createGatewayTokenProvider(load);
}

/** Discards a pending token lookup when the local account changes. */
export function resetGatewayAccessToken(): void {
  provider?.invalidate();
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
