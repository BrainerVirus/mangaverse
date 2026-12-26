import { broker, createInviteRateLimiter } from './auth-broker.js';

const pagesInviteRateLimiter = createInviteRateLimiter({
  trustedIpHeaders: ['cf-connecting-ip'],
});

export default {
  async fetch(request: Request, env: { ASSETS: { fetch(request: Request): Promise<Response> } }) {
    if (new URL(request.url).pathname.startsWith('/api/auth/')) {
      return broker(
        request,
        {
          url: import.meta.env.SUPABASE_URL,
          anonKey: import.meta.env.SUPABASE_ANON_KEY,
        },
        { inviteRateLimiter: pagesInviteRateLimiter },
      ).catch(() => new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } }));
    }
    // The static artifact has no server functions. Without this, the SPA fallback answers a
    // stray `/_serverFn` call with `index.html` and a 200, which the caller reads as data.
    if (new URL(request.url).pathname.startsWith('/_serverFn/')) {
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    const clean = new Request(request);
    clean.headers.delete('Cookie');
    clean.headers.delete('Authorization');
    return env.ASSETS.fetch(clean);
  },
};
