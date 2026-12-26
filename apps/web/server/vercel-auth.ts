import { broker, createInviteRateLimiter } from './auth-broker.js';

/**
 * Vercel Node-function adapter for the `/api/auth/*` broker (overhaul/10-web.md W2).
 * The broker itself is shared with the Cloudflare Pages worker; this only supplies the
 * runtime config and the Vercel-specific request/response details.
 *
 * Only the public project URL and anon key are read; the service-role key and the SMTP
 * (Resend) key never exist on Vercel.
 */
export interface VercelAuthEnv {
  readonly SUPABASE_URL?: string | undefined;
  readonly SUPABASE_ANON_KEY?: string | undefined;
}

const noStore = { 'Cache-Control': 'private, no-store' } as const;
const vercelInviteRateLimiter = createInviteRateLimiter({
  trustedIpHeaders: ['x-vercel-forwarded-for', 'x-real-ip'],
});

/**
 * The broker compares `Origin` with the request origin. Behind the Vercel proxy the
 * function can see an internal `http:` URL, so rebuild the public origin from the
 * proxy's forwarded protocol and host (both set by Vercel, never by the browser).
 */
async function publicRequest(request: Request): Promise<Request> {
  const url = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (proto === 'https' || proto === 'http') url.protocol = `${proto}:`;
  if (host) url.host = host;
  if (url.href === request.url) return request;
  const bodyless = request.method === 'GET' || request.method === 'HEAD';
  return new Request(url, {
    method: request.method,
    headers: request.headers,
    body: bodyless ? null : await request.arrayBuffer(),
  });
}

export async function handleVercelAuth(request: Request, env: VercelAuthEnv): Promise<Response> {
  const url = env.SUPABASE_URL?.trim();
  const anonKey = env.SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return new Response(null, { status: 503, headers: noStore });
  return publicRequest(request)
    .then((forwarded) =>
      broker(forwarded, { url, anonKey }, { inviteRateLimiter: vercelInviteRateLimiter }),
    )
    .catch(() => new Response(null, { status: 503, headers: noStore }));
}

/** Same answer the Pages worker gives a stray `/_serverFn/*` call: not the SPA shell. */
export function notFound(): Response {
  return new Response(null, { status: 404, headers: noStore });
}
