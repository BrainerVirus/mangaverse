import type { WebGatewayConfig } from '@app/platform';

/**
 * The web gateway session seam (spec W4/W1).
 *
 * The platform adapter owns the transport; this module owns the two public
 * values it needs: the gateway URL from the build environment, and the Supabase
 * access token of the signed-in account. The sync feature updates the token at
 * sign-in, refresh and sign-out; the scheduler seeds it when the local database
 * opens. No token means no gateway request the Worker would accept anyway.
 */

const HTTP_URL = /^https?:\/\/[^\s/]+(\/[^\s]*)?$/i;

let accessToken: string | undefined;

/** Keeps the current session token for gateway requests; `undefined` signs out. */
export function rememberGatewayAccessToken(token: string | undefined): void {
  const trimmed = token?.trim();
  accessToken = trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

export function currentGatewayAccessToken(): string | undefined {
  return accessToken;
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
  getAccessToken: () => string | undefined = currentGatewayAccessToken,
): WebGatewayConfig | null {
  const url = env.GATEWAY_URL?.trim() ?? '';
  if (url.length === 0 || !HTTP_URL.test(url)) return null;
  return { url: url.replace(/\/+$/, ''), getAccessToken };
}

/** The gateway this build was compiled with; null means web stays direct-only. */
export function readGatewayConfig(): WebGatewayConfig | null {
  return resolveGatewayConfig(import.meta.env as GatewayEnv);
}
