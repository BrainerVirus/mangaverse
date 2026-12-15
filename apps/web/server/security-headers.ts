/**
 * Security headers for the web deployment (SEC-WEB-1).
 *
 * The Electron shell serves `app://` with its own CSP in `apps/desktop/src/main`;
 * this module only ever runs on the Nitro production server. Values are kept in
 * one place so the unit test can assert them without booting Nitro.
 *
 * CSP is derived from what the built app measured, not guessed:
 * - `script-src 'self'` covers the hashed bundles; `'unsafe-inline'` is required by
 *   the inline scripts TanStack Start emits on every SSR response (scroll
 *   restoration and the `$R` stream/hydration state), and `'wasm-unsafe-eval'` by
 *   `WebAssembly.instantiate` in sql.js (main-thread fallback and data-host Worker).
 * - `style-src 'unsafe-inline'` covers React's SSR `style` attributes (onboarding
 *   opacity, virtualized grid rows, reader transform layers); stylesheets are hashed.
 * - `img-src` allows provider covers over https plus the data:/blob: custom cover and
 *   exported-image paths.
 * - `font-src data:` covers the base64 Inter subset inlined in the built stylesheet.
 * - `connect-src` names self, the configured Supabase/gateway origins (build-time
 *   values, read from the runtime env too), and `https:` because provider hosts are
 *   user-installed and not knowable at build time.
 * - no iframe, media, object, form, base or eval surface exists in the app, so those
 *   directives stay closed.
 */
export interface SecurityHeaderEnv {
  readonly SUPABASE_URL?: string | undefined;
  readonly GATEWAY_URL?: string | undefined;
}

/** Bare http(s) origin from an env value, or undefined when absent/unusable. */
export function httpOrigin(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const match = /^(https?:\/\/[^/?#\s]+)/i.exec(value.trim());
  return match?.[1];
}

export function buildContentSecurityPolicy(env: SecurityHeaderEnv = {}): string {
  const connectSources = ["'self'", 'https:'];
  for (const value of [env.SUPABASE_URL, env.GATEWAY_URL]) {
    const origin = httpOrigin(value);
    if (origin !== undefined && !connectSources.includes(origin)) connectSources.push(origin);
  }

  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connectSources.join(' ')}`,
    "worker-src 'self'",
    "frame-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * CSP for the recipe worker chunk response (S7b, proposal §4 Isolation): the
 * shipped interpreter is a pure, I/O-free module worker, so its own response
 * denies ambient connections. The page policy still governs creating it
 * (`worker-src 'self'` above); this only changes what the chunk response
 * itself carries. Must stay identical to the desktop app:// policy.
 */
export const RECIPE_WORKER_CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'";

/** Vite names the shipped worker entry `engine-worker-<hash>.js`. */
export function isRecipeWorkerPath(pathname: string): boolean {
  return /(?:^|\/)engine-worker-[A-Za-z0-9_-]+\.js$/.test(pathname);
}

const STRICT_TRANSPORT_SECURITY = 'max-age=31536000; includeSubDomains';

/**
 * Request protocol for the HSTS decision. `x-forwarded-proto` is trusted because
 * the deployment terminates TLS at its tunnel/proxy; a wrong value on plain http
 * only makes browsers ignore an HSTS header they never honour over http anyway.
 */
export function requestProtocol(
  headers: { get(name: string): string | null },
  url: string,
): 'http' | 'https' {
  const forwarded = headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwarded === 'https') return 'https';
  if (forwarded === 'http') return 'http';
  return url.startsWith('https:') ? 'https' : 'http';
}

/** Every header the web server sends, with HSTS only on an https request. */
export function buildSecurityHeaders(
  protocol: 'http' | 'https',
  env: SecurityHeaderEnv = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Security-Policy-Report-Only': "require-trusted-types-for 'script'",
    'Content-Security-Policy': buildContentSecurityPolicy(env),
    // `frame-ancestors` is the CSP3 control; XFO is the belt-and-braces header
    // that older WebKit/Edge builds still honour.
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
  if (protocol === 'https') headers['Strict-Transport-Security'] = STRICT_TRANSPORT_SECURITY;
  return headers;
}
