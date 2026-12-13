import { definePlugin } from 'nitro';
import { broker } from '../auth-broker.js';

export default definePlugin((nitro) => {
  const inner = nitro.fetch;
  nitro.fetch = (request) => {
    if (!new URL(request.url).pathname.startsWith('/api/auth/')) {
      request.headers.delete('cookie');
      return inner(request);
    }
    const url = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    const unavailable = () =>
      new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    return url && anonKey
      ? broker(request, { url, anonKey }).catch(unavailable)
      : Promise.resolve(unavailable());
  };
});
